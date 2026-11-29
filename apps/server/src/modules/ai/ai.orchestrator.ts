import type { AiMode, MessageDTO } from "@qza/shared";
import crypto from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Types } from "mongoose";
import { AiUsageLog, Contact, Conversation, ConversationSummary, Message, type ConversationDoc } from "../../database/models.js";
import { errMsg } from "../../utils/errors.js";
import { bus, notify } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { normalizeVi } from "../../utils/text.js";
import { jobQueue, type QueuedJob } from "../../workers/jobQueue.js";
import { createApproval, expireForConversation } from "../approvals/approvals.service.js";
import { runAutomation, setAutomationHooks } from "../automation/automation.engine.js";
import { decide, getPolicy, logDecision, resume, setBotHooks, takeover, threadTypeOf } from "../bot/botPolicy.service.js";
import { BotBlockedError, emitConversation, sendToConversation } from "../chat/chat.service.js";
import { rememberShortTerm, summarizeConversation } from "../memory/memory.service.js";
import { getSettings } from "../system/settings.service.js";
import { recordError } from "../system/audit.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import { MEDIA_DIR } from "../media/media.service.js";
import { getVisionProvider } from "./providers/registry.js";
import { detectSensitive, generateReply, resolvePersona, type ReplyResult } from "./ai.engine.js";

interface ScheduleOpts {
  /** Gọi từ automation/command: không kiểm tra lại điều kiện MENTION/KEYWORD */
  explicit?: boolean;
  forceMode?: AiMode;
  immediate?: boolean;
  focusText?: string;
  messageIds?: string[];
  senderId?: string;
  purpose?: "reply" | "summary_command" | "image";
}

/** Bộ gom tin nhắn liên tiếp theo cuộc trò chuyện */
const debouncers = new Map<string, { timer: NodeJS.Timeout; opts: ScheduleOpts }>();

/** Lên lịch tạo phản hồi AI. Luôn đi qua BotPolicyService trước khi gọi AI. */
export async function scheduleAi(conversationId: string, opts: ScheduleOpts = {}) {
  const conv = await Conversation.findById(conversationId).lean<ConversationDoc>();
  if (!conv) return;
  const session = zaloManager.peek(String(conv.accountId));
  if (opts.explicit) {
    const d = await decide({ stage: "pre_ai", conv, ownUid: session?.ownUid, senderId: opts.senderId, explicitCall: true });
    if (!d.allowed) {
      await logDecision(conv, d, "pre_ai");
      return;
    }
  }
  const settings = await getSettings();
  const policy = await getPolicy(String(conv.accountId), threadTypeOf(conv.kind), conv.threadId);
  const debounceMs = policy?.debounceMs ?? settings.debounceMs;

  const prev = debouncers.get(conversationId);
  if (prev) clearTimeout(prev.timer);
  const merged: ScheduleOpts = {
    ...prev?.opts,
    ...opts,
    explicit: !!(prev?.opts.explicit || opts.explicit),
    messageIds: [...new Set([...(prev?.opts.messageIds ?? []), ...(opts.messageIds ?? [])])],
  };
  const fire = () => {
    debouncers.delete(conversationId);
    void jobQueue.enqueue("ai_reply", String(conv.accountId), conversationId, { ...merged }).catch((e: unknown) => recordError("ai.enqueue", e));
  };
  if (opts.immediate || debounceMs === 0) return fire();
  debouncers.set(conversationId, { timer: setTimeout(fire, debounceMs), opts: merged });
}

function cancelDebounce(conversationId: string) {
  const d = debouncers.get(conversationId);
  if (d) clearTimeout(d.timer);
  debouncers.delete(conversationId);
}

// ---------------- Lệnh nhóm ----------------
const HELP_TEXT =
  "Lệnh trợ lý AI:\n/ai <câu hỏi> – hỏi AI\n/ask <câu hỏi> – đặt câu hỏi\n/anh <mô tả> – tạo ảnh\n/summary – tóm tắt nội dung gần đây\n/help – xem hướng dẫn";
export const COMMAND_RE = /^\/(ai|ask|summary|help|anh|ảnh|img|ve|vẽ)(?=\s|$)\s*([\s\S]*)$/i;
export const IMAGE_CMDS = new Set(["anh", "ảnh", "img", "ve", "vẽ"]);

/** Lệnh chỉ được xử lý khi BotPolicy cho phép người gửi. Không lệnh nào thay đổi prompt/API key/cấu hình server. */
async function handleCommand(conv: ConversationDoc, m: MessageDTO, deliveryMode: AiMode): Promise<void> {
  const match = m.text.trim().match(COMMAND_RE);
  if (!match) return;
  const cmd = match[1]!.toLowerCase();
  const arg = (match[2] ?? "").trim();
  const convId = String(conv._id);
  const isGroupAdmin = (conv.groupAdminIds ?? []).includes(m.senderId);
  const accountId = String(conv.accountId);
  const tt = threadTypeOf(conv.kind);

  if (cmd === "ai" && /^(pause|tắt|tat|stop)$/i.test(arg)) {
    if (!isGroupAdmin) return; // lệnh quản trị: chỉ quản trị viên nhóm (xác định từ getGroupInfo)
    await takeover(accountId, tt, conv.threadId, 24 * 60);
    return;
  }
  if (cmd === "ai" && /^(resume|bật|bat|start)$/i.test(arg)) {
    if (!isGroupAdmin) return;
    await resume(accountId, tt, conv.threadId);
    return;
  }
  if (cmd === "help") {
    await deliver(conv, deliveryMode, { text: HELP_TEXT, handoff: false, sources: [], providerId: "", model: "", latencyMs: 0 }, m.text, [m.id], m.senderId);
    return;
  }
  if (IMAGE_CMDS.has(cmd)) {
    if (!(await getSettings()).imageGenEnabled) return;
    if (!arg) {
      await deliver(conv, deliveryMode, { text: "Gõ /anh <mô tả> để em tạo ảnh, ví dụ: /anh chú mèo cam ngủ trên sofa", handoff: false, sources: [], providerId: "", model: "", latencyMs: 0 }, m.text, [m.id], m.senderId);
      return;
    }
    await scheduleAi(convId, { explicit: true, immediate: true, purpose: "image", focusText: arg.slice(0, 1000), messageIds: [m.id], senderId: m.senderId });
    return;
  }
  if (cmd === "summary") {
    await scheduleAi(convId, { explicit: true, immediate: true, purpose: "summary_command", messageIds: [m.id], senderId: m.senderId });
    return;
  }
  if (!arg) return;
  await scheduleAi(convId, { explicit: true, immediate: true, focusText: arg, messageIds: [m.id], senderId: m.senderId });
}

// ---------------- Giao phản hồi theo chế độ ----------------
async function deliver(conv: ConversationDoc, mode: AiMode, r: ReplyResult, sourceText: string, sourceMessageIds: string[], senderId?: string, extraReason?: string | null) {
  const convId = String(conv._id);
  const base = {
    accountId: String(conv.accountId),
    conversationId: convId,
    draft: r.text || "(AI đề nghị chuyển nhân viên hỗ trợ)",
    sourceText: sourceText.slice(0, 1000),
    sourceMessageIds,
    sources: r.sources,
    providerId: r.providerId,
    model: r.model,
  };
  const reason = extraReason ?? (r.handoff ? r.handoffReason : undefined);
  const settings = await getSettings();
  if (reason) {
    await Conversation.updateOne({ _id: convId }, { $set: { needsAttention: true } });
    notify("warning", "Cần hỗ trợ", `${conv.name || conv.threadId}: ${reason}`, convId);
    void runAutomation({ trigger: "needs_support", conv, mode, settings, contact: conv.contactId ? await Contact.findById(conv.contactId).lean() : null });
    await emitConversation(convId);
  }
  if (mode === "SUGGEST") return void (await createApproval({ ...base, kind: "suggestion", reason }));
  // AUTO + autoSendFlagged: tin bị gắn cờ vẫn gửi luôn (đã báo quản trị viên ở trên).
  // Ngoại lệ an toàn: AI trả rỗng / rò rỉ hướng dẫn hệ thống (text rỗng) => luôn chờ duyệt.
  const holdFlagged = !!reason && (!settings.autoSendFlagged || !r.text.trim());
  if (mode === "APPROVAL" || holdFlagged) return void (await createApproval({ ...base, kind: "approval", reason }));

  // tin gốc gần nhất của người hỏi (để quote/trả lời đúng tin đó trong nhóm)
  const validIds = sourceMessageIds.filter((x) => Types.ObjectId.isValid(x));
  const replyTo = validIds.length
    ? await Message.findOne({ _id: { $in: validIds }, direction: "in", ...(senderId ? { senderId } : {}) }).sort({ timestamp: -1 }).select("_id").lean()
    : null;
  try {
    // sendToConversation kiểm tra BotPolicy lần cuối (stage pre_send)
    await sendToConversation({
      replyToMessageId: replyTo ? String(replyTo._id) : undefined,
      conversationId: convId,
      text: r.text,
      origin: "ai",
      sentBy: "ai",
      replyToSenderId: senderId,
      // nhóm: tag người hỏi để biết BOT đang trả lời ai
      tagUserId: senderId,
      aiMeta: { providerId: r.providerId, model: r.model, latencyMs: r.latencyMs, sources: r.sources },
    });
  } catch (e) {
    if (e instanceof BotBlockedError) {
      // Bị chặn ngay trước khi gửi (BOT tắt / takeover / rate limit...) => KHÔNG gửi.
      if (e.reason === "RATE_LIMITED") await createApproval({ ...base, kind: "approval", reason: "Vượt giới hạn tần suất – cần duyệt" });
      return;
    }
    throw e;
  }
}

// ---------------- Job handlers ----------------
async function handleReplyJob(job: QueuedJob, signal: AbortSignal) {
  const convId = String(job.conversationId);
  const payload = job.payload as ScheduleOpts;
  const conv = await Conversation.findById(convId).lean<ConversationDoc>();
  if (!conv) return;
  const session = zaloManager.peek(String(conv.accountId));

  const ids = payload.messageIds ?? [];
  const batch = ids.length ? await Message.find({ _id: { $in: ids } }).sort({ timestamp: 1 }).lean() : [];
  const lastIn = batch[batch.length - 1];
  const senderId = payload.senderId ?? lastIn?.senderId;

  // Kiểm tra lại quyền khi job bắt đầu (cấu hình có thể đã đổi trong lúc chờ)
  const d = await decide({ stage: "pre_ai", conv, ownUid: session?.ownUid, senderId, explicitCall: true });
  if (!d.allowed) {
    await logDecision(conv, d, "pre_ai");
    return;
  }
  const mode = payload.forceMode ?? d.deliveryMode ?? "SUGGEST";
  if (mode === "AUTO" && !session?.isOnline) {
    await logDecision(conv, { allowed: false, reason: "ACCOUNT_OFFLINE" }, "pre_ai");
    throw new Error("Tài khoản Zalo chưa online");
  }

  // chống trả lời 2 lần: tin mới nhất đã là tin đi
  const latest = await Message.findOne({ conversationId: convId, status: { $ne: "failed" } }).sort({ timestamp: -1, _id: -1 }).lean();
  if (latest && latest.direction === "out" && payload.purpose !== "summary_command" && !payload.focusText) {
    await logDecision(conv, { allowed: false, reason: "DUPLICATE_MESSAGE", detail: "Đã có phản hồi sau tin nhắn này" }, "pre_ai");
    return;
  }

  if (payload.purpose === "image") return handleImageJob(conv, mode, payload, ids, senderId, signal);

  const batchText = batch.map((b) => b.text).filter(Boolean).join("\n") || latest?.text || "";
  const settings = await getSettings();
  const persona = await resolvePersona(conv, settings, d.policy);
  const sensitive = detectSensitive(batchText, settings, persona);

  let result: ReplyResult;
  try {
    if (payload.purpose === "summary_command") {
      const summary = await summarizeConversation(convId, signal);
      result = { text: `Tóm tắt nội dung gần đây:\n${summary}`, handoff: false, sources: [], providerId: "", model: "", latencyMs: 0 };
    } else {
      result = await generateReply(convId, { signal, focusText: payload.focusText });
    }
  } catch (e) {
    if (!signal.aborted) await logDecision(conv, { allowed: false, reason: "AI_PROVIDER_ERROR", detail: errMsg(e).slice(0, 200) }, "pre_ai");
    throw e;
  }
  if (signal.aborted) throw new Error("aborted");

  const after = await Message.findOne({ conversationId: convId, direction: "out", createdAt: { $gt: job.createdAt } }).select("_id").lean();
  if (after && !payload.focusText && payload.purpose !== "summary_command") {
    await logDecision(conv, { allowed: false, reason: "HUMAN_TAKEOVER", detail: "Đã có tin trả lời trong lúc AI xử lý" }, "pre_send");
    return;
  }

  await deliver(conv, mode, result, batchText, ids, senderId, mode === "AUTO" ? sensitive : null);
  await logDecision(conv, { allowed: true }, "pre_send");
  if (d.policy?.memoryEnabled !== false) {
    void rememberShortTerm(String(conv.accountId), convId, `Khách hỏi gần nhất: ${normalizeVi(batchText).slice(0, 160)}`);
  }
}

/** /anh <mô tả>: tạo ảnh bằng Gemini rồi gửi vào cuộc trò chuyện (chỉ chế độ AUTO; gửi vẫn qua decide() pre_send) */
async function handleImageJob(conv: ConversationDoc, mode: AiMode, payload: ScheduleOpts, ids: string[], senderId: string | undefined, signal: AbortSignal) {
  const settings = await getSettings();
  const desc = payload.focusText;
  if (!settings.imageGenEnabled || !desc) return;
  if (mode !== "AUTO") {
    logger.info({ conversationId: String(conv._id) }, "Bỏ qua tạo ảnh: cuộc trò chuyện không ở chế độ AUTO");
    return;
  }
  const fail = async (detail: string) => {
    await logDecision(conv, { allowed: false, reason: "AI_PROVIDER_ERROR", detail: detail.slice(0, 200) }, "pre_ai");
    await deliver(conv, mode, { text: "Xin lỗi, em chưa tạo được ảnh lúc này ạ.", handoff: false, sources: [], providerId: "", model: "", latencyMs: 0 }, desc, ids, senderId);
  };
  const gemini = await getVisionProvider();
  if (!gemini) return fail("Chưa có provider Gemini đang bật để tạo ảnh");
  const started = Date.now();
  const usage = (success: boolean, error?: string) =>
    void AiUsageLog.create({ providerId: gemini.id, providerType: gemini.type, model: settings.imageModel, purpose: "image", accountId: String(conv.accountId), conversationId: String(conv._id), latencyMs: Date.now() - started, success, error }).catch(() => undefined);
  let file = "";
  try {
    const prompt = `Tạo một bức ảnh theo mô tả sau. Không vẽ code, ảnh chụp màn hình code hay giao diện lập trình.\nMô tả: ${desc}`;
    const img = await gemini.generateImage(prompt, settings.imageModel, signal);
    usage(true);
    await mkdir(MEDIA_DIR, { recursive: true });
    const ext = /jpe?g/i.test(img.mimeType) ? "jpg" : img.mimeType.includes("webp") ? "webp" : "png";
    file = path.join(MEDIA_DIR, `gen-${crypto.randomUUID()}.${ext}`);
    await writeFile(file, img.data);
    if (signal.aborted) return;
    await sendToConversation({
      conversationId: String(conv._id),
      text: "",
      filePaths: [file],
      fileNames: [`anh-ai.${ext}`],
      origin: "ai",
      sentBy: "ai",
      replyToSenderId: senderId,
      aiMeta: { providerId: gemini.id, model: settings.imageModel, latencyMs: Date.now() - started, sources: [] },
    });
    await logDecision(conv, { allowed: true }, "pre_send");
  } catch (e) {
    if (e instanceof BotBlockedError || signal.aborted) return;
    usage(false, errMsg(e).slice(0, 500));
    await fail(errMsg(e));
  } finally {
    if (file) await rm(file, { force: true }).catch(() => undefined);
  }
}

async function handleSummaryJob(job: QueuedJob, signal: AbortSignal) {
  await summarizeConversation(String(job.conversationId), signal);
}

// ---------------- Event wiring ----------------
async function onMessageSaved(e: { message: MessageDTO; backfill?: boolean }) {
  const m = e.message;
  if (e.backfill || m.direction !== "in") return;
  // không phản hồi sự kiện hệ thống / tin không có nội dung
  if (m.kind === "other" && !m.text) return;
  try {
    const conv = await Conversation.findById(m.conversationId).lean<ConversationDoc>();
    if (!conv) return;
    const settings = await getSettings();
    const session = zaloManager.peek(String(conv.accountId));
    const raw = await Message.findById(m.id).select("mentions").lean();
    const mentions = (raw?.mentions as string[] | undefined) ?? [];
    const contact = conv.contactId ? await Contact.findById(conv.contactId).lean() : null;
    const policy = await getPolicy(String(conv.accountId), threadTypeOf(conv.kind), conv.threadId);

    const auto = await runAutomation({ trigger: "message", conv, message: m, contact, mode: "AUTO", settings, policy });
    if (!auto.stop && !auto.aiScheduled) {
      const isCommand = conv.kind === "group" && COMMAND_RE.test(m.text.trim());
      const d = await decide({
        stage: "pre_ai",
        conv,
        ownUid: session?.ownUid,
        explicitCall: isCommand,
        message: { id: m.id, msgId: m.msgId, senderId: m.senderId, direction: m.direction, text: m.text, mentions },
      });
      await logDecision(conv, d, "pre_ai", { msgId: m.msgId, senderId: m.senderId });
      if (d.allowed) {
        if (isCommand) await handleCommand(conv, m, d.deliveryMode ?? "SUGGEST");
        else await scheduleAi(String(conv._id), { messageIds: [m.id], senderId: m.senderId });
      }
    }
    // rolling summary – chỉ khi BOT bật và Memory bật cho thread
    if (policy?.enabled && policy.memoryEnabled !== false && settings.masterBotEnabled) {
      const sum = await ConversationSummary.findOne({ conversationId: conv._id }).select("messageCount").lean();
      if ((conv.messageCount ?? 0) - (sum?.messageCount ?? 0) >= settings.summaryEvery) {
        await jobQueue.enqueue("summarize", String(conv.accountId), String(conv._id), {});
      }
    }
  } catch (err) {
    recordError("ai.orchestrator", err, { conversationId: m.conversationId });
  }
}

/** Human takeover: quản trị viên chat thủ công (Dashboard hoặc Zalo PC/điện thoại) */
async function onManualSent(e: { conversationId: string }) {
  cancelDebounce(e.conversationId);
  await jobQueue.cancelConversation(e.conversationId);
  await expireForConversation(e.conversationId);
  const conv = await Conversation.findById(e.conversationId).lean<ConversationDoc>();
  if (!conv) return;
  await Conversation.updateOne({ _id: conv._id }, { $set: { needsAttention: false } });
  const settings = await getSettings();
  const policy = await getPolicy(String(conv.accountId), threadTypeOf(conv.kind), conv.threadId);
  if (policy?.enabled && settings.humanTakeoverMinutes !== 0) {
    await takeover(String(conv.accountId), threadTypeOf(conv.kind), conv.threadId, settings.humanTakeoverMinutes < 0 ? null : settings.humanTakeoverMinutes);
  }
  await emitConversation(conv._id);
}

export function registerAiOrchestrator() {
  jobQueue.register("ai_reply", handleReplyJob);
  jobQueue.register("summarize", handleSummaryJob);
  setAutomationHooks({ scheduleAi: (id, o) => scheduleAi(id, { explicit: true, forceMode: o.forceMode, immediate: o.immediate }) });
  setBotHooks({
    cancelThread: async (accountId, threadType, threadId) => {
      const conv = await Conversation.findOne({ accountId, kind: threadType === "GROUP" ? "group" : "user", threadId }).select("_id").lean();
      if (!conv) return;
      cancelDebounce(String(conv._id));
      await jobQueue.cancelConversation(String(conv._id));
    },
    cancelAll: async () => {
      for (const id of [...debouncers.keys()]) cancelDebounce(id);
      await jobQueue.cancelAll("ai_reply");
      logger.warn("Đã hủy toàn bộ tác vụ AI đang chờ/đang chạy");
    },
  });
  bus.on("chat.message.saved", (e) => void onMessageSaved(e));
  bus.on("chat.manual.sent", (e) => void onManualSent(e).catch((err: unknown) => recordError("ai.manual", err)));
}

export function pendingDebounces() {
  return debouncers.size;
}
