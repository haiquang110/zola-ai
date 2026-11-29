/**
 * BOT trả lời trong nhóm => tag (@) người hỏi. MongoDB THẬT, phiên Zalo GIẢ (không gửi tin thật).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Contact, Conversation, Message, ZaloAccount } from "../apps/server/src/database/models.js";
import { sendToConversation } from "../apps/server/src/modules/chat/chat.service.js";
import { getSettings } from "../apps/server/src/modules/system/settings.service.js";
import { zaloManager } from "../apps/server/src/modules/zalo/zalo.manager.js";

const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_tag");
const OWN = "900000000000000001";
let accountId = "";
let groupConv = "";
let userConv = "";
let seq = 1;
const sent: { threadId: string; text: string; mentions?: { pos: number; uid: string; len: number }[] }[] = [];
const fake = {
  ownUid: OWN,
  displayName: "BOT",
  isOnline: true,
  requireApi: () => ({}),
  async sendText(threadId: string, _kind: string, text: string, _q: unknown, mentions?: { pos: number; uid: string; len: number }[]) {
    sent.push({ threadId, text, mentions });
    return String(8_000_000 + seq++);
  },
};

beforeAll(async () => {
  await mongoose.connect(URI);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  accountId = String((await ZaloAccount.create({ label: "T", zaloUid: OWN }))._id);
  groupConv = String((await Conversation.create({ accountId, kind: "group", threadId: "7001", name: "Nhóm" }))._id);
  userConv = String((await Conversation.create({ accountId, kind: "user", threadId: "555", name: "Khách" }))._id);
  await Message.create({ accountId, conversationId: groupConv, msgId: "m1", direction: "in", origin: "contact", senderId: "111", senderName: "Nguyễn  Văn A", text: "giá bao nhiêu", timestamp: new Date() });
  await Contact.create({ accountId, zaloUid: "222", displayName: "Trần B" });
  (zaloManager as unknown as { sessions: Map<string, unknown> }).sessions.set(accountId, fake);
  await getSettings();
});
afterAll(async () => {
  await mongoose.disconnect();
});
beforeEach(() => {
  sent.length = 0;
});

describe("BOT tag người hỏi khi trả lời", () => {
  it("nhóm: thêm @Tên ở đầu + mention đúng uid và độ dài", async () => {
    const out = await sendToConversation({ conversationId: groupConv, text: "Dạ 100k ạ", origin: "manual", tagUserId: "111" });
    expect(sent[0]!.text).toBe("@Nguyễn Văn A Dạ 100k ạ");
    expect(sent[0]!.mentions).toEqual([{ pos: 0, uid: "111", len: "@Nguyễn Văn A".length }]);
    expect(out[0]!.text).toBe("@Nguyễn Văn A Dạ 100k ạ");
  });
  it("nhóm: lấy tên từ danh bạ khi người hỏi chưa có tin lưu", async () => {
    await sendToConversation({ conversationId: groupConv, text: "Chào", origin: "manual", tagUserId: "222" });
    expect(sent[0]!.text).toBe("@Trần B Chào");
  });
  it("mention có sẵn được dời vị trí theo phần tag thêm", async () => {
    await sendToConversation({ conversationId: groupConv, text: "xem @All", origin: "manual", tagUserId: "111", mentions: [{ pos: 4, uid: "-1", len: 4 }] });
    const pre = "@Nguyễn Văn A ".length;
    expect(sent[0]!.mentions).toEqual([
      { pos: 0, uid: "111", len: pre - 1 },
      { pos: 4 + pre, uid: "-1", len: 4 },
    ]);
  });
  it("tin cá nhân và chính tài khoản BOT: không tag", async () => {
    await sendToConversation({ conversationId: userConv, text: "Dạ", origin: "manual", tagUserId: "555" });
    await sendToConversation({ conversationId: groupConv, text: "Dạ", origin: "manual", tagUserId: OWN });
    expect(sent.map((s) => [s.text, s.mentions])).toEqual([
      ["Dạ", undefined],
      ["Dạ", undefined],
    ]);
  });
});
