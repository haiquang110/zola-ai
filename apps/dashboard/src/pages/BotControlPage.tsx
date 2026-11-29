import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CalendarClock, Gauge, ListX, OctagonX, RefreshCw, ScrollText, ShieldCheck, User, Users } from "lucide-react";
import { BOT_REASONS, BOT_RESPONSE_MODES, type BotPolicyDTO, type BotResponseMode, type BotStatusDTO, type BotThreadType } from "@qza/shared";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  Input,
  ListInput,
  PageHeader,
  Select,
  Spinner,
  StatCard,
  Switch,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import { AccountBadge } from "@/components/AccountBadge";
import { BotQuickToggle } from "@/features/bot/BotQuickToggle";
import { api, qs } from "@/services/api";
import { BOT_MODE_LABEL, BOT_REASON_HINT, DAYS, ZALO_STATE_LABEL, reasonLabel } from "@/lib/labels";
import { isActiveUntil, timeAgo } from "@/lib/utils";
import { useIsAdmin } from "@/stores";

type Row = {
  conversationId: string | null;
  accountId: string;
  threadId: string;
  name: string;
  avatar?: string;
  lastMessageText?: string;
  lastMessageAt?: string | null;
  botReplies: number;
  lastBotActivityAt?: string | null;
  lastBotDecision?: { allowed: boolean; reason?: string; at: string } | null;
  policy: BotPolicyDTO;
  configured: boolean;
  totalMember?: number | null;
  groupAdminCount?: number;
  isFriend?: boolean;
  isPrivate?: boolean;
  tags?: string[];
  note?: string | null;
};

function useLookups() {
  const personas = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/personas") });
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.get<{ items: { id: string; name: string; defaultModel: string }[] }>("/api/ai/providers") });
  return {
    persona: (id: string | null) => (id ? (personas.data?.items.find((p) => p.id === id)?.name ?? "?") : "Mặc định"),
    model: (p: BotPolicyDTO) => p.modelId || (p.providerId ? providers.data?.items.find((x) => x.id === p.providerId)?.defaultModel : "") || "Mặc định",
  };
}

// ---------------- Overview ----------------
function OverviewTab({ st }: { st: BotStatusDTO }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const patch = useMutation({
    mutationFn: (b: Record<string, unknown>) => api.patch<BotStatusDTO>("/api/bot/status", b),
    onSuccess: (s) => qc.setQueryData(["bot", "status"], s),
    onError: (e) => toast.error((e as Error).message),
  });
  const sync = useMutation({
    mutationFn: (accountId: string) => api.post<{ created: number; error?: string | null; synced?: { friends: number; groups: number } | null }>("/api/bot/policies/sync", { accountId }),
    onSuccess: (r) => {
      toast.success(`Đồng bộ xong${r.synced ? `: ${r.synced.friends} bạn bè, ${r.synced.groups} nhóm` : ""}. Tạo ${r.created} cấu hình mới (mặc định OFF).`);
      if (r.error) toast.warning(r.error);
      void qc.invalidateQueries({ queryKey: ["bot"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="MASTER BOT" value={st.masterEnabled ? "ON" : "OFF"} tone={st.masterEnabled ? "success" : "destructive"} icon={ShieldCheck} />
        <StatCard label="Nhóm bật BOT" value={`${st.counts.groupsOn}/${st.counts.groupsTotal}`} icon={Users} />
        <StatCard label="Cá nhân bật BOT" value={`${st.counts.usersOn}/${st.counts.usersTotal}`} icon={User} />
        <StatCard label="Đang tiếp quản thủ công" value={st.counts.takeovers} icon={Gauge} tone={st.counts.takeovers ? "warning" : undefined} />
        <StatCard label="Cập nhật" value={<span className="text-base">{timeAgo(st.updatedAt)}</span>} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Điều khiển toàn hệ thống</CardTitle>
            <CardDescription>MASTER OFF: dừng mọi phản hồi tự động, hủy tác vụ AI đang chờ. Zalo, listener, realtime và chat thủ công vẫn chạy.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <label className="flex items-center justify-between rounded-md border p-3">
              <span>
                <b>MASTER BOT</b>
                <span className="block text-xs text-muted-foreground">Bật lại chỉ kích hoạt các nhóm/cá nhân đã được cấp quyền trước đó</span>
              </span>
              <Switch checked={st.masterEnabled} disabled={!isAdmin} onCheckedChange={(v) => patch.mutate({ masterEnabled: v })} />
            </label>
            <label className="flex items-center justify-between rounded-md border p-3 text-sm">
              Chặn BOT phản hồi người lạ (không phải bạn bè)
              <Switch checked={st.blockStrangers} disabled={!isAdmin} onCheckedChange={(v) => patch.mutate({ blockStrangers: v })} />
            </label>
            <Field label="Khi quản trị viên chat thủ công, tạm dừng BOT">
              <Select
                value={String(st.takeoverMinutes)}
                disabled={!isAdmin}
                onValueChange={(v) => patch.mutate({ takeoverMinutes: Number(v) })}
                options={[
                  { value: "0.5", label: "30 giây" },
                  { value: "1", label: "1 phút" },
                  { value: "5", label: "5 phút" },
                  { value: "15", label: "15 phút" },
                  { value: "30", label: "30 phút" },
                  { value: "60", label: "60 phút" },
                  { value: "-1", label: "Đến khi bật lại thủ công" },
                  { value: "0", label: "Không tạm dừng" },
                ]}
              />
            </Field>
            {isAdmin && (
              <Button
                variant="destructive"
                className="w-full"
                onClick={async () => {
                  if (!confirm("Dừng KHẨN CẤP toàn bộ BOT?")) return;
                  qc.setQueryData(["bot", "status"], await api.post<BotStatusDTO>("/api/bot/emergency-stop"));
                }}
              >
                <OctagonX /> EMERGENCY STOP
              </Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>BOT theo tài khoản Zalo</CardTitle>
            <CardDescription>Đồng bộ danh sách nhóm & bạn bè bằng getAllGroups/getGroupInfo/getAllFriends của zca-js. Cấu hình mới luôn OFF.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {!st.accounts.length && <p className="text-sm text-muted-foreground">Chưa có tài khoản</p>}
            {st.accounts.map((a) => (
              <div key={a.id} className="flex items-center gap-3 rounded-md border p-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{a.label}</p>
                  <Badge variant={ZALO_STATE_LABEL[a.state].tone}>{ZALO_STATE_LABEL[a.state].label}</Badge>
                </div>
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={() => sync.mutate(a.id)} loading={sync.isPending && sync.variables === a.id}>
                    <RefreshCw /> Đồng bộ
                  </Button>
                )}
                <Switch
                  checked={a.botEnabled}
                  disabled={!isAdmin}
                  onCheckedChange={(v) => patch.mutate({ accounts: [{ id: a.id, botEnabled: v }] })}
                  aria-label={`BOT tài khoản ${a.label}`}
                />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ---------------- Bảng nhóm / cá nhân ----------------
export function ThreadTable({ threadType }: { threadType: BotThreadType }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const look = useLookups();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const [friendsOnly, setFriendsOnly] = useState(false);
  const [sel, setSel] = useState<Record<string, Row>>({});
  const path = threadType === "GROUP" ? "groups" : "contacts";
  const list = useQuery({
    queryKey: ["bot", path, q, status, page, friendsOnly],
    queryFn: () => api.get<{ items: Row[]; total: number }>(`/api/bot/${path}${qs({ q, status, page, limit: 50, friendsOnly: threadType === "USER" && friendsOnly ? "true" : undefined })}`),
  });
  const bulk = useMutation({
    mutationFn: (b: Record<string, unknown>) => api.post<{ updated: number }>("/api/bot/policies/bulk-update", b),
    onSuccess: (r) => {
      toast.success(`Đã cập nhật ${r.updated} mục`);
      setSel({});
      void qc.invalidateQueries({ queryKey: ["bot"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const setMode = (r: Row, mode: BotResponseMode) =>
    api
      .patch(`/api/bot/policies/${threadType}/${r.threadId}`, { accountId: r.accountId, responseMode: mode, ...(mode === "OFF" ? { enabled: false } : {}) })
      .then(() => qc.invalidateQueries({ queryKey: ["bot", path] }), (e: Error) => toast.error(e.message));
  const selected = Object.values(sel);
  const targets = selected.map((r) => ({ accountId: r.accountId, threadType, threadId: r.threadId }));
  const key = (r: Row) => `${r.accountId}:${r.threadId}`;
  const total = list.data?.total ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder={`Tìm ${threadType === "GROUP" ? "nhóm" : "người"} theo tên hoặc ID`} className="w-64" />
        <Select
          value={status}
          onValueChange={(v) => (setStatus(v), setPage(1))}
          className="w-40"
          options={[
            { value: "all", label: "Tất cả" },
            { value: "on", label: "Đang bật BOT" },
            { value: "off", label: "Đang tắt BOT" },
          ]}
        />
        {threadType === "USER" && (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={friendsOnly} onCheckedChange={setFriendsOnly} /> Chỉ bạn bè
          </label>
        )}
        <span className="text-xs text-muted-foreground">{total} mục</span>
        {isAdmin && (
          <div className="ml-auto flex flex-wrap gap-2">
            {selected.length > 0 && (
              <>
                <span className="self-center text-xs">Đã chọn {selected.length}</span>
                <Button size="sm" variant="success" onClick={() => bulk.mutate({ targets, patch: { enabled: true } })}>
                  Bật BOT
                </Button>
                <Button size="sm" variant="outline" onClick={() => bulk.mutate({ targets, patch: { enabled: false } })}>
                  Tắt BOT
                </Button>
                <Select
                  value="__"
                  className="w-44"
                  onValueChange={(v) => v !== "__" && bulk.mutate({ targets, patch: { responseMode: v } })}
                  options={[{ value: "__", label: "Đặt chế độ..." }, ...BOT_RESPONSE_MODES.map((m) => ({ value: m, label: m }))]}
                />
              </>
            )}
            <Button
              size="sm"
              variant="destructive"
              onClick={() => confirm(`Tắt BOT cho TOÀN BỘ ${threadType === "GROUP" ? "nhóm" : "cá nhân"}?`) && bulk.mutate({ disableAll: threadType })}
            >
              Tắt toàn bộ BOT {threadType === "GROUP" ? "nhóm" : "cá nhân"}
            </Button>
          </div>
        )}
      </div>
      <Card>
        {list.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : !list.data?.items.length ? (
          <EmptyState
            icon={threadType === "GROUP" ? Users : User}
            title={`Chưa có ${threadType === "GROUP" ? "nhóm" : "liên hệ"}`}
            description="Vào tab Tổng quan → Đồng bộ để lấy danh sách từ Zalo (tài khoản cần online)."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-8">
                  <input
                    type="checkbox"
                    aria-label="Chọn tất cả"
                    checked={!!list.data.items.length && list.data.items.every((r) => sel[key(r)])}
                    onChange={(e) => setSel(e.target.checked ? Object.fromEntries(list.data!.items.map((r) => [key(r), r])) : {})}
                  />
                </TH>
                <TH>{threadType === "GROUP" ? "Nhóm" : "Người dùng"}</TH>
                {threadType === "GROUP" ? <TH>Thành viên</TH> : <TH>Tag / Ghi chú</TH>}
                <TH>Tin gần nhất</TH>
                <TH>BOT</TH>
                <TH>Chế độ</TH>
                <TH>Model / Persona</TH>
                <TH>BOT đã trả lời</TH>
                <TH>Quyết định gần nhất</TH>
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((r) => (
                <TR key={key(r)}>
                  <TD>
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${r.name}`}
                      checked={!!sel[key(r)]}
                      onChange={(e) => setSel((s) => {
                        const n = { ...s };
                        if (e.target.checked) n[key(r)] = r;
                        else delete n[key(r)];
                        return n;
                      })}
                    />
                  </TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <Avatar src={r.avatar} name={r.name} size={32} />
                      <div className="min-w-0">
                        {r.conversationId ? (
                          <Link to={`/messages/${r.conversationId}`} className="block max-w-48 truncate font-medium hover:underline">
                            {r.name}
                          </Link>
                        ) : (
                          <p className="max-w-48 truncate font-medium">{r.name}</p>
                        )}
                        <p className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                          <AccountBadge accountId={r.accountId} compact />
                          ID {r.threadId}
                          {threadType === "USER" && (r.isFriend ? " · bạn bè" : " · người lạ")}
                          {r.isPrivate && " · riêng tư"}
                        </p>
                      </div>
                    </div>
                  </TD>
                  {threadType === "GROUP" ? (
                    <TD className="text-xs">
                      {r.totalMember ?? "—"}
                      {!!r.groupAdminCount && <span className="block text-muted-foreground">{r.groupAdminCount} QTV</span>}
                    </TD>
                  ) : (
                    <TD className="max-w-40 text-xs">
                      <div className="flex flex-wrap gap-1">{r.tags?.map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div>
                      {r.note && <p className="truncate text-muted-foreground">{r.note}</p>}
                    </TD>
                  )}
                  <TD className="max-w-48">
                    <p className="truncate text-xs">{r.lastMessageText ?? "—"}</p>
                    <p className="text-[11px] text-muted-foreground">{timeAgo(r.lastMessageAt)}</p>
                  </TD>
                  <TD>
                    <BotQuickToggle accountId={r.accountId} threadType={threadType} threadId={r.threadId} name={r.name} policy={r.configured ? r.policy : null} compact />
                  </TD>
                  <TD>
                    <Select
                      value={r.policy.responseMode}
                      disabled={!isAdmin}
                      onValueChange={(v) => setMode(r, v as BotResponseMode)}
                      className="h-8 w-32 text-xs"
                      options={BOT_RESPONSE_MODES.filter((m) => threadType === "GROUP" || m !== "MENTION").map((m) => ({ value: m, label: m }))}
                    />
                    <div className="mt-1 flex gap-1">
                      {isActiveUntil(r.policy.humanTakeoverUntil) && <Badge variant="warning">TAKEOVER</Badge>}
                      {r.policy.scheduleEnabled && <Badge variant="outline">Lịch</Badge>}
                    </div>
                  </TD>
                  <TD className="text-xs">
                    <p>{look.model(r.policy)}</p>
                    <p className="text-muted-foreground">{look.persona(r.policy.personaId)}</p>
                  </TD>
                  <TD className="text-xs">
                    {r.botReplies}
                    {r.lastBotActivityAt && <span className="block text-muted-foreground">{timeAgo(r.lastBotActivityAt)}</span>}
                  </TD>
                  <TD className="text-xs">
                    {r.lastBotDecision ? (
                      <span title={r.lastBotDecision.reason ? BOT_REASON_HINT[r.lastBotDecision.reason as keyof typeof BOT_REASON_HINT] : ""}>
                        <Badge variant={r.lastBotDecision.allowed ? "success" : "secondary"}>{r.lastBotDecision.allowed ? "ĐƯỢC PHÉP" : reasonLabel(r.lastBotDecision.reason)}</Badge>
                        <span className="block text-muted-foreground">{timeAgo(r.lastBotDecision.at)}</span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {total > 50 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Trước
          </Button>
          Trang {page}/{Math.ceil(total / 50)}
          <Button size="sm" variant="outline" disabled={page >= Math.ceil(total / 50)} onClick={() => setPage(page + 1)}>
            Sau
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------- Whitelist / Blacklist ----------------
function ListTab({ st, kind }: { st: BotStatusDTO; kind: "white" | "black" }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const [list, setList] = useState(kind === "white" ? st.globalWhitelist : st.globalBlacklist);
  const save = async (body: Record<string, unknown>) => {
    try {
      qc.setQueryData(["bot", "status"], await api.patch<BotStatusDTO>("/api/bot/status", body));
      toast.success("Đã lưu");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{kind === "white" ? "Whitelist toàn cục" : "Blacklist toàn cục"}</CardTitle>
        <CardDescription>
          {kind === "white"
            ? "Khi bật áp dụng whitelist, BOT chỉ trả lời người có User ID trong whitelist toàn cục hoặc whitelist của từng cuộc trò chuyện."
            : "BOT không bao giờ trả lời các User ID này (ưu tiên cao hơn whitelist). Có thể thêm blacklist riêng cho từng nhóm/cá nhân trong cấu hình chi tiết."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {kind === "white" && (
          <label className="flex items-center justify-between rounded-md border p-3 text-sm">
            Áp dụng whitelist
            <Switch checked={st.whitelistEnforced} disabled={!isAdmin} onCheckedChange={(v) => save({ whitelistEnforced: v })} />
          </label>
        )}
        <ListInput value={list} onChange={setList} placeholder="Nhập User ID Zalo rồi Enter (có thể dán nhiều ID, phân tách bằng dấu phẩy)" />
        <p className="text-xs text-muted-foreground">Dùng User ID (xem ở cột “ID” trong tab BOT cá nhân / thông tin liên hệ). Không dùng tên hiển thị.</p>
        <Button disabled={!isAdmin} onClick={() => save(kind === "white" ? { globalWhitelist: list } : { globalBlacklist: list })}>
          Lưu danh sách ({list.length})
        </Button>
      </CardContent>
    </Card>
  );
}

// ---------------- Lịch ----------------
function ScheduleTab() {
  const policies = useQuery({ queryKey: ["bot", "policies", "all"], queryFn: () => api.get<{ items: BotPolicyDTO[] }>("/api/bot/policies") });
  const withSchedule = (policies.data?.items ?? []).filter((p) => p.scheduleEnabled);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Lịch hoạt động</CardTitle>
        <CardDescription>Lịch được cấu hình riêng cho từng nhóm/cá nhân (nút ⚙ → tab Lịch). Ngoài lịch, BOT không phản hồi (lý do OUTSIDE SCHEDULE).</CardDescription>
      </CardHeader>
      <CardContent>
        {!withSchedule.length ? (
          <EmptyState icon={CalendarClock} title="Chưa có cuộc trò chuyện nào dùng lịch riêng" />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Loại</TH>
                <TH>Thread ID</TH>
                <TH>BOT</TH>
                <TH>Khung giờ</TH>
                <TH>Múi giờ</TH>
              </TR>
            </THead>
            <TBody>
              {withSchedule.map((p) => (
                <TR key={p.id}>
                  <TD>{p.threadType === "GROUP" ? "Nhóm" : "Cá nhân"}</TD>
                  <TD className="font-mono text-xs">{p.threadId}</TD>
                  <TD>
                    <Badge variant={p.enabled ? "success" : "secondary"}>{p.enabled ? p.responseMode : "OFF"}</Badge>
                  </TD>
                  <TD className="text-xs">
                    {p.schedule.map((s, i) => (
                      <p key={i}>
                        {s.days.length ? s.days.map((d) => DAYS[d]).join(", ") : "Mọi ngày"}: {s.start}–{s.end}
                      </p>
                    ))}
                  </TD>
                  <TD className="text-xs">{p.timezone}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------- Nhật ký ----------------
function LogsTab() {
  const [reason, setReason] = useState("__all");
  const [allowed, setAllowed] = useState("__all");
  const [page, setPage] = useState(1);
  const logs = useQuery({
    queryKey: ["bot", "logs", reason, allowed, page],
    queryFn: () =>
      api.get<{ items: { id: string; at: string; conversationId: string; conversationName: string; threadType: string; senderId?: string; stage: string; allowed: boolean; reason?: string; detail?: string }[]; total: number }>(
        `/api/bot/logs${qs({ reason: reason === "__all" ? undefined : reason, allowed: allowed === "__all" ? undefined : allowed, page, limit: 50 })}`,
      ),
  });
  const reasonOptions = useMemo(() => [{ value: "__all", label: "Mọi lý do" }, ...Object.entries(BOT_REASONS).map(([k, v]) => ({ value: k, label: v }))], []);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Nhật ký BOT</CardTitle>
        <CardDescription>Mỗi quyết định của BotPolicyService (không lưu nội dung tin nhắn). Lưu 14 ngày.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Select value={reason} onValueChange={(v) => (setReason(v), setPage(1))} options={reasonOptions} className="w-56" />
          <Select
            value={allowed}
            onValueChange={(v) => (setAllowed(v), setPage(1))}
            className="w-40"
            options={[
              { value: "__all", label: "Tất cả" },
              { value: "true", label: "Được phép" },
              { value: "false", label: "Bị chặn" },
            ]}
          />
        </div>
        {!logs.data?.items.length ? (
          <EmptyState icon={ScrollText} title="Chưa có nhật ký" />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Thời gian</TH>
                <TH>Cuộc trò chuyện</TH>
                <TH>Người gửi</TH>
                <TH>Giai đoạn</TH>
                <TH>Kết quả</TH>
                <TH>Chi tiết</TH>
              </TR>
            </THead>
            <TBody>
              {logs.data.items.map((l) => (
                <TR key={l.id}>
                  <TD className="whitespace-nowrap text-xs">{new Date(l.at).toLocaleString("vi-VN")}</TD>
                  <TD className="text-xs">
                    <Link to={`/messages/${l.conversationId}`} className="hover:underline">
                      {l.conversationName || l.conversationId}
                    </Link>
                    <span className="block text-muted-foreground">{l.threadType}</span>
                  </TD>
                  <TD className="font-mono text-xs">{l.senderId ?? "—"}</TD>
                  <TD className="text-xs">{l.stage === "pre_ai" ? "Trước AI" : "Trước gửi"}</TD>
                  <TD>
                    <Badge variant={l.allowed ? "success" : "secondary"}>{l.allowed ? "ĐƯỢC PHÉP" : reasonLabel(l.reason)}</Badge>
                  </TD>
                  <TD className="max-w-64 truncate text-xs text-muted-foreground">{l.detail}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Trước
          </Button>
          <Button size="sm" variant="outline" disabled={(logs.data?.total ?? 0) <= page * 50} onClick={() => setPage(page + 1)}>
            Sau
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function BotControlPage() {
  const st = useQuery({ queryKey: ["bot", "status"], queryFn: () => api.get<BotStatusDTO>("/api/bot/status") });
  return (
    <div className="p-4 lg:p-6">
      <PageHeader title="BOT Control" description="Quyền hoạt động của BOT theo hệ thống, tài khoản, nhóm, cá nhân. Mặc định mọi người dùng mới và người lạ đều OFF." />
      {!st.data ? (
        <Spinner />
      ) : (
        <Tabs defaultValue="overview">
          <TabsList>
            <TabsTrigger value="overview">
              <Gauge /> Tổng quan
            </TabsTrigger>
            <TabsTrigger value="groups">
              <Users /> BOT nhóm chat
            </TabsTrigger>
            <TabsTrigger value="users">
              <User /> BOT cá nhân
            </TabsTrigger>
            <TabsTrigger value="white">
              <ShieldCheck /> Whitelist
            </TabsTrigger>
            <TabsTrigger value="black">
              <ListX /> Blacklist
            </TabsTrigger>
            <TabsTrigger value="schedule">
              <CalendarClock /> Lịch hoạt động
            </TabsTrigger>
            <TabsTrigger value="logs">
              <ScrollText /> Nhật ký BOT
            </TabsTrigger>
          </TabsList>
          <TabsContent value="overview">
            <OverviewTab st={st.data} />
          </TabsContent>
          <TabsContent value="groups">
            <ThreadTable threadType="GROUP" />
          </TabsContent>
          <TabsContent value="users">
            <ThreadTable threadType="USER" />
          </TabsContent>
          <TabsContent value="white">
            <ListTab st={st.data} kind="white" />
          </TabsContent>
          <TabsContent value="black">
            <ListTab st={st.data} kind="black" />
          </TabsContent>
          <TabsContent value="schedule">
            <ScheduleTab />
          </TabsContent>
          <TabsContent value="logs">
            <LogsTab />
          </TabsContent>
        </Tabs>
      )}
      <p className="mt-6 text-xs text-muted-foreground">Chế độ: {Object.values(BOT_MODE_LABEL).join(" · ")}</p>
    </div>
  );
}
