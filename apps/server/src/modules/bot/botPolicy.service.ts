import {
  INDEFINITE_TAKEOVER,
  type AiMode,
  type BotDecisionDTO,
  type BotPolicyDTO,
  type BotReason,
  type BotScheduleSlot,
  type BotStatusDTO,
  type BotThreadType,
  type ThreadKind,
} from "@qza/shared";
import { LRUCache } from "lru-cache";
import { Types } from "mongoose";
import { BotLog, BotPolicy, Contact, Conversation, Job, Message, ZaloAccount, type BotPolicyDoc, type ConversationDoc } from "../../database/models.js";
import { bus } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { containsKeyword } from "../../utils/text.js";
import { getSettings, updateSettings } from "../system/settings.service.js";

/**
 * BotPolicyService – MỌI phản hồi tự động phải đi qua đây:
 *  - trước khi gọi AI (stage "pre_ai")
 *  - và kiểm tra lại ngay trước khi gửi (stage "pre_send")
 * Quyền xác định bằng accountId + threadId + threadType + senderId. KHÔNG dùng tên hiển thị.
 * Không có cấu hình / không xác định được => KHÔNG phản hồi.
 */

export const threadTypeOf = (kind: ThreadKind | string): BotThreadType => (kind === "group" ? "GROUP" : "USER");

const cache = new LRUCache<string, { p: BotPolicyDoc | null }>({ max: 3000, ttl: 60_000 });
const key = (accountId: string, t: BotThreadType, threadId: string) => `${accountId}:${t}:${threadId}`;

export async function getPolicy(accountId: string, threadType: BotThreadType, threadId: string): Promise<BotPolicyDoc | null> {
  const k = key(accountId, threadType, threadId);
  const hit = cache.get(k);
  if (hit) return hit.p;
  const p = await BotPolicy.findOne({ accountId, threadType, threadId }).lean<BotPolicyDoc>();
  cache.set(k, { p: p ?? null });
  return p ?? null;
}

export function toPolicyDTO(p: BotPolicyDoc): BotPolicyDTO {
  return {
    id: String(p._id),
    accountId: String(p.accountId),
    threadId: p.threadId,
    threadType: p.threadType as BotThreadType,
    enabled: p.enabled,
    responseMode: p.responseMode as BotPolicyDTO["responseMode"],
    memberAccess: (p.memberAccess ?? "all") as BotPolicyDTO["memberAccess"],
    allowedUserIds: p.allowedUserIds ?? [],
    blockedUserIds: p.blockedUserIds ?? [],
    allowedKeywords: p.allowedKeywords ?? [],
    blockedKeywords: p.blockedKeywords ?? [],
    personaId: p.personaId ? String(p.personaId) : null,
    providerId: p.providerId ? String(p.providerId) : null,
    modelId: p.modelId ?? "",
    customSystemPrompt: p.customSystemPrompt ?? "",
    memoryEnabled: p.memoryEnabled ?? true,
    knowledgeBaseIds: (p.knowledgeBaseIds ?? []).map(String),
    mentionRequired: !!p.mentionRequired,
    debounceMs: p.debounceMs ?? null,
    cooldownMs: p.cooldownMs ?? null,
    maxRepliesPerMinute: p.maxRepliesPerMinute ?? null,
    maxRepliesPerHour: p.maxRepliesPerHour ?? null,
    scheduleEnabled: !!p.scheduleEnabled,
    schedule: (p.schedule ?? []).map((s) => ({ days: s.days ?? [], start: s.start ?? "00:00", end: s.end ?? "23:59" })),
    timezone: p.timezone ?? "Asia/Ho_Chi_Minh",
    humanTakeoverUntil: p.humanTakeoverUntil ? p.humanTakeoverUntil.toISOString() : null,
    updatedAt: p.updatedAt?.toISOString(),
  };
}

/** Batch: policy cho danh sách hội thoại */
export async function policiesFor(convs: { accountId: unknown; kind: string; threadId: string }[]): Promise<(BotPolicyDoc | null)[]> {
  if (!convs.length) return [];
  const rows = await BotPolicy.find({
    $or: convs.map((c) => ({ accountId: c.accountId, threadType: threadTypeOf(c.kind), threadId: c.threadId })),
  }).lean<BotPolicyDoc[]>();
  const m = new Map(rows.map((r) => [key(String(r.accountId), r.threadType as BotThreadType, r.threadId), r]));
  return convs.map((c) => m.get(key(String(c.accountId), threadTypeOf(c.kind), c.threadId)) ?? null);
}

// ---------------- Hooks (orchestrator đăng ký để hủy job khi tắt BOT) ----------------
interface BotHooks {
  cancelThread(accountId: string, threadType: BotThreadType, threadId: string): Promise<void>;
  cancelAll(): Promise<void>;
}
let hooks: BotHooks | null = null;
export function setBotHooks(h: BotHooks) {
  hooks = h;
}

export type PolicyPatch = Partial<Omit<BotPolicyDTO, "id" | "accountId" | "threadId" | "threadType" | "updatedAt">>;

function toDbPatch(patch: PolicyPatch): Record<string, unknown> {
  const set: Record<string, unknown> = { ...patch };
  if ("humanTakeoverUntil" in patch) set.humanTakeoverUntil = patch.humanTakeoverUntil ? new Date(patch.humanTakeoverUntil) : null;
  if (patch.knowledgeBaseIds) set.knowledgeBaseIds = patch.knowledgeBaseIds.map((x) => new Types.ObjectId(x));
  return set;
}

function blocksBot(p: BotPolicyDoc | null): boolean {
  if (!p || !p.enabled) return true;
  if (p.responseMode === "OFF" || p.responseMode === "MANUAL") return true;
  return !!p.humanTakeoverUntil && p.humanTakeoverUntil > new Date();
}

/** Lưu ngay khi Dashboard thay đổi. Có hiệu lực tức thì (cache bị xóa). */
export async function updatePolicy(accountId: string, threadType: BotThreadType, threadId: string, patch: PolicyPatch): Promise<BotPolicyDTO> {
  const p = await BotPolicy.findOneAndUpdate(
    { accountId, threadType, threadId },
    { $set: toDbPatch(patch) },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean<BotPolicyDoc>();
  cache.delete(key(accountId, threadType, threadId));
  const dto = toPolicyDTO(p!);
  bus.emit("bot.policy", dto);
  if (blocksBot(p)) await hooks?.cancelThread(accountId, threadType, threadId);
  void emitStatus().catch(() => undefined);
  return dto;
}

export async function bulkUpdate(targets: { accountId: string; threadType: BotThreadType; threadId: string }[], patch: PolicyPatch) {
  const out: BotPolicyDTO[] = [];
  for (const t of targets) out.push(await updatePolicy(t.accountId, t.threadType, t.threadId, patch));
  return out;
}

/** Tắt BOT cho toàn bộ nhóm (hoặc toàn bộ cá nhân) của 1 hoặc mọi tài khoản */
export async function disableAll(threadType: BotThreadType, accountId?: string) {
  const f: Record<string, unknown> = { threadType, enabled: true };
  if (accountId) f.accountId = accountId;
  const list = await BotPolicy.find(f).select("accountId threadId threadType").lean();
  return bulkUpdate(list.map((l) => ({ accountId: String(l.accountId), threadType, threadId: l.threadId })), { enabled: false });
}

export async function takeover(accountId: string, threadType: BotThreadType, threadId: string, minutes: number | null) {
  const until = minutes === null || minutes < 0 ? INDEFINITE_TAKEOVER : new Date(Date.now() + minutes * 60_000).toISOString();
  return updatePolicy(accountId, threadType, threadId, { humanTakeoverUntil: until });
}
export async function resume(accountId: string, threadType: BotThreadType, threadId: string) {
  return updatePolicy(accountId, threadType, threadId, { humanTakeoverUntil: null });
}

/** Tạo policy mặc định (OFF) cho các thread chưa có – dùng khi đồng bộ */
export async function ensureDefaultPolicies(accountId: string, threads: { threadType: BotThreadType; threadId: string }[]) {
  if (!threads.length) return 0;
  const r = await BotPolicy.bulkWrite(
    threads.map((t) => ({
      updateOne: {
        filter: { accountId: new Types.ObjectId(accountId), threadType: t.threadType, threadId: t.threadId },
        update: { $setOnInsert: { enabled: false, responseMode: "SUGGEST" } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  return r.upsertedCount;
}

// ---------------- MASTER ----------------
export async function setMaster(enabled: boolean) {
  await updateSettings({ masterBotEnabled: enabled });
  if (!enabled) await hooks?.cancelAll();
  return emitStatus();
}

export async function getBotStatus(): Promise<BotStatusDTO> {
  const s = await getSettings();
  const { zaloManager } = await import("../zalo/zalo.manager.js");
  const accounts = await ZaloAccount.find().select("label botEnabled").lean();
  const [groupsOn, groupsTotal, usersOn, usersTotal, takeovers] = await Promise.all([
    BotPolicy.countDocuments({ threadType: "GROUP", enabled: true, responseMode: { $nin: ["OFF", "MANUAL"] } }),
    Conversation.countDocuments({ kind: "group" }),
    BotPolicy.countDocuments({ threadType: "USER", enabled: true, responseMode: { $nin: ["OFF", "MANUAL"] } }),
    Contact.countDocuments(),
    BotPolicy.countDocuments({ humanTakeoverUntil: { $gt: new Date() } }),
  ]);
  return {
    masterEnabled: s.masterBotEnabled,
    blockStrangers: s.blockStrangers,
    whitelistEnforced: s.whitelistEnforced,
    globalWhitelist: s.globalWhitelist,
    globalBlacklist: s.globalBlacklist,
    takeoverMinutes: s.humanTakeoverMinutes,
    accounts: accounts.map((a) => ({
      id: String(a._id),
      label: a.label,
      botEnabled: a.botEnabled ?? true,
      state: zaloManager.peek(String(a._id))?.state ?? "DISCONNECTED",
    })),
    counts: { groupsOn, groupsTotal, usersOn, usersTotal, takeovers },
    updatedAt: new Date().toISOString(),
  };
}

export async function emitStatus() {
  const st = await getBotStatus();
  bus.emit("bot.status", st);
  return st;
}

// ---------------- Quyết định ----------------
export interface DecisionInput {
  stage: "pre_ai" | "pre_send";
  conv: ConversationDoc;
  message?: { id: string; msgId: string; senderId: string; direction: string; text: string; mentions?: string[] };
  ownUid?: string;
  /** Lệnh /ai, /ask... là lời gọi trực tiếp => thỏa điều kiện MENTION/KEYWORD */
  explicitCall?: boolean;
  /** Người gửi cần kiểm tra (khi không có message, ví dụ stage pre_send) */
  senderId?: string;
  /** Đánh giá cho phản hồi theo quy tắc tự động hóa */
  source?: "ai" | "automation" | "command";
}

export interface Decision {
  allowed: boolean;
  reason?: BotReason;
  detail?: string;
  /** Chế độ giao phản hồi: AUTO gửi luôn, APPROVAL/SUGGEST chờ quản trị viên */
  deliveryMode?: AiMode;
  policy?: BotPolicyDoc | null;
}

const deny = (reason: BotReason, detail?: string, policy?: BotPolicyDoc | null): Decision => ({ allowed: false, reason, detail, policy });

/** Thứ, giờ, phút theo múi giờ */
function zonedNow(tz: string, now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
  } catch {
    return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
  }
}
const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export function inSchedule(slots: BotScheduleSlot[], tz: string, now = new Date()): boolean {
  const { day, minutes } = zonedNow(tz, now);
  return slots.some((s) => {
    if (s.days.length && !s.days.includes(day)) return false;
    const a = toMin(s.start);
    const b = toMin(s.end);
    return a <= b ? minutes >= a && minutes < b : minutes >= a || minutes < b;
  });
}

export async function decide(input: DecisionInput): Promise<Decision> {
  const { conv, message } = input;
  const accountId = String(conv.accountId);
  const threadType = threadTypeOf(conv.kind);
  const settings = await getSettings();

  // 1. MASTER BOT
  if (!settings.masterBotEnabled) return deny("MASTER_BOT_OFF");
  // 2. Tài khoản được phép chạy BOT
  const acc = await ZaloAccount.findById(accountId).select("botEnabled").lean();
  if (!acc || acc.botEnabled === false) return deny("ACCOUNT_DISABLED");
  // 3. Tin do chính tài khoản gửi
  if (message && (message.direction !== "in" || (input.ownUid && message.senderId === input.ownUid))) return deny("SELF_MESSAGE");
  // 4. Trùng lặp: tin đã được đưa vào xử lý trước đó
  if (message && input.stage === "pre_ai" && !input.explicitCall) {
    const dup = await Job.exists({ type: "ai_reply", conversationId: conv._id, "payload.messageIds": message.id, status: { $in: ["running", "done"] } });
    if (dup) return deny("DUPLICATE_MESSAGE");
  }
  // 5-6. Loại hội thoại & BOT bật tại hội thoại
  const policy = await getPolicy(accountId, threadType, conv.threadId);
  const disabledReason: BotReason = threadType === "GROUP" ? "GROUP_DISABLED" : "CONTACT_DISABLED";
  if (!policy) return deny(disabledReason, "Chưa cấu hình BOT cho cuộc trò chuyện này", null);
  if (!policy.enabled || policy.responseMode === "OFF") return deny(disabledReason, undefined, policy);
  if (policy.responseMode === "MANUAL") return deny("HUMAN_TAKEOVER", "Chế độ MANUAL", policy);

  const senderId = message?.senderId ?? input.senderId ?? (threadType === "USER" ? conv.threadId : undefined);
  if (threadType === "USER") {
    const contact = conv.contactId ? await Contact.findById(conv.contactId).select("isFriend isPrivate").lean() : null;
    if (contact?.isPrivate) return deny("PRIVATE_CONTACT", undefined, policy);
    if (settings.blockStrangers && !contact?.isFriend) return deny("STRANGER_BLOCKED", undefined, policy);
  }
  // 7. Blacklist (ưu tiên hơn whitelist)
  if (senderId && (settings.globalBlacklist.includes(senderId) || (policy.blockedUserIds ?? []).includes(senderId))) {
    return deny("USER_BLOCKED", undefined, policy);
  }
  // 8. Whitelist
  if (senderId) {
    if (threadType === "GROUP" && policy.memberAccess === "whitelist" && !(policy.allowedUserIds ?? []).includes(senderId)) {
      return deny("USER_NOT_ALLOWED", "Không thuộc whitelist của nhóm", policy);
    }
    if (threadType === "GROUP" && policy.memberAccess === "admins") {
      if (!(conv.groupAdminIds ?? []).length) return deny("USER_NOT_ALLOWED", "Không xác định được quản trị viên nhóm (hãy đồng bộ nhóm)", policy);
      if (!(conv.groupAdminIds ?? []).includes(senderId)) return deny("USER_NOT_ALLOWED", "Chỉ quản trị viên nhóm", policy);
    }
    if (settings.whitelistEnforced && !settings.globalWhitelist.includes(senderId) && !(policy.allowedUserIds ?? []).includes(senderId)) {
      return deny("USER_NOT_ALLOWED", "Không thuộc whitelist", policy);
    }
  }
  // 9. Lịch hoạt động
  if (policy.scheduleEnabled) {
    const slots = (policy.schedule ?? []).map((s) => ({ days: s.days ?? [], start: s.start ?? "00:00", end: s.end ?? "23:59" }));
    if (!slots.length || !inSchedule(slots, policy.timezone || "Asia/Ho_Chi_Minh")) return deny("OUTSIDE_SCHEDULE", undefined, policy);
  }
  // 10. Tiếp quản thủ công
  if (policy.humanTakeoverUntil && policy.humanTakeoverUntil > new Date()) return deny("HUMAN_TAKEOVER", undefined, policy);

  // 11. Điều kiện chế độ phản hồi
  if (message && !input.explicitCall) {
    if ((policy.blockedKeywords ?? []).length && containsKeyword(message.text, policy.blockedKeywords)) {
      return deny("BLOCKED_KEYWORD", undefined, policy);
    }
    const needMention = policy.responseMode === "MENTION" || (threadType === "GROUP" && policy.mentionRequired);
    if (needMention && !(input.ownUid && (message.mentions ?? []).includes(input.ownUid))) return deny("MENTION_REQUIRED", undefined, policy);
    if (policy.responseMode === "KEYWORD" && !containsKeyword(message.text, policy.allowedKeywords ?? [])) {
      return deny("KEYWORD_NOT_MATCHED", undefined, policy);
    }
  }

  const deliveryMode: AiMode = policy.responseMode === "APPROVAL" ? "APPROVAL" : policy.responseMode === "SUGGEST" ? "SUGGEST" : "AUTO";

  // 12. Rate limit (chỉ áp dụng khi BOT tự gửi)
  if (deliveryMode === "AUTO") {
    const now = Date.now();
    const cooldown = policy.cooldownMs ?? settings.autoReply.minIntervalSec * 1000;
    if (cooldown > 0 && conv.lastAutoReplyAt && now - new Date(conv.lastAutoReplyAt).getTime() < cooldown) {
      return deny("RATE_LIMITED", `Cooldown ${Math.round(cooldown / 1000)}s`, policy);
    }
    const botOrigins = { $in: ["ai", "automation"] };
    const perMin = policy.maxRepliesPerMinute;
    if (perMin && (await Message.countDocuments({ conversationId: conv._id, origin: botOrigins, timestamp: { $gte: new Date(now - 60_000) } })) >= perMin) {
      return deny("RATE_LIMITED", `Vượt ${perMin} tin/phút`, policy);
    }
    // 0 = không giới hạn
    const perHour = policy.maxRepliesPerHour ?? settings.autoReply.maxPerConversationPerHour;
    if (perHour > 0 && (await Message.countDocuments({ conversationId: conv._id, origin: botOrigins, timestamp: { $gte: new Date(now - 3600_000) } })) >= perHour) {
      return deny("RATE_LIMITED", `Vượt ${perHour} tin/giờ`, policy);
    }
    const perAccount = settings.autoReply.maxPerAccountPerHour;
    if (perAccount > 0 && (await Message.countDocuments({ accountId: conv.accountId, origin: botOrigins, timestamp: { $gte: new Date(now - 3600_000) } })) >= perAccount) {
      return deny("RATE_LIMITED", "Vượt giới hạn của tài khoản", policy);
    }
  }
  // 13. Có cần duyệt không => deliveryMode
  return { allowed: true, deliveryMode, policy };
}

/** Ghi nhật ký quyết định (không chứa nội dung tin nhắn) + phát realtime */
export async function logDecision(conv: ConversationDoc, d: Decision, stage: DecisionInput["stage"], message?: { msgId: string; senderId: string }) {
  const dto: BotDecisionDTO = { allowed: d.allowed, reason: d.reason, detail: d.detail, stage, at: new Date().toISOString() };
  try {
    await Promise.all([
      BotLog.create({
        accountId: String(conv.accountId),
        conversationId: String(conv._id),
        threadId: conv.threadId,
        threadType: threadTypeOf(conv.kind),
        senderId: message?.senderId,
        msgId: message?.msgId,
        stage,
        allowed: d.allowed,
        reason: d.reason,
        detail: d.detail,
      }),
      Conversation.updateOne({ _id: conv._id }, { $set: { lastBotDecision: { ...dto, at: new Date() } } }),
    ]);
  } catch (e) {
    logger.debug({ err: String(e) }, "logDecision lỗi");
  }
  bus.emit("bot.decision", { conversationId: String(conv._id), decision: dto });
}
