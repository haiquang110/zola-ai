import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Dialog, Field, Input, PageHeader, Select, Switch, Table, TBody, TD, TH, THead, TR } from "@/components/ui";
import { api } from "@/services/api";
import { formatBytes, formatDuration, timeAgo } from "@/lib/utils";
import { useAuth, useIsAdmin } from "@/stores";
import { SettingsForm } from "./AiSettingsPage";

interface AdminRow {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "operator";
  disabled: boolean;
  lastLoginAt?: string;
}

function Admins() {
  const qc = useQueryClient();
  const me = useAuth((s) => s.user);
  const list = useQuery({ queryKey: ["admins"], queryFn: () => api.get<{ items: AdminRow[] }>("/api/admins") });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ username: "", displayName: "", password: "", role: "operator" });
  const create = useMutation({
    mutationFn: () => api.post("/api/admins", f),
    onSuccess: () => {
      setOpen(false);
      setF({ username: "", displayName: "", password: "", role: "operator" });
      void qc.invalidateQueries({ queryKey: ["admins"] });
    },
    onError: (e) => {
      const d = (e as { details?: { fieldErrors?: Record<string, string[]> } }).details;
      toast.error(d?.fieldErrors ? Object.values(d.fieldErrors).flat().join(". ") : (e as Error).message);
    },
  });
  const patch = (id: string, b: Record<string, unknown>) => api.patch(`/api/admins/${id}`, b).then(() => qc.invalidateQueries({ queryKey: ["admins"] }), (e: Error) => toast.error(e.message));
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>Người dùng Dashboard (RBAC)</CardTitle>
          <CardDescription>Admin: toàn quyền. Operator: chat, duyệt phản hồi, tiếp quản; không đổi cấu hình BOT/AI/hệ thống.</CardDescription>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus /> Thêm
        </Button>
      </CardHeader>
      <Table>
        <THead>
          <TR>
            <TH>Tài khoản</TH>
            <TH>Vai trò</TH>
            <TH>Hoạt động</TH>
            <TH>Đăng nhập gần nhất</TH>
            <TH />
          </TR>
        </THead>
        <TBody>
          {list.data?.items.map((a) => (
            <TR key={a.id}>
              <TD>
                {a.displayName} <span className="text-xs text-muted-foreground">@{a.username}</span> {a.id === me?.id && <Badge>Bạn</Badge>}
              </TD>
              <TD>
                <Select value={a.role} disabled={a.id === me?.id} onValueChange={(v) => patch(a.id, { role: v })} className="h-8 w-32" options={[{ value: "admin", label: "Admin" }, { value: "operator", label: "Operator" }]} />
              </TD>
              <TD>
                <Switch checked={!a.disabled} disabled={a.id === me?.id} onCheckedChange={(v) => patch(a.id, { disabled: !v })} aria-label="Hoạt động" />
              </TD>
              <TD className="text-xs text-muted-foreground">{a.lastLoginAt ? timeAgo(a.lastLoginAt) : "—"}</TD>
              <TD>
                {a.id !== me?.id && (
                  <Button size="iconSm" variant="ghost" onClick={() => confirm(`Xóa ${a.username}?`) && api.del(`/api/admins/${a.id}`).then(() => qc.invalidateQueries({ queryKey: ["admins"] }))} aria-label="Xóa">
                    <Trash2 className="text-destructive" />
                  </Button>
                )}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <Dialog open={open} onOpenChange={setOpen} title="Thêm người dùng" footer={<Button onClick={() => create.mutate()} loading={create.isPending}>Tạo</Button>}>
        <div className="space-y-3">
          <Field label="Tên đăng nhập">
            <Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
          </Field>
          <Field label="Tên hiển thị">
            <Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} />
          </Field>
          <Field label="Mật khẩu" hint="≥ 10 ký tự, gồm chữ và số">
            <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
          </Field>
          <Field label="Vai trò">
            <Select value={f.role} onValueChange={(v) => setF({ ...f, role: v })} options={[{ value: "operator", label: "Operator" }, { value: "admin", label: "Admin" }]} />
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

function ChangePassword() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const m = useMutation({
    mutationFn: () => api.post("/api/auth/change-password", { currentPassword: cur, newPassword: next }),
    onSuccess: () => (toast.success("Đã đổi mật khẩu. Các phiên đăng nhập khác đã bị thu hồi."), setCur(""), setNext("")),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4" /> Đổi mật khẩu
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-3">
        <Input type="password" placeholder="Mật khẩu hiện tại" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
        <Input type="password" placeholder="Mật khẩu mới" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        <Button onClick={() => m.mutate()} loading={m.isPending} disabled={!cur || !next}>
          Đổi mật khẩu
        </Button>
      </CardContent>
    </Card>
  );
}

function SystemInfo() {
  const st = useQuery({
    queryKey: ["system-status"],
    queryFn: () => api.get<{ mongo: string; metrics: { node: string; platform: string; uptimeSec: number; processRss: number; cpuModel: string; cpuCount: number }; queue: { concurrency: number } }>("/api/system/status"),
  });
  const m = st.data?.metrics;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Thông tin hệ thống</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2 text-sm md:grid-cols-2">
        <p>MongoDB: <b>{st.data?.mongo}</b></p>
        <p>Node.js: <b>{m?.node}</b></p>
        <p>Hệ điều hành: <b>{m?.platform}</b></p>
        <p>CPU: <b>{m?.cpuModel} ({m?.cpuCount} luồng)</b></p>
        <p>Bộ nhớ ứng dụng: <b>{formatBytes(m?.processRss)}</b></p>
        <p>Uptime: <b>{m ? formatDuration(m.uptimeSec) : ""}</b></p>
        <p>AI concurrency: <b>{st.data?.queue.concurrency}</b></p>
        <p className="md:col-span-2 text-xs text-muted-foreground">
          Khởi động cùng Windows: chạy <code>scripts\autostart-install.cmd</code> (gỡ: <code>scripts\autostart-remove.cmd</code>). Health: <code>/health</code>, <code>/health/live</code>, <code>/health/ready</code>.
        </p>
      </CardContent>
    </Card>
  );
}

export default function SystemSettingsPage() {
  const isAdmin = useIsAdmin();
  return (
    <div className="space-y-4 p-4 lg:p-6">
      <PageHeader title="Cài đặt hệ thống" />
      <SystemInfo />
      <ChangePassword />
      {isAdmin && <Admins />}
      <Card>
        <CardHeader>
          <CardTitle>Giờ làm việc & đồng bộ</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingsForm fields={["workingHours", "syncContactsOnLogin"]} />
        </CardContent>
      </Card>
    </div>
  );
}
