import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { ApprovalRequest, Conversation, type ApprovalDoc } from "../../database/models.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { audit } from "../system/audit.js";
import { approve, reject, toApprovalDTO } from "./approvals.service.js";

export const approvalsRouter = Router();

approvalsRouter.get(
  "/",
  validate({
    query: z.object({
      status: z.enum(["pending", "approved", "rejected", "sent", "failed", "expired", "all"]).default("pending"),
      kind: z.enum(["approval", "suggestion"]).optional(),
      conversationId: objectId.optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { status: string; kind?: string; conversationId?: string; limit: number };
    const f: Record<string, unknown> = {};
    if (q.status !== "all") f.status = q.status;
    if (q.kind) f.kind = q.kind;
    if (q.conversationId) f.conversationId = q.conversationId;
    const rows = await ApprovalRequest.find(f).sort({ createdAt: -1 }).limit(q.limit).lean<ApprovalDoc[]>();
    const convs = await Conversation.find({ _id: { $in: rows.map((r) => r.conversationId) } }).select("name threadId").lean();
    const names = new Map(convs.map((c) => [String(c._id), c.name || c.threadId]));
    const pendingCount = await ApprovalRequest.countDocuments({ status: "pending", kind: "approval" });
    res.json({ items: rows.map((r) => toApprovalDTO(r, names.get(String(r.conversationId)))), pendingCount });
  },
);

approvalsRouter.post(
  "/:id/approve",
  validate({ params: idParams, body: z.object({ text: z.string().min(1).max(4000).optional() }) }),
  async (req: Request, res: Response) => {
    const r = await approve(param(req), req.user!, (req.body as { text?: string }).text);
    await audit(req, "approval.approve", param(req), { edited: !!(req.body as { text?: string }).text });
    res.json({ ok: true, status: r?.status });
  },
);

approvalsRouter.post("/:id/reject", validate({ params: idParams }), async (req: Request, res: Response) => {
  await reject(param(req), req.user!);
  await audit(req, "approval.reject", param(req));
  res.json({ ok: true });
});
