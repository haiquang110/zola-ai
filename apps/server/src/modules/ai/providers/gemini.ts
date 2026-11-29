import { timeoutSignal } from "../../../utils/async.js";
import { BaseProvider, ProviderError, readError, readLines, type ChatMessage, type ChatRequest, type ChatResult, type ChatUsage, type ProviderConfig } from "./types.js";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  promptFeedback?: { blockReason?: string };
  modelVersion?: string;
}

/** Google Gemini API (generativelanguage.googleapis.com). Yêu cầu API key hợp lệ. */
export class GeminiProvider extends BaseProvider {
  constructor(cfg: ProviderConfig) {
    super({ ...cfg, baseUrl: (cfg.baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "") });
    if (!cfg.apiKey) throw new ProviderError("Gemini cần API key");
  }

  /** Tạo ảnh (model *-image). Trả về ảnh đầu tiên + chú thích (nếu có). */
  async generateImage(prompt: string, model: string, signal?: AbortSignal): Promise<{ data: Buffer; mimeType: string; text: string }> {
    const res = await fetch(`${this.cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: this.headers(this.authHeaders()),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }),
      signal: timeoutSignal(Math.max(this.cfg.timeoutMs, 120_000), signal),
    });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[] }; finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
    if (j.promptFeedback?.blockReason) throw new ProviderError(`Gemini từ chối tạo ảnh: ${j.promptFeedback.blockReason}`);
    const parts = j.candidates?.[0]?.content?.parts ?? [];
    const img = parts.find((p) => p.inlineData?.data);
    if (!img?.inlineData?.data) throw new ProviderError(`Model không trả về ảnh${j.candidates?.[0]?.finishReason ? ` (${j.candidates[0].finishReason})` : ""}`);
    return { data: Buffer.from(img.inlineData.data, "base64"), mimeType: img.inlineData.mimeType ?? "image/png", text: parts.map((p) => p.text ?? "").join("").trim() };
  }

  private authHeaders() {
    return { "x-goog-api-key": this.cfg.apiKey ?? "" };
  }

  /** Gemini yêu cầu xen kẽ user/model, system tách riêng */
  private toGemini(messages: ChatMessage[]) {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const contents: { role: "user" | "model"; parts: { text: string }[] }[] = [];
    for (const m of messages) {
      if (m.role === "system") continue;
      const role = m.role === "assistant" ? "model" : "user";
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts.push({ text: m.content });
      else contents.push({ role, parts: [{ text: m.content }] });
    }
    if (contents[0]?.role === "model") contents.unshift({ role: "user", parts: [{ text: "(bắt đầu hội thoại)" }] });
    return { system, contents };
  }

  private body(req: ChatRequest) {
    const { system, contents } = this.toGemini(req.messages);
    return JSON.stringify({
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents,
      generationConfig: { temperature: req.temperature, maxOutputTokens: req.maxTokens },
    });
  }

  private extract(j: GeminiResponse): string {
    if (j.promptFeedback?.blockReason) throw new ProviderError(`Gemini chặn nội dung: ${j.promptFeedback.blockReason}`);
    return (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  }

  protected async doChat(req: ChatRequest, model: string, signal: AbortSignal): Promise<Omit<ChatResult, "latencyMs">> {
    const res = await fetch(`${this.cfg.baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: this.headers(this.authHeaders()),
      body: this.body(req),
      signal,
    });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as GeminiResponse;
    const content = this.extract(j);
    if (!content) throw new ProviderError("Gemini trả về nội dung rỗng", undefined, true);
    return {
      content,
      model: j.modelVersion ?? model,
      usage: { promptTokens: j.usageMetadata?.promptTokenCount, completionTokens: j.usageMetadata?.candidatesTokenCount },
    };
  }

  protected async *doStream(req: ChatRequest, model: string, signal: AbortSignal): AsyncGenerator<string, ChatUsage | undefined, void> {
    const res = await fetch(`${this.cfg.baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: this.headers(this.authHeaders()),
      body: this.body(req),
      signal,
    });
    if (!res.ok || !res.body) throw await readError(res);
    let usage: ChatUsage | undefined;
    for await (const line of readLines(res.body)) {
      if (!line.startsWith("data:")) continue;
      try {
        const j = JSON.parse(line.slice(5).trim()) as GeminiResponse;
        const t = this.extract(j);
        if (t) yield t;
        if (j.usageMetadata) usage = { promptTokens: j.usageMetadata.promptTokenCount, completionTokens: j.usageMetadata.candidatesTokenCount };
      } catch (e) {
        if (e instanceof ProviderError) throw e;
      }
    }
    return usage;
  }

  /**
   * Phân loại ảnh (Gemini Vision) – dùng cho Group Guardian "ảnh nhạy cảm".
   * Trả về JSON do model sinh ra (đã parse), hoặc ném lỗi.
   */
  async classifyImage(imageBase64: string, mimeType: string, prompt: string, model?: string): Promise<Record<string, unknown>> {
    const m = model || this.cfg.defaultModel || "gemini-3.5-flash-lite";
    const res = await fetch(`${this.cfg.baseUrl}/models/${encodeURIComponent(m)}:generateContent`, {
      method: "POST",
      headers: this.headers(this.authHeaders()),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: imageBase64 } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 200, responseMimeType: "application/json" },
      }),
      signal: timeoutSignal(this.cfg.timeoutMs || 60000),
    });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as GeminiResponse;
    const text = this.extract(j).trim().replace(/^```(?:json)?|```$/g, "");
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ProviderError(`Gemini trả về kết quả không phải JSON: ${text.slice(0, 120)}`);
    }
  }

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.cfg.baseUrl}/models?pageSize=200`, { headers: this.authHeaders(), signal: timeoutSignal(15000) });
    if (!res.ok) throw await readError(res);
    const j = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
    return (j.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .sort();
  }
}
