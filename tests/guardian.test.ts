/**
 * Group Guardian – MongoDB THẬT, phiên Zalo GIẢ (chỉ ghi lại lời gọi).
 * KHÔNG kick / ban / xóa tin / gửi tin thật.
 */
import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { MessageDTO } from "@qza/shared";
import { Conversation, GroupGuard, GuardLog, GuardViolation, Message, ZaloAccount } from "../apps/server/src/database/models.js";
import { detectContent, matchWord, DEFAULT_BAD_WORDS, SpamTracker } from "../apps/server/src/modules/guardian/guardian.detect.js";
import { applyPenalty, getGuard, invalidateAdminCache, memberAction, nextRun, registerGuardian, updateGuard } from "../apps/server/src/modules/guardian/guardian.service.js";
import { setMaster } from "../apps/server/src/modules/bot/botPolicy.service.js";
import { getSettings } from "../apps/server/src/modules/system/settings.service.js";
import { zaloManager } from "../apps/server/src/modules/zalo/zalo.manager.js";
import { bus } from "../apps/server/src/utils/eventBus.js";

const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_guardian");
const OWN = "900000000000000001";
const OWNER = "111";
const DEPUTY = "222";
const MEMBER = "333";
const GROUP = "7000000000000000001";
let accountId = "";
let convId = "";
const calls: { fn: string; args: unknown[] }[] = [];
let botIsAdmin = true;
let msgSeq = 1;

const fake = {
  accountId: "",
  ownUid: OWN,
  displayName: "BOT",
  isOnline: true,
  state: "ONLINE",
  requireApi() {
    return {};
  },
  async groupInfo() {
    return { groupId: GROUP, name: "Nhóm test", creatorId: OWNER, adminIds: botIsAdmin ? [DEPUTY, OWN] : [DEPUTY], memberIds: [], currentMems: [], setting: {}, totalMember: 4, type: 1 };
  },
  async deleteGroupMessage(...args: unknown[]) {
    calls.push({ fn: "deleteGroupMessage", args });
    return {};
  },
  async sendText(...args: unknown[]) {
    calls.push({ fn: "sendText", args });
    return String(9_000_000 + msgSeq++);
  },
  async kickMembers(...args: unknown[]) {
    calls.push({ fn: "kickMembers", args });
    return { errorMembers: [] };
  },
  async banMembers(...args: unknown[]) {
    calls.push({ fn: "banMembers", args });
    return "";
  },
  async reviewPendingMembers(...args: unknown[]) {
    calls.push({ fn: "reviewPendingMembers", args });
    return {};
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 4000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  return null;
}

async function incoming(senderId: string, text: string, kind = "text"): Promise<MessageDTO> {
  const msgId = String(Date.now() * 100 + msgSeq++);
  const m = await Message.create({
    accountId,
    conversationId: convId,
    msgId,
    cliMsgId: msgId,
    direction: "in",
    origin: "contact",
    kind,
    senderId,
    senderName: `User ${senderId}`,
    text,
    raw: { msgId, cliMsgId: msgId, uidFrom: senderId, content: text },
    timestamp: new Date(),
  });
  const dto = { id: String(m._id), accountId, conversationId: convId, msgId, direction: "in", origin: "contact", kind, senderId, senderName: `User ${senderId}`, text, attachments: [], timestamp: new Date().toISOString(), status: "received" } as unknown as MessageDTO;
  bus.emit("chat.message.saved", { message: dto, conversation: { id: convId, accountId, kind: "group", threadId: GROUP } as never, isNewConversation: false });
  return dto;
}

beforeAll(async () => {
  await mongoose.connect(URI);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
  const acc = await ZaloAccount.create({ label: "Test", zaloUid: OWN });
  accountId = String(acc._id);
  fake.accountId = accountId;
  const c = await Conversation.create({ accountId, kind: "group", threadId: GROUP, name: "Nhóm test", groupAdminIds: [OWNER, DEPUTY] });
  convId = String(c._id);
  (zaloManager as unknown as { sessions: Map<string, unknown> }).sessions.set(accountId, fake);
  await getSettings();
  registerGuardian();
});
afterAll(async () => {
  await mongoose.disconnect();
});
beforeEach(async () => {
  calls.length = 0;
  botIsAdmin = true;
  invalidateAdminCache(accountId, GROUP);
  await setMaster(true);
  await GroupGuard.deleteMany({});
  await GuardViolation.deleteMany({});
  await GuardLog.deleteMany({});
});

describe("Guardian – bộ phát hiện", () => {
  it("không bắt nhầm tiếng Việt khi bỏ dấu", () => {
    expect(matchWord("Buổi họp các bạn lớn tuổi dài lắm", DEFAULT_BAD_WORDS)).toBeNull();
    expect(matchWord("acc này đẹp", DEFAULT_BAD_WORDS)).toBeNull();
    expect(matchWord("đm thằng này", DEFAULT_BAD_WORDS)).toBe("dm");
    expect(matchWord("ĐỒ NGU!", DEFAULT_BAD_WORDS)).toBe("đồ ngu");
  });
  it("link: cho phép tên miền whitelist, bỏ qua email, chặn link mời nhóm", () => {
    const base = { kind: "text" as const, params: { antiLink: {}, badWords: {}, textOnly: {} } as never, enabled: { antiLink: true }, bannedKeywords: [], allowedDomains: ["shopee.vn"], blockedDomains: [] };
    expect(detectContent({ ...base, text: "mua ở https://shopee.vn/x" })).toBeNull();
    expect(detectContent({ ...base, text: "mail a@b.com" })).toBeNull();
    expect(detectContent({ ...base, text: "zalo.me/g/abc123" })?.feature).toBe("antiLink");
    expect(detectContent({ ...base, text: "vào abc.xyz" })?.detail).toContain("abc.xyz");
  });
  it("spam: vượt số tin trong cửa sổ", () => {
    const s = new SpamTracker();
    let r: string | null = null;
    for (let i = 0; i < 4; i++) r = s.check("k", `m${i}`, 1000 + i, 3, 10, 0);
    expect(r).toContain("4 tin");
  });
  it("nextRun lặp lại hằng ngày luôn ở tương lai", () => {
    expect(nextRun(new Date(Date.now() - 3 * 86400_000), "daily")!.getTime()).toBeGreaterThan(Date.now());
    expect(nextRun(new Date(), "none")).toBeNull();
  });
});

describe("Guardian – xử lý tin nhóm", () => {
  it("mặc định mọi chức năng OFF và Guardian tắt", async () => {
    const g = await getGuard(accountId, GROUP);
    expect(g.enabled).toBe(false);
    expect(Object.values(g.features).every((f) => f.mode === "OFF")).toBe(true);
  });

  it("MANUAL: ghi nhận vi phạm, KHÔNG tự xử phạt", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, features: { badWords: { mode: "MANUAL" } } });
    await incoming(MEMBER, "vcl luôn");
    const v = await waitFor(() => GuardViolation.findOne({ userId: MEMBER }).lean());
    expect(v?.status).toBe("pending");
    expect(v?.feature).toBe("badWords");
    expect(calls).toHaveLength(0);
  });

  it("AUTO: xóa tin + cảnh cáo (tag người vi phạm)", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, features: { antiLink: { mode: "AUTO", penalty: "delete_warn" } } });
    await incoming(MEMBER, "xem abc.xyz đi");
    const v = await waitFor(() => GuardViolation.findOne({ userId: MEMBER, status: "actioned" }).lean());
    expect(v?.action).toBe("delete_warn");
    expect(calls.map((c) => c.fn)).toEqual(["deleteGroupMessage", "sendText"]);
    const mentions = calls[1]!.args[4] as { uid: string }[];
    expect(mentions[0]?.uid).toBe(MEMBER);
  });

  it("không xử lý trưởng/phó nhóm và người trong whitelist", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, whitelistUsers: ["444"], features: { badWords: { mode: "AUTO", penalty: "delete" } } });
    await incoming(OWNER, "vcl");
    await incoming(DEPUTY, "vcl");
    await incoming("444", "vcl");
    await sleep(300);
    expect(await GuardViolation.countDocuments()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("MASTER BOT OFF: vẫn ghi nhận nhưng không tự xử phạt", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, features: { badWords: { mode: "AUTO", penalty: "delete" } } });
    await setMaster(false);
    await incoming(MEMBER, "vcl");
    const v = await waitFor(() => GuardViolation.findOne({ userId: MEMBER }).lean());
    expect(v?.status).toBe("pending");
    expect(calls).toHaveLength(0);
  });

  it("BOT không phải trưởng/phó: xử phạt thất bại có lý do rõ ràng", async () => {
    botIsAdmin = false;
    await updateGuard(accountId, GROUP, { enabled: true, features: { badWords: { mode: "MANUAL" } } });
    await incoming(MEMBER, "vcl");
    const v = await waitFor(() => GuardViolation.findOne({ userId: MEMBER }).lean());
    const r = await applyPenalty(String(v!._id), "kick", "test");
    expect(r.status).toBe("failed");
    expect(r.error).toContain("không phải trưởng/phó");
    expect(calls).toHaveLength(0);
  });

  it("không cho kick phó nhóm", async () => {
    await expect(memberAction(accountId, GROUP, "kick", [DEPUTY], "test")).rejects.toThrow(/trưởng\/phó/);
    expect(calls).toHaveLength(0);
  });

  it("đủ số lần cảnh cáo => áp dụng hình thức tăng nặng (kick)", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, warnLimit: 2, warnLimitAction: "kick", features: { badWords: { mode: "AUTO", penalty: "warn" } } });
    await incoming(MEMBER, "vcl 1");
    await waitFor(() => GuardViolation.findOne({ userId: MEMBER, status: "actioned" }).lean());
    await incoming(MEMBER, "vcl 2");
    await waitFor(async () => calls.some((c) => c.fn === "kickMembers"));
    expect(calls.filter((c) => c.fn === "kickMembers")).toHaveLength(1);
  });

  it("duyệt thành viên AUTO: duyệt người thường, từ chối blacklist", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, blacklistUsers: ["666"], features: { memberApproval: { mode: "AUTO" } } });
    bus.emit("zalo.group_event", { accountId, groupId: GROUP, type: "join_request", members: [], isSelf: false, pendingIds: ["555", "666"], at: new Date() });
    await waitFor(async () => calls.filter((c) => c.fn === "reviewPendingMembers").length === 2);
    const r = calls.filter((c) => c.fn === "reviewPendingMembers").map((c) => [c.args[1], c.args[2]]);
    expect(r).toEqual([
      [["555"], true],
      [["666"], false],
    ]);
  });

  it("thu hồi tin: ghi lại nội dung gốc vào nhật ký", async () => {
    await updateGuard(accountId, GROUP, { enabled: true, features: { recallDetect: { mode: "MANUAL" } } });
    const m = await incoming(MEMBER, "nội dung bí mật");
    await Message.updateOne({ _id: new Types.ObjectId(m.id) }, { $set: { text: "[Tin nhắn đã thu hồi]" } });
    bus.emit("chat.message.recalled", { message: { ...m, text: "[Tin nhắn đã thu hồi]" }, originalText: "nội dung bí mật", kind: "text" });
    const l = await waitFor(() => GuardLog.findOne({ type: "recall" }).lean());
    expect(l?.message).toContain("nội dung bí mật");
    expect(calls).toHaveLength(0);
  });
});
