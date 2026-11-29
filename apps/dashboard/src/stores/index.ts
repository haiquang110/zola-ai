import { create } from "zustand";
import type { BotStatusDTO, NotificationEvent, Role, ZaloQrEvent, ZaloStatusEvent } from "@qza/shared";

export interface CurrentUser {
  id: string;
  username: string;
  role: Role;
  displayName?: string;
}

interface AuthState {
  user: CurrentUser | null;
  checked: boolean;
  setUser(u: CurrentUser | null): void;
}
export const useAuth = create<AuthState>((set) => ({
  user: null,
  checked: false,
  setUser: (user) => set({ user, checked: true }),
}));
export const useIsAdmin = () => useAuth((s) => s.user?.role === "admin");

interface RealtimeState {
  connected: boolean;
  zalo: Record<string, ZaloStatusEvent>;
  qr: Record<string, ZaloQrEvent>;
  bot: BotStatusDTO | null;
  notifications: (NotificationEvent & { id: number })[];
  setConnected(c: boolean): void;
  setZalo(e: ZaloStatusEvent): void;
  setQr(e: ZaloQrEvent): void;
  setBot(s: BotStatusDTO): void;
  pushNotification(n: NotificationEvent): void;
  clearNotifications(): void;
  /** Số tin nhắn mới chưa xem (kể từ lần cuối mở trang Tin nhắn) */
  unreadMessages: number;
  bumpUnread(): void;
  resetUnread(): void;
  /** Tùy chọn thông báo (lưu trong trình duyệt) */
  notify: NotifyPrefs;
  setNotify(p: Partial<NotifyPrefs>): void;
}
export interface NotifyPrefs {
  /** Hiện thông báo (toast) cho mỗi tin nhắn đến */
  toast: boolean;
  /** Âm báo */
  sound: boolean;
  /** Thông báo của Windows khi đang ở tab/ứng dụng khác */
  desktop: boolean;
  /** Thông báo cả tin trong nhóm (nhiều nhóm có thể rất ồn) */
  groups: boolean;
}
const NOTIFY_KEY = "qza.notify";
const loadNotify = (): NotifyPrefs => {
  const def: NotifyPrefs = { toast: true, sound: true, desktop: true, groups: true };
  try {
    return { ...def, ...(JSON.parse(localStorage.getItem(NOTIFY_KEY) ?? "{}") as Partial<NotifyPrefs>) };
  } catch {
    return def;
  }
};
let nid = 0;
export const useRealtime = create<RealtimeState>((set) => ({
  connected: false,
  zalo: {},
  qr: {},
  bot: null,
  notifications: [],
  setConnected: (connected) => set({ connected }),
  setZalo: (e) => set((s) => ({ zalo: { ...s.zalo, [e.accountId]: e } })),
  setQr: (e) => set((s) => ({ qr: { ...s.qr, [e.accountId]: e } })),
  setBot: (bot) => set({ bot }),
  pushNotification: (n) => set((s) => ({ notifications: [{ ...n, id: ++nid }, ...s.notifications].slice(0, 50) })),
  clearNotifications: () => set({ notifications: [] }),
  unreadMessages: 0,
  bumpUnread: () => set((s) => ({ unreadMessages: s.unreadMessages + 1 })),
  resetUnread: () => set({ unreadMessages: 0 }),
  notify: loadNotify(),
  setNotify: (p) =>
    set((s) => {
      const notify = { ...s.notify, ...p };
      localStorage.setItem(NOTIFY_KEY, JSON.stringify(notify));
      return { notify };
    }),
}));

/** Cuộc trò chuyện đang mở + nháp tin nhắn */
interface ChatState {
  accountFilter: string;
  activeId: string | null;
  draft: Record<string, string>;
  replyTo: Record<string, { id: string; text: string; senderName?: string } | null>;
  setAccountFilter(id: string): void;
  setActive(id: string | null): void;
  setDraft(id: string, v: string): void;
  setReplyTo(id: string, m: { id: string; text: string; senderName?: string } | null): void;
}
export const useChat = create<ChatState>((set) => ({
  accountFilter: "",
  activeId: null,
  draft: {},
  replyTo: {},
  setAccountFilter: (accountFilter) => set({ accountFilter }),
  setActive: (activeId) => set({ activeId }),
  setDraft: (id, v) => set((s) => ({ draft: { ...s.draft, [id]: v } })),
  setReplyTo: (id, m) => set((s) => ({ replyTo: { ...s.replyTo, [id]: m } })),
}));
