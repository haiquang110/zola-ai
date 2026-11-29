/**
 * Kiểm thử BotPolicyService với MongoDB THẬT (database test riêng: quang_zalo_ai_test).
 * Không dùng mock cho logic quyền.
 */
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Contact, Conversation, Message, ZaloAccount, BotPolicy, type ConversationDoc } from "../apps/server/src/database/models.js";
import { decide, getPolicy, takeover, updatePolicy, resume } from "../apps/server/src/modules/bot/botPolicy.service.js";
import { updateSettings } from "../apps/server/src/modules/system/settings.service.js";

const OWN = "900000000000000001";
let accountId = "";
const conv = async (kind: "user" | "group", threadId: string) =>
  (await Conversation.findOne({ accountId, kind, threadId }).lean<ConversationDoc>())!;
const msg = (senderId: string, text = "xin chào", mentions: string[] = []) => ({
  id: new Types.ObjectId().toString(),
  msgId: String(Math.floor(Math.random() * 1e12)),
  senderId,
  direction: "in",
  text,
  mentions,
});

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  const acc = await ZaloAccount.create({ label: "Test", zaloUid: OWN });
  accountId = String(acc._id);
  const friendA = await Contact.create({ accountId, zaloUid: "111", displayName: "Người A", isFriend: true });
  const friendB = await Contact.create({ accountId, zaloUid: "222", displayName: "Người B", isFriend: true });
  const stranger = await Contact.create({ accountId, zaloUid: "333", displayName: "Người lạ", isFriend: false });
  const priv = await Contact.create({ accountId, zaloUid: "444", displayName: "Riêng tư", isFriend: true, isPrivate: true });
  await Conversation.create([
    { accountId, kind: "user", threadId: "111", name: "A", contactId: friendA._id },
    { accountId, kind: "user", threadId: "222", name: "B", contactId: friendB._id },
    { accountId, kind: "user", threadId: "333", name: "Lạ", contactId: stranger._id },
    { accountId, kind: "user", threadId: "444", name: "Riêng", contactId: priv._id },
    { accountId, kind: "group", threadId: "G1", name: "Nhóm A", groupAdminIds: ["555"] },
    { accountId, kind: "group", threadId: "G2", name: "Nhóm B" },
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
});

beforeEach(async () => {
  await updateSettings({ masterBotEnabled: true, blockStrangers: true, whitelistEnforced: false, globalBlacklist: [], globalWhitelist: [] });
  await ZaloAccount.updateOne({ _id: accountId }, { $set: { botEnabled: true } });
  await BotPolicy.deleteMany({});
  await Message.deleteMany({});
  // cache của getPolicy bị xóa khi updatePolicy, nên luôn tạo lại qua updatePolicy
  await updatePolicy(accountId, "GROUP", "G1", { enabled: true, responseMode: "AUTO" });
  await updatePolicy(accountId, "GROUP", "G2", { enabled: false, responseMode: "AUTO" });
  await updatePolicy(accountId, "USER", "111", { enabled: true, responseMode: "AUTO" });
  await updatePolicy(accountId, "USER", "222", { enabled: false });
});

describe("BotPolicyService.decide", () => {
  it("Nhóm A bật BOT, nhóm B tắt BOT", async () => {
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("777") })).allowed).toBe(true);
    const b = await decide({ stage: "pre_ai", conv: await conv("group", "G2"), ownUid: OWN, message: msg("777") });
    expect(b).toMatchObject({ allowed: false, reason: "GROUP_DISABLED" });
  });

  it("Người A bật BOT, người B tắt BOT", async () => {
    const a = await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") });
    expect(a).toMatchObject({ allowed: true, deliveryMode: "AUTO" });
    const b = await decide({ stage: "pre_ai", conv: await conv("user", "222"), ownUid: OWN, message: msg("222") });
    expect(b).toMatchObject({ allowed: false, reason: "CONTACT_DISABLED" });
  });

  it("Người lạ không được BOT trả lời (kể cả khi chưa có policy, hoặc policy bật)", async () => {
    const noPolicy = await decide({ stage: "pre_ai", conv: await conv("user", "333"), ownUid: OWN, message: msg("333") });
    expect(noPolicy).toMatchObject({ allowed: false, reason: "CONTACT_DISABLED" });
    await updatePolicy(accountId, "USER", "333", { enabled: true, responseMode: "AUTO" });
    const on = await decide({ stage: "pre_ai", conv: await conv("user", "333"), ownUid: OWN, message: msg("333") });
    expect(on).toMatchObject({ allowed: false, reason: "STRANGER_BLOCKED" });
  });

  it("Liên hệ riêng tư không bao giờ được trả lời", async () => {
    await updatePolicy(accountId, "USER", "444", { enabled: true, responseMode: "AUTO" });
    const d = await decide({ stage: "pre_ai", conv: await conv("user", "444"), ownUid: OWN, message: msg("444") });
    expect(d).toMatchObject({ allowed: false, reason: "PRIVATE_CONTACT" });
  });

  it("Blacklist ghi đè whitelist", async () => {
    await updatePolicy(accountId, "GROUP", "G1", { memberAccess: "whitelist", allowedUserIds: ["777", "888"], blockedUserIds: ["777"] });
    const blocked = await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("777") });
    expect(blocked).toMatchObject({ allowed: false, reason: "USER_BLOCKED" });
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("888") })).allowed).toBe(true);
    const notAllowed = await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("999") });
    expect(notAllowed).toMatchObject({ allowed: false, reason: "USER_NOT_ALLOWED" });
    await updateSettings({ globalBlacklist: ["888"] });
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("888") })).reason).toBe("USER_BLOCKED");
  });

  it("Chỉ quản trị viên nhóm (theo groupAdminIds đồng bộ từ getGroupInfo)", async () => {
    await updatePolicy(accountId, "GROUP", "G1", { memberAccess: "admins" });
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("555") })).allowed).toBe(true);
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("777") })).reason).toBe("USER_NOT_ALLOWED");
  });

  it("Tắt MASTER BOT dừng toàn bộ phản hồi", async () => {
    await updateSettings({ masterBotEnabled: false });
    for (const [k, t, s] of [["group", "G1", "777"], ["user", "111", "111"]] as const) {
      expect((await decide({ stage: "pre_ai", conv: await conv(k, t), ownUid: OWN, message: msg(s) })).reason).toBe("MASTER_BOT_OFF");
    }
  });

  it("Tài khoản bị tắt BOT", async () => {
    await ZaloAccount.updateOne({ _id: accountId }, { $set: { botEnabled: false } });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).reason).toBe("ACCOUNT_DISABLED");
  });

  it("Không phản hồi tin do chính tài khoản gửi", async () => {
    const d = await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: { ...msg(OWN), direction: "out" } });
    expect(d.reason).toBe("SELF_MESSAGE");
  });

  it("MENTION: chỉ trả lời khi được nhắc (theo uid, không theo tên)", async () => {
    await updatePolicy(accountId, "GROUP", "G1", { responseMode: "MENTION" });
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("777", "bot ơi") })).reason).toBe("MENTION_REQUIRED");
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, message: msg("777", "@Bot hỏi", [OWN]) })).allowed).toBe(true);
    // lệnh /ai là lời gọi trực tiếp
    expect((await decide({ stage: "pre_ai", conv: await conv("group", "G1"), ownUid: OWN, explicitCall: true, message: msg("777", "/ai giá?") })).allowed).toBe(true);
  });

  it("KEYWORD và blockedKeywords", async () => {
    await updatePolicy(accountId, "USER", "111", { responseMode: "KEYWORD", allowedKeywords: ["giá"], blockedKeywords: ["hoàn tiền"] });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111", "chào shop") })).reason).toBe("KEYWORD_NOT_MATCHED");
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111", "cho hỏi GIA") })).allowed).toBe(true);
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111", "giá hoàn tiền") })).reason).toBe("BLOCKED_KEYWORD");
  });

  it("Ngoài lịch hoạt động", async () => {
    await updatePolicy(accountId, "USER", "111", { scheduleEnabled: true, schedule: [{ days: [], start: "00:00", end: "00:00" }] });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).reason).toBe("OUTSIDE_SCHEDULE");
  });

  it("Human takeover có thời hạn và vô thời hạn, resume", async () => {
    await takeover(accountId, "USER", "111", 15);
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).reason).toBe("HUMAN_TAKEOVER");
    await takeover(accountId, "USER", "111", null);
    const p = await getPolicy(accountId, "USER", "111");
    expect(p?.humanTakeoverUntil?.getUTCFullYear()).toBe(9999);
    await resume(accountId, "USER", "111");
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).allowed).toBe(true);
  });

  it("MANUAL = không phản hồi tự động", async () => {
    await updatePolicy(accountId, "USER", "111", { responseMode: "MANUAL" });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).reason).toBe("HUMAN_TAKEOVER");
  });

  it("Rate limit theo phút", async () => {
    await updatePolicy(accountId, "USER", "111", { maxRepliesPerMinute: 2, cooldownMs: 0 });
    const c = await conv("user", "111");
    for (let i = 0; i < 2; i++) {
      await Message.create({ accountId, conversationId: c._id, msgId: `ai-${i}`, direction: "out", origin: "ai", senderId: OWN, text: "x", timestamp: new Date() });
    }
    expect((await decide({ stage: "pre_ai", conv: c, ownUid: OWN, message: msg("111") })).reason).toBe("RATE_LIMITED");
  });

  it("APPROVAL/SUGGEST => cần duyệt", async () => {
    await updatePolicy(accountId, "USER", "111", { responseMode: "APPROVAL" });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).deliveryMode).toBe("APPROVAL");
    await updatePolicy(accountId, "USER", "111", { responseMode: "SUGGEST" });
    expect((await decide({ stage: "pre_ai", conv: await conv("user", "111"), ownUid: OWN, message: msg("111") })).deliveryMode).toBe("SUGGEST");
  });

  it("Cấu hình giữ nguyên sau khi kết nối lại DB (mô phỏng restart)", async () => {
    await updatePolicy(accountId, "GROUP", "G1", { responseMode: "KEYWORD", allowedKeywords: ["đơn hàng"], customSystemPrompt: "Chỉ nói về đơn hàng" });
    await mongoose.disconnect();
    await mongoose.connect(process.env.MONGODB_URI!);
    const raw = await BotPolicy.findOne({ accountId, threadType: "GROUP", threadId: "G1" }).lean();
    expect(raw).toMatchObject({ enabled: true, responseMode: "KEYWORD", allowedKeywords: ["đơn hàng"], customSystemPrompt: "Chỉ nói về đơn hàng" });
  });

  it("Unique index (accountId, threadId, threadType)", async () => {
    await expect(BotPolicy.create({ accountId, threadType: "GROUP", threadId: "G1" })).rejects.toThrow(/E11000/);
  });
});
