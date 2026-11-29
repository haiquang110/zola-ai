import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Copy, Eye, Pencil, Play, Search, Wrench } from "lucide-react";
import type { ConversationDTO, Paginated } from "@qza/shared";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, EmptyState, Field, Input, PageHeader, Select, Spinner, Switch, Textarea } from "@/components/ui";
import { accountName, useAccounts } from "@/components/AccountBadge";
import { api, qs } from "@/services/api";
import { cn } from "@/lib/utils";
import { useIsAdmin } from "@/stores";

type Level = "read" | "write" | "danger";
interface ToolField {
  key: string;
  label: string;
  kind: "text" | "longtext" | "number" | "bool" | "select" | "list" | "json" | "file" | "datetime";
  required?: boolean;
  options?: { value: string; label: string }[];
  default?: string | number | boolean;
  hint?: string;
}
interface ToolApi {
  name: string;
  category: string;
  label: string;
  desc: string;
  level: Level;
  fields: ToolField[];
}
interface ToolList {
  version: string;
  total: number;
  items: ToolApi[];
  excluded: { api: string; reason: string }[];
  dedicated: { api: string; usage: string }[];
}
const LEVEL: Record<Level, { label: string; tone: "secondary" | "warning" | "destructive"; icon: typeof Eye }> = {
  read: { label: "Chỉ đọc", tone: "secondary", icon: Eye },
  write: { label: "Thay đổi", tone: "warning", icon: Pencil },
  danger: { label: "Nguy hiểm", tone: "destructive", icon: AlertTriangle },
};

export default function ToolkitPage() {
  const accounts = useAccounts();
  const list = useQuery({ queryKey: ["toolkit"], queryFn: () => api.get<ToolList>("/api/zalo-toolkit/apis"), staleTime: Infinity });
  const [accountId, setAccountId] = useState("");
  const [cat, setCat] = useState("");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<ToolApi | null>(null);
  const acc = accountId || accounts.data?.items[0]?.id || "";
  const cats = useMemo(() => [...new Set(list.data?.items.map((i) => i.category))], [list.data]);
  const items = (list.data?.items ?? []).filter((i) => (!cat || i.category === cat) && (!q || `${i.name} ${i.label} ${i.desc}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="Zalo Toolkit"
        description={`Toàn bộ API zca-js ${list.data?.version ?? ""} chưa có giao diện riêng – chọn chức năng, điền form, bấm Thực hiện. Thao tác thật trên tài khoản Zalo: đọc kỹ mô tả trước khi chạy.`}
      />
      {list.isLoading && <Spinner />}
      {list.data && (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="text-muted-foreground">Thực hiện bằng tài khoản</span>
              <Select
                className="w-64"
                value={acc}
                onValueChange={setAccountId}
                options={(accounts.data?.items ?? []).map((a) => ({ value: a.id, label: `#${a.seq} · ${accountName(a)}${a.state === "ONLINE" ? "" : " (offline)"}` }))}
              />
              <span className="ml-auto text-xs text-muted-foreground">
                {list.data.items.length} chức năng trong Toolkit · {list.data.dedicated.length} API có giao diện riêng · {list.data.excluded.length} API không phơi ra
              </span>
            </CardContent>
          </Card>
          <div className="flex flex-col gap-4 lg:flex-row">
            <Card className="w-full shrink-0 lg:w-80">
              <div className="space-y-2 border-b p-3">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm chức năng" className="pl-8" />
                </div>
                <div className="flex flex-wrap gap-1 text-xs">
                  {["", ...cats].map((c) => (
                    <button key={c || "all"} onClick={() => setCat(c)} className={cn("rounded-full px-2.5 py-1", cat === c ? "bg-primary text-primary-foreground" : "bg-secondary")}>
                      {c || "Tất cả"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="max-h-[65vh] overflow-y-auto">
                {items.map((i) => {
                  const L = LEVEL[i.level];
                  return (
                    <button key={i.name} onClick={() => setSel(i)} className={cn("flex w-full items-start gap-2 border-b border-border/50 px-3 py-2 text-left hover:bg-accent/50", sel?.name === i.name && "bg-primary/10")}>
                      <L.icon className={cn("mt-0.5 size-4 shrink-0", i.level === "danger" ? "text-destructive" : i.level === "write" ? "text-warning" : "text-muted-foreground")} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{i.label}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {i.category} · <code>{i.name}</code>
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
            <div className="min-w-0 flex-1">
              {sel ? (
                <RunForm key={`${sel.name}:${acc}`} def={sel} accountId={acc} />
              ) : (
                <div className="space-y-4">
                  <EmptyState icon={Wrench} title="Chọn một chức năng" description="Mỗi chức năng tương ứng đúng một API của zca-js. Màu: xám = chỉ đọc, vàng = thay đổi dữ liệu, đỏ = không hoàn tác được." />
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm">API không phơi ra Dashboard</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-1 text-xs">
                      {list.data.excluded.map((x) => (
                        <p key={x.api}>
                          <code>{x.api}</code> – <span className="text-muted-foreground">{x.reason}</span>
                        </p>
                      ))}
                    </CardContent>
                  </Card>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RunForm({ def, accountId }: { def: ToolApi; accountId: string }) {
  const isAdmin = useIsAdmin();
  const init = Object.fromEntries(def.fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default]));
  const [v, setV] = useState<Record<string, unknown>>(init);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [confirmText, setConfirmText] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; ms?: number; data: unknown } | null>(null);
  const hasThread = def.fields.some((f) => f.key === "threadId");
  const convs = useQuery({
    queryKey: ["toolkit", "convs", accountId],
    queryFn: () => api.get<Paginated<ConversationDTO>>(`/api/conversations${qs({ accountId })}`),
    enabled: hasThread && !!accountId,
    staleTime: 60_000,
  });
  const L = LEVEL[def.level];
  const blocked = def.level !== "read" && !isAdmin;
  const run = async () => {
    if (!accountId) return toast.error("Chưa có tài khoản Zalo");
    setRunning(true);
    setResult(null);
    try {
      const args = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, def.fields.find((f) => f.key === k)?.kind === "datetime" && x ? new Date(String(x)).toISOString() : x]));
      const fileList = Object.values(files).filter(Boolean) as File[];
      const url = `/api/zalo-toolkit/${accountId}/${def.name}`;
      let r: { ok: boolean; ms: number; result: unknown };
      if (fileList.length) {
        const fd = new FormData();
        fd.append("args", JSON.stringify(args));
        if (def.level === "danger") fd.append("confirm", confirmText);
        for (const f of fileList) fd.append("files", f);
        r = await api.post(url, fd);
      } else {
        r = await api.post(url, { args, ...(def.level === "danger" ? { confirm: confirmText } : {}) } as never);
      }
      setResult({ ok: true, ms: r.ms, data: r.result });
      toast.success(`Đã thực hiện ${def.label}`);
    } catch (e) {
      setResult({ ok: false, data: (e as Error).message });
      toast.error((e as Error).message);
    } finally {
      setRunning(false);
    }
  };
  const json = result ? (typeof result.data === "string" ? result.data : JSON.stringify(result.data, null, 2)) : "";
  return (
    <div className="space-y-4">
      <Card className={cn(def.level === "danger" && "border-destructive/50")}>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>{def.label}</CardTitle>
            <Badge variant={L.tone}>{L.label}</Badge>
            <code className="text-xs text-muted-foreground">api.{def.name}()</code>
          </div>
          <CardDescription>{def.desc}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {hasThread && (
            <datalist id="tk-threads">
              {convs.data?.items.map((c) => (
                <option key={c.id} value={c.threadId}>
                  {c.kind === "group" ? "Nhóm: " : ""}
                  {c.name}
                </option>
              ))}
            </datalist>
          )}
          {!def.fields.length && <p className="text-sm text-muted-foreground">Không cần tham số.</p>}
          <div className="grid gap-3 md:grid-cols-2">
            {def.fields.map((f) => {
              const label = `${f.label}${f.required ? " *" : ""}`;
              const val = v[f.key];
              const set = (x: unknown) => setV((o) => ({ ...o, [f.key]: x }));
              const wide = f.kind === "longtext" || f.kind === "json" || f.kind === "list";
              return (
                <Field key={f.key} label={label} hint={f.hint ?? (f.kind === "list" ? "Nhiều giá trị: cách nhau dấu phẩy hoặc xuống dòng" : f.key === "threadId" ? "Gõ để chọn từ danh sách cuộc trò chuyện" : undefined)} className={wide ? "md:col-span-2" : undefined}>
                  {f.kind === "bool" ? (
                    <Switch checked={val === true} onCheckedChange={set} />
                  ) : f.kind === "select" ? (
                    <Select value={val === undefined ? undefined : String(val)} onValueChange={set} options={f.options ?? []} placeholder="Chọn" />
                  ) : f.kind === "longtext" || f.kind === "list" || f.kind === "json" ? (
                    <Textarea rows={f.kind === "json" ? 6 : 3} className={f.kind === "json" ? "font-mono text-xs" : undefined} value={String(val ?? "")} onChange={(e) => set(e.target.value)} />
                  ) : f.kind === "file" ? (
                    <Input type="file" onChange={(e) => setFiles((o) => ({ ...o, [f.key]: e.target.files?.[0] ?? null }))} />
                  ) : f.kind === "datetime" ? (
                    <Input type="datetime-local" value={String(val ?? "")} onChange={(e) => set(e.target.value)} />
                  ) : (
                    <Input type={f.kind === "number" ? "number" : "text"} list={f.key === "threadId" ? "tk-threads" : undefined} value={String(val ?? "")} onChange={(e) => set(e.target.value)} />
                  )}
                </Field>
              );
            })}
          </div>
          {def.level === "danger" && (
            <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
              <p className="flex items-center gap-2 font-medium text-destructive">
                <AlertTriangle className="size-4" /> Không thể hoàn tác
              </p>
              <Field label={`Gõ "${def.name}" để xác nhận`}>
                <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
              </Field>
            </div>
          )}
          {blocked && <p className="text-xs text-warning">Chức năng thay đổi dữ liệu chỉ dành cho quản trị viên.</p>}
          <Button onClick={run} loading={running} disabled={blocked || !accountId || (def.level === "danger" && confirmText !== def.name)} variant={def.level === "danger" ? "destructive" : "default"}>
            <Play /> Thực hiện
          </Button>
        </CardContent>
      </Card>
      {result && (
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className={cn("text-sm", !result.ok && "text-destructive")}>{result.ok ? `Kết quả (${result.ms} ms)` : "Lỗi"}</CardTitle>
            <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(json).then(() => toast.success("Đã sao chép"))}>
              <Copy /> Sao chép
            </Button>
          </CardHeader>
          <CardContent>
            <pre className="max-h-[50vh] overflow-auto rounded-md bg-muted p-3 text-xs">{json || "(trống – thành công)"}</pre>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
