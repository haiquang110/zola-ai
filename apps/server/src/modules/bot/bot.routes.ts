import { Router, type Request, type Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { BOT_MEMBER_ACCESS, BOT_RESPONSE_MODES, type BotThreadType } from "@qza/shared";
import { BotLog, BotPolicy, Contact, Conversation, CustomerNote, Message, ZaloAccount, type BotPolicyDoc, type ConversationDoc } from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { objectId, param, validate } from "../../middleware/validate.js";
import { badRequest } from "../../utils/errors.js";
import { notify } from "../../utils/eventBus.js";
import { escapeRegex } from "../../utils/text.js";
import { audit } from "../system/audit.js";
import { getSettings, updateSettings } from "../system/settings.service.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import {
  bulkUpdate,
  disableAll,
  emitStatus,
  ensureDefaultPolicies,
  getBotStatus,
  getPolicy,
  resume,
  setMaster,
  takeover,
  toPolicyDTO,
  updatePolicy,
  type PolicyPatch,
} from "./botPolicy.service.js";

export const botRouter = Router();

const threadTypeSchema = z.enum(["USER", "GROUP"]);
const threadIdSchema = z.string().regex(/^[0-9A-Za-z_-]{1,40}$/, "threadId không hợp lệ");
const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const ids = z.array(z.string().regex(/^[0-9A-Za-z_-]{1,40}$/)).max(5000);

const policyPatchSchema = z
  .object({
    enabled: z.boolean(),
    responseMode: z.enum(BOT_RESPONSE_MODES),
    memberAccess: z.enum(BOT_MEMBER_ACCESS),
    allowedUserIds: ids,
    blockedUserIds: ids,
    allowedKeywords: z.array(z.string().min(1).max(64)).max(100),
    blockedKeywords: z.array(z.string().min(1).max(64)).max(100),
    personaId: objectId.nullable(),
    providerId: objectId.nullable(),
    modelId: z.string().max(128),
    customSystemPrompt: z.string().max(4000),
    memoryEnabled: z.boolean(),
    knowledgeBaseIds: z.array(objectId).max(200),
    mentionRequired: z.boolean(),
    debounceMs: z.number().int().min(0).max(120_000).nullable(),
    cooldownMs: z.number().int().min(0).max(24 * 3600_000).nullable(),
    maxRepliesPerMinute: z.number().int().min(1).max(60).nullable(),
    maxRepliesPerHour: z.number().int().min(1).max(1000).nullable(),
    scheduleEnabled: z.boolean(),
    schedule: z.array(z.object({ days: z.array(z.number().int().min(0).max(6)).max(7), start: hhmm, end: hhmm })).max(20),
    timezone: z.string().max(64).refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "Múi giờ không hợp lệ"),
    humanTakeoverUntil: z.string().datetime().nullable(),
  })
  .partial();

async function requireAccount(accountId: unknown): Promise<string> {
  const id = String(accountId ?? "");
  if (!Types.ObjectId.isValid(id) || !(await ZaloAccount.exists({ _id: id }))) throw badRequest("accountId không hợp lệ");
  return id;
}

const tparams = z.object({ threadType: threadTypeSchema, threadId: threadIdSchema });
const tp = (req: Request) => ({ threadType: param(req, "threadType") as BotThreadType, threadId: param(req, "threadId") });

/** Policy mặc định (chưa lưu) để hiển thị */
function defaultPolicy(accountId: string, threadType: BotThreadType, threadId: string) {
  return {
    id: "",
    accountId,
    threadId,
    threadType,
    enabled: false,
    responseMode: "SUGGEST" as const,
    memberAccess: "all" as const,
    allowedUserIds: [],
    blockedUserIds: [],
    allowedKeywords: [],
    blockedKeywords: [],
    personaId: null,
    providerId: null,
    modelId: "",
    customSystemPrompt: "",
    memoryEnabled: true,
    knowledgeBaseIds: [],
    mentionRequired: false,
    debounceMs: null,
    cooldownMs: null,
    maxRepliesPerMinute: null,
    maxRepliesPerHour: null,
    scheduleEnabled: false,
    schedule: [],
    timezone: "Asia/Ho_Chi_Minh",
    humanTakeoverUntil: null,
  };
}

// ================= Trạng thái chung / MASTER =================
botRouter.get("/status", async (_req, res) => res.json(await getBotStatus()));

botRouter.patch(
  "/status",
  adminOnly,
  validate({
    body: z.object({
      masterEnabled: z.boolean().optional(),
      blockStrangers: z.boolean().optional(),
      whitelistEnforced: z.boolean().optional(),
      globalWhitelist: ids.optional(),
      globalBlacklist: ids.optional(),
      takeoverMinutes: z.union([z.literal(-1), z.literal(0), z.number().min(1 / 6).max(1440)]).optional(),
      accounts: z.array(z.object({ id: objectId, botEnabled: z.boolean() })).max(50).optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const b = req.body as {
      masterEnabled?: boolean;
      blockStrangers?: boolean;
      whitelistEnforced?: boolean;
      globalWhitelist?: string[];
      globalBlacklist?: string[];
      takeoverMinutes?: number;
      accounts?: { id: string; botEnabled: boolean }[];
    };
    const patch: Record<string, unknown> = {};
    if (b.blockStrangers !== undefined) patch.blockStrangers = b.blockStrangers;
    if (b.whitelistEnforced !== undefined) patch.whitelistEnforced = b.whitelistEnforced;
    if (b.globalWhitelist) patch.globalWhitelist = [...new Set(b.globalWhitelist)];
    if (b.globalBlacklist) patch.globalBlacklist = [...new Set(b.globalBlacklist)];
    if (b.takeoverMinutes !== undefined) patch.humanTakeoverMinutes = b.takeoverMinutes;
    if (Object.keys(patch).length) await updateSettings(patch);
    for (const a of b.accounts ?? []) await ZaloAccount.updateOne({ _id: a.id }, { $set: { botEnabled: a.botEnabled } });
    let st;
    if (b.masterEnabled !== undefined) st = await setMaster(b.masterEnabled);
    else st = await emitStatus();
    await audit(req, "bot.status.update", "bot", { ...b, globalWhitelist: b.globalWhitelist?.length, globalBlacklist: b.globalBlacklist?.length });
    res.json(st);
  },
);

/** Dừng khẩn cấp: tắt MASTER + hủy toàn bộ tác vụ AI. Zalo & chat thủ công vẫn hoạt động. */
botRouter.post("/emergency-stop", adminOnly, async (req: Request, res: Response) => {
  const st = await setMaster(false);
  await audit(req, "bot.emergency_stop", "bot");
  notify("error", "EMERGENCY STOP", `BOT đã bị dừng khẩn cấp bởi ${req.user!.username}`);
  res.json(st);
});

// ================= Danh sách nhóm / cá nhân =================
const listQuery = z.object({
  accountId: objectId.optional(),
  q: z.string().max(100).optional(),
  status: z.enum(["all", "on", "off"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

async function botReplyStats(convIds: Types.ObjectId[]) {
  if (!convIds.length) return new Map<string, { n: number; last: Date }>();
  const rows = await Message.aggregate<{ _id: Types.ObjectId; n: number; last: Date }>([
    { $match: { conversationId: { $in: convIds }, origin: { $in: ["ai", "automation"] } } },
    { $group: { _id: "$conversationId", n: { $sum: 1 }, last: { $max: "$timestamp" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { n: r.n, last: r.last }]));
}

async function onThreadIds(threadType: BotThreadType, accountId?: string) {
  const on = await BotPolicy.find({ threadType, enabled: true, responseMode: { $nin: ["OFF", "MANUAL"] }, ...(accountId ? { accountId } : {}) })
    .select("accountId threadId")
    .lean();
  return on.map((p) => ({ accountId: p.accountId, threadId: p.threadId }));
}

botRouter.get("/groups", validate({ query: listQuery }), async (req: Request, res: Response) => {
  const q = req.query as unknown as z.infer<typeof listQuery>;
  const f: Record<string, unknown> = { kind: "group" };
  if (q.accountId) f.accountId = q.accountId;
  if (q.q) f.$or = [{ name: { $regex: escapeRegex(q.q), $options: "i" } }, { threadId: q.q }];
  if (q.status !== "all") {
    const on = await onThreadIds("GROUP", q.accountId);
    if (q.status === "on") f.$and = [on.length ? { $or: on } : { _id: null }];
    else if (on.length) f.$and = [{ $nor: on }];
  }
  const [rows, total] = await Promise.all([
    Conversation.find(f).sort({ lastMessageAt: -1, name: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<ConversationDoc[]>(),
    Conversation.countDocuments(f),
  ]);
  const pols = rows.length ? await BotPolicy.find({ threadType: "GROUP", $or: rows.map((r) => ({ accountId: r.accountId, threadId: r.threadId })) }).lean<BotPolicyDoc[]>() : [];
  const pm = new Map(pols.map((p) => [`${String(p.accountId)}:${p.threadId}`, p]));
  const stats = await botReplyStats(rows.map((r) => r._id));
  res.json({
    total,
    page: q.page,
    items: rows.map((r) => {
      const p = rows.length ? pm.get(`${String(r.accountId)}:${r.threadId}`) : undefined;
      const st = stats.get(String(r._id));
      return {
        conversationId: String(r._id),
        accountId: String(r.accountId),
        threadId: r.threadId,
        name: r.name || r.threadId,
        avatar: r.avatar,
        totalMember: r.totalMember ?? null,
        groupAdminCount: (r.groupAdminIds ?? []).length,
        lastMessageText: r.lastMessageText,
        lastMessageAt: r.lastMessageAt,
        botReplies: st?.n ?? 0,
        lastBotActivityAt: st?.last ?? null,
        lastBotDecision: r.lastBotDecision?.at ? r.lastBotDecision : null,
        policy: p ? toPolicyDTO(p) : defaultPolicy(String(r.accountId), "GROUP", r.threadId),
        configured: !!p,
      };
    }),
  });
});

botRouter.get(
  "/contacts",
  validate({ query: listQuery.extend({ friendsOnly: z.enum(["true", "false"]).optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as z.infer<typeof listQuery> & { friendsOnly?: string };
    const f: Record<string, unknown> = {};
    if (q.accountId) f.accountId = q.accountId;
    if (q.friendsOnly === "true") f.isFriend = true;
    if (q.q) f.$or = [{ displayName: { $regex: escapeRegex(q.q), $options: "i" } }, { zaloUid: q.q }];
    if (q.status !== "all") {
      const on = (await onThreadIds("USER", q.accountId)).map((o) => ({ accountId: o.accountId, zaloUid: o.threadId }));
      if (q.status === "on") f.$and = [on.length ? { $or: on } : { _id: null }];
      else if (on.length) f.$and = [{ $nor: on }];
    }
    const [rows, total] = await Promise.all([
      Contact.find(f).sort({ lastInteractionAt: -1, displayName: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Contact.countDocuments(f),
    ]);
    const or = rows.map((r) => ({ accountId: r.accountId, threadId: r.zaloUid }));
    const [pols, convs] = await Promise.all([
      or.length ? BotPolicy.find({ threadType: "USER", $or: or }).lean<BotPolicyDoc[]>() : Promise.resolve([]),
      or.length ? Conversation.find({ kind: "user", $or: or }).lean<ConversationDoc[]>() : Promise.resolve([]),
    ]);
    const pm = new Map(pols.map((p) => [`${String(p.accountId)}:${p.threadId}`, p]));
    const cm = new Map(convs.map((c) => [`${String(c.accountId)}:${c.threadId}`, c]));
    const notes = await CustomerNote.aggregate<{ _id: Types.ObjectId; text: string; n: number }>([
      { $match: { conversationId: { $in: convs.map((c) => c._id) } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$conversationId", text: { $first: "$text" }, n: { $sum: 1 } } },
    ]);
    const nm = new Map(notes.map((n) => [String(n._id), n]));
    const stats = await botReplyStats(convs.map((c) => c._id));
    res.json({
      total,
      page: q.page,
      items: rows.map((r) => {
        const k = `${String(r.accountId)}:${r.zaloUid}`;
        const p = pm.get(k);
        const c = cm.get(k);
        return {
          contactId: String(r._id),
          conversationId: c ? String(c._id) : null,
          accountId: String(r.accountId),
          threadId: r.zaloUid,
          name: r.displayName || r.zaloName || r.zaloUid,
          zaloName: r.zaloName,
          avatar: r.avatar,
          isFriend: r.isFriend,
          isPrivate: !!r.isPrivate,
          tags: r.tags ?? [],
          lastMessageText: c?.lastMessageText,
          lastMessageAt: c?.lastMessageAt ?? null,
          note: c ? (nm.get(String(c._id))?.text ?? null) : null,
          botReplies: c ? (stats.get(String(c._id))?.n ?? 0) : 0,
          lastBotDecision: c?.lastBotDecision?.at ? c.lastBotDecision : null,
          policy: p ? toPolicyDTO(p) : defaultPolicy(String(r.accountId), "USER", r.zaloUid),
          configured: !!p,
        };
      }),
    });
  },
);

// ================= Policies =================
botRouter.get(
  "/policies",
  validate({ query: z.object({ accountId: objectId.optional(), threadType: threadTypeSchema.optional(), enabled: z.enum(["true", "false"]).optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as { accountId?: string; threadType?: string; enabled?: string };
    const f: Record<string, unknown> = {};
    if (q.accountId) f.accountId = q.accountId;
    if (q.threadType) f.threadType = q.threadType;
    if (q.enabled) f.enabled = q.enabled === "true";
    const rows = await BotPolicy.find(f).sort({ updatedAt: -1 }).limit(2000).lean<BotPolicyDoc[]>();
    res.json({ items: rows.map(toPolicyDTO) });
  },
);

botRouter.get(
  "/policies/:threadType/:threadId",
  validate({ params: tparams, query: z.object({ accountId: objectId }) }),
  async (req: Request, res: Response) => {
    const accountId = await requireAccount((req.query as { accountId: string }).accountId);
    const { threadType, threadId } = tp(req);
    const p = await getPolicy(accountId, threadType, threadId);
    res.json(p ? { ...toPolicyDTO(p), configured: true } : { ...defaultPolicy(accountId, threadType, threadId), configured: false });
  },
);

botRouter.patch(
  "/policies/:threadType/:threadId",
  adminOnly,
  validate({ params: tparams, body: policyPatchSchema.extend({ accountId: objectId }) }),
  async (req: Request, res: Response) => {
    const { accountId: rawAcc, ...patch } = req.body as PolicyPatch & { accountId: string };
    const accountId = await requireAccount(rawAcc);
    const { threadType, threadId } = tp(req);
    const dto = await updatePolicy(accountId, threadType, threadId, patch);
    await audit(req, "bot.policy.update", `${threadType}:${threadId}`, { accountId, keys: Object.keys(patch), enabled: patch.enabled, responseMode: patch.responseMode });
    res.json(dto);
  },
);

botRouter.post(
  "/policies/bulk-update",
  adminOnly,
  validate({
    body: z.object({
      targets: z.array(z.object({ accountId: objectId, threadType: threadTypeSchema, threadId: threadIdSchema })).max(1000).default([]),
      patch: policyPatchSchema.default({}),
      /** Tắt toàn bộ BOT nhóm hoặc cá nhân */
      disableAll: threadTypeSchema.optional(),
      accountId: objectId.optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const b = req.body as { targets: { accountId: string; threadType: BotThreadType; threadId: string }[]; patch: PolicyPatch; disableAll?: BotThreadType; accountId?: string };
    if (b.disableAll) {
      const out = await disableAll(b.disableAll, b.accountId);
      await audit(req, "bot.policy.disable_all", b.disableAll, { count: out.length, accountId: b.accountId });
      return void res.json({ updated: out.length });
    }
    if (!b.targets.length) throw badRequest("Chưa chọn cuộc trò chuyện");
    for (const acc of new Set(b.targets.map((t) => t.accountId))) await requireAccount(acc);
    const out = await bulkUpdate(b.targets, b.patch);
    await audit(req, "bot.policy.bulk_update", "bulk", { count: out.length, keys: Object.keys(b.patch), enabled: b.patch.enabled });
    res.json({ updated: out.length });
  },
);

/** Đồng bộ nhóm/bạn bè từ Zalo và tạo policy mặc định OFF cho thread chưa có */
botRouter.post("/policies/sync", adminOnly, validate({ body: z.object({ accountId: objectId }) }), async (req: Request, res: Response) => {
  const accountId = await requireAccount((req.body as { accountId: string }).accountId);
  const s = zaloManager.peek(accountId);
  let synced: { friends: number; groups: number } | null = null;
  let syncError: string | null = null;
  if (s?.isOnline) {
    try {
      synced = await zaloManager.syncContacts(accountId);
    } catch (e) {
      syncError = String((e as Error).message ?? e);
    }
  } else syncError = "Tài khoản chưa online – chỉ tạo policy cho dữ liệu đã có";
  const convs = await Conversation.find({ accountId }).select("kind threadId").lean();
  const created = await ensureDefaultPolicies(
    accountId,
    convs.map((c) => ({ threadType: c.kind === "group" ? ("GROUP" as const) : ("USER" as const), threadId: c.threadId })),
  );
  await audit(req, "bot.policy.sync", accountId, { synced, created });
  void emitStatus().catch(() => undefined);
  res.json({ synced, created, error: syncError });
});

botRouter.post(
  "/policies/:threadType/:threadId/takeover",
  validate({ params: tparams, body: z.object({ accountId: objectId, minutes: z.union([z.literal(0.5), z.literal(1), z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.null()]).optional() }) }),
  async (req: Request, res: Response) => {
    const b = req.body as { accountId: string; minutes?: number | null };
    // không chỉ định => theo cài đặt "Khi quản trị viên chat thủ công, tạm dừng BOT" (0 = không tạm dừng => dùng 1 phút)
    if (b.minutes === undefined) {
      const m = (await getSettings()).humanTakeoverMinutes;
      b.minutes = m < 0 ? null : m === 0 ? 1 : m;
    }
    const accountId = await requireAccount(b.accountId);
    const { threadType, threadId } = tp(req);
    const dto = await takeover(accountId, threadType, threadId, b.minutes ?? null);
    await audit(req, "bot.takeover", `${threadType}:${threadId}`, { minutes: b.minutes ?? "indefinite" });
    res.json(dto);
  },
);

botRouter.post(
  "/policies/:threadType/:threadId/resume",
  validate({ params: tparams, body: z.object({ accountId: objectId }) }),
  async (req: Request, res: Response) => {
    const accountId = await requireAccount((req.body as { accountId: string }).accountId);
    const { threadType, threadId } = tp(req);
    const dto = await resume(accountId, threadType, threadId);
    await audit(req, "bot.resume", `${threadType}:${threadId}`);
    res.json(dto);
  },
);

// ================= Nhật ký BOT =================
botRouter.get(
  "/logs",
  validate({
    query: z.object({
      conversationId: objectId.optional(),
      accountId: objectId.optional(),
      reason: z.string().max(40).optional(),
      allowed: z.enum(["true", "false"]).optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { conversationId?: string; accountId?: string; reason?: string; allowed?: string; page: number; limit: number };
    const f: Record<string, unknown> = {};
    if (q.conversationId) f.conversationId = q.conversationId;
    if (q.accountId) f.accountId = q.accountId;
    if (q.reason) f.reason = q.reason;
    if (q.allowed) f.allowed = q.allowed === "true";
    const [rows, total] = await Promise.all([BotLog.find(f).sort({ at: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), BotLog.countDocuments(f)]);
    const convs = await Conversation.find({ _id: { $in: rows.map((r) => r.conversationId).filter((x) => x && Types.ObjectId.isValid(x)) } }).select("name threadId").lean();
    const names = new Map(convs.map((c) => [String(c._id), c.name || c.threadId]));
    res.json({ total, items: rows.map((r) => ({ ...r, id: String(r._id), _id: undefined, conversationName: names.get(String(r.conversationId)) ?? "" })) });
  },
);

