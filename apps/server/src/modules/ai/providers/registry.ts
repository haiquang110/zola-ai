import type { ProviderType } from "@qza/shared";
import { env } from "../../../config/env.js";
import { AiProvider, AiUsageLog } from "../../../database/models.js";
import { decrypt, encrypt } from "../../../utils/crypto.js";
import { errMsg } from "../../../utils/errors.js";
import { logger } from "../../../utils/logger.js";
import { notify } from "../../../utils/eventBus.js";
import { CliProvider } from "./cli.js";
import { GeminiProvider } from "./gemini.js";
import { OpenAICompatibleProvider } from "./openai.js";
import { ProviderError, type AIProvider, type ChatRequest, type ChatResult, type ProviderConfig } from "./types.js";

export class OpenAIProvider extends OpenAICompatibleProvider {}
export class OpenRouterProvider extends OpenAICompatibleProvider {}
export class LMStudioProvider extends OpenAICompatibleProvider {}
export class CustomProvider extends OpenAICompatibleProvider {}

export const DEFAULT_BASE_URL: Record<ProviderType, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
  custom: "",
  codex_cli: "",
  copilot_cli: "",
  claude_cli: "",
};

export function createProvider(cfg: ProviderConfig): AIProvider {
  const c = { ...cfg, baseUrl: cfg.baseUrl || DEFAULT_BASE_URL[cfg.type] };
  switch (cfg.type) {
    case "gemini":
      return new GeminiProvider(c);
    case "openai":
      return new OpenAIProvider(c);
    case "openrouter":
      return new OpenRouterProvider(c);
    case "lmstudio":
      return new LMStudioProvider(c);
    case "custom":
      if (!c.baseUrl) throw new ProviderError("Custom provider cần Base URL");
      return new CustomProvider(c);
    case "codex_cli":
    case "copilot_cli":
    case "claude_cli":
      return new CliProvider(c);
  }
}

/** Cache instance (giữ trạng thái circuit breaker). Bị xóa khi cấu hình thay đổi. */
const cache = new Map<string, AIProvider>();

export function invalidateProvider(id?: string) {
  if (id) cache.delete(id);
  else cache.clear();
}

type ProviderLean = {
  _id: unknown;
  name: string;
  type: string;
  baseUrl?: string | null;
  apiKeyEnc?: string | null;
  defaultModel?: string | null;
  timeoutMs?: number | null;
  maxRetries?: number | null;
  extraHeaders?: Map<string, string> | Record<string, string> | null;
};

function toConfig(p: ProviderLean): ProviderConfig {
  let apiKey: string | undefined;
  if (p.apiKeyEnc) {
    try {
      apiKey = decrypt(p.apiKeyEnc);
    } catch {
      logger.error({ providerId: String(p._id) }, "Không giải mã được API key (ENCRYPTION_KEY đã đổi?)");
    }
  }
  const headers = p.extraHeaders instanceof Map ? Object.fromEntries(p.extraHeaders) : ((p.extraHeaders as Record<string, string>) ?? {});
  return {
    id: String(p._id),
    name: p.name,
    type: p.type as ProviderType,
    baseUrl: p.baseUrl ?? "",
    apiKey,
    defaultModel: p.defaultModel ?? "",
    timeoutMs: p.timeoutMs ?? 60000,
    maxRetries: p.maxRetries ?? 1,
    extraHeaders: headers,
  };
}

export async function getProvider(id: string): Promise<AIProvider | null> {
  const hit = cache.get(id);
  if (hit) return hit;
  const p = await AiProvider.findOne({ _id: id, enabled: true }).select("+apiKeyEnc").lean<ProviderLean>();
  if (!p) return null;
  const inst = createProvider(toConfig(p));
  cache.set(id, inst);
  return inst;
}

/** Provider Gemini đầu tiên đang bật (dùng cho phân loại ảnh – Group Guardian) */
export async function getVisionProvider(): Promise<GeminiProvider | null> {
  const p = await AiProvider.findOne({ enabled: true, type: "gemini" }).sort({ isDefault: -1, priority: 1 }).select("_id").lean();
  if (!p) return null;
  const inst = await getProvider(String(p._id));
  return inst instanceof GeminiProvider ? inst : null;
}

/** Chuỗi provider: ưu tiên provider chỉ định -> mặc định -> các provider khác theo priority (fallback) */
export async function providerChain(preferredId?: string | null): Promise<AIProvider[]> {
  const list = await AiProvider.find({ enabled: true }).sort({ isDefault: -1, priority: 1, createdAt: 1 }).select("_id").lean();
  const ids = list.map((p) => String(p._id));
  if (preferredId && ids.includes(preferredId)) ids.splice(ids.indexOf(preferredId), 1), ids.unshift(preferredId);
  const out: AIProvider[] = [];
  for (const id of ids) {
    try {
      const p = await getProvider(id);
      if (p) out.push(p);
    } catch (e) {
      logger.warn({ providerId: id, err: errMsg(e) }, "Provider cấu hình lỗi");
    }
  }
  return out;
}

/** Provider báo hết hạn mức (HTTP 429 / RESOURCE_EXHAUSTED) => báo quản trị viên, tối đa 1 lần / 10 phút / provider */
const quotaAlerted = new Map<string, number>();
function quotaAlert(name: string) {
  const last = quotaAlerted.get(name) ?? 0;
  if (Date.now() - last < 10 * 60_000) return;
  quotaAlerted.set(name, Date.now());
  notify("error", "AI hết hạn mức", `${name} báo vượt giới hạn / hết quota (HTTP 429). BOT không trả lời được cho đến khi hạn mức được khôi phục hoặc thêm provider dự phòng trong Cài đặt AI.`);
}

/** Số provider tối đa thử lần lượt cho 1 câu trả lời */
export const MAX_FALLBACK = 6;

export interface GenerateOptions extends ChatRequest {
  purpose: string;
  accountId?: string;
  conversationId?: string;
  preferredProviderId?: string | null;
  /** Model riêng cho provider ưu tiên (Persona) */
  preferredModel?: string;
  /** Có thử provider khác khi lỗi không */
  fallback?: boolean;
}

/** Gọi AI có fallback + ghi ai_usage_logs */
export async function generate(o: GenerateOptions): Promise<ChatResult & { providerId: string; providerType: string; isLocal: boolean }> {
  const chain = await providerChain(o.preferredProviderId);
  if (!chain.length) throw new ProviderError("Chưa cấu hình AI provider nào. Vào 'Cài đặt AI' để thêm Gemini API key (hoặc đặt GEMINI_API_KEY trong .env).");
  // Cùng 1 prompt (persona + memory + KB + lịch sử) cho mọi provider: AI này lỗi / hết hạn mức / trả rỗng => AI kế tiếp trả lời tiếp
  const tries = o.fallback === false ? chain.slice(0, 1) : chain.slice(0, MAX_FALLBACK);
  let lastErr: unknown;
  for (const [i, p] of tries.entries()) {
    // model của Persona chỉ áp dụng cho provider đầu chuỗi (provider của Persona hoặc mặc định)
    const model = i === 0 && o.preferredModel && (!o.preferredProviderId || p.id === o.preferredProviderId) ? o.preferredModel : undefined;
    try {
      const r = await p.chat({ ...o, model });
      if (!r.content.trim()) throw new ProviderError("AI trả về nội dung rỗng");
      void AiUsageLog.create({
        providerId: p.id,
        providerType: p.type,
        model: r.model,
        purpose: o.purpose,
        accountId: o.accountId,
        conversationId: o.conversationId,
        latencyMs: r.latencyMs,
        promptTokens: r.usage?.promptTokens,
        completionTokens: r.usage?.completionTokens,
        success: true,
      }).catch(() => undefined);
      return { ...r, providerId: p.id, providerType: p.type, isLocal: p.isLocal };
    } catch (e) {
      lastErr = e;
      void AiUsageLog.create({
        providerId: p.id,
        providerType: p.type,
        model: model ?? p.defaultModel,
        purpose: o.purpose,
        accountId: o.accountId,
        conversationId: o.conversationId,
        success: false,
        error: errMsg(e).slice(0, 500),
      }).catch(() => undefined);
      if (o.signal?.aborted) throw e;
      if (e instanceof ProviderError && e.status === 429) quotaAlert(p.name);
      logger.warn({ provider: p.name, err: errMsg(e) }, "AI provider lỗi, thử fallback");
    }
  }
  throw lastErr instanceof Error ? lastErr : new ProviderError(errMsg(lastErr));
}

/**
 * Khởi động:
 * - Xóa provider loại "ollama" còn sót trong DB (đã ngừng hỗ trợ).
 * - Nếu DB chưa có provider nào và .env có GEMINI_API_KEY: tạo provider Gemini mặc định (API key được mã hóa).
 */
export async function bootstrapProviders() {
  const legacy = await AiProvider.collection.deleteMany({ type: "ollama" });
  if (legacy.deletedCount) {
    invalidateProvider();
    logger.warn({ count: legacy.deletedCount }, "Đã xóa provider Ollama cũ (không còn hỗ trợ)");
  }
  if ((await AiProvider.estimatedDocumentCount()) > 0 || !env.GEMINI_API_KEY) return;
  await AiProvider.create({
    name: "Google Gemini",
    type: "gemini",
    baseUrl: DEFAULT_BASE_URL.gemini,
    apiKeyEnc: encrypt(env.GEMINI_API_KEY),
    defaultModel: env.GEMINI_MODEL,
    isDefault: true,
    priority: 1,
    timeoutMs: 60000,
    maxRetries: 1,
  });
  logger.info({ model: env.GEMINI_MODEL }, "Đã tạo provider Gemini mặc định từ .env");
}
