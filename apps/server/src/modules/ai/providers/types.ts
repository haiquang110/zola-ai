import type { ProviderType } from "@qza/shared";
import { CircuitBreaker, sleep, timeoutSignal } from "../../../utils/async.js";
import { errMsg, isNetworkError } from "../../../utils/errors.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export interface ChatResult {
  content: string;
  model: string;
  latencyMs: number;
  usage?: ChatUsage;
}

export interface TestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  models?: string[];
}

export interface ProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiKey?: string;
  defaultModel: string;
  timeoutMs: number;
  maxRetries: number;
  extraHeaders: Record<string, string>;
}

/** Interface thống nhất – đổi provider không ảnh hưởng module khác */
export interface AIProvider {
  readonly id: string;
  readonly type: ProviderType;
  readonly name: string;
  readonly isLocal: boolean;
  readonly defaultModel: string;
  readonly circuitState: string;
  testConnection(): Promise<TestResult>;
  listModels(): Promise<string[]>;
  chat(req: ChatRequest): Promise<ChatResult>;
  chatStream(req: ChatRequest): AsyncGenerator<string, ChatResult, void>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryable = false,
  ) {
    super(message);
  }
}

export function isLocalUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === "localhost" || h === "::1" || h === "[::1]" || h.startsWith("127.");
  } catch {
    return false;
  }
}

export async function readError(res: Response): Promise<ProviderError> {
  let detail = "";
  try {
    detail = (await res.text()).slice(0, 400);
  } catch {
    /* ignore */
  }
  const retryable = res.status === 429 || res.status >= 500;
  const hint =
    res.status === 401 || res.status === 403
      ? "API key không hợp lệ hoặc không có quyền"
      : res.status === 404
        ? "Không tìm thấy endpoint hoặc model"
        : res.status === 429
          ? "Vượt giới hạn tốc độ/hạn mức của provider"
          : `HTTP ${res.status}`;
  return new ProviderError(`${hint}${detail ? `: ${detail}` : ""}`, res.status, retryable);
}

/** Đọc từng dòng từ body stream */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, "");
        buf = buf.slice(idx + 1);
        yield line;
      }
    }
    if (buf.trim()) yield buf;
  } finally {
    reader.releaseLock();
  }
}

/** Lớp nền: timeout, abort, retry giới hạn, circuit breaker, đo độ trễ */
export abstract class BaseProvider implements AIProvider {
  readonly id: string;
  readonly type: ProviderType;
  readonly name: string;
  readonly defaultModel: string;
  protected breaker = new CircuitBreaker(5, 60_000);

  constructor(protected cfg: ProviderConfig) {
    this.id = cfg.id;
    this.type = cfg.type;
    this.name = cfg.name;
    this.defaultModel = cfg.defaultModel;
  }

  get isLocal() {
    return isLocalUrl(this.cfg.baseUrl);
  }
  get circuitState() {
    return this.breaker.state;
  }

  protected abstract doChat(req: ChatRequest, model: string, signal: AbortSignal): Promise<Omit<ChatResult, "latencyMs">>;
  protected abstract doStream(req: ChatRequest, model: string, signal: AbortSignal): AsyncGenerator<string, ChatUsage | undefined, void>;
  abstract listModels(): Promise<string[]>;

  protected model(req: ChatRequest): string {
    const m = req.model || this.cfg.defaultModel;
    if (!m) throw new ProviderError("Chưa cấu hình model cho provider");
    return m;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    if (this.breaker.isOpen) throw new ProviderError(`Provider "${this.name}" tạm ngắt (circuit breaker) do lỗi liên tiếp`, 503, false);
    const model = this.model(req);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= this.cfg.maxRetries; attempt++) {
      const started = Date.now();
      try {
        const signal = timeoutSignal(this.cfg.timeoutMs, req.signal);
        const r = await this.doChat(req, model, signal);
        this.breaker.success();
        return { ...r, latencyMs: Date.now() - started };
      } catch (e) {
        lastErr = e;
        if (req.signal?.aborted) throw new ProviderError("Đã hủy yêu cầu AI", undefined, false);
        const retryable = (e instanceof ProviderError && e.retryable) || isNetworkError(e) || (e as Error)?.name === "TimeoutError";
        if (!retryable || attempt >= this.cfg.maxRetries) break;
        await sleep(1000 * 2 ** attempt, req.signal);
      }
    }
    this.breaker.failure();
    const msg = (lastErr as Error)?.name === "TimeoutError" ? `Quá thời gian chờ (${this.cfg.timeoutMs}ms)` : errMsg(lastErr);
    throw lastErr instanceof ProviderError ? lastErr : new ProviderError(msg);
  }

  async *chatStream(req: ChatRequest): AsyncGenerator<string, ChatResult, void> {
    if (this.breaker.isOpen) throw new ProviderError(`Provider "${this.name}" tạm ngắt (circuit breaker)`, 503);
    const model = this.model(req);
    const started = Date.now();
    const signal = timeoutSignal(this.cfg.timeoutMs, req.signal);
    let content = "";
    try {
      const gen = this.doStream(req, model, signal);
      let usage: ChatUsage | undefined;
      for (;;) {
        const r = await gen.next();
        if (r.done) {
          usage = r.value;
          break;
        }
        content += r.value;
        yield r.value;
      }
      this.breaker.success();
      return { content, model, latencyMs: Date.now() - started, usage };
    } catch (e) {
      if (!req.signal?.aborted) this.breaker.failure();
      throw e instanceof ProviderError ? e : new ProviderError(errMsg(e));
    }
  }

  async testConnection(): Promise<TestResult> {
    const started = Date.now();
    try {
      const models = await this.listModels();
      return { ok: true, latencyMs: Date.now() - started, message: `Kết nối thành công (${models.length} model)`, models };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - started, message: errMsg(e) };
    }
  }

  protected headers(extra: Record<string, string> = {}): Record<string, string> {
    return { "content-type": "application/json", ...this.cfg.extraHeaders, ...extra };
  }
}
