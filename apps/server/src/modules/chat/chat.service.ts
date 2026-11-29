import type { BotDecisionDTO, ConversationDTO, MessageDTO, MessageKind, MessageOrigin } from "@qza/shared";
import { Types } from "mongoose";
import type { TMessage } from "zca-js";
import { Contact, Conversation, Message, type BotPolicyDoc, type ConversationDoc } from "../../database/models.js";
import { sleep } from "../../utils/async.js";
import { errMsg, HttpError, notFound } from "../../utils/errors.js";
import { bus } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { stripLeadingTags, truncate } from "../../utils/text.js";
import { decide, logDecision, policiesFor, toPolicyDTO } from "../bot/botPolicy.service.js";
import { recordError } from "../system/audit.js";
import { getSettings } from "../system/settings.service.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import type { NormalizedIncoming } from "../zalo/zalo.normalize.js";
import { removePreviews, schedulePreview } from "../media/media.service.js";

const KIND_LABEL: Record<MessageKind, string> = {
  text: "",
  image: "[Hình ảnh]",
  file: "[Tệp]",
  sticker: "[Sticker]",
  video: "[Video]",
  voice: "[Tin nhắn thoại]",
  link: "[Liên kết]",
  other: "[Tin nhắn]",
};

export const previewText = (text: string, kind: MessageKind) => truncate(text || KIND_LABEL[kind] || "", 160);

// ----------------- DTO -----------------
type LeanMsg = {
  _id: Types.ObjectId;
  accountId: Types.ObjectId;
  conversationId: Types.ObjectId;
  msgId: string;
  direction: string;
  origin: string;
  kind?: string | null;
  senderId: string;
  senderName?: string | null;
  text?: string | null;
  attachments?: {
    kind?: string | null;
    url?: string | null;
    thumbUrl?: string | null;
    name?: string | null;
    size?: number | null;
    preview?: { status?: string | null; from?: string | null; url?: string | null; error?: string | null } | null;
  }[];
  quote?: { msgId?: string | null; text?: string | null; senderName?: string | null } | null;
  timestamp: Date;
  status?: string | null;
  aiMeta?: { providerId?: string | null; model?: string | null; latencyMs?: number | null; sources?: string[] } | null;
};

export function toMessageDTO(m: LeanMsg): MessageDTO {
  return {
    id: String(m._id),
    accountId: String(m.accountId),
    conversationId: String(m.conversationId),
    msgId: m.msgId,
    direction: m.direction as MessageDTO["direction"],
    origin: m.origin as MessageOrigin,
    kind: (m.kind ?? "text") as MessageKind,
    senderId: m.senderId,
    senderName: m.senderName ?? undefined,
    text: m.text ?? "",
    attachments: (m.attachments ?? []).map((a) => ({
      kind: (a.kind ?? "other") as MessageKind,
      url: a.url ?? undefined,
      thumbUrl: a.thumbUrl ?? undefined,
      name: a.name ?? undefined,
      size: a.size ?? undefined,
      preview: a.preview?.status
        ? {
            status: a.preview.status as "pending" | "ready" | "failed",
            from: (a.preview.from ?? "image") as "image" | "video",
            url: a.preview.url ?? undefined,
            error: a.preview.error ?? undefined,
          }
        : undefined,
    })),
    quote: m.quote?.text ? { msgId: m.quote.msgId ?? undefined, text: m.quote.text ?? undefined, senderName: m.quote.senderName ?? undefined } : undefined,
    timestamp: m.timestamp.toISOString(),
    status: (m.status ?? "received") as MessageDTO["status"],
    aiMeta: m.aiMeta?.model
      ? { providerId: m.aiMeta.providerId ?? undefined, model: m.aiMeta.model ?? undefined, latencyMs: m.aiMeta.latencyMs ?? undefined, sources: m.aiMeta.sources ?? [] }
      : undefined,
  };
}

export function toConversationDTO(c: ConversationDoc, policy: BotPolicyDoc | null): ConversationDTO {
  const d = c.lastBotDecision;
  return {
    id: String(c._id),
    accountId: String(c.accountId),
    threadId: c.threadId,
    kind: c.kind as ConversationDTO["kind"],
    name: c.name || c.threadId,
    avatar: c.avatar ?? undefined,
    lastMessageText: c.lastMessageText ?? undefined,
    lastMessageAt: c.lastMessageAt?.toISOString(),
    unreadCount: c.unreadCount ?? 0,
    needsAttention: !!c.needsAttention,
    tags: c.tags ?? [],
    contactId: c.contactId ? String(c.contactId) : null,
    totalMember: c.totalMember ?? undefined,
    bot: policy ? toPolicyDTO(policy) : null,
    lastBotDecision: d?.at
      ? { allowed: !!d.allowed, reason: (d.reason ?? undefined) as BotDecisionDTO["reason"], detail: d.detail ?? undefined, stage: (d.stage ?? "pre_ai") as BotDecisionDTO["stage"], at: d.at.toISOString() }
      : null,
  };
}

export async function toConversationDTOs(rows: ConversationDoc[]): Promise<ConversationDTO[]> {
  const ps = await policiesFor(rows);
  return rows.map((r, i) => toConversationDTO(r, ps[i] ?? null));
}

export async function conversationDTOById(id: string | Types.ObjectId): Promise<ConversationDTO | null> {
  const c = await Conversation.findById(id).lean<ConversationDoc>();
  if (!c) return null;
  return (await toConversationDTOs([c]))[0] ?? null;
}

export async function emitConversation(id: string | Types.ObjectId) {
  const dto = await conversationDTOById(id);
  if (dto) bus.emit("chat.conversation.updated", dto);
  return dto;
}

// ----------------- Incoming -----------------
const nameLookups = new Set<string>();

async function ensureConversation(n: NormalizedIncoming): Promise<{ conv: ConversationDoc; isNew: boolean }> {
  let contactId: Types.ObjectId | null = null;
  if (n.kind === "user") {
    const contact = await Contact.findOneAndUpdate(
      { accountId: n.accountId, zaloUid: n.threadId },
      {
        $setOnInsert: { tags: [], customerStatus: "new", isFriend: false, ...(n.isSelf ? {} : { displayName: n.senderName }) },
        $set: { lastInteractionAt: new Date() },
      },
      { upsert: true, new: true },
    ).lean();
    contactId = contact?._id ?? null;
  }
  const existing = await Conversation.findOne({ accountId: n.accountId, kind: n.kind, threadId: n.threadId }).lean<ConversationDoc>();
  if (existing) {
    if (!existing.contactId && contactId) await Conversation.updateOne({ _id: existing._id }, { $set: { contactId } });
    return { conv: existing, isNew: false };
  }
  const contactDoc = contactId ? await Contact.findById(contactId).lean() : null;
  const conv = await Conversation.findOneAndUpdate(
    { accountId: n.accountId, kind: n.kind, threadId: n.threadId },
    {
      $setOnInsert: {
        name: n.kind === "user" ? contactDoc?.displayName || (n.isSelf ? "" : n.senderName) : "",
        avatar: contactDoc?.avatar,
        contactId,
        unreadCount: 0,
      },
    },
    { upsert: true, new: true },
  ).lean<ConversationDoc>();
  if (!conv) throw new Error("Không tạo được cuộc trò chuyện");
  // lấy tên/ảnh đại diện còn thiếu (1 lần / thread)
  if ((!conv.name || !conv.avatar) && !nameLookups.has(`${n.accountId}:${n.threadId}`)) {
    nameLookups.add(`${n.accountId}:${n.threadId}`);
    void fillMissingName(n.accountId, n.kind, n.threadId, String(conv._id));
  }
  return { conv, isNew: true };
}

async function fillMissingName(accountId: string, kind: string, threadId: string, convId: string) {
  try {
    const s = zaloManager.peek(accountId);
    if (!s?.isOnline) return;
    if (kind === "user") {
      const u = await s.fetchUser(threadId);
      if (!u) return;
      await Contact.updateOne({ accountId, zaloUid: threadId }, { $set: { displayName: u.displayName, zaloName: u.zaloName, avatar: u.avatar } });
      await Conversation.updateOne({ _id: convId }, { $set: { name: u.displayName, avatar: u.avatar } });
    } else {
      const groups = await s.fetchGroups();
      const g = groups.find((x) => x.groupId === threadId);
      if (g) await Conversation.updateOne({ _id: convId }, { $set: { name: g.name, avatar: g.avt } });
    }
    await emitConversation(convId);
  } catch (e) {
    logger.debug({ err: errMsg(e) }, "fillMissingName lỗi");
  }
}

async function touchConversation(convId: Types.ObjectId, text: string, ts: Date, incUnread: boolean) {
  // pipeline update: chỉ ghi đè tin nhắn cuối nếu mới hơn (an toàn với đồng bộ lịch sử)
  await Conversation.updateOne({ _id: convId }, [
    {
      $set: {
        lastMessageText: { $cond: [{ $gte: [ts, { $ifNull: ["$lastMessageAt", new Date(0)] }] }, text, "$lastMessageText"] },
        lastMessageAt: { $max: [{ $ifNull: ["$lastMessageAt", new Date(0)] }, ts] },
        unreadCount: { $add: [{ $ifNull: ["$unreadCount", 0] }, incUnread ? 1 : 0] },
        messageCount: { $add: [{ $ifNull: ["$messageCount", 0] }, 1] },
      },
    },
  ]);
}

export async function handleIncoming(n: NormalizedIncoming) {
  try {
    if (n.isSelf && !n.backfill) {
      // Tin do chính tài khoản gửi (selfListen). Phân biệt tin BOT/Dashboard gửi với tin chủ tài khoản tự gửi từ PC/điện thoại:
      // chờ các lượt gửi đang diễn ra của thread hoàn tất để msgId kịp được lưu, rồi kiểm tra.
      const k = sendKey(n.accountId, n.threadId);
      await sleep(800);
      for (let i = 0; i < 40 && (pendingSends.get(k) ?? 0) > 0; i++) await sleep(250);
      if (await Message.exists({ accountId: n.accountId, msgId: n.msgId })) return;
    }
    const { conv, isNew } = await ensureConversation(n);
    let saved;
    try {
      saved = await Message.create({
        accountId: n.accountId,
        conversationId: conv._id,
        msgId: n.msgId,
        cliMsgId: n.cliMsgId,
        direction: n.isSelf ? "out" : "in",
        origin: n.isSelf ? (consumeManualSend(n.accountId, n.threadId) ? "manual" : "phone") : "contact",
        kind: n.msgKind,
        senderId: n.senderId,
        senderName: n.senderName,
        text: n.text,
        attachments: n.attachments,
        quote: n.quote,
        mentions: n.mentions,
        raw: n.raw,
        timestamp: n.timestamp,
        status: n.isSelf ? "sent" : "received",
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return; // trùng (accountId + msgId) => bỏ qua
      throw e;
    }
    await touchConversation(conv._id, previewText(n.text, n.msgKind), n.timestamp, !n.isSelf && !n.backfill);
    if (n.kind === "user") {
      await Contact.updateOne(
        { accountId: n.accountId, zaloUid: n.threadId },
        { $inc: n.isSelf ? { "stats.messagesOut": 1 } : { "stats.messagesIn": 1 } },
      );
    }
    const dto = toMessageDTO(saved.toObject());
    const convDto = await conversationDTOById(conv._id);
    if (!convDto) return;
    bus.emit("chat.message.saved", { message: dto, conversation: convDto, isNewConversation: isNew, backfill: n.backfill });
    if (n.attachments.some((a) => a.preview?.status === "pending")) schedulePreview(dto.id);
    // Quản trị viên trả lời từ điện thoại => coi như chat thủ công
    if (n.isSelf && !n.backfill) bus.emit("chat.manual.sent", { accountId: n.accountId, conversationId: String(conv._id) });
  } catch (e) {
    recordError("chat.incoming", e, { accountId: n.accountId });
  }
}

export async function handleUndo(u: { accountId: string; msgId: string }) {
  const before = await Message.findOne({ accountId: u.accountId, msgId: u.msgId }).select("text kind attachments recalledAt").lean();
  if (!before || before.recalledAt) return;
  const original = before.text || (before.attachments ?? []).map((a) => a.name || a.kind).filter(Boolean).join(", ");
  const m = await Message.findOneAndUpdate(
    { accountId: u.accountId, msgId: u.msgId },
    // giữ nội dung gốc ở recalledText (select:false) cho Group Guardian – phát hiện thu hồi
    { $set: { text: "[Tin nhắn đã thu hồi]", attachments: [], kind: "other", recalledText: original, recalledAt: new Date() } },
    { new: true },
  ).lean();
  if (m) {
    bus.emit("chat.message.recalled", { message: toMessageDTO(m), originalText: original, kind: String(before.kind ?? "text") });
    void removePreviews(String(m._id)).catch(() => undefined);
    bus.emit("chat.message.updated", toMessageDTO(m));
  }
}

// ----------------- Outgoing -----------------
/** Zalo Toolkit (dashboard) gửi trực tiếp qua zca-js => tin tự gửi tiếp theo của thread được ghi là "manual" thay vì "phone" */
const manualSends = new Map<string, number>();
export function expectManualSend(accountId: string, threadId: string) {
  manualSends.set(`${accountId}:${threadId}`, Date.now() + 20_000);
}
function consumeManualSend(accountId: string, threadId: string): boolean {
  const k = `${accountId}:${threadId}`;
  const until = manualSends.get(k);
  if (!until) return false;
  manualSends.delete(k);
  return until > Date.now();
}

/** Số lượt gửi đang diễn ra theo thread (để nhận diện tin tự gửi bởi BOT) */
const pendingSends = new Map<string, number>();
const sendKey = (accountId: string, threadId: string) => `${accountId}:${threadId}`;
function decPending(k: string) {
  const n = (pendingSends.get(k) ?? 1) - 1;
  if (n <= 0) pendingSends.delete(k);
  else pendingSends.set(k, n);
}
/** Giới hạn gửi toàn cục mỗi tài khoản (chống vòng lặp/spam): 30 tin / phút */
const sendBuckets = new Map<string, number[]>();
export function checkSendRate(accountId: string) {
  const now = Date.now();
  const arr = (sendBuckets.get(accountId) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= 30) throw new HttpError(429, "Vượt giới hạn gửi 30 tin/phút cho tài khoản này", "RATE_LIMIT");
  arr.push(now);
  sendBuckets.set(accountId, arr);
}

export interface SendOptions {
  conversationId: string;
  text: string;
  origin: Exclude<MessageOrigin, "contact" | "phone">;
  sentBy?: string;
  quoteMessageId?: string;
  filePaths?: string[];
  fileNames?: string[];
  aiMeta?: { providerId?: string; model?: string; latencyMs?: number; sources?: string[] };
  /** Phản hồi đã được quản trị viên duyệt (approval) – không phải gửi tự động */
  humanApproved?: boolean;
  /** Người gửi tin gốc (để BotPolicy kiểm tra lại whitelist/blacklist trước khi gửi) */
  replyToSenderId?: string;
  /** Tag thành viên (chỉ nhóm). uid "-1" = @All */
  mentions?: { pos: number; uid: string; len: number }[];
  /** Nhóm: thêm "@Tên" của người này vào đầu tin (BOT trả lời ai thì tag người đó) */
  tagUserId?: string;
  /** Tin nhắn (Mongo _id) đang được trả lời: quote tin này nếu cài đặt groupReplyStyle là quote/both (chỉ nhóm) */
  replyToMessageId?: string;
}

/** Tên hiển thị của thành viên trong nhóm: lấy từ tin gần nhất của họ, rồi danh bạ */
async function memberName(conv: ConversationDoc, uid: string): Promise<string> {
  const m = await Message.findOne({ conversationId: conv._id, senderId: uid, senderName: { $nin: [null, ""] } }).sort({ timestamp: -1 }).select("senderName").lean();
  if (m?.senderName) return m.senderName;
  const c = await Contact.findOne({ accountId: conv.accountId, zaloUid: uid }).select("displayName").lean();
  return c?.displayName || "bạn";
}

export class BotBlockedError extends HttpError {
  constructor(public reason: string) {
    super(409, `BOT bị chặn trước khi gửi: ${reason}`, "BOT_BLOCKED");
  }
}

export async function sendToConversation(o: SendOptions): Promise<MessageDTO[]> {
  const conv = await Conversation.findById(o.conversationId).lean<ConversationDoc>();
  if (!conv) throw notFound("Không tìm thấy cuộc trò chuyện");
  const accountId = String(conv.accountId);
  const session = zaloManager.get(accountId);
  session.requireApi();
  // Kiểm tra lại quyền BOT NGAY TRƯỚC KHI GỬI cho mọi tin tự động.
  // origin "guardian" (Group Guardian) KHÔNG đi qua BotPolicy (độc lập với AI Chat theo yêu cầu) – thay vào đó
  // guardian.service kiểm tra MASTER BOT, tài khoản cho phép BOT, Guardian của nhóm bật và chức năng ở chế độ AUTO.
  if ((o.origin === "ai" || o.origin === "automation") && !o.humanApproved) {
    const d = await decide({ stage: "pre_send", conv, ownUid: session.ownUid, senderId: o.replyToSenderId });
    if (!d.allowed || d.deliveryMode !== "AUTO") {
      const blocked = d.allowed ? { ...d, allowed: false, reason: "HUMAN_TAKEOVER" as const, detail: "Chế độ yêu cầu duyệt" } : d;
      await logDecision(conv, blocked, "pre_send");
      throw new BotBlockedError(blocked.reason ?? "UNKNOWN");
    }
  }
  checkSendRate(accountId);

  // Trả lời người hỏi trong nhóm theo cài đặt groupReplyStyle (tag @tên / quote tin gốc / cả hai / không)
  if (conv.kind === "group" && !o.filePaths?.length && o.text) {
    const style = (await getSettings()).groupReplyStyle;
    const tagUid = o.tagUserId;
    if (tagUid && tagUid !== session.ownUid) {
      const name = (await memberName(conv, tagUid)).replace(/\s+/g, " ").trim();
      // bỏ "@Tên" mà AI tự viết (tránh "@A @A @A ...")
      o = { ...o, text: stripLeadingTags(o.text, [name]) };
      if (style === "tag" || style === "both") {
        const label = `@${name}`;
        const prefix = `${label} `;
        o = {
          ...o,
          text: prefix + o.text,
          mentions: [{ pos: 0, uid: tagUid, len: label.length }, ...(o.mentions ?? []).map((m) => ({ ...m, pos: m.pos + prefix.length }))],
        };
      }
    }
    if (o.replyToMessageId && !o.quoteMessageId && (style === "quote" || style === "both")) o = { ...o, quoteMessageId: o.replyToMessageId };
  }

  let quoteRaw: TMessage | null = null;
  let quoteInfo: { msgId?: string; text?: string; senderName?: string } | undefined;
  if (o.quoteMessageId) {
    const q = await Message.findOne({ _id: o.quoteMessageId, conversationId: conv._id }).select("+raw").lean();
    if (q?.raw) {
      quoteRaw = q.raw as TMessage;
      quoteInfo = { msgId: q.msgId, text: q.text ?? "", senderName: q.senderName ?? "" };
    }
  }

  const ownUid = session.ownUid ?? "self";
  const now = new Date();
  let msgIds: string[];
  const sk = sendKey(accountId, conv.threadId);
  pendingSends.set(sk, (pendingSends.get(sk) ?? 0) + 1);
  try {
    if (o.filePaths?.length) msgIds = await session.sendWithAttachments(conv.threadId, conv.kind as "user" | "group", o.text, o.filePaths);
    else msgIds = [await session.sendText(conv.threadId, conv.kind as "user" | "group", o.text, quoteRaw, o.mentions)];
  } catch (e) {
    const failed = await Message.create({
      accountId,
      conversationId: conv._id,
      msgId: `failed-${new Types.ObjectId().toString()}`,
      direction: "out",
      origin: o.origin,
      senderId: ownUid,
      text: o.text,
      timestamp: now,
      status: "failed",
      sentBy: o.sentBy,
    });
    bus.emit("chat.message.saved", { message: toMessageDTO(failed.toObject()), conversation: (await conversationDTOById(conv._id))!, isNewConversation: false });
    recordError("chat.send", e, { conversationId: o.conversationId });
    decPending(sk);
    throw new HttpError(502, `Gửi tin nhắn thất bại: ${errMsg(e)}`, "SEND_FAILED");
  }

  const out: MessageDTO[] = [];
  for (const [i, msgId] of msgIds.entries()) {
    const isText = i === 0 && !!o.text;
    const fileName = o.fileNames?.[o.text ? i - 1 : i];
    const doc = await Message.findOneAndUpdate(
      { accountId, msgId },
      {
        $set: {
          origin: o.origin,
          sentBy: o.sentBy,
          aiMeta: o.aiMeta,
          status: "sent",
          ...(quoteInfo && i === 0 ? { quote: quoteInfo } : {}),
        },
        $setOnInsert: {
          conversationId: conv._id,
          direction: "out",
          senderId: ownUid,
          senderName: session.displayName,
          text: isText ? o.text : "",
          kind: isText ? "text" : "file",
          attachments: isText ? [] : [{ kind: "file", name: fileName }],
          timestamp: now,
        },
      },
      { upsert: true, new: true },
    ).lean();
    if (doc) out.push(toMessageDTO(doc));
  }
  decPending(sk);
  await touchConversation(conv._id, previewText(o.text, o.filePaths?.length ? "file" : "text"), now, false);
  if (o.origin === "manual") await Conversation.updateOne({ _id: conv._id }, { $set: { unreadCount: 0 } });
  if (o.origin === "ai" || o.origin === "automation") await Conversation.updateOne({ _id: conv._id }, { $set: { lastAutoReplyAt: now } });
  if (conv.kind === "user") await Contact.updateOne({ accountId, zaloUid: conv.threadId }, { $inc: { "stats.messagesOut": 1 } });

  const convDto = await conversationDTOById(conv._id);
  for (const m of out) bus.emit("chat.message.saved", { message: m, conversation: convDto!, isNewConversation: false });
  if (o.origin === "manual") bus.emit("chat.manual.sent", { accountId, conversationId: String(conv._id) });
  return out;
}

/** Xử lý tuần tự theo từng thread: giữ thứ tự tin nhắn & tránh race khi tạo hội thoại */
const chains = new Map<string, Promise<void>>();
function enqueueIncoming(n: NormalizedIncoming) {
  const key = `${n.accountId}:${n.kind}:${n.threadId}`;
  const next = (chains.get(key) ?? Promise.resolve()).then(() => handleIncoming(n));
  chains.set(key, next);
  void next.finally(() => {
    if (chains.get(key) === next) chains.delete(key);
  });
}

export function registerChatHandlers() {
  bus.on("zalo.message", (n) => enqueueIncoming(n));
  bus.on("zalo.undo", (u) => void handleUndo(u));
}
