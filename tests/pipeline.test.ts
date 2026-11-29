/**
 * Kiểm thử pipeline đầu-cuối với MongoDB THẬT.
 * - Zalo: tin nhắn được đưa vào qua bus "zalo.message" (đúng định dạng NormalizedIncoming mà Gateway phát ra) – KHÔNG kết nối Zalo thật.
 * - AI: MOCK endpoint OpenAI-compatible chạy local (đánh dấu rõ là mock) để kiểm thử luồng, không đánh giá chất lượng AI.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TMessage } from "zca-js";
import { AiMemory, AiProvider, ApprovalRequest, BotPolicy, Contact, Conversation, Job, Message, ZaloAccount, type ConversationDoc } from "../apps/server/src/database/models.js";
import { registerAiOrchestrator } from "../apps/server/src/modules/ai/ai.orchestrator.js";
import { buildPrompt, resolvePersona } from "../apps/server/src/modules/ai/ai.engine.js";
import { invalidateProvider } from "../apps/server/src/modules/ai/providers/registry.js";
import { getPolicy, setMaster, updatePolicy } from "../apps/server/src/modules/bot/botPolicy.service.js";
import { registerChatHandlers } from "../apps/server/src/modules/chat/chat.service.js";
import { getSettings, updateSettings } from "../apps/server/src/modules/system/settings.service.js";
import type { NormalizedIncoming } from "../apps/server/src/modules/zalo/zalo.normalize.js";
import { bus } from "../apps/server/src/utils/eventBus.js";
import { jobQueue } from "../apps/server/src/workers/jobQueue.js";

const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_pipeline");
const OWN = "900000000000000001";
let accountId = "";
let mockDelay = 0;
let mockCalls = 0;
let server: http.Server;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  return null;
}

function incoming(threadId: string, text: string, opts: Partial<NormalizedIncoming> = {}): NormalizedIncoming {
  const msgId = opts.msgId ?? String(Date.now() * 1000 + Math.floor(Math.random() * 1000));
  return {
    accountId,
    ownUid: OWN,
    threadId,
    kind: "user",
    msgId,
    isSelf: false,
    senderId: threadId,
    senderName: "Khách",
    text,
    msgKind: "text",
    attachments: [],
    mentions: [],
    timestamp: new Date(),
    raw: { msgId, content: text } as unknown as TMessage,
    backfill: false,
    ...opts,
  };
}
const conv = async (threadId: string) => (await Conversation.findOne({ accountId, kind: "user", threadId }).lean<ConversationDoc>())!;

beforeAll(async () => {
  // MOCK AI endpoint (OpenAI-compatible)
  server = http.createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "mock-model" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      mockCalls++;
      await sleep(mockDelay);
      if (res.destroyed) return;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ model: "mock-model", choices: [{ message: { content: "Dạ, sản phẩm giá 100.000đ ạ." } }], usage: { prompt_tokens: 10, completion_tokens: 8 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;

  await mongoose.connect(URI);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  await AiProvider.create({ name: "MOCK", type: "custom", baseUrl: `http://127.0.0.1:${port}/v1`, defaultModel: "mock-model", isDefault: true, maxRetries: 0, timeoutMs: 10000 });
  invalidateProvider();
  const acc = await ZaloAccount.create({ label: "Test", zaloUid: OWN });
  accountId = String(acc._id);
  for (const uid of ["111", "222", "333", "444", "555"]) await Contact.create({ accountId, zaloUid: uid, displayName: `Khách ${uid}`, isFriend: true });
  await getSettings();
  await updateSettings({ debounceMs: 0, masterBotEnabled: true, humanTakeoverMinutes: 30, summaryEvery: 500 });
  registerChatHandlers();
  registerAiOrchestrator();
  await jobQueue.start();
});

afterAll(async () => {
  await jobQueue.stop();
  await sleep(300);
  await mongoose.disconnect();
  server.close();
});

beforeEach(async () => {
  mockDelay = 0;
  await setMaster(true);
});

describe("Pipeline tin nhắn -> BotPolicy -> AI -> duyệt", () => {
  it("SUGGEST: tạo gợi ý từ AI, không gửi tin", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "SUGGEST" });
    bus.emit("zalo.message", incoming("111", "cho hỏi giá sản phẩm"));
    const a = await waitFor(async () => ApprovalRequest.findOne({ conversationId: (await conv("111"))?._id, kind: "suggestion" }).lean());
    expect(a?.draft).toContain("100.000đ");
    expect(await Message.countDocuments({ conversationId: (await conv("111"))._id, direction: "out" })).toBe(0);
    expect((await conv("111")).lastBotDecision?.allowed).toBe(true);
  });

  it("Không lưu trùng & không xử lý trùng cùng msgId", async () => {
    await updatePolicy(accountId, "USER", "222", { enabled: true, responseMode: "APPROVAL" });
    const m = incoming("222", "đặt hàng", { msgId: "DUP-1" });
    bus.emit("zalo.message", m);
    bus.emit("zalo.message", { ...m });
    await waitFor(async () => ApprovalRequest.findOne({ conversationId: (await conv("222"))?._id }).lean());
    await sleep(800);
    expect(await Message.countDocuments({ accountId, msgId: "DUP-1" })).toBe(1);
    expect(await ApprovalRequest.countDocuments({ conversationId: (await conv("222"))._id })).toBe(1);
  });

  it("Tin do chủ tài khoản tự gửi (Zalo PC/điện thoại) => không trả lời & kích hoạt Human Takeover", async () => {
    await updatePolicy(accountId, "USER", "333", { enabled: true, responseMode: "AUTO", humanTakeoverUntil: null });
    const before = mockCalls;
    bus.emit("zalo.message", incoming("333", "em chào anh", { isSelf: true, senderId: OWN }));
    const saved = await waitFor(async () => Message.findOne({ accountId, origin: "phone" }).lean(), 6000);
    expect(saved?.direction).toBe("out");
    const p = await waitFor(async () => {
      const x = await getPolicy(accountId, "USER", "333");
      return x?.humanTakeoverUntil ? x : null;
    });
    expect(p?.humanTakeoverUntil?.getTime()).toBeGreaterThan(Date.now());
    expect(mockCalls).toBe(before);
  });

  it("Tắt BOT trong khi AI đang tạo câu trả lời => phản hồi không được gửi/không vào hàng duyệt", async () => {
    await updatePolicy(accountId, "USER", "444", { enabled: true, responseMode: "APPROVAL" });
    mockDelay = 2500;
    const calls = mockCalls;
    bus.emit("zalo.message", incoming("444", "tư vấn giúp mình"));
    await waitFor(async () => mockCalls > calls);
    await updatePolicy(accountId, "USER", "444", { enabled: false });
    await sleep(3500);
    expect(await ApprovalRequest.countDocuments({ conversationId: (await conv("444"))._id })).toBe(0);
    const job = await Job.findOne({ conversationId: (await conv("444"))._id }).lean();
    expect(job?.status).toBe("cancelled");
  });

  it("MASTER BOT OFF => hủy tác vụ đang chạy, không có phản hồi", async () => {
    await updatePolicy(accountId, "USER", "555", { enabled: true, responseMode: "APPROVAL" });
    mockDelay = 2500;
    const calls = mockCalls;
    bus.emit("zalo.message", incoming("555", "alo shop"));
    await waitFor(async () => mockCalls > calls);
    await setMaster(false);
    await sleep(3500);
    expect(await ApprovalRequest.countDocuments({ conversationId: (await conv("555"))._id })).toBe(0);
    // tin mới khi MASTER OFF: vẫn được lưu (listener vẫn chạy) nhưng BOT không xử lý
    bus.emit("zalo.message", incoming("555", "còn ai không"));
    await sleep(1200);
    expect(await Message.countDocuments({ conversationId: (await conv("555"))._id })).toBe(2);
    expect((await conv("555")).lastBotDecision?.reason).toBe("MASTER_BOT_OFF");
  });

  it("AUTO khi tài khoản Zalo không online => không gửi, ghi lý do ACCOUNT OFFLINE", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "AUTO", humanTakeoverUntil: null, cooldownMs: 0 });
    bus.emit("zalo.message", incoming("111", "giá bao nhiêu"));
    const c = await waitFor(async () => {
      const x = await conv("111");
      return x.lastBotDecision?.reason === "ACCOUNT_OFFLINE" ? x : null;
    });
    expect(c).not.toBeNull();
    expect(await Message.countDocuments({ conversationId: (await conv("111"))._id, origin: "ai" })).toBe(0);
  });

  it("Không rò rỉ Memory giữa các cuộc trò chuyện", async () => {
    const a = await conv("111");
    const b = await conv("222");
    await AiMemory.create({ accountId, conversationId: a._id, kind: "long", content: "Khách A thích màu đỏ" });
    await AiMemory.create({ accountId, conversationId: b._id, kind: "long", content: "Khách B thích màu xanh" });
    const settings = await getSettings();
    const pA = await buildPrompt(a, await resolvePersona(a, settings), settings);
    const sysA = pA.messages[0]!.content;
    expect(sysA).toContain("màu đỏ");
    expect(sysA).not.toContain("màu xanh");
    // Memory tắt theo policy => không đưa memory vào prompt
    const pol = await BotPolicy.findOneAndUpdate({ accountId, threadType: "USER", threadId: "111" }, { $set: { memoryEnabled: false } }, { new: true }).lean();
    const pA2 = await buildPrompt(a, await resolvePersona(a, settings), settings, { policy: pol as never });
    expect(pA2.messages[0]!.content).not.toContain("màu đỏ");
  });

  it("Hội thoại người lạ mới mặc định OFF", async () => {
    bus.emit("zalo.message", incoming("999", "xin chào", { senderName: "Lạ" }));
    const c = await waitFor(async () => (await Conversation.findOne({ accountId, threadId: "999" }).lean<ConversationDoc>())?.lastBotDecision?.at ? conv("999") : null);
    expect(c?.lastBotDecision?.allowed).toBe(false);
    expect(await getPolicy(accountId, "USER", "999")).toBeNull();
    void Types;
  });
});
