import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { AiMemory, ApprovalRequest, Contact, Conversation, ConversationSummary, CustomerNote, Message, ZaloAccount } from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { notFound } from "../../utils/errors.js";
import { audit } from "../system/audit.js";
import { assignAccountSeq, zaloManager } from "./zalo.manager.js";
import { emitStatus } from "../bot/botPolicy.service.js";
import { Job } from "../../database/models.js";

/** Tắt BOT tài khoản => hủy job AI đang chờ của tài khoản đó */
async function cancelAccountJobs(accountId: string) {
  await Job.updateMany({ accountId, type: "ai_reply", status: "queued" }, { $set: { status: "cancelled", finishedAt: new Date() } });
}

export const zaloRouter = Router();

zaloRouter.get("/accounts", async (_req, res) => {
  const accounts = await ZaloAccount.find().sort({ createdAt: 1 }).lean();
  res.json({ items: await Promise.all(accounts.map((a) => zaloManager.toDTO(a))) });
});

zaloRouter.post(
  "/accounts",
  adminOnly,
  validate({ body: z.object({ label: z.string().min(1).max(64) }) }),
  async (req: Request, res: Response) => {
    const acc = await ZaloAccount.create({ label: (req.body as { label: string }).label });
    await assignAccountSeq();
    await audit(req, "zalo.account.create", String(acc._id));
    const fresh = await ZaloAccount.findById(acc._id).lean();
    res.status(201).json(await zaloManager.toDTO(fresh ?? acc.toObject()));
  },
);

zaloRouter.patch(
  "/accounts/:id",
  adminOnly,
  validate({
    params: idParams,
    body: z.object({
      label: z.string().min(1).max(64).optional(),
      botEnabled: z.boolean().optional(),
      personaId: objectId.nullable().optional(),
      autoConnect: z.boolean().optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const acc = await ZaloAccount.findByIdAndUpdate(param(req), { $set: req.body as object }, { new: true }).lean();
    if (!acc) throw notFound();
    await audit(req, "zalo.account.update", String(acc._id), req.body as Record<string, unknown>);
    if ((req.body as { botEnabled?: boolean }).botEnabled === false) await cancelAccountJobs(String(acc._id));
    void emitStatus().catch(() => undefined);
    res.json(await zaloManager.toDTO(acc));
  },
);

zaloRouter.delete(
  "/accounts/:id",
  adminOnly,
  validate({ params: idParams, query: z.object({ purge: z.enum(["true", "false"]).optional() }) }),
  async (req: Request, res: Response) => {
    const id = param(req);
    const acc = await ZaloAccount.findById(id);
    if (!acc) throw notFound();
    await zaloManager.remove(id);
    if ((req.query as { purge?: string }).purge === "true") {
      await Promise.all([
        Message.deleteMany({ accountId: id }),
        Conversation.deleteMany({ accountId: id }),
        Contact.deleteMany({ accountId: id }),
        AiMemory.deleteMany({ accountId: id }),
        ConversationSummary.deleteMany({ accountId: id }),
        CustomerNote.deleteMany({ accountId: id }),
        ApprovalRequest.deleteMany({ accountId: id }),
      ]);
    }
    await acc.deleteOne();
    await audit(req, "zalo.account.delete", id, { purge: (req.query as { purge?: string }).purge === "true" });
    res.json({ ok: true });
  },
);

const sessionOf = async (id: string) => {
  if (!(await ZaloAccount.exists({ _id: id }))) throw notFound("Không tìm thấy tài khoản");
  return zaloManager.get(id);
};

zaloRouter.post("/accounts/:id/qr", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  const s = await sessionOf(param(req));
  s.startQrLogin();
  await audit(req, "zalo.qr.start", param(req));
  res.json({ state: s.state });
});

zaloRouter.get("/accounts/:id/qr", validate({ params: idParams }), async (req: Request, res: Response) => {
  const s = await sessionOf(param(req));
  res.json({ state: s.state, message: s.stateMessage, image: s.state === "WAITING_QR" ? s.lastQrImage : null, expiresAt: s.qrExpiresAt });
});

zaloRouter.post("/accounts/:id/qr/cancel", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  (await sessionOf(param(req))).cancelQr();
  res.json({ ok: true });
});

zaloRouter.post("/accounts/:id/reconnect", validate({ params: idParams }), async (req: Request, res: Response) => {
  const s = await sessionOf(param(req));
  void s.reconnectNow();
  await audit(req, "zalo.reconnect", param(req));
  res.json({ ok: true });
});

zaloRouter.post("/accounts/:id/disconnect", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  (await sessionOf(param(req))).disconnect();
  await audit(req, "zalo.disconnect", param(req));
  res.json({ ok: true });
});

zaloRouter.post("/accounts/:id/logout", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  await (await sessionOf(param(req))).logout();
  await audit(req, "zalo.logout", param(req));
  res.json({ ok: true });
});

zaloRouter.post("/accounts/:id/sync", validate({ params: idParams }), async (req: Request, res: Response) => {
  await sessionOf(param(req));
  const r = await zaloManager.syncContacts(param(req));
  res.json(r);
});
