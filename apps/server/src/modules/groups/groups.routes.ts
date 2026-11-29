import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { Conversation, type ConversationDoc } from "../../database/models.js";
import { objectId, validate } from "../../middleware/validate.js";
import { escapeRegex } from "../../utils/text.js";
import { toConversationDTOs } from "../chat/chat.service.js";

/** Nhóm chat = conversation kind "group"; cấu hình BOT nhóm qua /api/bot/policies/GROUP/:threadId */
export const groupsRouter = Router();

groupsRouter.get(
  "/",
  validate({
    query: z.object({
      accountId: objectId.optional(),
      q: z.string().max(100).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { accountId?: string; q?: string; page: number; limit: number };
    const f: Record<string, unknown> = { kind: "group" };
    if (q.accountId) f.accountId = q.accountId;
    if (q.q) f.name = { $regex: escapeRegex(q.q), $options: "i" };
    const [rows, total] = await Promise.all([
      Conversation.find(f).sort({ lastMessageAt: -1, name: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<ConversationDoc[]>(),
      Conversation.countDocuments(f),
    ]);
    res.json({ items: await toConversationDTOs(rows), total, page: q.page });
  },
);
