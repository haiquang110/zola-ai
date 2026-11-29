import { Router, type Request, type Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { GUARD_FEATURES, GUARD_MODES, GUARD_PENALTIES, type GuardRepeat } from "@qza/shared";
import { Conversation, GroupGuard, GuardLog, GuardSchedule, GuardViolation, ZaloAccount } from "../../database/models.js";
import { adminOnly } from "../../middleware/auth.js";
import { objectId, param, validate } from "../../middleware/validate.js";
import { badRequest, notFound } from "../../utils/errors.js";
import { audit } from "../system/audit.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import {
  applyPenalty,
  dismissViolation,
  getGuard,
  groupAdminInfo,
  groupStats,
  guardLog,
  invalidateAdminCache,
  memberAction,
  nextRun,
  restoreGroupInfo,
  scheduleDTO,
  snapshotGroupInfo,
  tagAll,
  updateGuard,
  violationDTO,
  type MemberAction,
} from "./guardian.service.js";
import { zcaCapabilities } from "./zca.capabilities.js";

/** Group Guardian – /api/guardian. Thao tác thay đổi chỉ dành cho admin; mọi thao tác Zalo kiểm tra quyền trưởng/phó trước. */
export const guardianRouter = Router();

const gp = z.object({ accountId: objectId, groupId: z.string().regex(/^\d{1,30}$/) });
const user = (req: Request) => (req as Request & { user?: { username?: string } }).user?.username ?? "admin";
const g = (req: Request) => ({ accountId: param(req, "accountId"), groupId: param(req, "groupId") });
const uidList = z.array(z.string().regex(/^-?\d{1,30}$/)).min(1).max(50);

async function requireAccount(accountId: string) {
  if (!(await ZaloAccount.exists({ _id: accountId }))) throw notFound("Không tìm thấy tài khoản Zalo");
}

// ---------- tổng quan ----------
guardianRouter.get("/capabilities", async (_req: Request, res: Response) => {
  res.json(await zcaCapabilities());
});

/** Danh sách nhóm + trạng thái Guardian + số vi phạm chờ xử lý */
guardianRouter.get(
  "/groups",
  validate({ query: z.object({ accountId: objectId.optional(), q: z.string().max(100).optional() }) }),
  async (req: Request, res: Response) => {
    const q = req.query as { accountId?: string; q?: string };
    const f: Record<string, unknown> = { kind: "group" };
    if (q.accountId) f.accountId = q.accountId;
    if (q.q) f.name = { $regex: q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    const convs = await Conversation.find(f).sort({ lastMessageAt: -1, name: 1 }).limit(300).select("accountId threadId name avatar totalMember lastMessageAt").lean();
    if (!convs.length) return void res.json({ items: [] });
    const guards = await GroupGuard.find({ $or: convs.map((c) => ({ accountId: c.accountId, groupId: c.threadId })) }).select("accountId groupId enabled").lean();
    const pending = await GuardViolation.aggregate<{ _id: { a: Types.ObjectId; g: string }; n: number }>([
      { $match: { status: "pending" } },
      { $group: { _id: { a: "$accountId", g: "$groupId" }, n: { $sum: 1 } } },
    ]);
    const gm = new Map(guards.map((x) => [`${String(x.accountId)}:${x.groupId}`, x.enabled]));
    const pm = new Map(pending.map((x) => [`${String(x._id.a)}:${x._id.g}`, x.n]));
    res.json({
      items: convs.map((c) => ({
        accountId: String(c.accountId),
        groupId: c.threadId,
        name: c.name || c.threadId,
        avatar: c.avatar ?? undefined,
        totalMember: c.totalMember ?? undefined,
        guardEnabled: !!gm.get(`${String(c.accountId)}:${c.threadId}`),
        pendingViolations: pm.get(`${String(c.accountId)}:${c.threadId}`) ?? 0,
      })),
    });
  },
);

// ---------- cấu hình ----------
guardianRouter.get("/:accountId/:groupId/config", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  res.json(await getGuard(accountId, groupId));
});

const featureSchema = z.object({
  mode: z.enum(GUARD_MODES).optional(),
  penalty: z.enum(GUARD_PENALTIES).optional(),
  params: z.record(z.union([z.string().max(1000), z.number(), z.boolean()])).optional(),
});
const list = (max = 500) => z.array(z.string().trim().min(1).max(200)).max(max);
guardianRouter.patch(
  "/:accountId/:groupId/config",
  adminOnly,
  validate({
    params: gp,
    body: z.object({
      enabled: z.boolean().optional(),
      features: z.record(z.enum(GUARD_FEATURES), featureSchema).optional(),
      warnLimit: z.number().int().min(1).max(20).optional(),
      warnLimitAction: z.enum(["none", "kick", "ban"]).optional(),
      warnWindowHours: z.number().int().min(1).max(24 * 90).optional(),
      whitelistUsers: list().optional(),
      blacklistUsers: list().optional(),
      bannedKeywords: list(1000).optional(),
      allowedDomains: list().optional(),
      blockedDomains: list().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    await requireAccount(accountId);
    const dto = await updateGuard(accountId, groupId, req.body as never);
    await audit(req, "guardian.update", `${accountId}:${groupId}`, req.body as Record<string, unknown>);
    res.json(dto);
  },
);

// ---------- thông tin nhóm & thành viên ----------
guardianRouter.get("/:accountId/:groupId/info", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  res.json(await groupAdminInfo(accountId, groupId));
});

const ACTIONS = ["kick", "ban", "unban", "deputy", "undeputy", "owner", "approve", "reject", "add"] as const;
guardianRouter.post(
  "/:accountId/:groupId/members/:action",
  adminOnly,
  validate({ params: gp.extend({ action: z.enum(ACTIONS) }), body: z.object({ memberIds: uidList }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const action = param(req, "action") as MemberAction;
    const { memberIds } = req.body as { memberIds: string[] };
    const r = await memberAction(accountId, groupId, action, memberIds, `dashboard:${user(req)}`);
    await audit(req, `guardian.member.${action}`, `${accountId}:${groupId}`, { memberIds });
    res.json(r);
  },
);

guardianRouter.get("/:accountId/:groupId/blocked", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  const r = await zaloManager.get(accountId).blockedMembers(groupId);
  res.json({ items: (r.blocked_members ?? []).map((m) => ({ id: String(m.id), name: m.dName || m.zaloName, avatar: m.avatar })), hasMore: !!r.has_more });
});

guardianRouter.get("/:accountId/:groupId/pending", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  const r = await zaloManager.get(accountId).pendingMembers(groupId);
  res.json({ items: (r.users ?? []).map((u) => ({ id: String(u.uid), name: u.dpn, avatar: u.avatar })) });
});

// ---------- cài đặt nhóm / khóa chat / link ----------
const SETTING_KEYS = ["blockName", "signAdminMsg", "setTopicOnly", "enableMsgHistory", "joinAppr", "lockCreatePost", "lockCreatePoll", "lockSendMsg", "lockViewMember"] as const;
guardianRouter.post(
  "/:accountId/:groupId/settings",
  adminOnly,
  validate({ params: gp, body: z.object(Object.fromEntries(SETTING_KEYS.map((k) => [k, z.boolean().optional()]))) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const session = zaloManager.get(accountId);
    // updateGroupSettings ghi đè toàn bộ => trộn với cài đặt hiện tại
    const cur = (await session.groupInfo(groupId)).setting ?? ({} as Record<string, number>);
    const merged = Object.fromEntries(SETTING_KEYS.map((k) => [k, (req.body as Record<string, boolean | undefined>)[k] ?? !!(cur as unknown as Record<string, number>)[k]]));
    const info = await groupAdminInfo(accountId, groupId);
    if (info.botRole === "member") throw badRequest("Tài khoản BOT không phải trưởng/phó nhóm nên không đổi được cài đặt");
    await session.updateGroupSettings(groupId, merged);
    invalidateAdminCache(accountId, groupId);
    await guardLog(accountId, groupId, "settings", `Cập nhật cài đặt nhóm: ${Object.keys(req.body as object).join(", ")} (dashboard:${user(req)})`);
    await audit(req, "guardian.settings", `${accountId}:${groupId}`, req.body as Record<string, unknown>);
    res.json({ ok: true, setting: merged });
  },
);

guardianRouter.get("/:accountId/:groupId/link", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  res.json(await zaloManager.get(accountId).groupLink(groupId));
});
guardianRouter.post(
  "/:accountId/:groupId/link/:op",
  adminOnly,
  validate({ params: gp.extend({ op: z.enum(["enable", "disable"]) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const s = zaloManager.get(accountId);
    const op = param(req, "op");
    const r = op === "enable" ? await s.enableGroupLink(groupId) : await s.disableGroupLink(groupId);
    await guardLog(accountId, groupId, `link_${op}`, op === "enable" ? "Đã tạo link tham gia mới" : "Đã tắt link tham gia nhóm");
    await audit(req, `guardian.link.${op}`, `${accountId}:${groupId}`);
    res.json(r || { ok: true });
  },
);

guardianRouter.post(
  "/:accountId/:groupId/name",
  adminOnly,
  validate({ params: gp, body: z.object({ name: z.string().trim().min(1).max(100) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const info = await groupAdminInfo(accountId, groupId);
    if (info.botRole === "member" && info.setting.blockName) throw badRequest("Nhóm đang chặn thành viên đổi tên – tài khoản BOT không phải trưởng/phó");
    await zaloManager.get(accountId).renameGroup(groupId, (req.body as { name: string }).name);
    await guardLog(accountId, groupId, "rename", `Đổi tên nhóm thành "${(req.body as { name: string }).name}" (dashboard:${user(req)})`);
    res.json({ ok: true });
  },
);

guardianRouter.post("/:accountId/:groupId/protect/snapshot", adminOnly, validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  res.json(await snapshotGroupInfo(accountId, groupId));
});
guardianRouter.post(
  "/:accountId/:groupId/protect/restore",
  adminOnly,
  validate({ params: gp, body: z.object({ what: z.enum(["name", "avatar"]) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    await restoreGroupInfo(accountId, groupId, (req.body as { what: "name" | "avatar" }).what, `dashboard:${user(req)}`);
    res.json({ ok: true });
  },
);

// ---------- tag all ----------
guardianRouter.post(
  "/:accountId/:groupId/tag-all",
  adminOnly,
  validate({ params: gp, body: z.object({ text: z.string().trim().min(1).max(2000) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    await tagAll(accountId, groupId, (req.body as { text: string }).text, `dashboard:${user(req)}`);
    await audit(req, "guardian.tag_all", `${accountId}:${groupId}`);
    res.json({ ok: true });
  },
);

// ---------- bảng tin: ghi chú / bình chọn / nhắc hẹn ----------
guardianRouter.get("/:accountId/:groupId/board", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  const s = zaloManager.get(accountId);
  const [board, reminders] = await Promise.allSettled([s.listBoard(groupId), s.listReminders(groupId)]);
  res.json({
    board: board.status === "fulfilled" ? board.value.items ?? [] : [],
    boardError: board.status === "rejected" ? String((board.reason as Error)?.message ?? board.reason) : null,
    reminders: reminders.status === "fulfilled" ? reminders.value ?? [] : [],
    remindersError: reminders.status === "rejected" ? String((reminders.reason as Error)?.message ?? reminders.reason) : null,
  });
});
guardianRouter.post(
  "/:accountId/:groupId/notes",
  adminOnly,
  validate({ params: gp, body: z.object({ title: z.string().trim().min(1).max(2000), pin: z.boolean().default(false), topicId: z.string().max(40).optional() }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const b = req.body as { title: string; pin: boolean; topicId?: string };
    const s = zaloManager.get(accountId);
    const r = b.topicId ? await s.editNote(groupId, b.topicId, b.title, b.pin) : await s.createNote(groupId, b.title, b.pin);
    await guardLog(accountId, groupId, b.topicId ? "note_edit" : "note_create", `${b.topicId ? "Sửa" : "Tạo"} ghi chú${b.pin ? " (ghim)" : ""}: "${b.title.slice(0, 80)}"`);
    res.json(r);
  },
);
guardianRouter.post(
  "/:accountId/:groupId/polls",
  adminOnly,
  validate({
    params: gp,
    body: z.object({
      question: z.string().trim().min(1).max(500),
      options: z.array(z.string().trim().min(1).max(200)).min(2).max(30),
      expiredTime: z.number().int().min(0).optional(),
      allowMultiChoices: z.boolean().optional(),
      allowAddNewOption: z.boolean().optional(),
      hideVotePreview: z.boolean().optional(),
      isAnonymous: z.boolean().optional(),
    }),
  }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const r = await zaloManager.get(accountId).createPoll(groupId, req.body as never);
    await guardLog(accountId, groupId, "poll_create", `Tạo bình chọn: "${(req.body as { question: string }).question.slice(0, 80)}"`);
    res.json(r);
  },
);
guardianRouter.post(
  "/:accountId/:groupId/polls/:pollId/lock",
  adminOnly,
  validate({ params: gp.extend({ pollId: z.coerce.number().int().positive() }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    await zaloManager.get(accountId).lockPoll(Number(param(req, "pollId")));
    await guardLog(accountId, groupId, "poll_lock", `Khóa bình chọn #${param(req, "pollId")}`);
    res.json({ ok: true });
  },
);
guardianRouter.post(
  "/:accountId/:groupId/reminders",
  adminOnly,
  validate({
    params: gp,
    body: z.object({ title: z.string().trim().min(1).max(500), startTime: z.number().int().positive(), repeat: z.number().int().min(0).max(3).default(0), emoji: z.string().max(8).optional() }),
  }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const r = await zaloManager.get(accountId).createReminder(groupId, req.body as never);
    await guardLog(accountId, groupId, "reminder_create", `Tạo nhắc hẹn: "${(req.body as { title: string }).title.slice(0, 80)}"`);
    res.json(r);
  },
);
guardianRouter.delete(
  "/:accountId/:groupId/reminders/:reminderId",
  adminOnly,
  validate({ params: gp.extend({ reminderId: z.string().regex(/^\d{1,30}$/) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    await zaloManager.get(accountId).removeReminder(groupId, param(req, "reminderId"));
    await guardLog(accountId, groupId, "reminder_remove", `Xóa nhắc hẹn #${param(req, "reminderId")}`);
    res.json({ ok: true });
  },
);

// ---------- hẹn giờ thông báo ----------
guardianRouter.get("/:accountId/:groupId/schedules", validate({ params: gp }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  const rows = await GuardSchedule.find({ accountId, groupId }).sort({ nextRunAt: 1, createdAt: -1 }).lean();
  res.json({ items: rows.map(scheduleDTO) });
});
const scheduleBody = z.object({
  text: z.string().trim().min(1).max(2000),
  mentionAll: z.boolean().default(false),
  repeat: z.enum(["none", "daily", "weekly"]).default("none"),
  runAt: z.string().datetime(),
  enabled: z.boolean().default(true),
});
guardianRouter.post("/:accountId/:groupId/schedules", adminOnly, validate({ params: gp, body: scheduleBody }), async (req: Request, res: Response) => {
  const { accountId, groupId } = g(req);
  const b = req.body as z.infer<typeof scheduleBody>;
  const runAt = new Date(b.runAt);
  const next = runAt.getTime() > Date.now() ? runAt : nextRun(runAt, b.repeat as GuardRepeat);
  if (!next) throw badRequest("Thời điểm gửi đã qua");
  const s = await GuardSchedule.create({ accountId, groupId, text: b.text, mentionAll: b.mentionAll, repeat: b.repeat, enabled: b.enabled, nextRunAt: next, createdBy: user(req) });
  await audit(req, "guardian.schedule.create", `${accountId}:${groupId}`);
  res.status(201).json(scheduleDTO(s.toObject()));
});
guardianRouter.patch(
  "/schedules/:id",
  adminOnly,
  validate({ params: z.object({ id: objectId }), body: scheduleBody.partial() }),
  async (req: Request, res: Response) => {
    const b = req.body as Partial<z.infer<typeof scheduleBody>>;
    const set: Record<string, unknown> = { ...b };
    delete set.runAt;
    if (b.runAt) {
      const runAt = new Date(b.runAt);
      set.nextRunAt = runAt.getTime() > Date.now() ? runAt : nextRun(runAt, (b.repeat ?? "none") as GuardRepeat);
    }
    const s = await GuardSchedule.findByIdAndUpdate(param(req), { $set: set }, { new: true }).lean();
    if (!s) throw notFound();
    res.json(scheduleDTO(s));
  },
);
guardianRouter.delete("/schedules/:id", adminOnly, validate({ params: z.object({ id: objectId }) }), async (req: Request, res: Response) => {
  await GuardSchedule.deleteOne({ _id: param(req) });
  res.json({ ok: true });
});

// ---------- vi phạm & nhật ký ----------
guardianRouter.get(
  "/violations",
  validate({
    query: z.object({
      accountId: objectId.optional(),
      groupId: z.string().max(30).optional(),
      status: z.enum(["pending", "actioned", "dismissed", "failed"]).optional(),
      userId: z.string().max(30).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(100),
    }),
  }),
  async (req: Request, res: Response) => {
    const q = req.query as unknown as { accountId?: string; groupId?: string; status?: string; userId?: string; limit: number };
    const f: Record<string, unknown> = {};
    if (q.accountId) f.accountId = q.accountId;
    if (q.groupId) f.groupId = q.groupId;
    if (q.status) f.status = q.status;
    if (q.userId) f.userId = q.userId;
    const rows = await GuardViolation.find(f).sort({ createdAt: -1 }).limit(q.limit).lean();
    res.json({ items: rows.map((v) => violationDTO(v as never)) });
  },
);
guardianRouter.post(
  "/violations/:id/resolve",
  adminOnly,
  validate({ params: z.object({ id: objectId }), body: z.object({ action: z.enum([...GUARD_PENALTIES, "dismiss"]) }) }),
  async (req: Request, res: Response) => {
    const { action } = req.body as { action: (typeof GUARD_PENALTIES)[number] | "dismiss" };
    const r = action === "dismiss" ? await dismissViolation(param(req), user(req)) : await applyPenalty(param(req), action, `dashboard:${user(req)}`);
    await audit(req, "guardian.violation.resolve", param(req), { action });
    res.json(r);
  },
);

guardianRouter.get(
  "/:accountId/:groupId/logs",
  validate({ params: gp, query: z.object({ limit: z.coerce.number().int().min(1).max(300).default(100) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    const rows = await GuardLog.find({ accountId, groupId }).sort({ createdAt: -1 }).limit(Number((req.query as { limit?: number }).limit ?? 100)).lean();
    res.json({
      items: rows.map((l) => ({
        id: String(l._id),
        accountId: String(l.accountId),
        groupId: l.groupId,
        type: l.type,
        level: l.level ?? "info",
        message: l.message ?? "",
        actorId: l.actorId ?? null,
        targetIds: l.targetIds ?? [],
        createdAt: (l.createdAt as Date).toISOString(),
      })),
    });
  },
);

guardianRouter.get(
  "/:accountId/:groupId/stats",
  validate({ params: gp, query: z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }) }),
  async (req: Request, res: Response) => {
    const { accountId, groupId } = g(req);
    res.json(await groupStats(accountId, groupId, Number((req.query as { days?: number }).days ?? 7)));
  },
);
