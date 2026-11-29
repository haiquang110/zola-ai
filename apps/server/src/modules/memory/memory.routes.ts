import { Router, type Request, type Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { MEMORY_KINDS } from "@qza/shared";
import { AiMemory, Conversation, ConversationSummary } from "../../database/models.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { notFound } from "../../utils/errors.js";
import { escapeRegex } from "../../utils/text.js";
import { audit } from "../system/audit.js";

export const memoryRouter = Router();

memoryRouter.get(
  "/",
  validate({
    query: z.object({
      conversationId: objectId.optional(),
      accountId: objectId.optional(),
      kind: z.enum(MEMORY_KINDS).optional(),
      q: z.string().max(100).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { conversationId?: string; accountId?: string; kind?: string; q?: string; page: number; limit: number };
    const f: Record<string, unknown> = {};
    if (q.conversationId) f.conversationId = q.conversationId;
    if (q.accountId) f.accountId = q.accountId;
    if (q.kind) f.kind = q.kind;
    if (q.q) f.content = { $regex: escapeRegex(q.q), $options: "i" };
    const [rows, total] = await Promise.all([
      AiMemory.find(f).sort({ updatedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      AiMemory.countDocuments(f),
    ]);
    const convs = await Conversation.find({ _id: { $in: rows.map((r) => r.conversationId) } }).select("name threadId").lean();
    const names = new Map(convs.map((c) => [String(c._id), c.name || c.threadId]));
    res.json({
      items: rows.map((m) => ({
        id: String(m._id),
        conversationId: String(m.conversationId),
        conversationName: names.get(String(m.conversationId)) ?? "",
        kind: m.kind,
        content: m.content,
        source: m.source,
        expiresAt: m.expiresAt,
        updatedAt: m.updatedAt,
      })),
      total,
    });
  },
);

memoryRouter.post(
  "/",
  validate({
    body: z.object({
      conversationId: objectId,
      kind: z.enum(MEMORY_KINDS).default("long"),
      content: z.string().min(1).max(500),
      ttlMinutes: z.number().int().min(1).max(60 * 24 * 90).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const b = req.body as { conversationId: string; kind: string; content: string; ttlMinutes?: number };
    const conv = await Conversation.findById(b.conversationId).lean();
    if (!conv) throw notFound("Không tìm thấy cuộc trò chuyện");
    const m = await AiMemory.create({
      accountId: conv.accountId,
      conversationId: conv._id,
      contactId: conv.contactId,
      kind: b.kind,
      content: b.content,
      source: "admin",
      expiresAt: b.ttlMinutes ? new Date(Date.now() + b.ttlMinutes * 60_000) : b.kind === "short" ? new Date(Date.now() + 120 * 60_000) : null,
    });
    res.status(201).json({ id: String(m._id) });
  },
);

memoryRouter.patch(
  "/:id",
  validate({ params: idParams, body: z.object({ content: z.string().min(1).max(500).optional(), kind: z.enum(MEMORY_KINDS).optional() }) }),
  async (req: Request, res: Response) => {
    const m = await AiMemory.findByIdAndUpdate(param(req), { $set: { ...(req.body as object), source: "admin" } }, { new: true });
    if (!m) throw notFound();
    res.json({ ok: true });
  },
);

memoryRouter.delete("/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  await AiMemory.deleteOne({ _id: param(req) });
  await audit(req, "memory.delete", param(req));
  res.json({ ok: true });
});

memoryRouter.delete("/conversation/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  const id = new Types.ObjectId(param(req));
  const r = await AiMemory.deleteMany({ conversationId: id });
  await ConversationSummary.deleteOne({ conversationId: id });
  await audit(req, "memory.clear_conversation", param(req), { deleted: r.deletedCount });
  res.json({ ok: true, deleted: r.deletedCount });
});

memoryRouter.put(
  "/summary/:id",
  validate({ params: idParams, body: z.object({ summary: z.string().max(4000) }) }),
  async (req: Request, res: Response) => {
    const conv = await Conversation.findById(param(req)).lean();
    if (!conv) throw notFound();
    await ConversationSummary.updateOne(
      { conversationId: conv._id },
      { $set: { accountId: conv.accountId, summary: (req.body as { summary: string }).summary }, $setOnInsert: { messageCount: conv.messageCount ?? 0, upToMessageAt: new Date() } },
      { upsert: true },
    );
    res.json({ ok: true });
  },
);
