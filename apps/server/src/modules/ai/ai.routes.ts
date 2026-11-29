import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { PROVIDER_TYPES, type ProviderType } from "@qza/shared";
import { AiPersona, AiProvider, AiUsageLog } from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { idParams, objectId, param, validate } from "../../middleware/validate.js";
import { encrypt, decrypt, maskSecret } from "../../utils/crypto.js";
import { badRequest, errMsg, notFound } from "../../utils/errors.js";
import { jobQueue } from "../../workers/jobQueue.js";
import { audit } from "../system/audit.js";
import { getSettings, settingsSchema, updateSettings } from "../system/settings.service.js";
import { HANDOFF_TOKEN, testPersonaPrompt, type PersonaLike } from "./ai.engine.js";
import { pendingDebounces } from "./ai.orchestrator.js";
import { isCliType } from "./providers/cli.js";
import { createProvider, DEFAULT_BASE_URL, getProvider, invalidateProvider, providerChain } from "./providers/registry.js";

export const aiRouter = Router();

// ================= Providers =================
const providerBody = z.object({
  name: z.string().min(1).max(64),
  type: z.enum(PROVIDER_TYPES),
  baseUrl: z.string().url().or(z.literal("")).default(""),
  apiKey: z.string().max(500).optional(),
  defaultModel: z.string().max(128).default(""),
  enabled: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  priority: z.number().int().min(0).max(1000).default(100),
  timeoutMs: z.number().int().min(3000).max(600_000).default(60000),
  maxRetries: z.number().int().min(0).max(3).default(1),
});

type ProviderRow = {
  _id: unknown;
  name: string;
  type: string;
  baseUrl?: string | null;
  apiKeyEnc?: string | null;
  defaultModel?: string | null;
  enabled: boolean;
  isDefault: boolean;
  priority: number;
  timeoutMs: number;
  maxRetries: number;
};

async function providerDTO(p: ProviderRow) {
  let masked = "";
  if (p.apiKeyEnc) {
    try {
      masked = maskSecret(decrypt(p.apiKeyEnc));
    } catch {
      masked = "(không giải mã được)";
    }
  }
  const inst = await getProvider(String(p._id)).catch(() => null);
  return {
    id: String(p._id),
    name: p.name,
    type: p.type,
    baseUrl: p.baseUrl || DEFAULT_BASE_URL[p.type as ProviderType],
    hasApiKey: !!p.apiKeyEnc,
    apiKeyMasked: masked,
    defaultModel: p.defaultModel,
    enabled: p.enabled,
    isDefault: p.isDefault,
    priority: p.priority,
    timeoutMs: p.timeoutMs,
    maxRetries: p.maxRetries,
    isLocal: inst?.isLocal ?? false,
    circuit: inst?.circuitState ?? "closed",
  };
}

aiRouter.get("/providers", async (_req, res) => {
  const list = await AiProvider.find().select("+apiKeyEnc").sort({ isDefault: -1, priority: 1 }).lean<ProviderRow[]>();
  res.json({ items: await Promise.all(list.map(providerDTO)) });
});

aiRouter.post("/providers", adminOnly, validate({ body: providerBody }), async (req: Request, res: Response) => {
  const { apiKey, ...b } = req.body as z.infer<typeof providerBody>;
  if (b.type === "gemini" && !apiKey) throw badRequest("Gemini cần API key");
  if (b.type === "custom" && !b.baseUrl) throw badRequest("Custom provider cần Base URL");
  if (b.isDefault) await AiProvider.updateMany({}, { $set: { isDefault: false } });
  const p = await AiProvider.create({ ...b, apiKeyEnc: apiKey ? encrypt(apiKey) : undefined });
  invalidateProvider();
  await audit(req, "ai.provider.create", String(p._id), { type: b.type, name: b.name });
  res.status(201).json({ id: String(p._id) });
});

aiRouter.patch("/providers/:id", adminOnly, validate({ params: idParams, body: providerBody.partial().extend({ clearApiKey: z.boolean().optional() }) }), async (req: Request, res: Response) => {
  const { apiKey, clearApiKey, ...b } = req.body as Partial<z.infer<typeof providerBody>> & { clearApiKey?: boolean };
  const set: Record<string, unknown> = { ...b };
  const unset: Record<string, 1> = {};
  if (apiKey) set.apiKeyEnc = encrypt(apiKey);
  if (clearApiKey) unset.apiKeyEnc = 1;
  if (b.isDefault) await AiProvider.updateMany({ _id: { $ne: param(req) } }, { $set: { isDefault: false } });
  const p = await AiProvider.findByIdAndUpdate(param(req), { $set: set, ...(clearApiKey ? { $unset: unset } : {}) }, { new: true });
  if (!p) throw notFound();
  invalidateProvider();
  await audit(req, "ai.provider.update", param(req), { ...b, apiKeyChanged: !!apiKey || !!clearApiKey });
  res.json({ ok: true });
});

aiRouter.delete("/providers/:id", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  await AiProvider.deleteOne({ _id: param(req) });
  await AiPersona.updateMany({ providerId: param(req) }, { $set: { providerId: null } });
  invalidateProvider();
  await audit(req, "ai.provider.delete", param(req));
  res.json({ ok: true });
});

aiRouter.post("/providers/:id/test", validate({ params: idParams }), async (req: Request, res: Response) => {
  invalidateProvider(param(req));
  const p = await getProvider(param(req));
  if (!p) throw notFound("Provider không tồn tại hoặc đang tắt");
  const conn = await p.testConnection();
  let chat: { ok: boolean; message: string; latencyMs?: number; model?: string } | null = null;
  if (conn.ok && (p.defaultModel || isCliType(p.type))) {
    try {
      const r = await p.chat({ messages: [{ role: "user", content: "Trả lời đúng một từ: OK" }], maxTokens: 20, temperature: 0 });
      chat = { ok: true, message: r.content.slice(0, 100), latencyMs: r.latencyMs, model: r.model };
    } catch (e) {
      chat = { ok: false, message: errMsg(e) };
    }
  }
  res.json({ connection: conn, chat });
});

/** Kiểm tra cấu hình trước khi lưu */
aiRouter.post("/providers/test-config", adminOnly, validate({ body: providerBody }), async (req: Request, res: Response) => {
  const b = req.body as z.infer<typeof providerBody>;
  try {
    const p = createProvider({ id: "test", name: b.name, type: b.type, baseUrl: b.baseUrl, apiKey: b.apiKey, defaultModel: b.defaultModel, timeoutMs: b.timeoutMs, maxRetries: 0, extraHeaders: {} });
    res.json({ connection: await p.testConnection() });
  } catch (e) {
    res.json({ connection: { ok: false, latencyMs: 0, message: errMsg(e) } });
  }
});

aiRouter.get("/providers/:id/models", validate({ params: idParams }), async (req: Request, res: Response) => {
  const p = await getProvider(param(req));
  if (!p) throw notFound();
  try {
    res.json({ items: await p.listModels() });
  } catch (e) {
    res.json({ items: [], error: errMsg(e) });
  }
});

// ================= Personas =================
const personaBody = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(500).default(""),
  systemPrompt: z.string().max(8000).default(""),
  style: z.string().max(200).default("thân thiện, lịch sự"),
  addressing: z.string().max(200).default("xưng 'em', gọi khách là 'anh/chị'"),
  language: z.string().max(10).default("vi"),
  responseLength: z.enum(["short", "medium", "long"]).default("short"),
  temperature: z.number().min(0).max(2).default(0.5),
  providerId: objectId.nullable().default(null),
  model: z.string().max(128).default(""),
  knowledgeDocumentIds: z.array(objectId).max(200).default([]),
  knowledgeCategories: z.array(z.string().max(64)).max(50).default([]),
  allowedRules: z.array(z.string().max(300)).max(30).default([]),
  forbiddenRules: z.array(z.string().max(300)).max(30).default([]),
  handoffConditions: z.array(z.string().max(300)).max(30).default([]),
  handoffKeywords: z.array(z.string().max(64)).max(50).default([]),
  isDefault: z.boolean().default(false),
});

aiRouter.get("/personas", async (_req, res) => {
  const list = await AiPersona.find().sort({ isDefault: -1, createdAt: 1 }).lean();
  res.json({ items: list.map((p) => ({ ...p, id: String(p._id), _id: undefined })) });
});

aiRouter.post("/personas", adminOnly, validate({ body: personaBody }), async (req: Request, res: Response) => {
  const b = req.body as z.infer<typeof personaBody>;
  if (b.isDefault) await AiPersona.updateMany({}, { $set: { isDefault: false } });
  const p = await AiPersona.create(b);
  await audit(req, "ai.persona.create", String(p._id), { name: b.name });
  res.status(201).json({ id: String(p._id) });
});

aiRouter.patch("/personas/:id", adminOnly, validate({ params: idParams, body: personaBody.partial() }), async (req: Request, res: Response) => {
  const b = req.body as Partial<z.infer<typeof personaBody>>;
  if (b.isDefault) await AiPersona.updateMany({ _id: { $ne: param(req) } }, { $set: { isDefault: false } });
  const p = await AiPersona.findByIdAndUpdate(param(req), { $set: b }, { new: true });
  if (!p) throw notFound();
  await audit(req, "ai.persona.update", param(req));
  res.json({ ok: true });
});

aiRouter.delete("/personas/:id", adminOnly, validate({ params: idParams }), async (req: Request, res: Response) => {
  await AiPersona.deleteOne({ _id: param(req) });
  await audit(req, "ai.persona.delete", param(req));
  res.json({ ok: true });
});

/** Test Persona với streaming (Server-Sent Events). Body có thể là persona chưa lưu. */
aiRouter.post(
  "/personas/test",
  validate({ body: z.object({ persona: personaBody, text: z.string().min(1).max(2000) }) }),
  async (req: Request, res: Response) => {
    const { persona, text } = req.body as { persona: z.infer<typeof personaBody> & { id?: string }; text: string };
    const settings = await getSettings();
    const p = { ...persona, _id: null } as unknown as PersonaLike;
    const { messages, sources } = await testPersonaPrompt(p, text, settings);
    const chain = await providerChain(persona.providerId);
    const provider = chain[0];
    if (!provider) throw badRequest("Chưa cấu hình AI provider");

    res.setHeader("content-type", "text/event-stream; charset=utf-8");
    res.setHeader("cache-control", "no-cache");
    res.setHeader("x-accel-buffering", "no");
    res.flushHeaders();
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const ac = new AbortController();
    res.on("close", () => ac.abort());
    send("meta", { provider: provider.name, sources: sources.map((s) => s.title) });
    try {
      const gen = provider.chatStream({
        messages,
        temperature: persona.temperature,
        maxTokens: Math.ceil(settings.maxReplyChars / 2.5),
        model: persona.model || undefined,
        signal: ac.signal,
      });
      for (;;) {
        const r = await gen.next();
        if (r.done) {
          send("done", { latencyMs: r.value.latencyMs, model: r.value.model, usage: r.value.usage, handoff: r.value.content.includes(HANDOFF_TOKEN) });
          break;
        }
        send("token", r.value);
      }
    } catch (e) {
      send("error", { message: errMsg(e) });
    }
    res.end();
  },
);

// ================= Settings =================
aiRouter.get("/settings", async (_req, res) => res.json(await getSettings()));
aiRouter.put("/settings", adminOnly, validate({ body: settingsSchema.partial() }), async (req: Request, res: Response) => {
  const s = await updateSettings(req.body as object);
  await audit(req, "settings.update", "system", req.body as Record<string, unknown>);
  res.json(s);
});

// ================= Status & usage =================
aiRouter.get("/status", async (_req, res) => {
  const chain = await providerChain();
  const since = new Date(Date.now() - 24 * 3600_000);
  const usage = await AiUsageLog.aggregate<{ _id: { p: string; ok: boolean }; n: number; avg: number; tokens: number }>([
    { $match: { at: { $gte: since } } },
    { $group: { _id: { p: "$providerId", ok: "$success" }, n: { $sum: 1 }, avg: { $avg: "$latencyMs" }, tokens: { $sum: { $add: [{ $ifNull: ["$promptTokens", 0] }, { $ifNull: ["$completionTokens", 0] }] } } } },
  ]);
  res.json({
    providers: chain.map((p) => ({ id: p.id, name: p.name, type: p.type, model: p.defaultModel, isLocal: p.isLocal, circuit: p.circuitState })),
    queue: { ...jobQueue.stats(), debouncing: pendingDebounces() },
    usage24h: usage.map((u) => ({ providerId: u._id.p, success: u._id.ok, count: u.n, avgLatencyMs: Math.round(u.avg ?? 0), tokens: u.tokens })),
  });
});

aiRouter.get(
  "/usage",
  validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }) }),
  async (req: Request, res: Response) => {
    const { limit } = req.query as unknown as { limit: number };
    const rows = await AiUsageLog.find().sort({ at: -1 }).limit(limit).lean();
    res.json({ items: rows.map((r) => ({ ...r, id: String(r._id), _id: undefined })) });
  },
);

