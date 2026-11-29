import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { io, type Socket } from "socket.io-client";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  SOCKET_EVENTS,
  type ApprovalDTO,
  type BotDecisionDTO,
  type BotPolicyDTO,
  type BotStatusDTO,
  type ConversationDTO,
  type MessageDTO,
  type NotificationEvent,
  type Paginated,
  type ZaloQrEvent,
  type ZaloStatusEvent,
} from "@qza/shared";
import { useRealtime } from "@/stores";
import { beep, desktopNotify } from "@/lib/notify";

const KIND_PREVIEW: Record<string, string> = {
  image: "[Hình ảnh]",
  sticker: "[Sticker]",
  video: "[Video]",
  voice: "[Ghi âm]",
  file: "[Tệp]",
  link: "[Liên kết]",
  other: "[Tin nhắn]",
};

/** Làm mới (gộp, tối đa 1 lần / 3s) các trang thống kê/danh sách khi có hoạt động mới */
function makeThrottledRefresh(qc: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const keys = new Set<string>();
  return (...k: string[]) => {
    k.forEach((x) => keys.add(x));
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
      keys.clear();
    }, 3000);
  };
}

let socket: Socket | null = null;
export const getSocket = () => socket;

type InfiniteMsgs = { pages: Paginated<MessageDTO>[]; pageParams: unknown[] };
type InfiniteConvs = { pages: Paginated<ConversationDTO>[]; pageParams: unknown[] };

function upsertConversation(qc: QueryClient, conv: ConversationDTO) {
  qc.setQueriesData<InfiniteConvs>({ queryKey: ["conversations"] }, (old) => {
    if (!old) return old;
    let found = false;
    const pages = old.pages.map((p) => ({
      ...p,
      items: p.items.map((c) => {
        if (c.id !== conv.id) return c;
        found = true;
        return conv;
      }),
    }));
    if (!found && pages[0]) pages[0] = { ...pages[0], items: [conv, ...pages[0].items] };
    // sắp xếp lại theo thời gian tin nhắn cuối (chỉ trang đầu)
    if (pages[0]) pages[0].items = [...pages[0].items].sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    return { ...old, pages };
  });
  qc.setQueryData(["conversation", conv.id], conv);
}

/** Kết nối Socket.IO (cookie phiên) và đồng bộ cache TanStack Query theo sự kiện – không polling */
export function useRealtimeSocket(enabled: boolean) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  // giữ navigate trong ref để effect không chạy lại (không kết nối lại socket) mỗi lần chuyển trang
  const navRef = useRef(navigate);
  navRef.current = navigate;
  useEffect(() => {
    if (!enabled) return;
    const s = io({ withCredentials: true, transports: ["websocket", "polling"] });
    socket = s;
    const rt = useRealtime.getState();
    const refresh = makeThrottledRefresh(qc);
    let everConnected = false;
    s.on("connect", () => {
      rt.setConnected(true);
      // kết nối lại (server khởi động lại, mất mạng, máy ngủ dậy) => tải lại mọi dữ liệu đang hiển thị để không sót tin
      if (everConnected) {
        void qc.invalidateQueries();
        toast.success("Đã kết nối lại – dữ liệu đã được làm mới");
      }
      everConnected = true;
    });
    s.on("disconnect", () => rt.setConnected(false));
    s.on(SOCKET_EVENTS.zaloStatus, (e: ZaloStatusEvent) => {
      useRealtime.getState().setZalo(e);
      void qc.invalidateQueries({ queryKey: ["accounts"] });
    });
    s.on(SOCKET_EVENTS.zaloQr, (e: ZaloQrEvent) => useRealtime.getState().setQr(e));
    s.on(SOCKET_EVENTS.messageNew, ({ message, conversation, backfill }: { message: MessageDTO; conversation: ConversationDTO; backfill?: boolean }) => {
      if (!backfill && message.direction === "in") notifyIncoming(message, conversation);
      refresh("overview", "charts", "contacts");
      qc.setQueryData<InfiniteMsgs>(["messages", message.conversationId], (old) => {
        if (!old?.pages.length) return old;
        const exists = old.pages.some((p) => p.items.some((m) => m.id === message.id));
        if (exists) return old;
        const pages = [...old.pages];
        pages[0] = { ...pages[0]!, items: [...pages[0]!.items, message] };
        return { ...old, pages };
      });
      upsertConversation(qc, conversation);
    });
    s.on(SOCKET_EVENTS.messageUpdated, (m: MessageDTO) => {
      qc.setQueryData<InfiniteMsgs>(["messages", m.conversationId], (old) =>
        old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.map((x) => (x.id === m.id ? m : x)) })) } : old,
      );
    });
    s.on(SOCKET_EVENTS.conversationUpdated, (c: ConversationDTO) => upsertConversation(qc, c));
    s.on(SOCKET_EVENTS.approvalNew, (a: ApprovalDTO) => {
      void qc.invalidateQueries({ queryKey: ["approvals"] });
      void qc.invalidateQueries({ queryKey: ["insights", a.conversationId] });
      if (a.kind === "approval") toast.info(`Phản hồi chờ duyệt: ${a.conversationName ?? ""}`);
    });
    s.on(SOCKET_EVENTS.approvalUpdated, (a: ApprovalDTO) => {
      void qc.invalidateQueries({ queryKey: ["approvals"] });
      void qc.invalidateQueries({ queryKey: ["insights", a.conversationId] });
    });
    s.on(SOCKET_EVENTS.aiJob, (j: { conversationId: string; status: string; error?: string }) => {
      qc.setQueryData(["aiJob", j.conversationId], j);
      if (j.status === "failed") toast.error(`AI lỗi: ${j.error ?? ""}`);
    });
    s.on(SOCKET_EVENTS.notification, (n: NotificationEvent) => {
      useRealtime.getState().pushNotification(n);
      refresh("errors", "audit", "overview");
      (n.level === "error" ? toast.error : n.level === "warning" ? toast.warning : toast.info)(`${n.title}: ${n.message}`);
    });
    s.on(SOCKET_EVENTS.botStatus, (st: BotStatusDTO) => {
      useRealtime.getState().setBot(st);
      qc.setQueryData(["bot", "status"], st);
    });
    s.on(SOCKET_EVENTS.botPolicy, (p: BotPolicyDTO) => {
      qc.setQueryData(["bot", "policy", p.accountId, p.threadType, p.threadId], { ...p, configured: true });
      void qc.invalidateQueries({ queryKey: ["bot", "groups"] });
      void qc.invalidateQueries({ queryKey: ["bot", "contacts"] });
      // cập nhật trường bot trong danh sách hội thoại
      qc.setQueriesData<InfiniteConvs>({ queryKey: ["conversations"] }, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((pg) => ({
                ...pg,
                items: pg.items.map((c) =>
                  c.accountId === p.accountId && c.threadId === p.threadId && (c.kind === "group") === (p.threadType === "GROUP") ? { ...c, bot: p } : c,
                ),
              })),
            }
          : old,
      );
    });
    s.on("bot:decision", (d: { conversationId: string; decision: BotDecisionDTO }) => {
      qc.setQueryData(["botDecision", d.conversationId], d.decision);
    });
    function notifyIncoming(m: MessageDTO, c: ConversationDTO) {
      const st = useRealtime.getState();
      const path = `/messages/${c.id}`;
      const viewing = window.location.pathname === path && document.visibilityState === "visible";
      if (viewing) return;
      st.bumpUnread();
      const p = st.notify;
      if (c.kind === "group" && !p.groups) return;
      const who = c.kind === "group" ? `${m.senderName || "Thành viên"} · ${c.name}` : c.name || m.senderName || "Tin nhắn mới";
      const body = (m.text || KIND_PREVIEW[m.kind] || "").slice(0, 140);
      const open = () => navRef.current(path);
      if (p.toast) toast(who, { description: body, action: { label: "Mở", onClick: open }, duration: 6000 });
      if (p.sound) beep();
      if (p.desktop && document.visibilityState !== "visible") desktopNotify(who, body, `qza-${c.id}`, open);
    }
    return () => {
      s.disconnect();
      socket = null;
    };
  }, [enabled, qc]);
}
