/**
 * Tự động thả cảm xúc (action "add_reaction") với MongoDB THẬT.
 * Zalo: dùng phiên GIẢ gắn vào zaloManager (chỉ ghi lại lời gọi react), KHÔNG kết nối Zalo thật.
 * Mục tiêu: reaction tự động phải đi qua BotPolicy decide() như mọi hành động tự động khác.
 */
import mongoose from "mongoose";
import type { AutoReaction, MessageDTO } from "@qza/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AutomationRule, BotPolicy, Contact, Conversation, Message, ZaloAccount, type ConversationDoc } from "../apps/server/src/database/models.js";
import { invalidateRules, runAutomation } from "../apps/server/src/modules/automation/automation.engine.js";
import { setMaster, updatePolicy } from "../apps/server/src/modules/bot/botPolicy.service.js";
import { getSettings } from "../apps/server/src/modules/system/settings.service.js";
import { zaloManager } from "../apps/server/src/modules/zalo/zalo.manager.js";

const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_reaction");
const OWN = "900000000000000001";
let accountId = "";
const calls: { threadId: string; icon: AutoReaction }[] = [];

const fakeSession = {
  accountId: "",
  ownUid: OWN,
  isOnline: true,
  async react(threadId: string, _kind: string, _raw: unknown, icon: AutoReaction) {
    calls.push({ threadId, icon });
    return { msgIds: [] };
  },
};

const conv = async () => (await Conversation.findOne({ accountId, kind: "user", threadId: "111" }).lean<ConversationDoc>())!;

async function incoming(senderId = "111"): Promise<MessageDTO> {
  const c = await conv();
  const msgId = String(Date.now() * 1000 + Math.floor(Math.random() * 1000));
  const m = await Message.create({
    accountId,
    conversationId: c._id,
    msgId,
    cliMsgId: msgId,
    direction: "in",
    origin: "contact",
    senderId,
    text: "xin chào",
    raw: { msgId, cliMsgId: msgId, uidFrom: senderId, content: "xin chào" },
    timestamp: new Date(),
  });
  return { id: String(m._id), msgId, senderId, direction: "in", text: "xin chào", kind: "text" } as unknown as MessageDTO;
}

async function run(icon?: AutoReaction) {
  await AutomationRule.deleteMany({});
  await AutomationRule.create({
    name: "Thả sấm sét",
    enabled: true,
    trigger: "message_received",
    actions: [{ type: "add_reaction", ...(icon ? { icon } : {}) }],
    cooldownMinutes: 0,
  });
  invalidateRules();
  const c = await conv();
  const settings = await getSettings();
  return runAutomation({ trigger: "message", conv: c, message: await incoming(), mode: "AUTO", settings });
}

beforeAll(async () => {
  await mongoose.connect(URI);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  const acc = await ZaloAccount.create({ label: "Test", zaloUid: OWN });
  accountId = String(acc._id);
  fakeSession.accountId = accountId;
  const c = await Contact.create({ accountId, zaloUid: "111", displayName: "Khách", isFriend: true });
  await Conversation.create({ accountId, kind: "user", threadId: "111", name: "Khách", contactId: c._id });
  (zaloManager as unknown as { sessions: Map<string, unknown> }).sessions.set(accountId, fakeSession);
  await getSettings();
});

afterAll(async () => {
  await mongoose.disconnect();
});

beforeEach(async () => {
  calls.length = 0;
  await setMaster(true);
  await BotPolicy.deleteMany({});
});

describe("Automation: tự thả cảm xúc", () => {
  it("BOT bật AUTO => thả ⚡ (mặc định LIGHTNING) vào đúng cuộc trò chuyện", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "AUTO" });
    const out = await run();
    expect(out.matched).toContain("Thả sấm sét");
    expect(calls).toEqual([{ threadId: "111", icon: "LIGHTNING" }]);
  });

  it("Dùng icon được chọn trong quy tắc", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "AUTO" });
    await run("HEART");
    expect(calls).toEqual([{ threadId: "111", icon: "HEART" }]);
  });

  it("BOT tắt tại cuộc trò chuyện => không thả", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: false, responseMode: "AUTO" });
    await run();
    expect(calls).toHaveLength(0);
  });

  it("Chế độ APPROVAL => không tự thả", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "APPROVAL" });
    await run();
    expect(calls).toHaveLength(0);
  });

  it("MASTER BOT OFF => không thả", async () => {
    await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "AUTO" });
    await setMaster(false);
    await run();
    expect(calls).toHaveLength(0);
  });
});
