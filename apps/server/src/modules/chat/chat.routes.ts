import fs from "node:fs/promises";
import path from "node:path";
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { Types } from "mongoose";
import { z } from "zod";
import { AUTO_REACTIONS, type AutoReaction } from "@qza/shared";
import { env } from "../../config/env.js";
import {
  AiMemory,
  ApprovalRequest,
  BotPolicy,
  Contact,
  Conversation,
  ConversationSummary,
  CustomerNote,
  Job,
  Message,
  type ConversationDoc,
} from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { escapeRegex } from "../../utils/text.js";
import { generateReply } from "../ai/ai.engine.js";
import { createApproval } from "../approvals/approvals.service.js";
import { summarizeConversation } from "../memory/memory.service.js";
import { audit } from "../system/audit.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import { emitConversation, sendToConversation, toConversationDTOs, toMessageDTO, conversationDTOById } from "./chat.service.js";

const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(env.storageDir, "uploads"),
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${new Types.ObjectId().toString()}${path.extname(file.originalname).slice(0, 10)}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 5 },
});

function encodeCursor(d: Date, id: Types.ObjectId | string) {
  return Buffer.from(`${d.getTime()}_${String(id)}`).toString("base64url");
}
function decodeCursor(c?: string): { t: Date; id: Types.ObjectId } | null {
  if (!c) return null;
  const [t, id] = Buffer.from(c, "base64url").toString().split("_");
  if (!t || !id || !Types.ObjectId.isValid(id)) return null;
  return { t: new Date(Number(t)), id: new Types.ObjectId(id) };
}

export const chatRouter = Router();

// ---------- Conversations ----------
chatRouter.get(
  "/conversations",
  validate({
    query: z.object({
      accountId: objectId.optional(),
      kind: z.enum(["user", "group"]).optional(),
      q: z.string().max(100).optional(),
      filter: z.enum(["all", "unread", "attention", "ai_on", "ai_off"]).optional(),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(40),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { accountId?: string; kind?: string; q?: string; filter?: string; cursor?: string; limit: number };
    const filter: Record<string, unknown> = {};
    if (q.accountId) filter.accountId = q.accountId;
    if (q.kind) filter.kind = q.kind;
    if (q.q) filter.name = { $regex: escapeRegex(q.q), $options: "i" };
    if (q.filter === "unread") filter.unreadCount = { $gt: 0 };
    if (q.filter === "attention") filter.needsAttention = true;
    const and: Record<string, unknown>[] = [];
    if (q.filter === "ai_on" || q.filter === "ai_off") {
      const on = await BotPolicy.find({ enabled: true, responseMode: { $nin: ["OFF", "MANUAL"] }, ...(q.accountId ? { accountId: q.accountId } : {}) })
        .select("accountId threadId threadType")
        .lean();
      const ors = on.map((p) => ({ accountId: p.accountId, kind: p.threadType === "GROUP" ? "group" : "user", threadId: p.threadId }));
      if (q.filter === "ai_on") and.push(ors.length ? { $or: ors } : { _id: null });
      else if (ors.length) and.push({ $nor: ors });
    }
    // chỉ hiện hội thoại đã có tin nhắn (nhóm đồng bộ chưa có tin vẫn xem ở trang Nhóm)
    if (!q.kind) filter.lastMessageAt = { $ne: null };
    const cur = decodeCursor(q.cursor);
    if (cur) and.push({ $or: [{ lastMessageAt: { $lt: cur.t } }, { lastMessageAt: cur.t, _id: { $lt: cur.id } }] });
    if (and.length) filter.$and = and;
    const rows = await Conversation.find(filter).sort({ lastMessageAt: -1, _id: -1 }).limit(q.limit + 1).lean<ConversationDoc[]>();
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    res.json({
      items: await toConversationDTOs(page),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.lastMessageAt ?? new Date(0), last._id) : null,
    });
  },
);

chatRouter.get("/conversations/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  const dto = await conversationDTOById(param(req));
  if (!dto) throw notFound();
  res.json(dto);
});

chatRouter.patch(
  "/conversations/:id",
  validate({
    params: idParams,
    body: z.object({
      tags: z.array(z.string().min(1).max(32)).max(30).optional(),
      needsAttention: z.boolean().optional(),
      name: z.string().max(100).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const conv = await Conversation.findByIdAndUpdate(param(req), { $set: req.body as object }, { new: true }).lean();
    if (!conv) throw notFound();
    res.json(await emitConversation(conv._id));
  },
);

chatRouter.post("/conversations/:id/read", validate({ params: idParams }), async (req: Request, res: Response) => {
  await Conversation.updateOne({ _id: param(req) }, { $set: { unreadCount: 0 } });
  await emitConversation(param(req));
  res.json({ ok: true });
});

// ---------- Messages (cursor pagination) ----------
chatRouter.get(
  "/conversations/:id/messages",
  validate({ params: idParams, query: z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }) }),
  async (req: Request, res: Response) => {
    const { cursor, limit } = req.query as unknown as { cursor?: string; limit: number };
    const filter: Record<string, unknown> = { conversationId: new Types.ObjectId(param(req)) };
    const cur = decodeCursor(cursor);
    if (cur) filter.$or = [{ timestamp: { $lt: cur.t } }, { timestamp: cur.t, _id: { $lt: cur.id } }];
    const rows = await Message.find(filter).sort({ timestamp: -1, _id: -1 }).limit(limit + 1).lean();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    res.json({
      items: page.map(toMessageDTO).reverse(),
      nextCursor: rows.length > limit && last ? encodeCursor(last.timestamp, last._id) : null,
    });
  },
);

chatRouter.post(
  "/conversations/:id/messages",
  validate({ params: idParams, body: z.object({ text: z.string().min(1).max(4000), quoteMessageId: objectId.optional() }) }),
  async (req: Request, res: Response) => {
    const b = req.body as { text: string; quoteMessageId?: string };
    const out = await sendToConversation({ conversationId: param(req), text: b.text, origin: "manual", sentBy: req.user!.username, quoteMessageId: b.quoteMessageId });
    res.status(201).json({ items: out });
  },
);

chatRouter.post("/conversations/:id/attachments", upload.array("files", 5), validate({ params: idParams }), async (req: Request, res: Response) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest("Chưa chọn tệp");
  const text = typeof req.body?.text === "string" ? (req.body.text as string).slice(0, 4000) : "";
  try {
    const out = await sendToConversation({
      conversationId: param(req),
      text,
      origin: "manual",
      sentBy: req.user!.username,
      filePaths: files.map((f) => f.path),
      fileNames: files.map((f) => Buffer.from(f.originalname, "latin1").toString("utf8")),
    });
    res.status(201).json({ items: out });
  } finally {
    await Promise.all(files.map((f) => fs.unlink(f.path).catch(() => undefined)));
  }
});

chatRouter.post(
  "/messages/:id/reaction",
  validate({ params: idParams, body: z.object({ icon: z.enum(AUTO_REACTIONS) }) }),
  async (req: Request, res: Response) => {
    const m = await Message.findById(param(req)).select("+raw").lean();
    if (!m?.raw) throw notFound("Không tìm thấy tin nhắn gốc để thả cảm xúc");
    const conv = await Conversation.findById(m.conversationId).lean();
    if (!conv) throw notFound();
    await zaloManager.get(String(conv.accountId)).react(conv.threadId, conv.kind as "user" | "group", m.raw as never, (req.body as { icon: AutoReaction }).icon);
    res.json({ ok: true });
  },
);

// ---------- AI actions ----------
/** Gợi ý theo yêu cầu của quản trị viên: chỉ tạo bản nháp, KHÔNG gửi => không cần BOT bật */
chatRouter.post("/conversations/:id/ai/suggest", validate({ params: idParams }), async (req: Request, res: Response) => {
  const conv = await Conversation.findById(param(req)).lean();
  if (!conv) throw notFound();
  const r = await generateReply(param(req), { purpose: "suggest", signal: AbortSignal.timeout(120_000) });
  const a = await createApproval({
    kind: "suggestion",
    accountId: String(conv.accountId),
    conversationId: param(req),
    draft: r.text || "(AI đề nghị chuyển nhân viên hỗ trợ)",
    reason: r.handoff ? r.handoffReason : undefined,
    sources: r.sources,
    providerId: r.providerId,
    model: r.model,
  });
  res.json({ id: String(a._id), draft: a.draft, sources: r.sources, model: r.model, latencyMs: r.latencyMs });
});

chatRouter.post("/conversations/:id/summarize", validate({ params: idParams }), async (req: Request, res: Response) => {
  const summary = await summarizeConversation(param(req));
  res.json({ summary });
});

chatRouter.get("/conversations/:id/insights", validate({ params: idParams }), async (req: Request, res: Response) => {
  const id = new Types.ObjectId(param(req));
  const conv = await Conversation.findById(id).lean();
  if (!conv) throw notFound();
  const [summary, memories, notes, approvals, stats, contact, jobs] = await Promise.all([
    ConversationSummary.findOne({ conversationId: id }).lean(),
    AiMemory.find({ conversationId: id }).sort({ updatedAt: -1 }).limit(30).lean(),
    CustomerNote.find({ conversationId: id }).sort({ createdAt: -1 }).limit(30).lean(),
    ApprovalRequest.find({ conversationId: id, status: "pending" }).sort({ createdAt: -1 }).lean(),
    Message.aggregate<{ _id: string; n: number; first: Date; last: Date }>([
      { $match: { conversationId: id } },
      { $group: { _id: "$origin", n: { $sum: 1 }, first: { $min: "$timestamp" }, last: { $max: "$timestamp" } } },
    ]),
    conv.contactId ? Contact.findById(conv.contactId).lean() : Promise.resolve(null),
    Job.find({ conversationId: id }).sort({ createdAt: -1 }).limit(5).lean(),
  ]);
  res.json({
    summary: summary?.summary ?? "",
    summaryUpdatedAt: summary?.updatedAt ?? null,
    memories: memories.map((m) => ({ id: String(m._id), kind: m.kind, content: m.content, source: m.source, expiresAt: m.expiresAt, updatedAt: m.updatedAt })),
    notes: notes.map((n) => ({ id: String(n._id), text: n.text, authorName: n.authorName, source: n.source, createdAt: n.createdAt })),
    approvals: approvals.map((a) => ({ id: String(a._id), kind: a.kind, draft: a.draft, reason: a.reason, sources: a.sources, createdAt: a.createdAt })),
    stats: Object.fromEntries(stats.map((s) => [s._id, s.n])),
    firstMessageAt: stats.reduce<Date | null>((a, s) => (!a || s.first < a ? s.first : a), null),
    contact: contact
      ? {
          id: String(contact._id),
          zaloUid: contact.zaloUid,
          displayName: contact.displayName,
          avatar: contact.avatar,
          tags: contact.tags,
          customerStatus: contact.customerStatus,
          preferences: contact.preferences,
          isFriend: contact.isFriend,
          isPrivate: !!contact.isPrivate,
        }
      : null,
    recentJobs: jobs.map((j) => ({ type: j.type, status: j.status, error: j.lastError, at: j.createdAt })),
  });
});

// ---------- Notes ----------
chatRouter.post(
  "/conversations/:id/notes",
  validate({ params: idParams, body: z.object({ text: z.string().min(1).max(2000) }) }),
  async (req: Request, res: Response) => {
    const conv = await Conversation.findById(param(req)).lean();
    if (!conv) throw notFound();
    const n = await CustomerNote.create({
      accountId: conv.accountId,
      conversationId: conv._id,
      contactId: conv.contactId,
      text: (req.body as { text: string }).text,
      authorName: req.user!.username,
    });
    res.status(201).json({ id: String(n._id) });
  },
);

chatRouter.delete(
  "/conversations/:id/notes/:noteId",
  validate({ params: z.object({ id: objectId, noteId: objectId }) }),
  async (req: Request, res: Response) => {
    await CustomerNote.deleteOne({ _id: param(req, "noteId"), conversationId: param(req) });
    res.json({ ok: true });
  },
);

// ---------- Xóa dữ liệu cá nhân theo yêu cầu ----------
chatRouter.delete("/conversations/:id/data", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  const id = new Types.ObjectId(param(req));
  const conv = await Conversation.findById(id).lean();
  if (!conv) throw notFound();
  const [m] = await Promise.all([
    Message.deleteMany({ conversationId: id }),
    AiMemory.deleteMany({ conversationId: id }),
    ConversationSummary.deleteMany({ conversationId: id }),
    CustomerNote.deleteMany({ conversationId: id }),
    ApprovalRequest.deleteMany({ conversationId: id }),
    Job.deleteMany({ conversationId: id }),
  ]);
  await Conversation.updateOne({ _id: id }, { $set: { lastMessageText: "", unreadCount: 0, messageCount: 0, tags: [], needsAttention: false } });
  await audit(req, "privacy.delete_conversation", String(id), { messages: m.deletedCount });
  res.json({ ok: true, deletedMessages: m.deletedCount });
});
