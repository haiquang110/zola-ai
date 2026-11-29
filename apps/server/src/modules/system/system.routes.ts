import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { AiUsageLog, ApprovalRequest, AuditLog, Conversation, ErrorLog, Job, Message, ZaloAccount } from "../../database/models.js";
import { mongoState } from "../../database/connection.js";
import { adminOnly } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { providerChain } from "../ai/providers/registry.js";
import { getProviderHealth, readiness, systemMetrics } from "../recovery/health.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import { jobQueue } from "../../workers/jobQueue.js";

export const systemRouter = Router();

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

systemRouter.get("/status", async (_req, res) => {
  const r = await readiness();
  const accounts = await ZaloAccount.find().select("label").lean();
  res.json({
    ...r,
    accounts: accounts.map((a) => {
      const s = zaloManager.peek(String(a._id));
      return { id: String(a._id), label: a.label, state: s?.state ?? "DISCONNECTED", message: s?.stateMessage };
    }),
    providers: getProviderHealth(),
    queue: jobQueue.stats(),
    metrics: systemMetrics(),
  });
});

/** Số liệu trang Tổng quan – lấy trực tiếp từ DB, không hardcode */
systemRouter.get("/overview", async (_req, res) => {
  const today = startOfToday();
  const dayAgo = new Date(Date.now() - 24 * 3600_000);
  const [conversations, msgToday, aiToday, pending, usage24, accounts, errors, queued] = await Promise.all([
    Conversation.countDocuments({ lastMessageAt: { $ne: null } }),
    Message.countDocuments({ timestamp: { $gte: today } }),
    Message.countDocuments({ timestamp: { $gte: today }, origin: "ai" }),
    ApprovalRequest.countDocuments({ status: "pending", kind: "approval" }),
    AiUsageLog.aggregate<{ _id: boolean; n: number; avg: number }>([
      { $match: { at: { $gte: dayAgo }, purpose: "reply" } },
      { $group: { _id: "$success", n: { $sum: 1 }, avg: { $avg: "$latencyMs" } } },
    ]),
    ZaloAccount.find().select("label").lean(),
    ErrorLog.find().sort({ at: -1 }).limit(8).lean(),
    Job.countDocuments({ status: { $in: ["queued", "running"] } }),
  ]);
  const ok = usage24.find((u) => u._id === true);
  const fail = usage24.find((u) => u._id === false);
  const totalAi = (ok?.n ?? 0) + (fail?.n ?? 0);
  const chain = await providerChain();
  const states = accounts.map((a) => zaloManager.peek(String(a._id))?.state ?? "DISCONNECTED");
  res.json({
    accounts: { total: accounts.length, online: states.filter((s) => s === "ONLINE").length },
    conversations,
    messagesToday: msgToday,
    aiMessagesToday: aiToday,
    pendingApprovals: pending,
    queuedJobs: queued,
    ai24h: {
      calls: totalAi,
      successRate: totalAi ? Math.round(((ok?.n ?? 0) / totalAi) * 1000) / 10 : null,
      avgLatencyMs: ok ? Math.round(ok.avg) : null,
    },
    activeModel: chain[0] ? { provider: chain[0].name, model: chain[0].defaultModel, isLocal: chain[0].isLocal } : null,
    mongo: mongoState(),
    providers: getProviderHealth(),
    metrics: systemMetrics(),
    recentErrors: errors.map((e) => ({ id: String(e._id), source: e.source, message: e.message, at: e.at })),
  });
});

systemRouter.get(
  "/charts",
  validate({ query: z.object({ days: z.coerce.number().int().min(1).max(30).default(7) }) }),
  async (req: Request, res: Response) => {
    const { days } = req.query as unknown as { days: number };
    const since = new Date(Date.now() - days * 24 * 3600_000);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const fmt = days <= 1 ? "%H:00" : "%Y-%m-%d";
    const [msgs, ai] = await Promise.all([
      Message.aggregate<{ _id: { d: string; dir: string }; n: number }>([
        { $match: { timestamp: { $gte: since } } },
        { $group: { _id: { d: { $dateToString: { format: fmt, date: "$timestamp", timezone: tz } }, dir: "$direction" }, n: { $sum: 1 } } },
      ]),
      AiUsageLog.aggregate<{ _id: { d: string; ok: boolean }; n: number; lat: number }>([
        { $match: { at: { $gte: since } } },
        { $group: { _id: { d: { $dateToString: { format: fmt, date: "$at", timezone: tz } }, ok: "$success" }, n: { $sum: 1 }, lat: { $avg: "$latencyMs" } } },
      ]),
    ]);
    const buckets = new Map<string, { label: string; incoming: number; outgoing: number; aiOk: number; aiFail: number; latency: number | null }>();
    const get = (d: string) => {
      let b = buckets.get(d);
      if (!b) buckets.set(d, (b = { label: d, incoming: 0, outgoing: 0, aiOk: 0, aiFail: 0, latency: null }));
      return b;
    };
    for (const m of msgs) {
      const b = get(m._id.d);
      if (m._id.dir === "in") b.incoming += m.n;
      else b.outgoing += m.n;
    }
    for (const a of ai) {
      const b = get(a._id.d);
      if (a._id.ok) {
        b.aiOk += a.n;
        b.latency = Math.round(a.lat ?? 0);
      } else b.aiFail += a.n;
    }
    res.json({ items: [...buckets.values()].sort((a, b) => a.label.localeCompare(b.label)) });
  },
);

systemRouter.get(
  "/audit-logs",
  adminOnly,
  validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50), action: z.string().max(64).optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { page: number; limit: number; action?: string };
    const f = q.action ? { action: { $regex: `^${q.action.replace(/[^a-z_.]/gi, "")}` } } : {};
    const [items, total] = await Promise.all([AuditLog.find(f).sort({ at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), AuditLog.countDocuments(f)]);
    res.json({ items: items.map((i) => ({ ...i, id: String(i._id), _id: undefined })), total });
  },
);

systemRouter.get(
  "/error-logs",
  validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50) }) }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { page: number; limit: number };
    const [items, total] = await Promise.all([ErrorLog.find().sort({ at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select("-stack").lean(), ErrorLog.countDocuments()]);
    res.json({ items: items.map((i) => ({ ...i, id: String(i._id), _id: undefined })), total });
  },
);

systemRouter.get("/jobs", async (_req, res) => {
  const items = await Job.find().sort({ createdAt: -1 }).limit(50).lean();
  res.json({ items: items.map((j) => ({ id: String(j._id), type: j.type, status: j.status, attempts: j.attempts, error: j.lastError, conversationId: String(j.conversationId), createdAt: j.createdAt })) });
});
