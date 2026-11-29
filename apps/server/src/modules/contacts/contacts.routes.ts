import { Router, type Request, type Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { AiMemory, ApprovalRequest, Contact, Conversation, ConversationSummary, CustomerNote, Message } from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { notFound } from "../../utils/errors.js";
import { escapeRegex } from "../../utils/text.js";
import { audit } from "../system/audit.js";

export const contactsRouter = Router();

const toDTO = (c: Record<string, unknown> & { _id: unknown }) => ({
  id: String(c._id),
  accountId: String(c.accountId),
  zaloUid: c.zaloUid,
  displayName: c.displayName,
  avatar: c.avatar,
  isFriend: c.isFriend,
  tags: c.tags,
  isPrivate: !!c.isPrivate,
  customerStatus: c.customerStatus,
  preferences: c.preferences,
  lastInteractionAt: c.lastInteractionAt,
  stats: c.stats,
});

contactsRouter.get(
  "/",
  validate({
    query: z.object({
      accountId: objectId.optional(),
      q: z.string().max(100).optional(),
      tag: z.string().max(32).optional(),
      status: z.string().max(20).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(30),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { accountId?: string; q?: string; tag?: string; status?: string; page: number; limit: number };
    const f: Record<string, unknown> = {};
    if (q.accountId) f.accountId = q.accountId;
    if (q.q) f.displayName = { $regex: escapeRegex(q.q), $options: "i" };
    if (q.tag) f.tags = q.tag;
    if (q.status) f.customerStatus = q.status;
    const [items, total] = await Promise.all([
      Contact.find(f).sort({ lastInteractionAt: -1, displayName: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Contact.countDocuments(f),
    ]);
    const convs = await Conversation.find({ contactId: { $in: items.map((i) => i._id) } }).select("_id contactId").lean();
    const convMap = new Map(convs.map((c) => [String(c.contactId), String(c._id)]));
    res.json({ items: items.map((c) => ({ ...toDTO(c), conversationId: convMap.get(String(c._id)) ?? null })), total, page: q.page });
  },
);

contactsRouter.get("/tags", async (_req, res) => {
  const tags = await Contact.distinct("tags");
  res.json({ items: tags.sort() });
});

contactsRouter.patch(
  "/:id",
  validate({
    params: idParams,
    body: z.object({
      tags: z.array(z.string().min(1).max(32)).max(30).optional(),
      isPrivate: z.boolean().optional(),
      customerStatus: z.enum(["new", "lead", "customer", "vip", "inactive", "blocked"]).optional(),
      preferences: z.array(z.string().max(200)).max(30).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const c = await Contact.findByIdAndUpdate(param(req), { $set: req.body as object }, { new: true }).lean();
    if (!c) throw notFound();
    if ((req.body as { isPrivate?: boolean }).isPrivate !== undefined) await audit(req, "contact.private", param(req), req.body as Record<string, unknown>);
    res.json(toDTO(c));
  },
);

/** Xóa toàn bộ dữ liệu cá nhân của một liên hệ */
contactsRouter.delete("/:id/data", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  const c = await Contact.findById(param(req)).lean();
  if (!c) throw notFound();
  const convs = await Conversation.find({ contactId: c._id }).select("_id").lean();
  const ids = convs.map((x) => x._id as Types.ObjectId);
  await Promise.all([
    Message.deleteMany({ conversationId: { $in: ids } }),
    AiMemory.deleteMany({ conversationId: { $in: ids } }),
    ConversationSummary.deleteMany({ conversationId: { $in: ids } }),
    CustomerNote.deleteMany({ conversationId: { $in: ids } }),
    ApprovalRequest.deleteMany({ conversationId: { $in: ids } }),
    Conversation.deleteMany({ _id: { $in: ids } }),
    Contact.deleteOne({ _id: c._id }),
  ]);
  await audit(req, "privacy.delete_contact", String(c._id), { conversations: ids.length });
  res.json({ ok: true });
});
