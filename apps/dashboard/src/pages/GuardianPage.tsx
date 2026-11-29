import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AtSign,
  Ban,
  CalendarClock,
  Crown,
  Info,
  Link2,
  Lock,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserMinus,
  UserX,
} from "lucide-react";
import {
  GUARD_FEATURE_INFO,
  GUARD_FEATURES,
  GUARD_MODES,
  GUARD_PENALTIES,
  GUARD_PENALTY_LABEL,
  SOCKET_EVENTS,
  type GroupAdminInfoDTO,
  type GroupGuardDTO,
  type GuardFeature,
  type GuardianEvent,
  type GuardLogDTO,
  type GuardMode,
  type GuardPenalty,
  type GuardScheduleDTO,
  type GuardViolationDTO,
} from "@qza/shared";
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@/components/ui";
import { AccountBadge, accountName, useAccounts } from "@/components/AccountBadge";
import { BotQuickToggle } from "@/features/bot/BotQuickToggle";
import { usePolicy } from "@/features/bot/botApi";
import { getSocket } from "@/hooks/useRealtime";
import { api, qs } from "@/services/api";
import { cn, timeAgo } from "@/lib/utils";
import { useIsAdmin } from "@/stores";

interface GroupRow {
  accountId: string;
  groupId: string;
  name: string;
  avatar?: string;
  totalMember?: number;
  guardEnabled: boolean;
  pendingViolations: number;
}
type Sel = { accountId: string; groupId: string; name: string };
const MODE_LABEL: Record<GuardMode, string> = { OFF: "Tắt", MANUAL: "Thủ công", AUTO: "Tự động" };
const MODE_TONE: Record<GuardMode, "secondary" | "warning" | "success"> = { OFF: "secondary", MANUAL: "warning", AUTO: "success" };
const base = (s: Sel) => `/api/guardian/${s.accountId}/${s.groupId}`;
const errToast = (e: unknown) => toast.error((e as Error).message);

export default function GuardianPage() {
  const qc = useQueryClient();
  const [accountId, setAccountId] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Sel | null>(null);
  const accounts = useAccounts();
  const groups = useQuery({
    queryKey: ["guardian", "groups", accountId, q],
    queryFn: () => api.get<{ items: GroupRow[] }>(`/api/guardian/groups${qs({ accountId: accountId || undefined, q: q || undefined })}`),
  });

  // realtime: sự kiện / vi phạm / cấu hình của Guardian
  useEffect(() => {
    const s = getSocket();
    if (!s) return;
    const on = (e: GuardianEvent) => {
      void qc.invalidateQueries({ queryKey: ["guardian", "groups"] });
      void qc.invalidateQueries({ queryKey: ["guardian", e.accountId, e.groupId] });
      void qc.invalidateQueries({ queryKey: ["guardian", "violations"] });
      if (e.kind === "violation" && e.violation?.status === "pending") {
        toast.warning(`Vi phạm: ${e.violation.userName || e.violation.userId}`, { description: `${GUARD_FEATURE_INFO[e.violation.feature]?.label}: ${e.violation.detail}` });
      }
    };
    s.on(SOCKET_EVENTS.guardian, on);
    return () => void s.off(SOCKET_EVENTS.guardian, on);
  }, [qc]);

  return (
    <div className="flex h-full flex-col p-4 lg:p-6">
      <PageHeader
        title="Group Guardian"
        description="Bảo vệ & quản trị nhóm Zalo – cấu hình riêng từng nhóm, mỗi chức năng TẮT / THỦ CÔNG / TỰ ĐỘNG. Độc lập với AI Chat. Mặc định mọi hành động tự động đều tắt."
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        <Card className="flex w-full shrink-0 flex-col lg:w-80">
          <div className="space-y-2 border-b p-3">
            <Select
              value={accountId || "__all"}
              onValueChange={(v) => setAccountId(v === "__all" ? "" : v)}
              options={[{ value: "__all", label: "Tất cả tài khoản" }, ...(accounts.data?.items ?? []).map((a) => ({ value: a.id, label: `#${a.seq} · ${accountName(a)}` }))]}
            />
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm nhóm" className="pl-8" />
            </div>
          </div>
          <div className="max-h-[40vh] flex-1 overflow-y-auto lg:max-h-none">
            {groups.isLoading && <div className="p-4"><Spinner /></div>}
            {groups.data && !groups.data.items.length && <EmptyState icon={Shield} title="Chưa có nhóm" description="Đồng bộ nhóm trong BOT Control." />}
            {groups.data?.items.map((g) => (
              <button
                key={`${g.accountId}:${g.groupId}`}
                onClick={() => setSel({ accountId: g.accountId, groupId: g.groupId, name: g.name })}
                className={cn("flex w-full items-center gap-2.5 border-b border-border/50 px-3 py-2 text-left hover:bg-accent/50", sel?.groupId === g.groupId && sel.accountId === g.accountId && "bg-primary/10")}
              >
                <Avatar src={g.avatar} name={g.name} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{g.name}</p>
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <AccountBadge accountId={g.accountId} compact />
                    {g.totalMember ? `${g.totalMember} TV` : ""}
                  </div>
                </div>
                {g.pendingViolations > 0 && <Badge variant="destructive">{g.pendingViolations}</Badge>}
                {g.guardEnabled ? <ShieldCheck className="size-4 text-success" /> : <Shield className="size-4 text-muted-foreground/50" />}
              </button>
            ))}
          </div>
        </Card>
        <div className="min-w-0 flex-1 overflow-y-auto">
          {sel ? <GroupPanel key={`${sel.accountId}:${sel.groupId}`} sel={sel} /> : <EmptyState icon={ShieldCheck} title="Chọn một nhóm" description="Chọn nhóm bên trái để cấu hình bảo vệ và quản trị." />}
        </div>
      </div>
    </div>
  );
}

// ================================================================ panel nhóm
function GroupPanel({ sel }: { sel: Sel }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const cfg = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "config"], queryFn: () => api.get<GroupGuardDTO>(`${base(sel)}/config`) });
  const info = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "info"], queryFn: () => api.get<GroupAdminInfoDTO>(`${base(sel)}/info`), retry: false, staleTime: 60_000 });
  const policy = usePolicy(sel.accountId, "GROUP", sel.groupId);
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.patch<GroupGuardDTO>(`${base(sel)}/config`, patch as never),
    onSuccess: (d) => {
      qc.setQueryData(["guardian", sel.accountId, sel.groupId, "config"], d);
      void qc.invalidateQueries({ queryKey: ["guardian", "groups"] });
      toast.success("Đã lưu cấu hình Guardian");
    },
    onError: errToast,
  });
  const role = info.data?.botRole;
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <Avatar src={info.data?.avatar} name={sel.name} size={44} />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 truncate font-semibold">
              {info.data?.name ?? sel.name} <AccountBadge accountId={sel.accountId} />
            </p>
            <p className="text-xs text-muted-foreground">
              ID {sel.groupId}
              {info.data && ` · ${info.data.totalMember} thành viên${info.data.isCommunity ? " · Cộng đồng" : ""}`}
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {info.isLoading && <Badge variant="secondary">Đang kiểm tra quyền…</Badge>}
              {info.isError && <Badge variant="destructive">Không lấy được thông tin nhóm: {(info.error as Error).message}</Badge>}
              {role && (
                <Badge variant={role === "member" ? "destructive" : "success"}>
                  BOT là {role === "owner" ? "trưởng nhóm" : role === "deputy" ? "phó nhóm" : "thành viên – không có quyền quản trị"}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              Group Guardian
              <Switch checked={!!cfg.data?.enabled} disabled={!isAdmin || !cfg.data} onCheckedChange={(v) => save.mutate({ enabled: v })} />
            </label>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">AI Chat</span>
              <BotQuickToggle accountId={sel.accountId} threadType="GROUP" threadId={sel.groupId} name={sel.name} policy={policy.data ?? null} compact />
            </div>
          </div>
        </CardContent>
      </Card>
      {role === "member" && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          <Info className="mt-0.5 size-4 shrink-0" /> Tài khoản BOT không phải trưởng/phó nhóm: chỉ phát hiện & ghi nhận được vi phạm, KHÔNG xóa tin / kick / ban / duyệt / đổi cài đặt được. Hãy cấp quyền phó nhóm cho tài khoản này trên Zalo.
        </div>
      )}
      {!cfg.data ? (
        <Spinner />
      ) : (
        <Tabs defaultValue="protect">
          <TabsList className="flex-wrap">
            <TabsTrigger value="protect">Bảo vệ</TabsTrigger>
            <TabsTrigger value="lists">Danh sách & xử phạt</TabsTrigger>
            <TabsTrigger value="members">Thành viên</TabsTrigger>
            <TabsTrigger value="settings">Cài đặt nhóm</TabsTrigger>
            <TabsTrigger value="board">Bảng tin & thông báo</TabsTrigger>
            <TabsTrigger value="violations">Vi phạm</TabsTrigger>
            <TabsTrigger value="logs">Nhật ký & thống kê</TabsTrigger>
            <TabsTrigger value="zca">Giới hạn zca-js</TabsTrigger>
          </TabsList>
          <TabsContent value="protect">
            <FeaturesTab cfg={cfg.data} disabled={!isAdmin} onSave={(p) => save.mutate(p)} saving={save.isPending} />
          </TabsContent>
          <TabsContent value="lists">
            <ListsTab cfg={cfg.data} disabled={!isAdmin} onSave={(p) => save.mutate(p)} saving={save.isPending} />
          </TabsContent>
          <TabsContent value="members">
            <MembersTab sel={sel} info={info.data} cfg={cfg.data} onSaveCfg={(p) => save.mutate(p)} />
          </TabsContent>
          <TabsContent value="settings">
            <SettingsTab sel={sel} info={info.data} cfg={cfg.data} />
          </TabsContent>
          <TabsContent value="board">
            <BoardTab sel={sel} />
          </TabsContent>
          <TabsContent value="violations">
            <ViolationsTab sel={sel} />
          </TabsContent>
          <TabsContent value="logs">
            <LogsTab sel={sel} />
          </TabsContent>
          <TabsContent value="zca">
            <ZcaTab />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}

// ================================================================ tab Bảo vệ
const PARAM_LABEL: Record<string, string> = {
  maxMessages: "Số tin tối đa",
  windowSec: "Trong (giây)",
  maxDuplicates: "Lặp nội dung tối đa",
  blockAllLinks: "Chặn mọi link (trừ tên miền cho phép)",
  blockZaloInvite: "Chặn link mời nhóm Zalo",
  blockAdWords: "Chặn từ khóa quảng cáo",
  useDefaultList: "Dùng danh sách từ cấm mặc định",
  allowStickers: "Cho phép sticker",
  rejectBlacklisted: "Từ chối người trong blacklist",
  kickBlacklistedOnJoin: "Kick người trong blacklist khi vào nhóm",
  text: "Nội dung ({name}, {group})",
  kickedText: "Nội dung khi bị mời ra",
};

function FeaturesTab({ cfg, disabled, onSave, saving }: { cfg: GroupGuardDTO; disabled: boolean; onSave(p: Record<string, unknown>): void; saving: boolean }) {
  const [draft, setDraft] = useState(cfg.features);
  useEffect(() => setDraft(cfg.features), [cfg.features]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(cfg.features);
  const set = (f: GuardFeature, patch: Partial<GroupGuardDTO["features"][GuardFeature]>) => setDraft((d) => ({ ...d, [f]: { ...d[f], ...patch } }));
  return (
    <div className="space-y-3">
      {!cfg.enabled && <p className="rounded-md bg-muted p-2 text-xs text-muted-foreground">Group Guardian của nhóm đang TẮT – các chức năng bên dưới không chạy cho đến khi bật công tắc Group Guardian.</p>}
      <div className="grid gap-3 xl:grid-cols-2">
        {GUARD_FEATURES.map((f) => {
          const meta = GUARD_FEATURE_INFO[f];
          const c = draft[f];
          return (
            <Card key={f} className={cn(c.mode === "AUTO" && "border-success/40", c.mode === "MANUAL" && "border-warning/40")}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">{meta.label}</CardTitle>
                    <CardDescription className="text-xs">{meta.desc}</CardDescription>
                  </div>
                  <Badge variant={MODE_TONE[c.mode]}>{MODE_LABEL[c.mode]}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex gap-1">
                  {GUARD_MODES.map((m) => (
                    <Button key={m} size="sm" variant={c.mode === m ? "default" : "outline"} disabled={disabled} onClick={() => set(f, { mode: m })}>
                      {MODE_LABEL[m]}
                    </Button>
                  ))}
                </div>
                {meta.hasPenalty && (
                  <Field label={c.mode === "MANUAL" ? "Hình thức phạt (khi bạn bấm xử lý)" : "Hình thức phạt tự động"}>
                    <Select value={c.penalty} disabled={disabled} onValueChange={(v) => set(f, { penalty: v as GuardPenalty })} options={GUARD_PENALTIES.map((p) => ({ value: p, label: GUARD_PENALTY_LABEL[p] }))} />
                  </Field>
                )}
                {Object.entries(c.params).map(([k, v]) =>
                  typeof v === "boolean" ? (
                    <label key={k} className="flex items-center justify-between gap-2 text-xs">
                      {PARAM_LABEL[k] ?? k}
                      <Switch checked={v} disabled={disabled} onCheckedChange={(x) => set(f, { params: { ...c.params, [k]: x } })} />
                    </label>
                  ) : typeof v === "number" ? (
                    <Field key={k} label={PARAM_LABEL[k] ?? k}>
                      <Input type="number" value={v} disabled={disabled} onChange={(e) => set(f, { params: { ...c.params, [k]: Number(e.target.value) } })} />
                    </Field>
                  ) : (
                    <Field key={k} label={PARAM_LABEL[k] ?? k}>
                      <Textarea rows={2} value={String(v)} disabled={disabled} onChange={(e) => set(f, { params: { ...c.params, [k]: e.target.value } })} />
                    </Field>
                  ),
                )}
                {meta.limit && (
                  <p className="flex gap-1.5 rounded bg-muted/60 p-2 text-[11px] text-muted-foreground">
                    <Info className="mt-0.5 size-3.5 shrink-0" /> {meta.limit}
                  </p>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 border-t bg-background/90 py-2 backdrop-blur">
        <Button variant="outline" disabled={!dirty} onClick={() => setDraft(cfg.features)}>
          Hoàn tác
        </Button>
        <Button disabled={disabled || !dirty} loading={saving} onClick={() => onSave({ features: draft })}>
          <Save /> Lưu chức năng
        </Button>
      </div>
    </div>
  );
}

// ================================================================ tab Danh sách
function ListsTab({ cfg, disabled, onSave, saving }: { cfg: GroupGuardDTO; disabled: boolean; onSave(p: Record<string, unknown>): void; saving: boolean }) {
  const [d, setD] = useState(cfg);
  useEffect(() => setD(cfg), [cfg]);
  const set = <K extends keyof GroupGuardDTO>(k: K, v: GroupGuardDTO[K]) => setD((x) => ({ ...x, [k]: v }));
  const lists: [keyof GroupGuardDTO, string, string][] = [
    ["whitelistUsers", "Whitelist thành viên (UID) – không bao giờ bị xử lý", "UID Zalo"],
    ["blacklistUsers", "Blacklist thành viên (UID) – từ chối duyệt / kick khi vào", "UID Zalo"],
    ["bannedKeywords", "Từ khóa cấm (thêm vào danh sách mặc định)", "Từ khóa"],
    ["allowedDomains", "Tên miền được phép gửi link", "vd: shopee.vn"],
    ["blockedDomains", "Tên miền luôn bị chặn", "vd: abc.xyz"],
  ];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Cảnh cáo & xử phạt</CardTitle>
          <CardDescription className="text-xs">Mỗi lần "cảnh cáo" được đếm trong khoảng thời gian bên dưới. Đủ số lần sẽ áp dụng hình thức phạt tăng nặng.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <Field label="Số lần cảnh cáo tối đa">
            <Input type="number" min={1} max={20} value={d.warnLimit} disabled={disabled} onChange={(e) => set("warnLimit", Number(e.target.value))} />
          </Field>
          <Field label="Khi đủ số lần cảnh cáo">
            <Select
              value={d.warnLimitAction}
              disabled={disabled}
              onValueChange={(v) => set("warnLimitAction", v as GroupGuardDTO["warnLimitAction"])}
              options={[
                { value: "none", label: "Không làm gì thêm" },
                { value: "kick", label: "Mời ra khỏi nhóm" },
                { value: "ban", label: "Chặn khỏi nhóm" },
              ]}
            />
          </Field>
          <Field label="Tính cảnh cáo trong (giờ)">
            <Input type="number" min={1} value={d.warnWindowHours} disabled={disabled} onChange={(e) => set("warnWindowHours", Number(e.target.value))} />
          </Field>
        </CardContent>
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">
        {lists.map(([k, label, ph]) => (
          <Card key={k}>
            <CardContent className="space-y-2 p-4">
              <p className="text-sm font-medium">{label}</p>
              <ListInput value={d[k] as string[]} onChange={(v) => set(k, v as never)} placeholder={ph} />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="flex justify-end">
        <Button
          disabled={disabled}
          loading={saving}
          onClick={() =>
            onSave({
              warnLimit: d.warnLimit,
              warnLimitAction: d.warnLimitAction,
              warnWindowHours: d.warnWindowHours,
              whitelistUsers: d.whitelistUsers,
              blacklistUsers: d.blacklistUsers,
              bannedKeywords: d.bannedKeywords,
              allowedDomains: d.allowedDomains,
              blockedDomains: d.blockedDomains,
            })
          }
        >
          <Save /> Lưu danh sách
        </Button>
      </div>
    </div>
  );
}

// ================================================================ tab Thành viên
function useMemberAction(sel: Sel) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, ids }: { action: string; ids: string[] }) => api.post(`${base(sel)}/members/${action}`, { memberIds: ids }),
    onSuccess: () => {
      toast.success("Đã thực hiện");
      void qc.invalidateQueries({ queryKey: ["guardian", sel.accountId, sel.groupId] });
    },
    onError: errToast,
  });
}

function MembersTab({ sel, info, cfg, onSaveCfg }: { sel: Sel; info?: GroupAdminInfoDTO; cfg: GroupGuardDTO; onSaveCfg(p: Record<string, unknown>): void }) {
  const isAdmin = useIsAdmin();
  const [q, setQ] = useState("");
  const act = useMemberAction(sel);
  const blocked = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "blocked"], queryFn: () => api.get<{ items: { id: string; name: string; avatar?: string }[] }>(`${base(sel)}/blocked`), retry: false });
  const pending = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "pending"], queryFn: () => api.get<{ items: { id: string; name: string; avatar?: string }[] }>(`${base(sel)}/pending`), retry: false });
  const canAdmin = isAdmin && !!info && info.botRole !== "member";
  const isOwner = info?.botRole === "owner";
  const run = (action: string, ids: string[], confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    act.mutate({ action, ids });
  };
  const members = useMemo(() => (info?.members ?? []).filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()) || m.id.includes(q)), [info, q]);
  const toggleList = (k: "whitelistUsers" | "blacklistUsers", id: string) =>
    onSaveCfg({ [k]: cfg[k].includes(id) ? cfg[k].filter((x) => x !== id) : [...cfg[k], id] });
  if (!info) return <EmptyState icon={Info} title="Chưa lấy được danh sách thành viên" description="Tài khoản phải online và còn trong nhóm." />;
  return (
    <div className="space-y-4">
      {!!pending.data?.items.length && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Chờ duyệt ({pending.data.items.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            <div className="flex gap-2">
              <Button size="sm" variant="success" disabled={!canAdmin} onClick={() => run("approve", pending.data!.items.map((u) => u.id))}>
                Duyệt tất cả
              </Button>
              <Button size="sm" variant="outline" disabled={!canAdmin} onClick={() => run("reject", pending.data!.items.map((u) => u.id), "Từ chối tất cả yêu cầu?")}>
                Từ chối tất cả
              </Button>
            </div>
            {pending.data.items.map((u) => (
              <div key={u.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
                <Avatar src={u.avatar} name={u.name} size={28} />
                <span className="flex-1 truncate">
                  {u.name} <span className="text-[11px] text-muted-foreground">{u.id}</span>
                </span>
                {cfg.blacklistUsers.includes(u.id) && <Badge variant="destructive">blacklist</Badge>}
                <Button size="sm" variant="success" disabled={!canAdmin} onClick={() => run("approve", [u.id])}>
                  <UserCheck /> Duyệt
                </Button>
                <Button size="sm" variant="outline" disabled={!canAdmin} onClick={() => run("reject", [u.id])}>
                  Từ chối
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm">
            Thành viên ({info.members.length}
            {info.hasMoreMember ? ` / ${info.totalMember}` : ""})
          </CardTitle>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tên / UID" className="max-w-56" />
        </CardHeader>
        <CardContent className="max-h-[60vh] space-y-1 overflow-y-auto">
          {info.hasMoreMember && <p className="text-[11px] text-muted-foreground">Nhóm lớn: zca-js chỉ trả về một phần danh sách thành viên.</p>}
          {members.map((m) => {
            const isBot = m.id === info.ownUid;
            const staff = m.role !== "member";
            return (
              <div key={m.id} className="flex flex-wrap items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent/40">
                <Avatar src={m.avatar} name={m.name} size={28} />
                <div className="min-w-0 flex-1">
                  <p className="truncate">
                    {m.name} {isBot && <Badge variant="outline">BOT</Badge>}
                  </p>
                  <p className="text-[11px] text-muted-foreground">{m.id}</p>
                </div>
                {m.role === "owner" && <Badge variant="warning"><Crown className="size-3" /> Trưởng nhóm</Badge>}
                {m.role === "deputy" && <Badge variant="secondary">Phó nhóm</Badge>}
                {cfg.whitelistUsers.includes(m.id) && <Badge variant="success">whitelist</Badge>}
                {cfg.blacklistUsers.includes(m.id) && <Badge variant="destructive">blacklist</Badge>}
                {!isBot && (
                  <div className="flex flex-wrap gap-1">
                    <Button size="iconSm" variant="ghost" title="Whitelist" disabled={!isAdmin} onClick={() => toggleList("whitelistUsers", m.id)}>
                      <ShieldCheck />
                    </Button>
                    <Button size="iconSm" variant="ghost" title="Blacklist" disabled={!isAdmin} onClick={() => toggleList("blacklistUsers", m.id)}>
                      <ShieldAlert />
                    </Button>
                    {m.role === "member" && (
                      <Button size="iconSm" variant="ghost" title="Thêm phó nhóm (chỉ trưởng nhóm)" disabled={!isOwner || !isAdmin} onClick={() => run("deputy", [m.id], `Thêm ${m.name} làm phó nhóm?`)}>
                        <Crown />
                      </Button>
                    )}
                    {m.role === "deputy" && (
                      <Button size="iconSm" variant="ghost" title="Gỡ phó nhóm (chỉ trưởng nhóm)" disabled={!isOwner || !isAdmin} onClick={() => run("undeputy", [m.id], `Gỡ quyền phó nhóm của ${m.name}?`)}>
                        <UserMinus />
                      </Button>
                    )}
                    {m.role !== "owner" && isOwner && (
                      <Button size="iconSm" variant="ghost" title="Chuyển trưởng nhóm" disabled={!isAdmin} onClick={() => run("owner", [m.id], `CHUYỂN QUYỀN TRƯỞNG NHÓM cho ${m.name}? Tài khoản BOT sẽ mất quyền trưởng nhóm.`)}>
                        <Crown className="text-warning" />
                      </Button>
                    )}
                    {!staff && (
                      <>
                        <Button size="iconSm" variant="ghost" title="Mời ra khỏi nhóm" disabled={!canAdmin} onClick={() => run("kick", [m.id], `Mời ${m.name} ra khỏi nhóm?`)}>
                          <UserX />
                        </Button>
                        <Button size="iconSm" variant="ghost" title="Chặn khỏi nhóm (ban)" disabled={!canAdmin} onClick={() => run("ban", [m.id], `CHẶN ${m.name} khỏi nhóm? Người này không thể vào lại cho đến khi bỏ chặn.`)}>
                          <Ban className="text-destructive" />
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Đã bị chặn ({blocked.data?.items.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {blocked.isError && <p className="text-xs text-destructive">{(blocked.error as Error).message}</p>}
          {blocked.data?.items.map((u) => (
            <div key={u.id} className="flex items-center gap-2 rounded-md border p-2 text-sm">
              <Avatar src={u.avatar} name={u.name} size={28} />
              <span className="flex-1 truncate">{u.name}</span>
              <Button size="sm" variant="outline" disabled={!canAdmin} onClick={() => run("unban", [u.id], `Bỏ chặn ${u.name}?`)}>
                Bỏ chặn
              </Button>
            </div>
          ))}
          {blocked.data && !blocked.data.items.length && <p className="text-xs text-muted-foreground">Không có ai bị chặn.</p>}
        </CardContent>
      </Card>
    </div>
  );
}

// ================================================================ tab Cài đặt nhóm
const SETTINGS: { k: string; label: string; hint?: string }[] = [
  { k: "lockSendMsg", label: "Khóa chat (chỉ trưởng/phó được gửi tin)" },
  { k: "blockName", label: "Chặn thành viên đổi tên & ảnh nhóm" },
  { k: "joinAppr", label: "Duyệt thành viên mới" },
  { k: "signAdminMsg", label: "Đánh dấu tin của trưởng/phó nhóm" },
  { k: "setTopicOnly", label: "Chỉ trưởng/phó được ghim tin, ghi chú, bình chọn" },
  { k: "enableMsgHistory", label: "Thành viên mới xem được tin gần đây" },
  { k: "lockCreatePost", label: "Chặn thành viên tạo ghi chú & nhắc hẹn" },
  { k: "lockCreatePoll", label: "Chặn thành viên tạo bình chọn" },
  { k: "lockViewMember", label: "Ẩn danh sách thành viên", hint: "Chỉ áp dụng cho Cộng đồng" },
];

function SettingsTab({ sel, info, cfg }: { sel: Sel; info?: GroupAdminInfoDTO; cfg: GroupGuardDTO }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const canAdmin = isAdmin && !!info && info.botRole !== "member";
  const [name, setName] = useState(info?.name ?? sel.name);
  const link = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "link"], queryFn: () => api.get<{ link?: string; enabled: number; expiration_date?: number }>(`${base(sel)}/link`), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["guardian", sel.accountId, sel.groupId] });
  const call = (url: string, body?: object, msg = "Đã cập nhật") =>
    api.post(url, body as never).then(() => {
      toast.success(msg);
      refresh();
    }, errToast);
  const s = info?.setting ?? {};
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Quyền thành viên</CardTitle>
          <CardDescription className="text-xs">Thay đổi trực tiếp trên Zalo (updateGroupSettings). Cần tài khoản BOT là trưởng/phó nhóm.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex gap-2">
            <Button size="sm" variant={s.lockSendMsg ? "outline" : "destructive"} disabled={!canAdmin} onClick={() => call(`${base(sel)}/settings`, { lockSendMsg: !s.lockSendMsg }, s.lockSendMsg ? "Đã mở chat" : "Đã khóa chat")}>
              {s.lockSendMsg ? <Unlock /> : <Lock />} {s.lockSendMsg ? "Mở chat nhóm" : "Khóa chat nhóm"}
            </Button>
          </div>
          {SETTINGS.map((x) => (
            <label key={x.k} className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
              <span>
                {x.label}
                {x.hint && <span className="block text-[11px] text-muted-foreground">{x.hint}</span>}
              </span>
              <Switch checked={!!s[x.k]} disabled={!canAdmin || (x.k === "lockViewMember" && !info?.isCommunity)} onCheckedChange={(v) => call(`${base(sel)}/settings`, { [x.k]: v })} />
            </label>
          ))}
        </CardContent>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Link2 className="size-4" /> Link tham gia nhóm
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {link.isError && <p className="text-xs text-destructive">{(link.error as Error).message}</p>}
            {link.data && (
              <p className="break-all">
                {link.data.enabled ? <a className="text-primary hover:underline" href={link.data.link} target="_blank" rel="noreferrer">{link.data.link}</a> : <span className="text-muted-foreground">Link đang tắt</span>}
              </p>
            )}
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!canAdmin} onClick={() => confirm("Tạo link mới? Link cũ sẽ không dùng được nữa.") && call(`${base(sel)}/link/enable`, {}, "Đã tạo link mới")}>
                <RefreshCw /> Tạo link mới
              </Button>
              <Button size="sm" variant="outline" disabled={!canAdmin || !link.data?.enabled} onClick={() => call(`${base(sel)}/link/disable`, {}, "Đã tắt link")}>
                Tắt link
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Tên & ảnh nhóm</CardTitle>
            <CardDescription className="text-xs">
              Bản bảo vệ: {cfg.protectedName ? `"${cfg.protectedName}"` : "chưa lưu"} · ảnh {cfg.protectedAvatar ? "đã lưu" : "chưa lưu"}. Chức năng "Bảo vệ tên & ảnh nhóm" ở tab Bảo vệ dùng bản này để khôi phục.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
              <Button size="sm" disabled={!isAdmin || !name.trim()} onClick={() => call(`${base(sel)}/name`, { name: name.trim() }, "Đã đổi tên nhóm")}>
                Đổi tên
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!isAdmin} onClick={() => call(`${base(sel)}/protect/snapshot`, {}, "Đã lưu tên & ảnh hiện tại")}>
                <Save /> Lưu tên & ảnh hiện tại
              </Button>
              <Button size="sm" variant="outline" disabled={!canAdmin || !cfg.protectedName} onClick={() => call(`${base(sel)}/protect/restore`, { what: "name" }, "Đã khôi phục tên")}>
                Khôi phục tên
              </Button>
              <Button size="sm" variant="outline" disabled={!canAdmin || !cfg.protectedAvatar} onClick={() => call(`${base(sel)}/protect/restore`, { what: "avatar" }, "Đã khôi phục ảnh")}>
                Khôi phục ảnh
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ================================================================ tab Bảng tin & thông báo
type BoardItem = { boardType: number; data: Record<string, unknown> };
type Reminder = { id?: string; reminderId?: string; params?: { title?: string }; startTime?: number; repeat?: number; emoji?: string };

function BoardTab({ sel }: { sel: Sel }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const board = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "board"], queryFn: () => api.get<{ board: BoardItem[]; reminders: Reminder[]; boardError: string | null; remindersError: string | null }>(`${base(sel)}/board`), retry: false });
  const schedules = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "schedules"], queryFn: () => api.get<{ items: GuardScheduleDTO[] }>(`${base(sel)}/schedules`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["guardian", sel.accountId, sel.groupId] });
  const done = (msg: string) => () => {
    toast.success(msg);
    refresh();
  };
  const [tagText, setTagText] = useState("");
  const [note, setNote] = useState({ title: "", pin: true });
  const [poll, setPoll] = useState({ question: "", options: "", multi: false, addNew: false, anonymous: false });
  const [rem, setRem] = useState({ title: "", at: "", repeat: "0" });
  const [sch, setSch] = useState({ text: "", at: "", repeat: "none", mentionAll: false });
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <AtSign className="size-4" /> Tag All
          </CardTitle>
          <CardDescription className="text-xs">Gửi tin nhắn kèm @All vào nhóm (cần quyền trưởng/phó).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea rows={2} value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="Nội dung thông báo" />
          <Button size="sm" disabled={!isAdmin || !tagText.trim()} onClick={() => confirm("Gửi tin @All tới toàn bộ thành viên?") && api.post(`${base(sel)}/tag-all`, { text: tagText }).then(() => (setTagText(""), done("Đã gửi @All")()), errToast)}>
            Gửi @All
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <CalendarClock className="size-4" /> Hẹn giờ gửi thông báo
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea rows={2} value={sch.text} onChange={(e) => setSch({ ...sch, text: e.target.value })} placeholder="Nội dung" />
          <div className="grid grid-cols-2 gap-2">
            <Input type="datetime-local" value={sch.at} onChange={(e) => setSch({ ...sch, at: e.target.value })} />
            <Select
              value={sch.repeat}
              onValueChange={(v) => setSch({ ...sch, repeat: v })}
              options={[
                { value: "none", label: "Một lần" },
                { value: "daily", label: "Hằng ngày" },
                { value: "weekly", label: "Hằng tuần" },
              ]}
            />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={sch.mentionAll} onCheckedChange={(v) => setSch({ ...sch, mentionAll: v })} /> Kèm @All
          </label>
          <Button
            size="sm"
            disabled={!isAdmin || !sch.text.trim() || !sch.at}
            onClick={() =>
              api
                .post(`${base(sel)}/schedules`, { text: sch.text, mentionAll: sch.mentionAll, repeat: sch.repeat, runAt: new Date(sch.at).toISOString() })
                .then(() => (setSch({ text: "", at: "", repeat: "none", mentionAll: false }), done("Đã hẹn giờ")()), errToast)
            }
          >
            Thêm lịch
          </Button>
          <div className="space-y-1">
            {schedules.data?.items.map((s) => (
              <div key={s.id} className="flex items-center gap-2 rounded-md border p-2 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{s.text}</p>
                  <p className="text-muted-foreground">
                    {s.nextRunAt ? `Lần tới: ${new Date(s.nextRunAt).toLocaleString("vi-VN")}` : "Đã xong"} · {s.repeat === "none" ? "một lần" : s.repeat === "daily" ? "hằng ngày" : "hằng tuần"}
                    {s.mentionAll && " · @All"}
                    {s.lastError && <span className="text-destructive"> · lỗi: {s.lastError}</span>}
                  </p>
                </div>
                <Switch checked={s.enabled} disabled={!isAdmin} onCheckedChange={(v) => api.patch(`/api/guardian/schedules/${s.id}`, { enabled: v }).then(refresh, errToast)} />
                <Button size="iconSm" variant="ghost" disabled={!isAdmin} onClick={() => confirm("Xóa lịch?") && api.del(`/api/guardian/schedules/${s.id}`).then(refresh, errToast)}>
                  <Trash2 />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Ghi chú / ghim</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea rows={2} value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} placeholder="Nội dung ghi chú" />
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={note.pin} onCheckedChange={(v) => setNote({ ...note, pin: v })} /> Ghim lên đầu nhóm
          </label>
          <Button size="sm" disabled={!isAdmin || !note.title.trim()} onClick={() => api.post(`${base(sel)}/notes`, note).then(() => (setNote({ title: "", pin: true }), done("Đã tạo ghi chú")()), errToast)}>
            Tạo ghi chú
          </Button>
          {board.data?.boardError && <p className="text-xs text-destructive">{board.data.boardError}</p>}
          {board.data?.board.map((b, i) => {
            const d = b.data;
            const isPoll = b.boardType === 3;
            const title = isPoll ? String(d.question ?? "") : String((d.params as { title?: string } | undefined)?.title ?? "(tin ghim)");
            return (
              <div key={i} className="flex items-center gap-2 rounded-md border p-2 text-xs">
                <Badge variant="outline">{isPoll ? "Bình chọn" : b.boardType === 2 ? "Tin ghim" : "Ghi chú"}</Badge>
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {isPoll && (d.closed ? <Badge variant="secondary">Đã khóa</Badge> : (
                  <Button size="sm" variant="outline" disabled={!isAdmin} onClick={() => confirm("Khóa bình chọn?") && api.post(`${base(sel)}/polls/${String(d.poll_id)}/lock`).then(done("Đã khóa"), errToast)}>
                    Khóa
                  </Button>
                ))}
                {b.boardType === 1 && (
                  <Button size="sm" variant="ghost" disabled={!isAdmin} title="Bỏ ghim" onClick={() => api.post(`${base(sel)}/notes`, { topicId: String(d.id), title, pin: false }).then(done("Đã bỏ ghim"), errToast)}>
                    Bỏ ghim
                  </Button>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Bình chọn</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <Input value={poll.question} onChange={(e) => setPoll({ ...poll, question: e.target.value })} placeholder="Câu hỏi" />
          <Textarea rows={3} value={poll.options} onChange={(e) => setPoll({ ...poll, options: e.target.value })} placeholder={"Mỗi dòng một lựa chọn\nCó\nKhông"} />
          <div className="flex flex-wrap gap-3 text-xs">
            <label className="flex items-center gap-1.5"><Switch checked={poll.multi} onCheckedChange={(v) => setPoll({ ...poll, multi: v })} /> Chọn nhiều</label>
            <label className="flex items-center gap-1.5"><Switch checked={poll.addNew} onCheckedChange={(v) => setPoll({ ...poll, addNew: v })} /> Cho thêm lựa chọn</label>
            <label className="flex items-center gap-1.5"><Switch checked={poll.anonymous} onCheckedChange={(v) => setPoll({ ...poll, anonymous: v })} /> Ẩn danh</label>
          </div>
          <Button
            size="sm"
            disabled={!isAdmin || !poll.question.trim() || poll.options.split("\n").filter((x) => x.trim()).length < 2}
            onClick={() =>
              api
                .post(`${base(sel)}/polls`, {
                  question: poll.question,
                  options: poll.options.split("\n").map((x) => x.trim()).filter(Boolean),
                  allowMultiChoices: poll.multi,
                  allowAddNewOption: poll.addNew,
                  isAnonymous: poll.anonymous,
                })
                .then(() => (setPoll({ question: "", options: "", multi: false, addNew: false, anonymous: false }), done("Đã tạo bình chọn")()), errToast)
            }
          >
            Tạo bình chọn
          </Button>
        </CardContent>
      </Card>

      <Card className="xl:col-span-2">
        <CardHeader>
          <CardTitle className="text-sm">Nhắc hẹn</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-4">
            <Input className="sm:col-span-2" value={rem.title} onChange={(e) => setRem({ ...rem, title: e.target.value })} placeholder="Tiêu đề" />
            <Input type="datetime-local" value={rem.at} onChange={(e) => setRem({ ...rem, at: e.target.value })} />
            <Select
              value={rem.repeat}
              onValueChange={(v) => setRem({ ...rem, repeat: v })}
              options={[
                { value: "0", label: "Không lặp" },
                { value: "1", label: "Hằng ngày" },
                { value: "2", label: "Hằng tuần" },
                { value: "3", label: "Hằng tháng" },
              ]}
            />
          </div>
          <Button
            size="sm"
            disabled={!isAdmin || !rem.title.trim() || !rem.at}
            onClick={() =>
              api.post(`${base(sel)}/reminders`, { title: rem.title, startTime: new Date(rem.at).getTime(), repeat: Number(rem.repeat) }).then(() => (setRem({ title: "", at: "", repeat: "0" }), done("Đã tạo nhắc hẹn")()), errToast)
            }
          >
            Tạo nhắc hẹn
          </Button>
          {board.data?.remindersError && <p className="text-xs text-destructive">{board.data.remindersError}</p>}
          {board.data?.reminders.map((r) => {
            const id = String(r.id ?? r.reminderId ?? "");
            return (
              <div key={id} className="flex items-center gap-2 rounded-md border p-2 text-xs">
                <span>{r.emoji || "⏰"}</span>
                <span className="min-w-0 flex-1 truncate">{r.params?.title ?? "(nhắc hẹn)"}</span>
                {r.startTime ? <span className="text-muted-foreground">{new Date(r.startTime).toLocaleString("vi-VN")}</span> : null}
                <Button size="iconSm" variant="ghost" disabled={!isAdmin || !id} onClick={() => confirm("Xóa nhắc hẹn?") && api.del(`${base(sel)}/reminders/${id}`).then(done("Đã xóa"), errToast)}>
                  <Trash2 />
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}

// ================================================================ tab Vi phạm
const STATUS_LABEL: Record<GuardViolationDTO["status"], { label: string; tone: "warning" | "success" | "secondary" | "destructive" }> = {
  pending: { label: "Chờ xử lý", tone: "warning" },
  actioned: { label: "Đã xử lý", tone: "success" },
  dismissed: { label: "Bỏ qua", tone: "secondary" },
  failed: { label: "Lỗi", tone: "destructive" },
};

function ViolationsTab({ sel }: { sel: Sel }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const [status, setStatus] = useState("all");
  const list = useQuery({
    queryKey: ["guardian", "violations", sel.accountId, sel.groupId, status],
    queryFn: () => api.get<{ items: GuardViolationDTO[] }>(`/api/guardian/violations${qs({ accountId: sel.accountId, groupId: sel.groupId, status: status === "all" ? undefined : status })}`),
  });
  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => api.post<GuardViolationDTO>(`/api/guardian/violations/${id}/resolve`, { action }),
    onSuccess: (v) => {
      (v.status === "failed" ? toast.error : toast.success)(v.status === "failed" ? `Không xử lý được: ${v.error}` : "Đã xử lý vi phạm");
      void qc.invalidateQueries({ queryKey: ["guardian"] });
    },
    onError: errToast,
  });
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">Lịch sử vi phạm & xử phạt</CardTitle>
        <Select
          className="w-40"
          value={status}
          onValueChange={setStatus}
          options={[{ value: "all", label: "Tất cả" }, ...Object.entries(STATUS_LABEL).map(([k, v]) => ({ value: k, label: v.label }))]}
        />
      </CardHeader>
      <CardContent className="space-y-1.5">
        {list.isLoading && <Spinner />}
        {list.data && !list.data.items.length && <EmptyState icon={ShieldCheck} title="Chưa có vi phạm" />}
        {list.data?.items.map((v) => (
          <div key={v.id} className="space-y-1 rounded-md border p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{v.userName || v.userId}</span>
              <Badge variant="outline">{GUARD_FEATURE_INFO[v.feature]?.label ?? v.feature}</Badge>
              <Badge variant={STATUS_LABEL[v.status].tone}>{STATUS_LABEL[v.status].label}</Badge>
              {v.action && v.status !== "pending" && <span className="text-[11px] text-muted-foreground">{GUARD_PENALTY_LABEL[v.action]}</span>}
              <span className="ml-auto text-[11px] text-muted-foreground">{timeAgo(v.createdAt)}</span>
            </div>
            <p className="text-xs text-muted-foreground">{v.detail}</p>
            {v.excerpt && <p className="truncate rounded bg-muted/60 px-2 py-1 text-xs">“{v.excerpt}”</p>}
            {v.error && <p className="text-xs text-destructive">{v.error}</p>}
            {(v.status === "pending" || v.status === "failed") && (
              <div className="flex flex-wrap gap-1">
                {(["delete", "warn", "delete_warn", "kick", "ban"] as GuardPenalty[]).map((a) => (
                  <Button
                    key={a}
                    size="sm"
                    variant={a === "ban" || a === "kick" ? "destructive" : "outline"}
                    disabled={!isAdmin || resolve.isPending}
                    onClick={() => (a === "kick" || a === "ban" ? confirm(`${GUARD_PENALTY_LABEL[a]} ${v.userName || v.userId}?`) : true) && resolve.mutate({ id: v.id, action: a })}
                  >
                    {GUARD_PENALTY_LABEL[a]}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" disabled={!isAdmin} onClick={() => resolve.mutate({ id: v.id, action: "dismiss" })}>
                  Bỏ qua
                </Button>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

// ================================================================ tab Nhật ký & thống kê
function LogsTab({ sel }: { sel: Sel }) {
  const logs = useQuery({ queryKey: ["guardian", sel.accountId, sel.groupId, "logs"], queryFn: () => api.get<{ items: GuardLogDTO[] }>(`${base(sel)}/logs?limit=150`) });
  const stats = useQuery({
    queryKey: ["guardian", sel.accountId, sel.groupId, "stats"],
    queryFn: () =>
      api.get<{
        totalMessages: number;
        messagesPerDay: { date: string; count: number }[];
        topSenders: { userId: string; name: string; count: number }[];
        violationsByFeature: Record<string, number>;
        events: Record<string, number>;
      }>(`${base(sel)}/stats?days=7`),
  });
  const st = stats.data;
  const maxDay = Math.max(1, ...(st?.messagesPerDay.map((d) => d.count) ?? [1]));
  const totalViolations = Object.values(st?.violationsByFeature ?? {}).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Tin nhắn 7 ngày" value={st?.totalMessages ?? "–"} />
        <StatCard label="Vi phạm 7 ngày" value={totalViolations} tone={totalViolations ? "warning" : undefined} />
        <StatCard label="Vào / rời nhóm" value={`${st?.events.join ?? 0} / ${(st?.events.leave ?? 0) + (st?.events.remove_member ?? 0)}`} />
        <StatCard label="Tin bị thu hồi" value={st?.events.recall ?? 0} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Hoạt động theo ngày</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {st?.messagesPerDay.map((d) => (
              <div key={d.date} className="flex items-center gap-2 text-xs">
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{d.date.slice(5)}</span>
                <div className="h-3 rounded bg-primary/70" style={{ width: `${(d.count / maxDay) * 100}%`, minWidth: 2 }} />
                <span className="tabular-nums">{d.count}</span>
              </div>
            ))}
            {st && !st.messagesPerDay.length && <p className="text-xs text-muted-foreground">Chưa có tin nhắn.</p>}
            <p className="pt-3 text-sm font-medium">Thành viên tích cực</p>
            {st?.topSenders.map((t, i) => (
              <div key={t.userId} className="flex items-center gap-2 text-xs">
                <span className="w-4 text-muted-foreground">{i + 1}</span>
                <span className="flex-1 truncate">{t.name}</span>
                <span className="tabular-nums">{t.count}</span>
              </div>
            ))}
            {!!totalViolations && (
              <>
                <p className="pt-3 text-sm font-medium">Vi phạm theo loại</p>
                {Object.entries(st!.violationsByFeature).map(([k, n]) => (
                  <div key={k} className="flex justify-between text-xs">
                    <span>{GUARD_FEATURE_INFO[k as GuardFeature]?.label ?? k}</span>
                    <span className="tabular-nums">{n}</span>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Nhật ký realtime</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[60vh] space-y-1 overflow-y-auto">
            {logs.data?.items.map((l) => (
              <div key={l.id} className={cn("rounded px-2 py-1 text-xs", l.level === "error" ? "bg-destructive/10 text-destructive" : l.level === "warning" ? "bg-warning/10 text-warning" : "bg-muted/40")}>
                <span className="mr-2 tabular-nums text-muted-foreground">{new Date(l.createdAt).toLocaleString("vi-VN")}</span>
                {l.message}
              </div>
            ))}
            {logs.data && !logs.data.items.length && <p className="text-xs text-muted-foreground">Chưa có sự kiện. Sự kiện nhóm (vào/rời, thu hồi, đổi tên…) sẽ hiện tại đây theo thời gian thực.</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

// ================================================================ tab Giới hạn zca-js
function ZcaTab() {
  const caps = useQuery({
    queryKey: ["guardian", "capabilities"],
    queryFn: () => api.get<{ version: string; total: number; usedCount: number; used: { api: string; usage: string }[]; unused: { api: string; note: string }[] }>("/api/guardian/capabilities"),
    staleTime: Infinity,
  });
  const [q, setQ] = useState("");
  if (!caps.data) return <Spinner />;
  const f = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="outline">zca-js {caps.data.version}</Badge>
        <span>
          Đã tích hợp <b>{caps.data.usedCount}</b> / {caps.data.total} API (đọc trực tiếp từ typing của gói, không có API giả).
        </span>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lọc API" className="ml-auto max-w-48" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Đã tích hợp</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[60vh] space-y-1 overflow-y-auto text-xs">
            {caps.data.used.filter((x) => f(x.api + x.usage)).map((x) => (
              <div key={x.api} className="flex gap-2">
                <code className="shrink-0 text-success">{x.api}</code>
                <span className="text-muted-foreground">{x.usage}</span>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Chưa tích hợp / giới hạn</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[60vh] space-y-1 overflow-y-auto text-xs">
            {caps.data.unused.filter((x) => f(x.api + x.note)).map((x) => (
              <div key={x.api} className="flex gap-2">
                <code className="shrink-0 text-muted-foreground">{x.api}</code>
                <span className="text-muted-foreground">{x.note}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
