import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BarChart3,
  BookOpen,
  Bell,
  BellOff,
  Bot,
  BrainCircuit,
  ClipboardCheck,
  Cog,
  Contact,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  MessageSquare,
  OctagonX,
  ScrollText,
  ShieldCheck,
  ShieldHalf,
  Smartphone,
  Sparkles,
  UserCog,
  Users,
  Workflow,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import type { BotStatusDTO } from "@qza/shared";
import { Badge, Button, Switch } from "@/components/ui";
import { api } from "@/services/api";
import { useAuth, useIsAdmin, useRealtime } from "@/stores";
import { cn } from "@/lib/utils";
import { desktopSupported, requestDesktopPermission } from "@/lib/notify";

const NAV = [
  { to: "/help", label: "Hướng dẫn", icon: BookOpen },
  { to: "/", label: "Tổng quan", icon: LayoutDashboard },
  { to: "/messages", label: "Tin nhắn", icon: MessageSquare, badge: "messages" as const },
  { to: "/accounts", label: "Tài khoản Zalo", icon: Smartphone },
  { to: "/contacts", label: "Liên hệ", icon: Contact },
  { to: "/groups", label: "Nhóm chat", icon: Users },
  { to: "/guardian", label: "Group Guardian", icon: ShieldHalf },
  { to: "/toolkit", label: "Zalo Toolkit", icon: Wrench },
  { to: "/bot", label: "BOT Control", icon: ShieldCheck },
  { to: "/assistant", label: "AI Assistant", icon: Sparkles },
  { to: "/personas", label: "AI Persona", icon: UserCog },
  { to: "/knowledge", label: "Knowledge Base", icon: Library },
  { to: "/memory", label: "AI Memory", icon: BrainCircuit },
  { to: "/automation", label: "Tự động hóa", icon: Workflow },
  { to: "/approvals", label: "Phản hồi chờ duyệt", icon: ClipboardCheck, badge: "approvals" as const },
  { to: "/logs", label: "Nhật ký hoạt động", icon: ScrollText },
  { to: "/stats", label: "Thống kê", icon: BarChart3 },
  { to: "/ai-settings", label: "Cài đặt AI", icon: Bot },
  { to: "/settings", label: "Cài đặt hệ thống", icon: Cog },
];

export function AppLayout() {
  const user = useAuth((s) => s.user);
  const setUser = useAuth((s) => s.setUser);
  const isAdmin = useIsAdmin();
  const connected = useRealtime((s) => s.connected);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [showNotify, setShowNotify] = useState(false);
  const unread = useRealtime((s) => s.unreadMessages);
  const notify = useRealtime((s) => s.notify);
  const setNotify = useRealtime((s) => s.setNotify);
  const location = useLocation();
  // đang xem trang Tin nhắn => coi như đã thấy tin mới
  useEffect(() => {
    if (location.pathname.startsWith("/messages")) useRealtime.getState().resetUnread();
  }, [location.pathname, unread]);
  // số tin mới trên tiêu đề tab trình duyệt
  useEffect(() => {
    document.title = unread ? `(${unread}) QUANG ZALO AI` : "QUANG ZALO AI";
  }, [unread]);
  const toggleDesktop = async (v: boolean) => {
    if (v) {
      const perm = await requestDesktopPermission();
      if (perm !== "granted") {
        toast.error(perm === "unsupported" ? "Trình duyệt không hỗ trợ thông báo" : "Trình duyệt đang chặn thông báo – bấm biểu tượng ổ khóa cạnh thanh địa chỉ để cho phép");
        return;
      }
    }
    setNotify({ desktop: v });
  };

  const approvals = useQuery({
    queryKey: ["approvals", "count"],
    queryFn: () => api.get<{ pendingCount: number }>("/api/approvals?limit=1"),
  });
  const bot = useQuery({ queryKey: ["bot", "status"], queryFn: () => api.get<BotStatusDTO>("/api/bot/status") });
  const master = bot.data?.masterEnabled ?? false;

  const toggleMaster = async (v: boolean) => {
    try {
      const st = await api.patch<BotStatusDTO>("/api/bot/status", { masterEnabled: v });
      qc.setQueryData(["bot", "status"], st);
      toast.success(v ? "MASTER BOT đã BẬT" : "MASTER BOT đã TẮT – dừng mọi phản hồi tự động");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const emergency = async () => {
    if (!confirm("Dừng KHẨN CẤP toàn bộ BOT? Mọi tác vụ AI đang chờ sẽ bị hủy. Zalo và chat thủ công vẫn hoạt động.")) return;
    try {
      qc.setQueryData(["bot", "status"], await api.post<BotStatusDTO>("/api/bot/emergency-stop"));
      toast.error("Đã dừng khẩn cấp BOT");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const logout = async () => {
    await api.post("/api/auth/logout");
    setUser(null);
    qc.clear();
    navigate("/login");
  };

  return (
    <div className="flex h-full">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r bg-card transition-transform lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary font-bold text-primary-foreground">Q</div>
          <div className="leading-tight">
            <p className="text-sm font-semibold">QUANG ZALO AI</p>
            <p className="text-[11px] text-muted-foreground">V1 · {connected ? "Realtime" : "Mất kết nối"}</p>
          </div>
          <Button
            variant="ghost"
            size="iconSm"
            className="ml-auto"
            onClick={() => setShowNotify((v) => !v)}
            title="Tùy chọn thông báo"
            aria-label="Tùy chọn thông báo"
          >
            {notify.toast || notify.sound || notify.desktop ? <Bell /> : <BellOff />}
          </Button>
          <span className={cn("size-2 rounded-full", connected ? "bg-success" : "bg-destructive")} title={connected ? "Realtime đang kết nối" : "Mất kết nối – đang thử lại"} />
        </div>
        {showNotify && (
          <div className="space-y-2 border-b bg-muted/30 px-4 py-3 text-xs">
            <p className="font-semibold">Thông báo tin nhắn mới</p>
            {(
              [
                ["toast", "Hiện thông báo trên dashboard"],
                ["sound", "Âm báo"],
                ["groups", "Thông báo cả tin trong nhóm"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-2">
                {label}
                <Switch checked={notify[k]} onCheckedChange={(v) => setNotify({ [k]: v })} />
              </label>
            ))}
            {desktopSupported() && (
              <label className="flex items-center justify-between gap-2">
                Thông báo Windows khi ở tab khác
                <Switch checked={notify.desktop && Notification.permission === "granted"} onCheckedChange={(v) => void toggleDesktop(v)} />
              </label>
            )}
          </div>
        )}
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV.map((n, i) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                  isActive && "bg-primary/15 font-medium text-primary hover:bg-primary/15 hover:text-primary",
                )
              }
            >
              <span className="w-4 text-right text-[10px] tabular-nums opacity-50">{i + 1}</span>
              <n.icon className="size-4" />
              <span className="truncate">{n.label}</span>
              {n.badge === "messages" && unread > 0 && (
                <Badge variant="destructive" className="ml-auto">
                  {unread > 99 ? "99+" : unread}
                </Badge>
              )}
              {n.badge === "approvals" && !!approvals.data?.pendingCount && (
                <Badge variant="warning" className="ml-auto">
                  {approvals.data.pendingCount}
                </Badge>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-2 border-t p-3">
          <div className="flex items-center justify-between rounded-md bg-muted/50 px-2.5 py-2">
            <div>
              <p className="text-xs font-semibold">MASTER BOT</p>
              <p className={cn("text-[11px]", master ? "text-success" : "text-destructive")}>{master ? "Đang BẬT" : "Đang TẮT"}</p>
            </div>
            <Switch checked={master} onCheckedChange={toggleMaster} disabled={!isAdmin || bot.isLoading} aria-label="MASTER BOT" />
          </div>
          {isAdmin && (
            <Button variant="destructive" size="sm" className="w-full" onClick={emergency}>
              <OctagonX /> Emergency Stop
            </Button>
          )}
          <div className="flex items-center gap-2 pt-1">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{user?.displayName || user?.username}</p>
              <p className="text-[11px] text-muted-foreground">{user?.role === "admin" ? "Quản trị viên" : "Nhân viên vận hành"}</p>
            </div>
            <Button variant="ghost" size="iconSm" onClick={logout} title="Đăng xuất">
              <LogOut />
            </Button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2 lg:hidden">
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Menu">
            <Menu />
          </Button>
          <span className="font-semibold">QUANG ZALO AI</span>
        </div>
        {!master && bot.data && (
          <div className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-4 py-1.5 text-xs text-destructive">
            <Activity className="size-3.5" /> MASTER BOT đang TẮT – BOT không phản hồi tự động. Zalo, listener và chat thủ công vẫn hoạt động.
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

