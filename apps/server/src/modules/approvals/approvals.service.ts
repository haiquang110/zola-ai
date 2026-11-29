import type { ApprovalDTO, ApprovalKind } from "@qza/shared";
import { Types } from "mongoose";
import { ApprovalRequest, Conversation, Message, type ApprovalDoc } from "../../database/models.js";
import { badRequest, errMsg, notFound } from "../../utils/errors.js";
import { bus } from "../../utils/eventBus.js";
import { sendToConversation } from "../chat/chat.service.js";

export function toApprovalDTO(a: ApprovalDoc, conversationName?: string): ApprovalDTO {
  return {
    id: String(a._id),
    kind: a.kind as ApprovalKind,
    accountId: String(a.accountId),
    conversationId: String(a.conversationId),
    conversationName,
    status: a.status as ApprovalDTO["status"],
    draft: a.draft,
    reason: a.reason ?? undefined,
    sourceText: a.sourceText ?? undefined,
    sources: a.sources ?? [],
    createdAt: a.createdAt.toISOString(),
  };
}

async function emit(a: ApprovalDoc, event: "approval.new" | "approval.updated") {
  const conv = await Conversation.findById(a.conversationId).select("name threadId").lean();
  bus.emit(event, toApprovalDTO(a, conv?.name || conv?.threadId));
}

export interface CreateApprovalInput {
  kind: ApprovalKind;
  accountId: string;
  conversationId: string;
  draft: string;
  reason?: string;
  sourceText?: string;
  sourceMessageIds?: string[];
  sources?: string[];
  providerId?: string;
  model?: string;
}

export async function createApproval(i: CreateApprovalInput) {
  if (i.kind === "suggestion") {
    // chỉ giữ 1 gợi ý mới nhất cho mỗi cuộc trò chuyện
    const old = await ApprovalRequest.find({ conversationId: i.conversationId, kind: "suggestion", status: "pending" }).lean<ApprovalDoc[]>();
    if (old.length) {
      await ApprovalRequest.updateMany({ _id: { $in: old.map((o) => o._id) } }, { $set: { status: "expired" } });
      for (const o of old) await emit({ ...o, status: "expired" }, "approval.updated");
    }
  }
  const doc = await ApprovalRequest.create({ ...i, status: "pending" });
  await emit(doc.toObject() as ApprovalDoc, "approval.new");
  return doc;
}

export async function approve(id: string, user: { username: string }, editedText?: string) {
  const a = await ApprovalRequest.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "approved", decidedBy: user.username, decidedAt: new Date(), ...(editedText ? { draft: editedText } : {}) } },
    { new: true },
  ).lean<ApprovalDoc>();
  if (!a) throw notFound("Yêu cầu không tồn tại hoặc đã được xử lý");
  if (!a.draft.trim()) throw badRequest("Nội dung trống");
  try {
    // nhóm: tag người hỏi (người gửi tin gốc gần nhất được duyệt trả lời)
    const srcIds = (a.sourceMessageIds ?? []).filter((x) => Types.ObjectId.isValid(x));
    const src = srcIds.length ? await Message.findOne({ _id: { $in: srcIds }, direction: "in" }).sort({ timestamp: -1 }).select("_id senderId").lean() : null;
    const sent = await sendToConversation({
      conversationId: String(a.conversationId),
      text: a.draft,
      tagUserId: src?.senderId,
      replyToMessageId: src ? String(src._id) : undefined,
      origin: "ai",
      sentBy: user.username,
      humanApproved: true,
      aiMeta: { providerId: a.providerId ?? undefined, model: a.model ?? undefined, sources: a.sources ?? [] },
    });
    const done = await ApprovalRequest.findByIdAndUpdate(a._id, { $set: { status: "sent", sentMessageId: sent[0]?.msgId } }, { new: true }).lean<ApprovalDoc>();
    await Conversation.updateOne({ _id: a.conversationId }, { $set: { needsAttention: false } });
    if (done) await emit(done, "approval.updated");
    return done;
  } catch (e) {
    const failed = await ApprovalRequest.findByIdAndUpdate(a._id, { $set: { status: "failed", error: errMsg(e) } }, { new: true }).lean<ApprovalDoc>();
    if (failed) await emit(failed, "approval.updated");
    throw e;
  }
}

export async function reject(id: string, user: { username: string }) {
  const a = await ApprovalRequest.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "rejected", decidedBy: user.username, decidedAt: new Date() } },
    { new: true },
  ).lean<ApprovalDoc>();
  if (!a) throw notFound("Yêu cầu không tồn tại hoặc đã được xử lý");
  await emit(a, "approval.updated");
  return a;
}

/** Hết hạn các đề xuất/yêu cầu cũ của 1 cuộc trò chuyện (khi quản trị viên tự trả lời) */
export async function expireForConversation(conversationId: string) {
  const list = await ApprovalRequest.find({ conversationId: new Types.ObjectId(conversationId), status: "pending" }).lean<ApprovalDoc[]>();
  if (!list.length) return;
  await ApprovalRequest.updateMany({ _id: { $in: list.map((l) => l._id) } }, { $set: { status: "expired" } });
  for (const l of list) await emit({ ...l, status: "expired" }, "approval.updated");
}

export async function expireOld(hours: number) {
  await ApprovalRequest.updateMany(
    { status: "pending", createdAt: { $lt: new Date(Date.now() - hours * 3600_000) } },
    { $set: { status: "expired" } },
  );
}
