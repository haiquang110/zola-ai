import { accountColorFor, type AccountDTO } from "@qza/shared";
import { Contact, Conversation, ZaloAccount, ZaloSession } from "../../database/models.js";
import { sleep } from "../../utils/async.js";
import { errMsg, notFound } from "../../utils/errors.js";
import { logger } from "../../utils/logger.js";
import { getSettings } from "../system/settings.service.js";
import { recordError } from "../system/audit.js";
import { ZaloAccountSession } from "./zalo.session.js";
import { ensureDefaultPolicies } from "../bot/botPolicy.service.js";

/** Quản lý nhiều tài khoản Zalo, mỗi tài khoản một phiên cô lập */
/** Gán số thứ tự + màu cho tài khoản chưa có (theo thứ tự tạo). Số đã gán không bao giờ đổi. */
export async function assignAccountSeq(): Promise<void> {
  const missing = await ZaloAccount.find({ $or: [{ seq: { $exists: false } }, { seq: null }] }).sort({ createdAt: 1 }).select("_id color").lean();
  if (!missing.length) return;
  const max = await ZaloAccount.findOne({ seq: { $ne: null } }).sort({ seq: -1 }).select("seq").lean();
  let next = (max?.seq ?? 0) + 1;
  for (const a of missing) {
    await ZaloAccount.updateOne({ _id: a._id }, { $set: { seq: next, ...(a.color ? {} : { color: accountColorFor(next) }) } });
    next++;
  }
}

class ZaloManager {
  private sessions = new Map<string, ZaloAccountSession>();
  private healthTimer: NodeJS.Timeout | null = null;

  get(accountId: string): ZaloAccountSession {
    let s = this.sessions.get(accountId);
    if (!s) {
      s = new ZaloAccountSession(accountId, { onLoggedIn: (sess) => void this.afterLogin(sess) });
      this.sessions.set(accountId, s);
    }
    return s;
  }

  peek(accountId: string): ZaloAccountSession | undefined {
    return this.sessions.get(accountId);
  }

  all(): ZaloAccountSession[] {
    return [...this.sessions.values()];
  }

  /** Khôi phục các phiên khi server khởi động */
  async init() {
    // trạng thái cũ trong DB không còn đúng sau khi restart
    await ZaloAccount.updateMany({}, { $set: { state: "DISCONNECTED", stateMessage: "" } });
    await assignAccountSeq();
    const accounts = await ZaloAccount.find({ autoConnect: true }).lean();
    for (const acc of accounts) {
      const id = String(acc._id);
      const session = this.get(id);
      if (await session.hasStoredSession()) {
        void session.loginWithSession().catch((e: unknown) => recordError("zalo.restore", e, { accountId: id }));
        await sleep(1500); // giãn cách đăng nhập nhiều tài khoản
      }
    }
    this.healthTimer = setInterval(() => {
      for (const s of this.sessions.values()) s.healthCheck();
    }, 60_000);
    this.healthTimer.unref();
  }

  async shutdown() {
    if (this.healthTimer) clearInterval(this.healthTimer);
    for (const s of this.sessions.values()) s.disconnect("Máy chủ đang dừng");
  }

  async toDTO(acc: { _id: unknown; label: string; zaloUid?: string | null; displayName?: string | null; avatar?: string | null; botEnabled?: boolean | null; autoConnect: boolean; lastConnectedAt?: Date | null; seq?: number | null; color?: string | null }): Promise<AccountDTO> {
    const id = String(acc._id);
    const s = this.sessions.get(id);
    return {
      id,
      label: acc.label,
      state: s?.state ?? "DISCONNECTED",
      stateMessage: s?.stateMessage,
      zaloUid: acc.zaloUid ?? undefined,
      displayName: s?.displayName ?? acc.displayName ?? undefined,
      avatar: s?.avatar ?? acc.avatar ?? undefined,
      botEnabled: acc.botEnabled !== false,
      autoConnect: acc.autoConnect,
      hasSession: !!(await ZaloSession.exists({ accountId: id })),
      lastConnectedAt: acc.lastConnectedAt ? acc.lastConnectedAt.toISOString() : null,
      reconnectAttempts: s?.reconnectAttempts ?? 0,
      seq: acc.seq ?? 0,
      color: acc.color || accountColorFor(acc.seq ?? 1),
    };
  }

  async remove(accountId: string) {
    const s = this.sessions.get(accountId);
    if (s) await s.logout();
    this.sessions.delete(accountId);
  }

  private async afterLogin(session: ZaloAccountSession) {
    const settings = await getSettings();
    if (!settings.syncContactsOnLogin) return;
    // chờ listener online trước khi gọi API
    await sleep(3000);
    try {
      await this.syncContacts(session.accountId);
    } catch (e) {
      logger.warn({ accountId: session.accountId, err: errMsg(e) }, "Đồng bộ danh bạ thất bại");
    }
  }

  /** Đồng bộ bạn bè & nhóm từ zca-js (getAllFriends / getAllGroups / getGroupInfo). Policy mới luôn OFF. */
  async syncContacts(accountId: string): Promise<{ friends: number; groups: number }> {
    const s = this.sessions.get(accountId);
    if (!s) throw notFound("Tài khoản chưa kết nối");
    let friends = 0;
    let groups = 0;
    const list = await s.fetchFriends();
    for (const f of list ?? []) {
      if (!f.userId) continue;
      friends++;
      await Contact.updateOne(
        { accountId, zaloUid: String(f.userId) },
        {
          $set: { displayName: f.displayName || f.zaloName, zaloName: f.zaloName, avatar: f.avatar, isFriend: true },
          $setOnInsert: { tags: [], customerStatus: "new" },
        },
        { upsert: true },
      );
    }
    const gs = await s.fetchGroups();
    for (const g of gs) {
      groups++;
      await Conversation.updateOne(
        { accountId, kind: "group", threadId: g.groupId },
        { $set: { name: g.name, avatar: g.avt, totalMember: g.totalMember, groupAdminIds: g.adminIds }, $setOnInsert: { unreadCount: 0 } },
        { upsert: true },
      );
    }
    const friendIds = (list ?? []).filter((f) => f.userId).map((f) => String(f.userId));
    const created = await ensureDefaultPolicies(accountId, [
      ...gs.map((g) => ({ threadType: "GROUP" as const, threadId: g.groupId })),
      ...friendIds.map((id) => ({ threadType: "USER" as const, threadId: id })),
    ]);
    logger.info({ accountId, created }, "Đã tạo policy BOT mặc định (OFF)");
    logger.info({ accountId, friends, groups }, "Đã đồng bộ danh bạ & nhóm");
    return { friends, groups };
  }
}

export const zaloManager = new ZaloManager();
