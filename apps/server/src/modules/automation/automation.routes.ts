import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { AUTO_REACTIONS, AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS } from "@qza/shared";
import { AutomationRule } from "../../database/models.js";
import { idParams, param, validate } from "../../middleware/validate.js";
import { notFound } from "../../utils/errors.js";
import { audit } from "../system/audit.js";
import { invalidateRules } from "./automation.engine.js";

const str = (max = 64) => z.array(z.string().max(max)).max(100).default([]);
const ruleBody = z.object({
  name: z.string().min(1).max(100),
  enabled: z.boolean().default(true),
  priority: z.number().int().min(0).max(10000).default(100),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  conditions: z
    .object({
      accountIds: str(),
      conversationIds: str(),
      contactIds: str(),
      contactTags: str(),
      keywords: str(),
      messageKinds: str(),
      aiModes: str(),
      threadKinds: str(),
      customerStatuses: str(),
      timeRange: z
        .object({ start: z.string().regex(/^\d{2}:\d{2}$/).optional(), end: z.string().regex(/^\d{2}:\d{2}$/).optional(), days: z.array(z.number().int().min(0).max(6)).default([]) })
        .optional(),
    })
    .default({}),
  actions: z
    .array(
      z.object({
        type: z.enum(AUTOMATION_ACTIONS),
        text: z.string().max(2000).optional(),
        tag: z.string().max(32).optional(),
        mode: z.enum(["OFF", "AUTO", "MENTION", "KEYWORD", "APPROVAL", "SUGGEST", "MANUAL"]).optional(),
        minutes: z.number().int().min(1).max(60 * 24 * 30).optional(),
        icon: z.enum(AUTO_REACTIONS).optional(),
      }),
    )
    .min(1)
    .max(10),
  stopProcessing: z.boolean().default(false),
  cooldownMinutes: z.number().int().min(0).max(60 * 24 * 30).default(60),
});

export const automationRouter = Router();

automationRouter.get("/rules", async (_req, res) => {
  const rules = await AutomationRule.find().sort({ priority: 1, createdAt: 1 }).lean();
  res.json({ items: rules.map((r) => ({ ...r, id: String(r._id), _id: undefined, lastFiredAt: undefined })) });
});

automationRouter.post("/rules", validate({ body: ruleBody }), async (req: Request, res: Response) => {
  const r = await AutomationRule.create(req.body);
  invalidateRules();
  await audit(req, "automation.create", String(r._id), { name: r.name });
  res.status(201).json({ id: String(r._id) });
});

automationRouter.patch("/rules/:id", validate({ params: idParams, body: ruleBody.partial() }), async (req: Request, res: Response) => {
  const r = await AutomationRule.findByIdAndUpdate(param(req), { $set: req.body as object }, { new: true });
  if (!r) throw notFound();
  invalidateRules();
  await audit(req, "automation.update", param(req));
  res.json({ ok: true });
});

automationRouter.delete("/rules/:id", validate({ params: idParams }), async (req: Request, res: Response) => {
  await AutomationRule.deleteOne({ _id: param(req) });
  invalidateRules();
  await audit(req, "automation.delete", param(req));
  res.json({ ok: true });
});
