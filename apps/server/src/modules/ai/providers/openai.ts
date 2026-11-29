import { timeoutSignal } from "../../../utils/async.js";
import { BaseProvider, ProviderError, readError, readLines, type ChatRequest, type ChatResult, type ChatUsage, type ProviderConfig } from "./types.js";

interface OAChatResponse {
  model?: string;
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}
interface OAChunk {
  choices?: { delta?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * OpenAI-compatible Chat Completions. Dùng cho: OpenAI, OpenRouter, LM Studio, Custom endpoint.
 */
export class OpenAICompatibleProvider extends BaseProvider {
  constructor(cfg: ProviderConfig) {
    super({ ...cfg, baseUrl: cfg.baseUrl.replace(/\/+$/, "") });
  }

  protected authHeaders(): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.cfg.apiKey) h.authorization = `Bearer ${this.cfg.apiKey}`;
    if (this.type === "openrouter") {
      h["HTTP-Referer"] = "http://localhost:3000";
      h["X-Title"] = "QUANG ZALO AI";
    }
    return h;
  }

  private body(req: ChatRequest, model: string, stream: boolean) {
    return JSON.stringify({
      model,
      messages: req.messages,
      temperature: req.temperature,
      max_tokens: req.maxTokens,
      stream,
      ...(stream && this.type === "openai" ? { stream_options: { include_usage: true } } : {}),
    });
  }

  protected async doChat(req: ChatRequest, model: string, signal: AbortSignal): Promise<Omit<ChatResult, "latencyMs">> {
    const res = await fetch(`${this.cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(this.authHeaders()),
      body: this.body(req, model, false),
      signal,
    });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as OAChatResponse;
    const content = j.choices?.[0]?.message?.content ?? "";
    if (!content) throw new ProviderError("Provider trả về nội dung rỗng", res.status, true);
    return {
      content,
      model: j.model ?? model,
      usage: { promptTokens: j.usage?.prompt_tokens, completionTokens: j.usage?.completion_tokens },
    };
  }

  protected async *doStream(req: ChatRequest, model: string, signal: AbortSignal): AsyncGenerator<string, ChatUsage | undefined, void> {
    const res = await fetch(`${this.cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers({ ...this.authHeaders(), accept: "text/event-stream" }),
      body: this.body(req, model, true),
      signal,
    });
    if (!res.ok || !res.body) throw await readError(res);
    let usage: ChatUsage | undefined;
    for await (const line of readLines(res.body)) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") break;
      try {
        const j = JSON.parse(data) as OAChunk;
        const d = j.choices?.[0]?.delta?.content;
        if (d) yield d;
        if (j.usage) usage = { promptTokens: j.usage.prompt_tokens, completionTokens: j.usage.completion_tokens };
      } catch {
        /* dòng không phải JSON */
      }
    }
    return usage;
  }

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.cfg.baseUrl}/models`, { headers: this.headers(this.authHeaders()), signal: timeoutSignal(15000) });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as { data?: { id: string }[] };
    return (j.data ?? []).map((m) => m.id).sort();
  }
}
