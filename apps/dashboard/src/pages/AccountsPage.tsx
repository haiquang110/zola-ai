import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LogOut, Plug, PlugZap, Plus, QrCode, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import type { AccountDTO } from "@qza/shared";
import { Avatar, Badge, Button, Card, CardContent, Dialog, EmptyState, Field, Input, PageHeader, Select, Spinner, Switch } from "@/components/ui";
import { api } from "@/services/api";
import { ZALO_STATE_LABEL } from "@/lib/labels";
import { timeAgo } from "@/lib/utils";
import { useIsAdmin, useRealtime } from "@/stores";

function QrDialog({ account, onClose }: { account: AccountDTO; onClose(): void }) {
  const live = useRealtime((s) => s.zalo[account.id]);
  const qr = useRealtime((s) => s.qr[account.id]);
  const [now, setNow] = useState(Date.now());
  const initial = useQuery({ queryKey: ["qr", account.id], queryFn: () => api.get<{ state: string; image: string | null; expiresAt: string | null; message?: string }>(`/api/zalo/accounts/${account.id}/qr`) });
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const state = live?.state ?? account.state;
  const image = qr?.image !== undefined ? qr.image : initial.data?.image;
  const expiresAt = qr?.expiresAt ?? initial.data?.expiresAt;
  const remain = expiresAt ? Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000)) : null;
  const start = () => api.post(`/api/zalo/accounts/${account.id}/qr`).catch((e: Error) => toast.error(e.message));
  useEffect(() => {
    if (state === "ONLINE") {
      toast.success("Đăng nhập Zalo thành công");
      onClose();
    }
  }, [state, onClose]);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Đăng nhập Zalo – ${account.label}`}
      description="Mở ứng dụng Zalo trên điện thoại → biểu tượng QR → quét mã bên dưới → xác nhận đăng nhập."
      footer={
        <>
          {state === "WAITING_QR" && (
            <Button variant="outline" onClick={() => api.post(`/api/zalo/accounts/${account.id}/qr/cancel`)}>
              Hủy
            </Button>
          )}
          {["QR_EXPIRED", "ERROR", "DISCONNECTED", "SESSION_EXPIRED"].includes(state) && (
            <Button onClick={start}>
              <RefreshCw /> Tạo lại QR
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col items-center gap-3 py-2">
        <Badge variant={ZALO_STATE_LABEL[state].tone}>{ZALO_STATE_LABEL[state].label}</Badge>
        {state === "WAITING_QR" && image ? (
          <>
            <img src={`data:image/png;base64,${image}`} alt="Mã QR đăng nhập Zalo" className="size-64 rounded-lg bg-white p-2" />
            {remain !== null && <p className="text-sm text-muted-foreground">Mã hết hạn sau {remain}s</p>}
            {qr?.scanned && (
              <div className="flex items-center gap-2 rounded-md bg-success/10 p-2 text-sm text-success">
                <Avatar src={qr.scanned.avatar} name={qr.scanned.displayName} size={28} /> {qr.scanned.displayName} đã quét – xác nhận trên điện thoại
              </div>
            )}
          </>
        ) : ["CONNECTING", "AUTHENTICATED"].includes(state) ? (
          <Spinner className="size-8" />
        ) : (
          <div className="flex size-64 items-center justify-center rounded-lg border border-dashed text-center text-sm text-muted-foreground">
            {state === "QR_EXPIRED" ? "Mã QR đã hết hạn" : "Nhấn 'Tạo lại QR'"}
          </div>
        )}
        <p className="text-center text-xs text-muted-foreground">{live?.message ?? account.stateMessage}</p>
      </div>
    </Dialog>
  );
}

export default function AccountsPage() {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const live = useRealtime((s) => s.zalo);
  const [qrFor, setQrFor] = useState<AccountDTO | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [label, setLabel] = useState("");
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api.get<{ items: AccountDTO[] }>("/api/zalo/accounts") });
  const personas = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/personas") });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["accounts"] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => api.post(`/api/zalo/accounts/${id}/${action}`),
    onSuccess: refresh,
    onError: (e) => toast.error((e as Error).message),
  });
  const colorTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const patch = (id: string, body: Record<string, unknown>) => api.patch(`/api/zalo/accounts/${id}`, body).then(refresh, (e: Error) => toast.error(e.message));
  const create = async () => {
    const a = await api.post<AccountDTO>("/api/zalo/accounts", { label: label || "Tài khoản Zalo" });
    setNewOpen(false);
    setLabel("");
    refresh();
    await api.post(`/api/zalo/accounts/${a.id}/qr`);
    setQrFor(a);
  };

  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="Tài khoản Zalo"
        description="Mỗi tài khoản có phiên đăng nhập, dữ liệu và cấu hình BOT riêng. Cookie được mã hóa AES-256-GCM, không bao giờ gửi về trình duyệt."
        actions={
          isAdmin && (
            <Button onClick={() => setNewOpen(true)}>
              <Plus /> Thêm tài khoản
            </Button>
          )
        }
      />
      {accounts.isLoading && <Spinner />}
      {accounts.data && !accounts.data.items.length && (
        <EmptyState icon={Smartphone} title="Chưa có tài khoản Zalo" description="Thêm tài khoản rồi quét mã QR bằng ứng dụng Zalo trên điện thoại." />
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {accounts.data?.items.map((a) => {
          const st = live[a.id]?.state ?? a.state;
          const msg = live[a.id]?.message ?? a.stateMessage;
          return (
            <Card key={a.id} style={{ borderTop: `3px solid ${a.color}` }}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start gap-3">
                  <Avatar src={live[a.id]?.avatar ?? a.avatar} name={a.displayName || a.label} size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-semibold">
                      <span className="rounded-md px-1.5 text-xs font-bold text-white" style={{ backgroundColor: a.color }} title="Số nhận diện tài khoản">
                        #{a.seq}
                      </span>
                      {a.label}
                      <label className="ml-1 inline-flex cursor-pointer items-center" title="Đổi màu nhận diện">
                        <input
                          type="color"
                          key={a.color}
                          defaultValue={a.color}
                          onChange={(e) => {
                            const color = e.target.value;
                            clearTimeout(colorTimer.current);
                            colorTimer.current = setTimeout(() => void patch(a.id, { color }), 400);
                          }}
                          className="size-5 cursor-pointer rounded border-0 bg-transparent p-0"
                          aria-label="Màu nhận diện tài khoản"
                        />
                      </label>
                    </p>
                    <p className="text-sm text-muted-foreground">{live[a.id]?.displayName ?? a.displayName ?? "Chưa đăng nhập"}</p>
                    {a.zaloUid && <p className="text-[11px] text-muted-foreground">UID: {a.zaloUid}</p>}
                  </div>
                  <Badge variant={ZALO_STATE_LABEL[st].tone}>{ZALO_STATE_LABEL[st].label}</Badge>
                </div>
                {msg && <p className="rounded-md bg-muted p-2 text-xs">{msg}</p>}
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <label className="flex items-center justify-between gap-2 rounded-md border p-2">
                    Cho phép chạy BOT
                    <Switch checked={a.botEnabled} disabled={!isAdmin} onCheckedChange={(v) => patch(a.id, { botEnabled: v })} />
                  </label>
                  <label className="flex items-center justify-between gap-2 rounded-md border p-2">
                    Tự kết nối khi khởi động
                    <Switch checked={a.autoConnect} disabled={!isAdmin} onCheckedChange={(v) => patch(a.id, { autoConnect: v })} />
                  </label>
                </div>
                <Field label="Persona mặc định của tài khoản">
                  <Select
                    value="__keep"
                    onValueChange={(v) => v !== "__keep" && patch(a.id, { personaId: v === "__none" ? null : v })}
                    options={[{ value: "__keep", label: "— Chọn để đổi —" }, { value: "__none", label: "Mặc định hệ thống" }, ...(personas.data?.items ?? []).map((p) => ({ value: p.id, label: p.name }))]}
                    disabled={!isAdmin}
                  />
                </Field>
                <p className="text-[11px] text-muted-foreground">
                  {a.lastConnectedAt ? `Kết nối gần nhất ${timeAgo(a.lastConnectedAt)}` : "Chưa từng kết nối"} · {a.hasSession ? "Đã lưu phiên (mã hóa)" : "Chưa có phiên"}
                </p>
                <div className="flex flex-wrap gap-2">
                  {isAdmin && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await api.post(`/api/zalo/accounts/${a.id}/qr`).catch((e: Error) => toast.error(e.message));
                        setQrFor(a);
                      }}
                    >
                      <QrCode /> Đăng nhập QR
                    </Button>
                  )}
                  {a.hasSession && (
                    <Button size="sm" variant="outline" onClick={() => act.mutate({ id: a.id, action: "reconnect" })}>
                      <PlugZap /> Kết nối lại
                    </Button>
                  )}
                  {st === "ONLINE" && (
                    <Button size="sm" variant="outline" onClick={() => act.mutate({ id: a.id, action: "sync" }, { onSuccess: () => toast.success("Đã đồng bộ danh bạ & nhóm") })}>
                      <RefreshCw /> Đồng bộ danh bạ/nhóm
                    </Button>
                  )}
                  {isAdmin && st !== "DISCONNECTED" && (
                    <Button size="sm" variant="outline" onClick={() => act.mutate({ id: a.id, action: "disconnect" })}>
                      <Plug /> Ngắt
                    </Button>
                  )}
                  {isAdmin && a.hasSession && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => confirm("Đăng xuất và xóa phiên đã lưu? (Nên gỡ thiết bị trong Zalo điện thoại để thu hồi hoàn toàn)") && act.mutate({ id: a.id, action: "logout" })}
                    >
                      <LogOut /> Đăng xuất
                    </Button>
                  )}
                  {isAdmin && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={async () => {
                        if (!confirm(`Xóa tài khoản "${a.label}"?`)) return;
                        const purge = confirm("Xóa luôn toàn bộ tin nhắn, liên hệ, memory của tài khoản này? (OK = xóa, Cancel = giữ dữ liệu)");
                        await api.del(`/api/zalo/accounts/${a.id}?purge=${purge}`);
                        refresh();
                      }}
                    >
                      <Trash2 /> Xóa
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      {qrFor && <QrDialog account={qrFor} onClose={() => (setQrFor(null), refresh())} />}
      <Dialog
        open={newOpen}
        onOpenChange={setNewOpen}
        title="Thêm tài khoản Zalo"
        footer={
          <Button onClick={create}>
            <QrCode /> Tạo & hiển thị QR
          </Button>
        }
      >
        <Field label="Tên gợi nhớ">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="VD: Zalo bán hàng" autoFocus />
        </Field>
      </Dialog>
    </div>
  );
}
