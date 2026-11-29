import type { AutoReaction, ThreadKind, ZaloState } from "@qza/shared";
import {
  API,
  CloseReason,
  LoginQRCallbackEventType,
  Reactions,
  ThreadType,
  Zalo,
  type Credentials,
  type SendMessageQuote,
  type TMessage,
  type CreatePollOptions,
  type CreateReminderOptions,
  type GroupEvent,
  type Mention,
  type UpdateGroupSettingsOptions,
} from "zca-js";
import { ZaloAccount, ZaloSession } from "../../database/models.js";
import { backoffDelay } from "../../utils/async.js";
import { decryptJson, encryptJson } from "../../utils/crypto.js";
import { conflict, errMsg, isNetworkError, unavailable } from "../../utils/errors.js";
import { bus } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { recordError } from "../system/audit.js";
import { normalizeMessage } from "./zalo.normalize.js";
import { imageMetadata } from "../media/media.service.js";

const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const MAX_RECONNECT_ATTEMPTS = 12;
/** QR của zca-js hết hạn sau 100 giây */
const QR_TTL_MS = 100_000;

/**
 * Khóa cảm xúc nội bộ -> mã reaction Zalo.
 * "/-li" là emoticon tia chớp (sấm sét) của Zalo (đã xác nhận trên Zalo thật); zca-js đặt tên enum là SUN.
 */
const REACTION_CODE: Record<AutoReaction, Reactions> = {
  LIGHTNING: Reactions.SUN,
  HEART: Reactions.HEART,
  LIKE: Reactions.LIKE,
  HAHA: Reactions.HAHA,
  WOW: Reactions.WOW,
  CRY: Reactions.CRY,
  ANGRY: Reactions.ANGRY,
  OK: Reactions.OK,
  ROSE: Reactions.ROSE,
};

/** imageMetadataGetter: bắt buộc từ zca-js 2.x để gửi ảnh */
const zaloOptions = { selfListen: true, checkUpdate: false, logging: false, imageMetadataGetter: imageMetadata };

type StoredCredentials = Credentials;

export interface SessionHooks {
  onLoggedIn(session: ZaloAccountSession): void;
}

/**
 * Một phiên Zalo cho một tài khoản. Cô lập hoàn toàn: API, listener, trạng thái, credentials.
 * Toàn bộ thao tác zca-js đi qua lớp này.
 */
export class ZaloAccountSession {
  state: ZaloState = "DISCONNECTED";
  stateMessage?: string;
  ownUid?: string;
  displayName?: string;
  avatar?: string;
  lastQrImage: string | null = null;
  qrExpiresAt: Date | null = null;
  lastEventAt = 0;
  reconnectAttempts = 0;

  private api: API | null = null;
  private qrAbort: (() => void) | null = null;
  private qrActive = false;
  /** quản trị viên đã chủ động hủy QR – không coi lỗi trả về là ERROR */
  private qrCancelled = false;
  private loginInFlight: Promise<boolean> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private authFailures = 0;
  /** true khi quản trị viên chủ động dừng – không auto reconnect */
  private stopped = false;
  private log;

  constructor(
    public readonly accountId: string,
    private hooks: SessionHooks,
  ) {
    this.log = logger.child({ accountId });
  }

  // ---------------- state ----------------
  private setState(state: ZaloState, message?: string) {
    this.state = state;
    this.stateMessage = message;
    this.log.info({ state, message }, "Zalo state");
    ZaloAccount.updateOne(
      { _id: this.accountId },
      { $set: { state, stateMessage: message ?? "", reconnectAttempts: this.reconnectAttempts } },
    ).catch(() => undefined);
    bus.emit("zalo.status", {
      accountId: this.accountId,
      state,
      message,
      displayName: this.displayName,
      avatar: this.avatar,
      zaloUid: this.ownUid,
    });
  }

  get isOnline() {
    return this.state === "ONLINE";
  }

  // ---------------- QR login ----------------
  startQrLogin(): void {
    if (this.qrActive) throw conflict("Đang chờ quét QR cho tài khoản này");
    if (this.loginInFlight) throw conflict("Đang đăng nhập, vui lòng chờ");
    this.stopped = false;
    this.clearReconnect();
    this.teardownApi();
    this.qrActive = true;
    this.qrCancelled = false;
    this.lastQrImage = null;
    this.setState("CONNECTING", "Đang tạo mã QR...");

    const zalo = new Zalo(zaloOptions);
    zalo
      .loginQR({ userAgent: DEFAULT_UA, language: "vi" }, (event) => {
        switch (event.type) {
          case LoginQRCallbackEventType.QRCodeGenerated:
            this.qrAbort = event.actions.abort;
            this.lastQrImage = event.data.image;
            this.qrExpiresAt = new Date(Date.now() + QR_TTL_MS);
            this.setState("WAITING_QR", "Mở Zalo trên điện thoại và quét mã QR");
            bus.emit("zalo.qr", { accountId: this.accountId, image: event.data.image, expiresAt: this.qrExpiresAt.toISOString() });
            break;
          case LoginQRCallbackEventType.QRCodeExpired:
            this.lastQrImage = null;
            this.setState("QR_EXPIRED", "Mã QR đã hết hạn. Nhấn 'Tạo lại QR'.");
            bus.emit("zalo.qr", { accountId: this.accountId, image: null });
            event.actions.abort();
            break;
          case LoginQRCallbackEventType.QRCodeScanned:
            this.setState("WAITING_QR", `Đã quét bởi ${event.data.display_name}. Xác nhận trên điện thoại.`);
            bus.emit("zalo.qr", {
              accountId: this.accountId,
              image: this.lastQrImage,
              scanned: { displayName: event.data.display_name, avatar: event.data.avatar },
            });
            break;
          case LoginQRCallbackEventType.QRCodeDeclined:
            this.lastQrImage = null;
            this.setState("QR_EXPIRED", "Đăng nhập bị từ chối trên điện thoại.");
            bus.emit("zalo.qr", { accountId: this.accountId, image: null });
            event.actions.abort();
            break;
          case LoginQRCallbackEventType.GotLoginInfo:
            // credentials được lưu sau khi login hoàn tất (từ context mới nhất)
            break;
        }
      })
      .then((api) => this.onLoggedIn(api))
      .catch((e: unknown) => {
        if (this.state === "QR_EXPIRED" || this.stopped || this.qrCancelled) return;
        recordError("zalo.qr", e, { accountId: this.accountId });
        this.setState("ERROR", `Đăng nhập QR thất bại: ${errMsg(e)}`);
      })
      .finally(() => {
        this.qrActive = false;
        this.qrAbort = null;
      });
  }

  cancelQr() {
    this.qrCancelled = true;
    if (this.qrAbort) this.qrAbort();
    this.qrActive = false;
    this.lastQrImage = null;
    bus.emit("zalo.qr", { accountId: this.accountId, image: null });
    this.setState("DISCONNECTED", "Đã hủy đăng nhập QR");
  }

  // ---------------- credential login ----------------
  async hasStoredSession(): Promise<boolean> {
    return !!(await ZaloSession.exists({ accountId: this.accountId }));
  }

  private async readCredentials(): Promise<StoredCredentials | null> {
    const doc = await ZaloSession.findOne({ accountId: this.accountId }).select("+encrypted").lean();
    if (!doc?.encrypted) return null;
    try {
      return decryptJson<StoredCredentials>(doc.encrypted);
    } catch (e) {
      recordError("zalo.session", "Không giải mã được phiên đăng nhập (ENCRYPTION_KEY đã đổi?)", { accountId: this.accountId });
      void e;
      return null;
    }
  }

  /** Đăng nhập bằng phiên đã lưu. Không bao giờ chạy song song. */
  loginWithSession(): Promise<boolean> {
    if (this.loginInFlight) return this.loginInFlight;
    this.stopped = false;
    this.loginInFlight = this.doLoginWithSession().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  private async doLoginWithSession(): Promise<boolean> {
    const creds = await this.readCredentials();
    if (!creds) {
      this.setState("DISCONNECTED", "Chưa có phiên đăng nhập. Vui lòng quét QR.");
      return false;
    }
    this.setState(this.reconnectAttempts > 0 ? "RECONNECTING" : "CONNECTING", "Đang khôi phục phiên đăng nhập...");
    try {
      const api = await new Zalo(zaloOptions).login(creds);
      if (this.stopped) {
        api.listener.stop();
        return false;
      }
      await this.onLoggedIn(api);
      return true;
    } catch (e) {
      if (this.stopped) return false;
      if (isNetworkError(e)) {
        this.log.warn({ err: errMsg(e) }, "Lỗi mạng khi đăng nhập Zalo");
        this.scheduleReconnect("Mất kết nối mạng");
        return false;
      }
      this.authFailures++;
      recordError("zalo.login", e, { accountId: this.accountId, authFailures: this.authFailures });
      if (this.authFailures >= 2) {
        this.clearReconnect();
        this.setState("SESSION_EXPIRED", "Phiên đăng nhập không còn hợp lệ. Vui lòng quét QR lại.");
        return false;
      }
      this.scheduleReconnect("Đăng nhập thất bại, thử lại");
      return false;
    }
  }

  private async onLoggedIn(api: API) {
    this.teardownApi();
    const ctx = api.getContext();
    const uid = String(ctx.uid);

    // Chống một tài khoản Zalo được gắn vào 2 mục tài khoản (cô lập dữ liệu)
    const dup = await ZaloAccount.findOne({ zaloUid: uid, _id: { $ne: this.accountId } }).lean();
    if (dup) {
      api.listener.stop();
      this.setState("ERROR", `Tài khoản Zalo này đã được kết nối ở mục "${dup.label}".`);
      return;
    }

    this.api = api;
    this.ownUid = uid;
    this.authFailures = 0;

    const credentials: StoredCredentials = {
      imei: ctx.imei,
      userAgent: ctx.userAgent,
      language: ctx.language,
      cookie: (ctx.cookie.toJSON()?.cookies ?? []) as Credentials["cookie"],
    };
    await ZaloSession.updateOne(
      { accountId: this.accountId },
      { $set: { encrypted: encryptJson(credentials), lastValidatedAt: new Date() } },
      { upsert: true },
    );

    try {
      const info = (await api.fetchAccountInfo()) as unknown as Record<string, unknown>;
      const profile = (info.profile ?? info) as { displayName?: string; zaloName?: string; avatar?: string };
      this.displayName = profile.displayName || profile.zaloName;
      this.avatar = profile.avatar;
    } catch (e) {
      this.log.warn({ err: errMsg(e) }, "Không lấy được thông tin tài khoản");
    }

    await ZaloAccount.updateOne(
      { _id: this.accountId },
      { $set: { zaloUid: uid, displayName: this.displayName, avatar: this.avatar, lastConnectedAt: new Date() } },
    );
    this.setState("AUTHENTICATED", "Đã đăng nhập, đang kết nối listener...");
    this.attachListener(api);
    this.hooks.onLoggedIn(this);
  }

  private attachListener(api: API) {
    const l = api.listener;
    let backfillRequested = false;
    l.on("connected", () => {
      this.reconnectAttempts = 0;
      this.lastEventAt = Date.now();
      this.setState("ONLINE", "Đang hoạt động");
      if (!backfillRequested) {
        backfillRequested = true;
        // đồng bộ tin nhắn gần đây (giới hạn của zca-js: lấy theo loại thread, không theo từng cuộc trò chuyện)
        try {
          l.requestOldMessages(ThreadType.User);
          l.requestOldMessages(ThreadType.Group);
        } catch (e) {
          this.log.warn({ err: errMsg(e) }, "requestOldMessages lỗi");
        }
      }
    });
    l.on("closed", (code) => this.handleClosed(code));
    l.on("error", (e: unknown) => {
      this.log.warn({ err: errMsg(e) }, "Listener error");
    });
    l.on("message", (m) => {
      this.lastEventAt = Date.now();
      try {
        bus.emit("zalo.message", normalizeMessage(this.accountId, this.ownUid!, m));
      } catch (e) {
        recordError("zalo.normalize", e, { accountId: this.accountId });
      }
    });
    l.on("old_messages", (msgs) => {
      this.lastEventAt = Date.now();
      for (const m of msgs) {
        try {
          bus.emit("zalo.message", normalizeMessage(this.accountId, this.ownUid!, m, true));
        } catch (e) {
          recordError("zalo.normalize", e, { accountId: this.accountId });
        }
      }
    });
    l.on("undo", (u) => {
      this.lastEventAt = Date.now();
      const content = u.data.content as { globalMsgId?: number | string };
      if (content?.globalMsgId) bus.emit("zalo.undo", { accountId: this.accountId, threadId: u.threadId, msgId: String(content.globalMsgId) });
    });
    l.on("group_event", (ev: GroupEvent) => {
      this.lastEventAt = Date.now();
      try {
        bus.emit("zalo.group_event", toGroupEvent(this.accountId, ev));
      } catch (e) {
        recordError("zalo.group_event", e, { accountId: this.accountId });
      }
    });
    l.on("reaction", () => {
      this.lastEventAt = Date.now();
    });
    l.start();
  }

  private handleClosed(code: number) {
    if (this.stopped) return;
    this.log.warn({ code }, "Listener đóng kết nối");
    if (code === CloseReason.DuplicateConnection) {
      this.teardownApi();
      this.setState("ERROR", "Tài khoản đang được mở ở Zalo Web/PC khác nên kết nối bị đóng. Đóng phiên kia rồi nhấn 'Kết nối lại'.");
      return;
    }
    if (code === CloseReason.KickConnection) {
      this.teardownApi();
      // thử đăng nhập lại một lần; nếu phiên hết hạn sẽ chuyển SESSION_EXPIRED
      this.authFailures = 1;
      void this.loginWithSession();
      return;
    }
    this.scheduleReconnect("Mất kết nối listener");
  }

  private scheduleReconnect(reason: string) {
    if (this.stopped) return;
    this.clearReconnect();
    this.reconnectAttempts++;
    if (this.reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      this.setState("ERROR", `Không thể kết nối lại sau ${MAX_RECONNECT_ATTEMPTS} lần thử. Nhấn 'Kết nối lại'.`);
      return;
    }
    const delay = backoffDelay(this.reconnectAttempts - 1, 3000, 5 * 60_000);
    this.setState("RECONNECTING", `${reason}. Thử lại sau ${Math.round(delay / 1000)}s (lần ${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.teardownApi();
      void this.loginWithSession();
    }, delay);
  }

  private clearReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  /** Dừng & gỡ listener hiện tại – đảm bảo không bao giờ có 2 listener cho 1 tài khoản */
  private teardownApi() {
    if (!this.api) return;
    const l = this.api.listener;
    l.removeAllListeners();
    l.on("error", () => undefined);
    try {
      l.stop();
    } catch {
      /* ignore */
    }
    this.api = null;
  }

  /** Kết nối lại thủ công (reset bộ đếm) */
  async reconnectNow(): Promise<boolean> {
    this.clearReconnect();
    this.reconnectAttempts = 0;
    this.authFailures = 0;
    this.teardownApi();
    return this.loginWithSession();
  }

  /** Ngắt kết nối nhưng giữ phiên đã lưu */
  disconnect(message = "Đã ngắt kết nối") {
    this.stopped = true;
    this.clearReconnect();
    if (this.qrActive && this.qrAbort) this.qrAbort();
    this.teardownApi();
    this.setState("DISCONNECTED", message);
  }

  /** Đăng xuất: xóa phiên đã lưu. (zca-js không có API đăng xuất phía máy chủ Zalo) */
  async logout() {
    this.disconnect("Đã đăng xuất");
    await ZaloSession.deleteOne({ accountId: this.accountId });
  }

  /** Kiểm tra định kỳ: listener ONLINE nhưng websocket đã chết */
  healthCheck() {
    if (this.state !== "ONLINE" || !this.api) return;
    // truy cập read-only trường private `ws` của Listener (zca-js không public trạng thái socket)
    const ws = (this.api.listener as unknown as { ws: { readyState: number } | null }).ws;
    if (!ws || ws.readyState !== 1) {
      this.log.warn("Phát hiện listener không còn hoạt động");
      this.scheduleReconnect("Listener không phản hồi");
    }
  }

  // ---------------- API wrappers ----------------
  requireApi(): API {
    if (!this.api || (this.state !== "ONLINE" && this.state !== "AUTHENTICATED")) {
      throw unavailable("Tài khoản Zalo chưa online");
    }
    return this.api;
  }

  /** zca-js >= 2.x nhận thẳng dữ liệu tin để quote; uidFrom "0" (tin của mình) phải đổi sang uid thật */
  private buildQuote(raw: TMessage): SendMessageQuote {
    const uidFrom = raw.uidFrom === "0" ? (this.ownUid ?? raw.uidFrom) : raw.uidFrom;
    return {
      content: raw.content,
      msgType: raw.msgType,
      propertyExt: raw.propertyExt,
      uidFrom,
      msgId: raw.msgId,
      cliMsgId: raw.cliMsgId,
      ts: raw.ts,
      ttl: raw.ttl,
    };
  }

  async sendText(threadId: string, kind: ThreadKind, text: string, quoteRaw?: TMessage | null, mentions?: Mention[]): Promise<string> {
    const api = this.requireApi();
    const res = await api.sendMessage(
      { msg: text, quote: quoteRaw ? this.buildQuote(quoteRaw) : undefined, ...(kind === "group" && mentions?.length ? { mentions } : {}) },
      threadId,
      kind === "group" ? ThreadType.Group : ThreadType.User,
    );
    const id = res.message?.msgId;
    if (!id) throw new Error("Zalo không trả về msgId");
    return String(id);
  }

  async sendWithAttachments(threadId: string, kind: ThreadKind, text: string, filePaths: string[]): Promise<string[]> {
    const api = this.requireApi();
    const res = await api.sendMessage(
      { msg: text, attachments: filePaths },
      threadId,
      kind === "group" ? ThreadType.Group : ThreadType.User,
    );
    const ids = [res.message?.msgId, ...res.attachment.map((a) => a.msgId)].filter((x): x is number => !!x).map(String);
    return ids;
  }

  async react(threadId: string, kind: ThreadKind, raw: TMessage, icon: AutoReaction) {
    const api = this.requireApi();
    return api.addReaction(REACTION_CODE[icon], {
      data: { msgId: String(raw.msgId), cliMsgId: String(raw.cliMsgId) },
      threadId,
      type: kind === "group" ? ThreadType.Group : ThreadType.User,
    });
  }

  async fetchFriends() {
    return this.requireApi().getAllFriends();
  }
  async fetchGroups() {
    const api = this.requireApi();
    const all = await api.getAllGroups();
    const ids = Object.keys(all.gridVerMap ?? {});
    const out: { groupId: string; name: string; avt: string; totalMember: number; adminIds: string[] }[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const info = await api.getGroupInfo(ids.slice(i, i + 50));
      for (const g of Object.values(info.gridInfoMap ?? {})) {
        const adminIds = [...new Set([...(g.adminIds ?? []), g.creatorId].filter(Boolean).map(String))];
        out.push({ groupId: g.groupId, name: g.name, avt: g.avt || g.fullAvt, totalMember: g.totalMember, adminIds });
      }
    }
    return out;
  }
  // ---------------- Quản trị nhóm (Group Guardian) ----------------
  // Mọi lời gọi đều theo đúng typing zca-js 2.4.0 (node_modules/zca-js/dist/apis/*.d.ts)
  async groupInfo(groupId: string) {
    const r = await this.requireApi().getGroupInfo(groupId);
    const g = r.gridInfoMap?.[groupId];
    if (!g) throw new Error("Không lấy được thông tin nhóm (tài khoản không còn trong nhóm?)");
    return g;
  }
  groupMembersInfo(memberIds: string[]) {
    return this.requireApi().getGroupMembersInfo(memberIds);
  }
  kickMembers(groupId: string, memberIds: string[]) {
    return this.requireApi().removeUserFromGroup(memberIds, groupId);
  }
  addMembers(groupId: string, memberIds: string[]) {
    return this.requireApi().addUserToGroup(memberIds, groupId);
  }
  banMembers(groupId: string, memberIds: string[]) {
    return this.requireApi().addGroupBlockedMember(memberIds, groupId);
  }
  unbanMembers(groupId: string, memberIds: string[]) {
    return this.requireApi().removeGroupBlockedMember(memberIds, groupId);
  }
  blockedMembers(groupId: string, page = 1) {
    return this.requireApi().getGroupBlockedMember({ page, count: 50 }, groupId);
  }
  addDeputies(groupId: string, memberIds: string[]) {
    return this.requireApi().addGroupDeputy(memberIds, groupId);
  }
  removeDeputies(groupId: string, memberIds: string[]) {
    return this.requireApi().removeGroupDeputy(memberIds, groupId);
  }
  changeGroupOwner(groupId: string, memberId: string) {
    return this.requireApi().changeGroupOwner(memberId, groupId);
  }
  pendingMembers(groupId: string) {
    return this.requireApi().getPendingGroupMembers(groupId);
  }
  reviewPendingMembers(groupId: string, memberIds: string[], isApprove: boolean) {
    return this.requireApi().reviewPendingMemberRequest({ members: memberIds, isApprove }, groupId);
  }
  updateGroupSettings(groupId: string, options: UpdateGroupSettingsOptions) {
    return this.requireApi().updateGroupSettings(options, groupId);
  }
  groupLink(groupId: string) {
    return this.requireApi().getGroupLinkDetail(groupId);
  }
  enableGroupLink(groupId: string) {
    return this.requireApi().enableGroupLink(groupId);
  }
  disableGroupLink(groupId: string) {
    return this.requireApi().disableGroupLink(groupId);
  }
  renameGroup(groupId: string, name: string) {
    return this.requireApi().changeGroupName(name, groupId);
  }
  changeGroupAvatar(groupId: string, filePath: string) {
    return this.requireApi().changeGroupAvatar(filePath, groupId);
  }
  /** Xóa tin của thành viên khỏi nhóm (cần quyền trưởng/phó nhóm) */
  deleteGroupMessage(groupId: string, raw: { msgId?: unknown; cliMsgId?: unknown; uidFrom?: unknown }) {
    const uidFrom = String(raw.uidFrom ?? "") === "0" ? (this.ownUid ?? "") : String(raw.uidFrom ?? "");
    return this.requireApi().deleteMessage(
      { data: { msgId: String(raw.msgId ?? ""), cliMsgId: String(raw.cliMsgId ?? ""), uidFrom }, threadId: groupId, type: ThreadType.Group },
      false,
    );
  }
  listBoard(groupId: string) {
    return this.requireApi().getListBoard({ page: 1, count: 50 }, groupId);
  }
  listReminders(groupId: string) {
    return this.requireApi().getListReminder({ page: 1, count: 50 }, groupId, ThreadType.Group);
  }
  createNote(groupId: string, title: string, pinAct: boolean) {
    return this.requireApi().createNote({ title, pinAct }, groupId);
  }
  editNote(groupId: string, topicId: string, title: string, pinAct: boolean) {
    return this.requireApi().editNote({ topicId, title, pinAct }, groupId);
  }
  createPoll(groupId: string, options: CreatePollOptions) {
    return this.requireApi().createPoll(options, groupId);
  }
  lockPoll(pollId: number) {
    return this.requireApi().lockPoll(pollId);
  }
  createReminder(groupId: string, options: CreateReminderOptions) {
    return this.requireApi().createReminder(options, groupId, ThreadType.Group);
  }
  removeReminder(groupId: string, reminderId: string) {
    return this.requireApi().removeReminder(reminderId, groupId, ThreadType.Group);
  }

  async fetchUser(uid: string) {
    const r = await this.requireApi().getUserInfo(uid);
    const p = r.changed_profiles?.[uid] ?? Object.values(r.changed_profiles ?? {})[0];
    return p ? { displayName: p.displayName || p.zaloName, zaloName: p.zaloName, avatar: p.avatar } : null;
  }
}

/** Sự kiện nhóm đã chuẩn hóa (độc lập định dạng zca-js) */
export interface NormalizedGroupEvent {
  accountId: string;
  groupId: string;
  type: string;
  /** Người thực hiện hành động (nếu có) */
  actorId?: string;
  members: { id: string; name: string }[];
  groupName?: string;
  avatar?: string | null;
  isSelf: boolean;
  /** JOIN_REQUEST: danh sách uid chờ duyệt */
  pendingIds?: string[];
  at: Date;
}

function toGroupEvent(accountId: string, ev: GroupEvent): NormalizedGroupEvent {
  const d = ev.data as unknown as Record<string, unknown>;
  const members = Array.isArray(d.updateMembers)
    ? (d.updateMembers as unknown[]).map((m) =>
        typeof m === "string" ? { id: m, name: "" } : { id: String((m as { id?: unknown }).id ?? ""), name: String((m as { dName?: unknown }).dName ?? "") },
      )
    : [];
  const t = Number(d.time);
  return {
    accountId,
    groupId: String(ev.threadId || d.groupId || d.group_id || ""),
    type: String(ev.type),
    actorId: d.sourceId ? String(d.sourceId) : d.actorId ? String(d.actorId) : d.editorId ? String(d.editorId) : d.creatorId ? String(d.creatorId) : undefined,
    members: members.filter((m) => m.id),
    groupName: typeof d.groupName === "string" ? d.groupName : undefined,
    avatar: typeof d.fullAvt === "string" ? d.fullAvt : typeof d.avt === "string" ? d.avt : null,
    isSelf: ev.isSelf,
    pendingIds: Array.isArray(d.uids) ? (d.uids as unknown[]).map(String) : undefined,
    at: Number.isFinite(t) && t > 0 ? new Date(t) : new Date(),
  };
}

