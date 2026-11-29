/**
 * Group Guardian – bảo vệ & quản trị nhóm Zalo, cấu hình độc lập từng nhóm.
 *
 * Nguyên tắc an toàn:
 * - Mọi chức năng mặc định OFF. MANUAL chỉ phát hiện + ghi nhận; AUTO mới tự xử lý.
 * - Hành động tự động chỉ chạy khi: MASTER BOT bật, tài khoản cho phép BOT, Guardian của nhóm bật, chức năng ở AUTO.
 * - Không bao giờ xử lý trưởng/phó nhóm, chính tài khoản BOT, hoặc người trong whitelist.
 * - Kiểm tra vai trò của tài khoản BOT trong nhóm (trưởng/phó) trước khi xóa tin / kick / ban / duyệt.
 * - Độc lập với AI Chat (BotPolicy): tin của Guardian gửi với origin "guardian".
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import {
  GUARD_FEATURE_INFO,
  GUARD_FEATURES,
  GUARD_PENALTY_LABEL,
  type GroupAdminInfoDTO,
  type GroupGuardDTO,
  type GroupRole,
  type GuardFeature,
  type GuardFeatureConfig,
  type GuardLogDTO,
  type GuardPenalty,
  type GuardRepeat,
  type GuardScheduleDTO,
  type GuardViolationDTO,
  type MessageDTO,
} from "@qza/shared";
import { env } from "../../config/env.js";
import { Conversation, GroupGuard, GuardLog, GuardSchedule, GuardViolation, Message, ZaloAccount } from "../../database/models.js";
import { errMsg, forbidden, notFound, unavailable } from "../../utils/errors.js";
import { bus } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { getVisionProvider } from "../ai/providers/registry.js";
import { sendToConversation } from "../chat/chat.service.js";
import { downloadZaloFile } from "../media/media.service.js";
import { recordError } from "../system/audit.js";
import { getSettings } from "../system/settings.service.js";
import { zaloManager } from "../zalo/zalo.manager.js";
import type { NormalizedGroupEvent } from "../zalo/zalo.session.js";
import { detectContent, SpamTracker, type Detection } from "./guardian.detect.js";

const GUARD_DIR = path.join(env.storageDir, "guard");
const TMP_DIR = path.join(env.storageDir, "tmp");

// ---------------------------------------------------------------- cấu hình mặc định
export const DEFAULT_FEATURES: Record<GuardFeature, GuardFeatureConfig> = {
  antiSpam: { mode: "OFF", penalty: "delete_warn", params: { maxMessages: 6, windowSec: 10, maxDuplicates: 3 } },
  antiLink: { mode: "OFF", penalty: "delete_warn", params: { blockAllLinks: true, blockZaloInvite: true, blockAdWords: true } },
  badWords: { mode: "OFF", penalty: "delete_warn", params: { useDefaultList: true } },
  sensitiveImage: { mode: "OFF", penalty: "delete_warn", params: {} },
  textOnly: { mode: "OFF", penalty: "delete", params: { allowStickers: false } },
  recallDetect: { mode: "OFF", penalty: "none", params: {} },
  memberApproval: { mode: "OFF", penalty: "none", params: { rejectBlacklisted: true, kickBlacklistedOnJoin: false } },
  welcome: { mode: "OFF", penalty: "none", params: { text: "Chào mừng {name} đã tham gia nhóm {group}! 🎉 Vui lòng đọc nội quy nhóm nhé." } },
  leaveNotice: { mode: "OFF", penalty: "none", params: { text: "{name} đã rời nhóm.", kickedText: "{name} đã bị mời ra khỏi nhóm." } },
  protectInfo: { mode: "OFF", penalty: "none", params: {} },
};
/** Chức năng có hình thức phạt ảnh hưởng tới thành viên */
const PENALTY_FEATURES = GUARD_FEATURES.filter((f) => GUARD_FEATURE_INFO[f].hasPenalty);

type GuardLean = {
  _id: Types.ObjectId;
  accountId: Types.ObjectId;
  groupId: string;
  enabled?: boolean;
  features?: Record<string, Partial<GuardFeatureConfig>> | Map<string, Partial<GuardFeatureConfig>>;
  warnLimit?: number;
  warnLimitAction?: "none" | "kick" | "ban";
  warnWindowHours?: number;
  whitelistUsers?: string[];
  blacklistUsers?: string[];
  bannedKeywords?: string[];
  allowedDomains?: string[];
  blockedDomains?: string[];
  protectedName?: string | null;
  protectedAvatar?: boolean;
  updatedAt?: Date;
};

function toGuardDTO(accountId: string, groupId: string, g: GuardLean | null): GroupGuardDTO {
  const raw = g?.features instanceof Map ? Object.fromEntries(g.features) : (g?.features ?? {});
  const features = {} as Record<GuardFeature, GuardFeatureConfig>;
  for (const f of GUARD_FEATURES) {
    const d = DEFAULT_FEATURES[f];
    const r = (raw as Record<string, Partial<GuardFeatureConfig>>)[f] ?? {};
    features[f] = { mode: r.mode ?? d.mode, penalty: r.penalty ?? d.penalty, params: { ...d.params, ...(r.params ?? {}) } };
  }
  return {
    accountId,
    groupId,
    enabled: !!g?.enabled,
    features,
    warnLimit: g?.warnLimit ?? 3,
    warnLimitAction: g?.warnLimitAction ?? "none",
    warnWindowHours: g?.warnWindowHours ?? 24,
    whitelistUsers: g?.whitelistUsers ?? [],
    blacklistUsers: g?.blacklistUsers ?? [],
    bannedKeywords: g?.bannedKeywords ?? [],
    allowedDomains: g?.allowedDomains ?? [],
    blockedDomains: g?.blockedDomains ?? [],
    protectedName: g?.protectedName ?? null,
    protectedAvatar: !!g?.protectedAvatar,
    updatedAt: g?.updatedAt ? new Date(g.updatedAt).toISOString() : null,
  };
}

const guardCache = new Map<string, { at: number; dto: GroupGuardDTO }>();
const gkey = (accountId: string, groupId: string) => `${accountId}:${groupId}`;

export async function getGuard(accountId: string, groupId: string): Promise<GroupGuardDTO> {
  const k = gkey(accountId, groupId);
  const hit = guardCache.get(k);
  if (hit && Date.now() - hit.at < 30_000) return hit.dto;
  const g = await GroupGuard.findOne({ accountId, groupId }).lean<GuardLean>();
  const dto = toGuardDTO(accountId, groupId, g);
  guardCache.set(k, { at: Date.now(), dto });
  return dto;
}

export type GuardPatch = Partial<Omit<GroupGuardDTO, "accountId" | "groupId" | "features" | "updatedAt" | "protectedAvatar">> & {
  features?: Partial<Record<GuardFeature, Partial<GuardFeatureConfig>>>;
};

export async function updateGuard(accountId: string, groupId: string, patch: GuardPatch): Promise<GroupGuardDTO> {
  const cur = await getGuard(accountId, groupId);
  const set: Record<string, unknown> = {};
  for (const k of ["enabled", "warnLimit", "warnLimitAction", "warnWindowHours", "whitelistUsers", "blacklistUsers", "bannedKeywords", "allowedDomains", "blockedDomains", "protectedName"] as const) {
    if (patch[k] !== undefined) set[k] = patch[k];
  }
  for (const [f, v] of Object.entries(patch.features ?? {}) as [GuardFeature, Partial<GuardFeatureConfig>][]) {
    if (!GUARD_FEATURES.includes(f) || !v) continue;
    const merged: GuardFeatureConfig = {
      mode: v.mode ?? cur.features[f].mode,
      penalty: v.penalty ?? cur.features[f].penalty,
      params: { ...cur.features[f].params, ...(v.params ?? {}) },
    };
    set[`features.${f}`] = merged;
  }
  await GroupGuard.updateOne({ accountId, groupId }, { $set: set }, { upsert: true });
  guardCache.delete(gkey(accountId, groupId));
  const dto = await getGuard(accountId, groupId);
  bus.emit("guardian.event", { kind: "config", accountId, groupId });
  return dto;
}

// ---------------------------------------------------------------- quyền trong nhóm
type AdminInfo = { ownerId: string; adminIds: string[]; ownUid: string; botRole: GroupRole; name: string; avatar?: string; at: number };
const adminCache = new Map<string, AdminInfo>();

export function invalidateAdminCache(accountId: string, groupId: string) {
  adminCache.delete(gkey(accountId, groupId));
}

export const roleOf = (uid: string, ownerId: string, adminIds: string[]): GroupRole =>
  uid && uid === ownerId ? "owner" : adminIds.includes(uid) ? "deputy" : "member";

export async function getAdminInfo(accountId: string, groupId: string, fresh = false): Promise<AdminInfo> {
  const k = gkey(accountId, groupId);
  const hit = adminCache.get(k);
  if (!fresh && hit && Date.now() - hit.at < 5 * 60_000) return hit;
  const session = zaloManager.get(accountId);
  const g = await session.groupInfo(groupId);
  const ownUid = session.ownUid ?? "";
  const adminIds = (g.adminIds ?? []).map(String);
  const info: AdminInfo = {
    ownerId: String(g.creatorId ?? ""),
    adminIds,
    ownUid,
    botRole: roleOf(ownUid, String(g.creatorId ?? ""), adminIds),
    name: g.name,
    avatar: g.fullAvt || g.avt,
    at: Date.now(),
  };
  adminCache.set(k, info);
  // đồng bộ quyền quản trị nhóm cho BotPolicy (lệnh /ai pause...)
  void Conversation.updateOne({ accountId, kind: "group", threadId: groupId }, { $set: { groupAdminIds: [...new Set([...adminIds, info.ownerId].filter(Boolean))], name: g.name } }).catch(() => undefined);
  return info;
}

/** Thao tác quản trị cần tài khoản BOT là trưởng/phó nhóm */
async function requireBotAdmin(accountId: string, groupId: string, ownerOnly = false): Promise<AdminInfo> {
  const info = await getAdminInfo(accountId, groupId, true);
  if (ownerOnly ? info.botRole !== "owner" : info.botRole === "member") {
    throw forbidden(ownerOnly ? "Chỉ trưởng nhóm mới thực hiện được thao tác này – tài khoản BOT không phải trưởng nhóm" : "Tài khoản BOT không phải trưởng/phó nhóm nên không có quyền thực hiện");
  }
  return info;
}

const isProtected = (uid: string, info: AdminInfo, guard: GroupGuardDTO) =>
  !uid || uid === info.ownUid || uid === info.ownerId || info.adminIds.includes(uid) || guard.whitelistUsers.includes(uid);

/** Tự động hóa chỉ chạy khi MASTER BOT bật + tài khoản cho phép BOT + Guardian nhóm bật */
async function autoAllowed(accountId: string, guard: GroupGuardDTO): Promise<boolean> {
  if (!guard.enabled) return false;
  if (!(await getSettings()).masterBotEnabled) return false;
  const acc = await ZaloAccount.findById(accountId).select("botEnabled").lean();
  if (!acc || acc.botEnabled === false) return false;
  return !!zaloManager.peek(accountId)?.isOnline;
}

// ---------------------------------------------------------------- log & realtime
function logDTO(l: { _id: unknown; accountId: unknown; groupId: string; type: string; level?: string | null; message?: string | null; actorId?: string | null; targetIds?: string[]; createdAt?: Date }): GuardLogDTO {
  return {
    id: String(l._id),
    accountId: String(l.accountId),
    groupId: l.groupId,
    type: l.type,
    level: (l.level ?? "info") as GuardLogDTO["level"],
    message: l.message ?? "",
    actorId: l.actorId ?? null,
    targetIds: l.targetIds ?? [],
    createdAt: (l.createdAt ?? new Date()).toISOString(),
  };
}

export async function guardLog(accountId: string, groupId: string, type: string, message: string, o: { level?: GuardLogDTO["level"]; actorId?: string; targetIds?: string[] } = {}) {
  try {
    const l = await GuardLog.create({ accountId, groupId, type, message, level: o.level ?? "info", actorId: o.actorId, targetIds: o.targetIds ?? [] });
    bus.emit("guardian.event", { kind: "log", accountId, groupId, log: logDTO(l.toObject()) });
  } catch (e) {
    logger.warn({ err: errMsg(e) }, "Không ghi được guard log");
  }
}

type ViolationLean = {
  _id: Types.ObjectId;
  accountId: Types.ObjectId;
  groupId: string;
  userId: string;
  userName?: string | null;
  feature: string;
  detail?: string | null;
  excerpt?: string | null;
  messageId?: Types.ObjectId | null;
  status: string;
  action?: string | null;
  error?: string | null;
  createdAt: Date;
};
export function violationDTO(v: ViolationLean, groupName?: string): GuardViolationDTO {
  return {
    id: String(v._id),
    accountId: String(v.accountId),
    groupId: v.groupId,
    groupName,
    userId: v.userId,
    userName: v.userName ?? undefined,
    feature: v.feature as GuardFeature,
    detail: v.detail ?? "",
    excerpt: v.excerpt ?? undefined,
    messageId: v.messageId ? String(v.messageId) : null,
    status: v.status as GuardViolationDTO["status"],
    action: (v.action ?? null) as GuardPenalty | null,
    error: v.error ?? null,
    createdAt: new Date(v.createdAt).toISOString(),
  };
}

// ---------------------------------------------------------------- gửi tin của Guardian
async function groupConversationId(accountId: string, groupId: string): Promise<string> {
  const c = await Conversation.findOneAndUpdate(
    { accountId, kind: "group", threadId: groupId },
    { $setOnInsert: { unreadCount: 0, name: "" } },
    { upsert: true, new: true },
  ).lean();
  return String(c!._id);
}

/** Gửi tin vào nhóm (origin "guardian"). `{@uid:name}` trong text sẽ thành tag thành viên. "@All" => tag tất cả */
export async function guardianSend(accountId: string, groupId: string, template: string, sentBy: string) {
  const mentions: { pos: number; uid: string; len: number }[] = [];
  let text = "";
  const re = /\{@([^:}]+):([^}]*)\}/g;
  let last = 0;
  for (const m of template.matchAll(re)) {
    text += template.slice(last, m.index);
    const label = `@${m[2] || "thành viên"}`;
    mentions.push({ pos: text.length, uid: m[1]!, len: label.length });
    text += label;
    last = m.index! + m[0].length;
  }
  text += template.slice(last);
  const conversationId = await groupConversationId(accountId, groupId);
  return sendToConversation({ conversationId, text, origin: "guardian", sentBy, mentions });
}

const tag = (uid: string, name: string) => `{@${uid}:${(name || "thành viên").replace(/[{}]/g, "")}}`;
const fill = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(name|group|count|feature|detail|limit)\}/g, (_, k: string) => vars[k] ?? "");

// ---------------------------------------------------------------- xử phạt
export async function applyPenalty(violationId: string, penalty: GuardPenalty, by: string): Promise<GuardViolationDTO> {
  const v = await GuardViolation.findById(violationId).lean<ViolationLean>();
  if (!v) throw notFound("Không tìm thấy vi phạm");
  const accountId = String(v.accountId);
  const guard = await getGuard(accountId, v.groupId);
  let status: GuardViolationDTO["status"] = "actioned";
  let error: string | null = null;
  let warned = false;
  try {
    if (penalty !== "none") {
      const info = await requireBotAdmin(accountId, v.groupId);
      if (isProtected(v.userId, info, guard)) throw forbidden("Không xử phạt trưởng/phó nhóm, tài khoản BOT hoặc người trong whitelist");
      const session = zaloManager.get(accountId);
      if (penalty === "delete" || penalty === "delete_warn") {
        const m = v.messageId ? await Message.findById(v.messageId).select("+raw").lean() : null;
        if (m?.raw) await session.deleteGroupMessage(v.groupId, m.raw as { msgId?: unknown; cliMsgId?: unknown; uidFrom?: unknown });
        else if (penalty === "delete") throw new Error("Không còn dữ liệu tin nhắn gốc để xóa");
      }
      if (penalty === "warn" || penalty === "delete_warn") {
        warned = true;
        const since = new Date(Date.now() - guard.warnWindowHours * 3600_000);
        const count = (await GuardViolation.countDocuments({ accountId, groupId: v.groupId, userId: v.userId, warned: true, createdAt: { $gte: since } })) + 1;
        const label = GUARD_FEATURE_INFO[v.feature as GuardFeature]?.label ?? v.feature;
        await guardianSend(
          accountId,
          v.groupId,
          `⚠️ ${tag(v.userId, v.userName ?? "")} vi phạm "${label}"${v.detail ? ` (${v.detail})` : ""}. Cảnh cáo ${count}/${guard.warnLimit}.`,
          `guardian:${by}`,
        );
        if (guard.warnLimitAction !== "none" && count >= guard.warnLimit) {
          await GuardViolation.updateOne({ _id: v._id }, { $set: { warned: true } });
          await memberAction(accountId, v.groupId, guard.warnLimitAction, [v.userId], `guardian:auto (đủ ${count} cảnh cáo)`);
        }
      }
      if (penalty === "kick" || penalty === "ban") await memberAction(accountId, v.groupId, penalty, [v.userId], `guardian:${by}`);
    }
  } catch (e) {
    status = "failed";
    error = errMsg(e).slice(0, 300);
  }
  const updated = await GuardViolation.findByIdAndUpdate(
    v._id,
    { $set: { status, action: penalty, error, resolvedBy: by, ...(warned ? { warned: true } : {}) } },
    { new: true },
  ).lean<ViolationLean>();
  const dto = violationDTO(updated!);
  bus.emit("guardian.event", { kind: "violation", accountId, groupId: v.groupId, violation: dto });
  if (status === "failed") await guardLog(accountId, v.groupId, "penalty_failed", `Không xử phạt được ${v.userName || v.userId}: ${error}`, { level: "error", targetIds: [v.userId] });
  else if (penalty !== "none") await guardLog(accountId, v.groupId, "penalty", `${GUARD_PENALTY_LABEL[penalty]}: ${v.userName || v.userId} (${v.detail})`, { level: "warning", targetIds: [v.userId] });
  return dto;
}

export async function dismissViolation(violationId: string, by: string) {
  const v = await GuardViolation.findByIdAndUpdate(violationId, { $set: { status: "dismissed", resolvedBy: by } }, { new: true }).lean<ViolationLean>();
  if (!v) throw notFound("Không tìm thấy vi phạm");
  const dto = violationDTO(v);
  bus.emit("guardian.event", { kind: "violation", accountId: dto.accountId, groupId: dto.groupId, violation: dto });
  return dto;
}

async function recordViolation(accountId: string, guard: GroupGuardDTO, m: MessageDTO, det: Detection) {
  const cfg = guard.features[det.feature];
  const v = await GuardViolation.create({
    accountId,
    groupId: guard.groupId,
    userId: m.senderId,
    userName: m.senderName,
    feature: det.feature,
    detail: det.detail,
    excerpt: (m.text || `[${m.kind}]`).slice(0, 200),
    messageId: new Types.ObjectId(m.id),
    status: "pending",
  });
  const dto = violationDTO(v.toObject() as ViolationLean);
  bus.emit("guardian.event", { kind: "violation", accountId, groupId: guard.groupId, violation: dto });
  if (cfg.mode === "AUTO" && (await autoAllowed(accountId, guard))) {
    await applyPenalty(String(v._id), cfg.penalty, "auto");
  }
}

// ---------------------------------------------------------------- thao tác thành viên (dashboard + tự động)
export type MemberAction = "kick" | "ban" | "unban" | "deputy" | "undeputy" | "owner" | "approve" | "reject" | "add";

export async function memberAction(accountId: string, groupId: string, action: MemberAction, memberIds: string[], by: string) {
  if (!memberIds.length) return { ok: true };
  const session = zaloManager.get(accountId);
  session.requireApi();
  const info = await requireBotAdmin(accountId, groupId, action === "owner" || action === "deputy" || action === "undeputy");
  if (["kick", "ban"].includes(action)) {
    const prot = memberIds.filter((id) => id === info.ownUid || id === info.ownerId || info.adminIds.includes(id));
    if (prot.length) throw forbidden("Không thể kick/ban trưởng/phó nhóm hoặc chính tài khoản BOT – hãy gỡ quyền phó nhóm trước");
  }
  let result: unknown;
  switch (action) {
    case "kick":
      result = await session.kickMembers(groupId, memberIds);
      break;
    case "ban":
      result = await session.banMembers(groupId, memberIds);
      break;
    case "unban":
      result = await session.unbanMembers(groupId, memberIds);
      break;
    case "deputy":
      result = await session.addDeputies(groupId, memberIds);
      break;
    case "undeputy":
      result = await session.removeDeputies(groupId, memberIds);
      break;
    case "owner":
      if (memberIds.length !== 1) throw forbidden("Chỉ chuyển quyền trưởng nhóm cho 1 người");
      result = await session.changeGroupOwner(groupId, memberIds[0]!);
      break;
    case "approve":
    case "reject":
      result = await session.reviewPendingMembers(groupId, memberIds, action === "approve");
      break;
    case "add":
      result = await session.addMembers(groupId, memberIds);
      break;
  }
  invalidateAdminCache(accountId, groupId);
  const label: Record<MemberAction, string> = {
    kick: "Mời ra khỏi nhóm",
    ban: "Chặn khỏi nhóm",
    unban: "Bỏ chặn",
    deputy: "Thêm phó nhóm",
    undeputy: "Gỡ phó nhóm",
    owner: "Chuyển trưởng nhóm",
    approve: "Duyệt vào nhóm",
    reject: "Từ chối yêu cầu vào nhóm",
    add: "Thêm vào nhóm",
  };
  await guardLog(accountId, groupId, `member_${action}`, `${label[action]}: ${memberIds.join(", ")} (${by})`, { level: ["kick", "ban"].includes(action) ? "warning" : "info", targetIds: memberIds });
  return { ok: true, result };
}

// ---------------------------------------------------------------- xử lý tin nhắn nhóm
const spam = new SpamTracker();
setInterval(() => spam.sweep(Date.now()), 60_000).unref();

async function onMessage(e: { message: MessageDTO; conversation: { kind: string; threadId: string; accountId: string }; backfill?: boolean }) {
  const m = e.message;
  if (e.backfill || e.conversation.kind !== "group" || m.direction !== "in") return;
  const accountId = m.accountId;
  const groupId = e.conversation.threadId;
  const guard = await getGuard(accountId, groupId);
  if (!guard.enabled) return;
  const on = (f: GuardFeature) => guard.features[f].mode !== "OFF";
  if (!PENALTY_FEATURES.some(on)) return;
  let info: AdminInfo;
  try {
    info = await getAdminInfo(accountId, groupId);
  } catch {
    // không lấy được thông tin nhóm (offline) => vẫn bảo vệ trưởng/phó theo dữ liệu đã đồng bộ
    const conv = await Conversation.findOne({ accountId, kind: "group", threadId: groupId }).select("groupAdminIds").lean();
    info = { ownerId: "", adminIds: conv?.groupAdminIds ?? [], ownUid: zaloManager.peek(accountId)?.ownUid ?? "", botRole: "member", name: "", at: 0 };
  }
  if (isProtected(m.senderId, info, guard)) return;

  let det: Detection | null = null;
  if (on("antiSpam")) {
    const p = guard.features.antiSpam.params;
    const r = spam.check(`${accountId}:${groupId}:${m.senderId}`, m.text || m.kind, Date.now(), Number(p.maxMessages) || 0, Number(p.windowSec) || 10, Number(p.maxDuplicates) || 0);
    if (r) det = { feature: "antiSpam", detail: r };
  }
  det ??= detectContent({
    text: m.text,
    kind: m.kind,
    params: Object.fromEntries(GUARD_FEATURES.map((f) => [f, guard.features[f].params])) as Record<GuardFeature, Record<string, unknown>>,
    enabled: { antiLink: on("antiLink"), badWords: on("badWords"), textOnly: on("textOnly") },
    bannedKeywords: guard.bannedKeywords,
    allowedDomains: guard.allowedDomains,
    blockedDomains: guard.blockedDomains,
  });
  if (det) return recordViolation(accountId, guard, m, det);
  if (on("sensitiveImage") && (m.kind === "image" || m.attachments.some((a) => a.preview?.from === "image"))) {
    void checkImage(accountId, guard, m).catch((err: unknown) => recordError("guardian.image", err, { accountId }));
  }
}

const NSFW_PROMPT =
  'Bạn là bộ lọc kiểm duyệt ảnh cho nhóm chat. Trả về DUY NHẤT JSON {"unsafe": boolean, "category": "none|nudity|sexual|violence|gore|other", "reason": "ngắn gọn tiếng Việt"}. unsafe=true nếu ảnh có khỏa thân, nội dung tình dục, bạo lực đẫm máu hoặc ghê rợn.';

async function checkImage(accountId: string, guard: GroupGuardDTO, m: MessageDTO) {
  const vision = await getVisionProvider();
  if (!vision) {
    await guardLog(accountId, guard.groupId, "image_skipped", "Bỏ qua kiểm tra ảnh nhạy cảm: chưa có provider Google Gemini đang bật", { level: "warning" });
    return;
  }
  const a = m.attachments.find((x) => x.kind === "image") ?? m.attachments[0];
  const url = a?.url || a?.thumbUrl;
  if (!url) return;
  await fs.mkdir(TMP_DIR, { recursive: true });
  const tmp = path.join(TMP_DIR, `${randomBytes(8).toString("hex")}.img`);
  try {
    // ưu tiên ảnh thumbnail (nhỏ, đủ để phân loại)
    await downloadZaloFile(a?.thumbUrl || url, tmp, 15 * 1024 * 1024);
    const buf = await fs.readFile(tmp);
    const mime = buf[0] === 0x89 ? "image/png" : buf[0] === 0x47 ? "image/gif" : buf.subarray(8, 12).toString() === "WEBP" ? "image/webp" : "image/jpeg";
    const r = await vision.classifyImage(buf.toString("base64"), mime, NSFW_PROMPT);
    if (r.unsafe === true) {
      await recordViolation(accountId, guard, m, { feature: "sensitiveImage", detail: `Ảnh nhạy cảm (${String(r.category ?? "?")}): ${String(r.reason ?? "")}`.slice(0, 200) });
    }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- thu hồi tin nhắn
async function onRecalled(e: { message: MessageDTO; originalText: string; kind: string }) {
  const conv = await Conversation.findById(e.message.conversationId).select("kind threadId accountId").lean();
  if (!conv || conv.kind !== "group") return;
  const accountId = String(conv.accountId);
  const guard = await getGuard(accountId, conv.threadId);
  const cfg = guard.features.recallDetect;
  if (!guard.enabled || cfg.mode === "OFF") return;
  const who = e.message.senderName || e.message.senderId;
  const content = e.originalText || `[${e.kind}]`;
  await guardLog(accountId, conv.threadId, "recall", `${who} thu hồi tin nhắn: "${content.slice(0, 300)}"`, { actorId: e.message.senderId, targetIds: [e.message.senderId] });
  if (cfg.mode === "AUTO" && e.message.direction === "in" && (await autoAllowed(accountId, guard))) {
    await guardianSend(accountId, conv.threadId, `🔁 ${tag(e.message.senderId, who)} vừa thu hồi tin nhắn: "${content.slice(0, 500)}"`, "guardian:recall").catch((err: unknown) =>
      recordError("guardian.recall", err, { accountId }),
    );
  }
}

// ---------------------------------------------------------------- sự kiện nhóm
async function onGroupEvent(ev: NormalizedGroupEvent) {
  const { accountId, groupId } = ev;
  if (!groupId) return;
  const guard = await getGuard(accountId, groupId);
  const names = ev.members.map((m) => m.name || m.id).join(", ");
  const admin = () => getAdminInfo(accountId, groupId).catch(() => null);
  switch (ev.type) {
    case "join": {
      await guardLog(accountId, groupId, "join", `${names} đã vào nhóm`, { targetIds: ev.members.map((m) => m.id) });
      if (!guard.enabled || !(await autoAllowed(accountId, guard))) break;
      const black = ev.members.filter((m) => guard.blacklistUsers.includes(m.id));
      if (black.length && guard.features.memberApproval.mode === "AUTO" && guard.features.memberApproval.params.kickBlacklistedOnJoin === true) {
        await memberAction(accountId, groupId, "kick", black.map((m) => m.id), "guardian:blacklist").catch((e: unknown) =>
          guardLog(accountId, groupId, "penalty_failed", `Không kick được người trong blacklist: ${errMsg(e)}`, { level: "error" }),
        );
      }
      const others = ev.members.filter((m) => !guard.blacklistUsers.includes(m.id));
      if (guard.features.welcome.mode === "AUTO" && others.length && !ev.isSelf) {
        const info = await admin();
        const tpl = String(guard.features.welcome.params.text || DEFAULT_FEATURES.welcome.params.text);
        const tags = others.map((m) => tag(m.id, m.name)).join(", ");
        await guardianSend(accountId, groupId, fill(tpl, { name: tags, group: info?.name ?? ev.groupName ?? "", count: String(others.length) }), "guardian:welcome").catch((e: unknown) =>
          recordError("guardian.welcome", e, { accountId }),
        );
      }
      break;
    }
    case "leave":
    case "remove_member": {
      const kicked = ev.type === "remove_member";
      await guardLog(accountId, groupId, ev.type, `${names} ${kicked ? "bị mời ra khỏi nhóm" : "đã rời nhóm"}`, { actorId: ev.actorId, targetIds: ev.members.map((m) => m.id) });
      if (guard.enabled && guard.features.leaveNotice.mode === "AUTO" && (await autoAllowed(accountId, guard))) {
        const p = guard.features.leaveNotice.params;
        const tpl = String((kicked ? p.kickedText : p.text) || (kicked ? DEFAULT_FEATURES.leaveNotice.params.kickedText : DEFAULT_FEATURES.leaveNotice.params.text));
        await guardianSend(accountId, groupId, fill(tpl, { name: names, group: ev.groupName ?? "" }), "guardian:leave").catch((e: unknown) => recordError("guardian.leave", e, { accountId }));
      }
      break;
    }
    case "join_request": {
      const ids = ev.pendingIds ?? [];
      await guardLog(accountId, groupId, "join_request", `${ids.length} yêu cầu tham gia nhóm đang chờ duyệt`, { targetIds: ids });
      const cfg = guard.features.memberApproval;
      if (guard.enabled && cfg.mode === "AUTO" && ids.length && (await autoAllowed(accountId, guard))) {
        const reject = cfg.params.rejectBlacklisted !== false ? ids.filter((id) => guard.blacklistUsers.includes(id)) : [];
        const approve = ids.filter((id) => !reject.includes(id));
        try {
          if (approve.length) await memberAction(accountId, groupId, "approve", approve, "guardian:auto");
          if (reject.length) await memberAction(accountId, groupId, "reject", reject, "guardian:blacklist");
        } catch (e) {
          await guardLog(accountId, groupId, "penalty_failed", `Không duyệt tự động được: ${errMsg(e)}`, { level: "error" });
        }
      }
      break;
    }
    case "update":
    case "update_avatar": {
      const isAvatar = ev.type === "update_avatar";
      invalidateAdminCache(accountId, groupId);
      await guardLog(accountId, groupId, ev.type, isAvatar ? "Ảnh đại diện nhóm đã thay đổi" : `Thông tin nhóm thay đổi${ev.groupName ? `: "${ev.groupName}"` : ""}`, { actorId: ev.actorId });
      if (ev.groupName) void Conversation.updateOne({ accountId, kind: "group", threadId: groupId }, { $set: { name: ev.groupName } }).catch(() => undefined);
      if (!guard.enabled || guard.features.protectInfo.mode === "OFF" || ev.isSelf) break;
      const info = await admin();
      if (!info || (ev.actorId && (ev.actorId === info.ownerId || info.adminIds.includes(ev.actorId) || ev.actorId === info.ownUid))) break;
      const nameChanged = !isAvatar && guard.protectedName && ev.groupName && ev.groupName !== guard.protectedName;
      if (!nameChanged && !(isAvatar && guard.protectedAvatar)) break;
      await guardLog(accountId, groupId, "protect_violation", `${ev.actorId ?? "Thành viên"} đổi ${isAvatar ? "ảnh" : "tên"} nhóm khi đang được bảo vệ`, { level: "warning", actorId: ev.actorId });
      if (guard.features.protectInfo.mode === "AUTO" && (await autoAllowed(accountId, guard))) await restoreGroupInfo(accountId, groupId, isAvatar ? "avatar" : "name", "guardian:auto").catch(() => undefined);
      break;
    }
    case "add_admin":
    case "remove_admin":
      invalidateAdminCache(accountId, groupId);
      await guardLog(accountId, groupId, ev.type, `${names} ${ev.type === "add_admin" ? "được thêm làm phó nhóm" : "bị gỡ quyền phó nhóm"}`, { actorId: ev.actorId, targetIds: ev.members.map((m) => m.id) });
      void admin();
      break;
    case "block_member":
      await guardLog(accountId, groupId, ev.type, `${names} bị chặn khỏi nhóm`, { level: "warning", actorId: ev.actorId, targetIds: ev.members.map((m) => m.id) });
      break;
    case "update_setting":
      invalidateAdminCache(accountId, groupId);
      await guardLog(accountId, groupId, ev.type, "Cài đặt nhóm thay đổi", { actorId: ev.actorId });
      break;
    case "new_link":
      await guardLog(accountId, groupId, ev.type, "Link tham gia nhóm đã thay đổi", { actorId: ev.actorId });
      break;
    default:
      await guardLog(accountId, groupId, ev.type, `Sự kiện nhóm: ${ev.type}${names ? ` (${names})` : ""}`, { actorId: ev.actorId });
  }
}

// ---------------------------------------------------------------- bảo vệ tên & ảnh nhóm
const avatarFile = (accountId: string, groupId: string) => path.join(GUARD_DIR, `${accountId}-${groupId.replace(/[^0-9a-zA-Z_-]/g, "")}.jpg`);

/** Lưu tên + ảnh nhóm hiện tại làm bản gốc để khôi phục */
export async function snapshotGroupInfo(accountId: string, groupId: string) {
  const info = await getAdminInfo(accountId, groupId, true);
  let avatarSaved = false;
  if (info.avatar) {
    await fs.mkdir(GUARD_DIR, { recursive: true });
    try {
      await downloadZaloFile(info.avatar, avatarFile(accountId, groupId), 10 * 1024 * 1024);
      avatarSaved = true;
    } catch (e) {
      logger.warn({ err: errMsg(e) }, "Không lưu được ảnh nhóm");
    }
  }
  await GroupGuard.updateOne({ accountId, groupId }, { $set: { protectedName: info.name, protectedAvatar: avatarSaved } }, { upsert: true });
  guardCache.delete(gkey(accountId, groupId));
  await guardLog(accountId, groupId, "protect_snapshot", `Đã lưu tên "${info.name}"${avatarSaved ? " và ảnh đại diện" : ""} để bảo vệ`);
  return getGuard(accountId, groupId);
}

export async function restoreGroupInfo(accountId: string, groupId: string, what: "name" | "avatar", by: string) {
  await requireBotAdmin(accountId, groupId);
  const guard = await getGuard(accountId, groupId);
  const session = zaloManager.get(accountId);
  if (what === "name") {
    if (!guard.protectedName) throw notFound("Chưa lưu tên nhóm để khôi phục");
    await session.renameGroup(groupId, guard.protectedName);
  } else {
    if (!guard.protectedAvatar) throw notFound("Chưa lưu ảnh nhóm để khôi phục");
    await session.changeGroupAvatar(groupId, avatarFile(accountId, groupId));
  }
  await guardLog(accountId, groupId, "protect_restore", `Đã khôi phục ${what === "name" ? `tên "${guard.protectedName}"` : "ảnh đại diện"} nhóm (${by})`, { level: "warning" });
}

// ---------------------------------------------------------------- thông tin nhóm cho dashboard
export async function groupAdminInfo(accountId: string, groupId: string): Promise<GroupAdminInfoDTO> {
  const session = zaloManager.get(accountId);
  if (!session.isOnline) throw unavailable("Tài khoản Zalo chưa online");
  const g = await session.groupInfo(groupId);
  const ownUid = session.ownUid ?? "";
  const adminIds = (g.adminIds ?? []).map(String);
  const ownerId = String(g.creatorId ?? "");
  const mems = new Map<string, { id: string; name: string; avatar?: string }>();
  for (const m of g.currentMems ?? []) mems.set(String(m.id), { id: String(m.id), name: m.dName || m.zaloName, avatar: m.avatar });
  // bổ sung hồ sơ cho id chưa có tên (tối đa 200 – giới hạn để không gọi API quá nhiều)
  const missing = (g.memberIds ?? []).map(String).filter((id) => !mems.has(id)).slice(0, 200);
  for (let i = 0; i < missing.length; i += 50) {
    try {
      const r = await session.groupMembersInfo(missing.slice(i, i + 50));
      for (const [id, p] of Object.entries(r.profiles ?? {})) mems.set(String(id).replace(/_0$/, ""), { id: String(id).replace(/_0$/, ""), name: p.displayName || p.zaloName, avatar: p.avatar });
    } catch {
      break;
    }
  }
  for (const id of [ownerId, ...adminIds, ...(g.memberIds ?? []).map(String)]) if (id && !mems.has(id)) mems.set(id, { id, name: id });
  const order: Record<GroupRole, number> = { owner: 0, deputy: 1, member: 2 };
  const members = [...mems.values()]
    .map((m) => ({ ...m, role: roleOf(m.id, ownerId, adminIds) }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name, "vi"));
  adminCache.set(gkey(accountId, groupId), { ownerId, adminIds, ownUid, botRole: roleOf(ownUid, ownerId, adminIds), name: g.name, avatar: g.fullAvt || g.avt, at: Date.now() });
  return {
    accountId,
    groupId,
    name: g.name,
    avatar: g.fullAvt || g.avt,
    desc: g.desc,
    totalMember: g.totalMember,
    ownerId,
    adminIds,
    ownUid,
    botRole: roleOf(ownUid, ownerId, adminIds),
    setting: { ...(g.setting ?? {}) } as unknown as Record<string, number>,
    members,
    hasMoreMember: !!g.hasMoreMember || (g.memberIds?.length ?? 0) > members.length,
    isCommunity: g.type === 2,
  };
}

// ---------------------------------------------------------------- thống kê
export async function groupStats(accountId: string, groupId: string, days = 7) {
  const conv = await Conversation.findOne({ accountId, kind: "group", threadId: groupId }).select("_id").lean();
  const since = new Date(Date.now() - days * 86400_000);
  const acc = new Types.ObjectId(accountId);
  const [perDay, topSenders, byFeature, events] = await Promise.all([
    conv
      ? Message.aggregate<{ _id: string; count: number }>([
          { $match: { conversationId: conv._id, timestamp: { $gte: since } } },
          { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp", timezone: "Asia/Ho_Chi_Minh" } }, count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ])
      : [],
    conv
      ? Message.aggregate<{ _id: string; name: string; count: number }>([
          { $match: { conversationId: conv._id, timestamp: { $gte: since }, direction: "in" } },
          { $group: { _id: "$senderId", name: { $last: "$senderName" }, count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 10 },
        ])
      : [],
    GuardViolation.aggregate<{ _id: string; count: number }>([
      { $match: { accountId: acc, groupId, createdAt: { $gte: since } } },
      { $group: { _id: "$feature", count: { $sum: 1 } } },
    ]),
    GuardLog.aggregate<{ _id: string; count: number }>([
      { $match: { accountId: acc, groupId, createdAt: { $gte: since }, type: { $in: ["join", "leave", "remove_member", "recall", "join_request"] } } },
      { $group: { _id: "$type", count: { $sum: 1 } } },
    ]),
  ]);
  return {
    days,
    messagesPerDay: perDay.map((d) => ({ date: d._id, count: d.count })),
    totalMessages: perDay.reduce((s, d) => s + d.count, 0),
    topSenders: topSenders.map((t) => ({ userId: t._id, name: t.name || t._id, count: t.count })),
    violationsByFeature: Object.fromEntries(byFeature.map((b) => [b._id, b.count])),
    events: Object.fromEntries(events.map((e) => [e._id, e.count])),
  };
}

// ---------------------------------------------------------------- hẹn giờ thông báo
export function scheduleDTO(s: {
  _id: unknown;
  accountId: unknown;
  groupId: string;
  text: string;
  mentionAll?: boolean | null;
  repeat?: string | null;
  enabled?: boolean | null;
  nextRunAt?: Date | null;
  lastRunAt?: Date | null;
  lastError?: string | null;
}): GuardScheduleDTO {
  return {
    id: String(s._id),
    accountId: String(s.accountId),
    groupId: s.groupId,
    text: s.text,
    mentionAll: !!s.mentionAll,
    repeat: (s.repeat ?? "none") as GuardRepeat,
    enabled: s.enabled !== false,
    nextRunAt: s.nextRunAt ? new Date(s.nextRunAt).toISOString() : null,
    lastRunAt: s.lastRunAt ? new Date(s.lastRunAt).toISOString() : null,
    lastError: s.lastError ?? null,
  };
}

export function nextRun(from: Date, repeat: GuardRepeat): Date | null {
  if (repeat === "none") return null;
  const step = repeat === "daily" ? 86400_000 : 7 * 86400_000;
  let t = from.getTime();
  while (t <= Date.now()) t += step;
  return new Date(t);
}

/** Tag tất cả: "@All" + nội dung (uid -1 theo zca-js sendMessage) */
export async function tagAll(accountId: string, groupId: string, text: string, by: string) {
  await requireBotAdmin(accountId, groupId);
  await guardianSend(accountId, groupId, `{@-1:All} ${text}`, by);
  await guardLog(accountId, groupId, "tag_all", `Tag All: "${text.slice(0, 100)}" (${by})`);
}

async function runSchedules() {
  const due = await GuardSchedule.find({ enabled: true, nextRunAt: { $ne: null, $lte: new Date() } }).limit(20).lean();
  for (const s of due) {
    const accountId = String(s.accountId);
    let lastError: string | null = null;
    try {
      if (!(await getSettings()).masterBotEnabled) throw new Error("MASTER BOT đang tắt");
      if (!zaloManager.peek(accountId)?.isOnline) throw new Error("Tài khoản Zalo chưa online");
      if (s.mentionAll) await tagAll(accountId, s.groupId, s.text, "guardian:schedule");
      else await guardianSend(accountId, s.groupId, s.text, "guardian:schedule");
      await guardLog(accountId, s.groupId, "schedule_sent", `Đã gửi thông báo hẹn giờ: "${s.text.slice(0, 80)}"`);
    } catch (e) {
      lastError = errMsg(e).slice(0, 200);
      await guardLog(accountId, s.groupId, "schedule_failed", `Không gửi được thông báo hẹn giờ: ${lastError}`, { level: "error" });
    }
    const next = nextRun(s.nextRunAt ?? new Date(), (s.repeat ?? "none") as GuardRepeat);
    await GuardSchedule.updateOne({ _id: s._id }, { $set: { lastRunAt: new Date(), lastError, nextRunAt: next, ...(next ? {} : { enabled: false }) } });
    bus.emit("guardian.event", { kind: "config", accountId, groupId: s.groupId });
  }
}

// ---------------------------------------------------------------- đăng ký
let scheduleTimer: NodeJS.Timeout | null = null;
export function registerGuardian() {
  bus.on("chat.message.saved", (e) => void onMessage(e as never).catch((err: unknown) => recordError("guardian.message", err)));
  bus.on("chat.message.recalled", (e) => void onRecalled(e).catch((err: unknown) => recordError("guardian.recall", err)));
  bus.on("zalo.group_event", (e) => void onGroupEvent(e).catch((err: unknown) => recordError("guardian.group_event", err)));
  scheduleTimer = setInterval(() => void runSchedules().catch((err: unknown) => recordError("guardian.schedule", err)), 30_000);
  scheduleTimer.unref();
}
export function stopGuardian() {
  if (scheduleTimer) clearInterval(scheduleTimer);
}
