import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bot, Pencil, Plus, Trash2, Zap } from "lucide-react";
import { CLI_MODEL_PRESETS, CLI_PROVIDER_TYPES, PROVIDER_TYPES, type CliProviderType, type ProviderType } from "@qza/shared";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Dialog, EmptyState, Field, Input, ListInput, PageHeader, Select, Spinner, Switch } from "@/components/ui";
import { api } from "@/services/api";
import { PROVIDER_LABEL } from "@/lib/labels";
import { useIsAdmin } from "@/stores";

interface Provider {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  defaultModel: string;
  enabled: boolean;
  isDefault: boolean;
  priority: number;
  timeoutMs: number;
  maxRetries: number;
  isLocal: boolean;
  circuit: string;
}
const DEFAULT_URL: Record<ProviderType, string> = {
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
  custom: "",
  codex_cli: "",
  copilot_cli: "",
  claude_cli: "",
};
const isCli = (t: ProviderType): t is CliProviderType => (CLI_PROVIDER_TYPES as readonly string[]).includes(t);
const empty = { name: "", type: "gemini" as ProviderType, baseUrl: DEFAULT_URL.gemini, apiKey: "", defaultModel: "", enabled: true, isDefault: false, priority: 100, timeoutMs: 90000, maxRetries: 1 };

function ProviderDialog({ initial, onClose }: { initial: Provider | null; onClose(): void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ ...empty, ...(initial ? { ...initial, apiKey: "" } : {}) });
  const [models, setModels] = useState<string[]>([]);
  const [testMsg, setTestMsg] = useState("");
  const set = (k: keyof typeof f, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const body = () => {
    const { apiKey, ...rest } = f;
    const b: Record<string, unknown> = { name: rest.name, type: rest.type, baseUrl: rest.baseUrl, defaultModel: rest.defaultModel, enabled: rest.enabled, isDefault: rest.isDefault, priority: rest.priority, timeoutMs: rest.timeoutMs, maxRetries: rest.maxRetries };
    if (apiKey) b.apiKey = apiKey;
    return b;
  };
  const test = async () => {
    setTestMsg("Đang kiểm tra...");
    try {
      const r = await api.post<{ connection: { ok: boolean; message: string; models?: string[] } }>("/api/ai/providers/test-config", body());
      setTestMsg(r.connection.message);
      setModels(r.connection.models ?? []);
    } catch (e) {
      setTestMsg((e as Error).message);
    }
  };
  const save = useMutation({
    mutationFn: () => (initial ? api.patch(`/api/ai/providers/${initial.id}`, body()) : api.post("/api/ai/providers", body())),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["providers"] });
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={initial ? "Sửa AI provider" : "Thêm AI provider"}
      footer={
        <>
          <Button variant="outline" onClick={test}>
            <Zap /> Kiểm tra kết nối
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Lưu
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Loại">
          <Select
            value={f.type}
            onValueChange={(v) => setF((x) => ({ ...x, type: v as ProviderType, baseUrl: DEFAULT_URL[v as ProviderType] }))}
            options={PROVIDER_TYPES.map((t) => ({ value: t, label: PROVIDER_LABEL[t]! }))}
          />
        </Field>
        <Field label="Tên hiển thị">
          <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="VD: Google Gemini" />
        </Field>
        {isCli(f.type) ? (
          <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
            Dùng CLI đã cài và đăng nhập sẵn trên máy chạy server (không cần API key). BOT chạy CLI ở chế độ CHỈ TRẢ LỜI: tắt mọi công cụ (không chạy lệnh,
            không đọc/sửa file, không tạo dự án), thư mục làm việc rỗng. Không tìm thấy CLI thì đặt đường dẫn trong .env (CODEX_CLI_PATH / COPILOT_CLI_PATH / CLAUDE_CLI_PATH).
          </p>
        ) : (
          <Field label="Base URL" hint={f.type === "custom" ? "Endpoint OpenAI-compatible, VD http://host:port/v1" : undefined}>
            <Input value={f.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} />
          </Field>
        )}
        {f.type !== "lmstudio" && !isCli(f.type) && (
          <Field label="API key" hint={initial?.hasApiKey ? `Đã lưu (${initial.apiKeyMasked}) – để trống nếu không đổi. Key được mã hóa AES-256-GCM.` : "Được mã hóa AES-256-GCM, không bao giờ trả về trình duyệt."}>
            <Input type="password" value={f.apiKey} onChange={(e) => set("apiKey", e.target.value)} autoComplete="off" />
          </Field>
        )}
        <Field label="Model mặc định">
          <Input value={f.defaultModel} onChange={(e) => set("defaultModel", e.target.value)} list="pv-models" placeholder={f.type === "gemini" ? "gemini-3.5-flash-lite" : ""} />
          <datalist id="pv-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
          {isCli(f.type) && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {CLI_MODEL_PRESETS[f.type].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => set("defaultModel", m.id)}
                  className={`rounded-full border px-2 py-0.5 text-xs ${f.defaultModel === m.id ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {m.id}
                  {m.light && " · nhẹ"}
                </button>
              ))}
              <span className="self-center text-xs text-muted-foreground">Để trống = model mặc định của CLI. Chọn “nhẹ” để trả lời nhanh, ít tốn hạn mức.</span>
            </div>
          )}
        </Field>
        {testMsg && <p className="rounded bg-muted p-2 text-xs">{testMsg}</p>}
        <div className="grid grid-cols-3 gap-3">
          <Field label="Ưu tiên fallback">
            <Input type="number" value={f.priority} onChange={(e) => set("priority", Number(e.target.value))} />
          </Field>
          <Field label="Timeout (ms)">
            <Input type="number" value={f.timeoutMs} onChange={(e) => set("timeoutMs", Number(e.target.value))} />
          </Field>
          <Field label="Retry">
            <Input type="number" min={0} max={3} value={f.maxRetries} onChange={(e) => set("maxRetries", Number(e.target.value))} />
          </Field>
        </div>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-2">
            <Switch checked={f.enabled} onCheckedChange={(v) => set("enabled", v)} /> Bật
          </label>
          <label className="flex items-center gap-2">
            <Switch checked={f.isDefault} onCheckedChange={(v) => set("isDefault", v)} /> Mặc định
          </label>
        </div>
      </div>
    </Dialog>
  );
}

interface Settings {
  debounceMs: number;
  contextMessages: number;
  maxReplyChars: number;
  summaryEvery: number;
  autoReply: { maxPerConversationPerHour: number; minIntervalSec: number; maxPerAccountPerHour: number };
  sensitiveKeywords: string[];
  redactSensitive: boolean;
  approvalExpireHours: number;
  defaultPersonaId: string | null;
  workingHours: { start: string; end: string; days: number[] };
  syncContactsOnLogin: boolean;
  groupReplyStyle: "tag" | "quote" | "both" | "none";
  autoSendFlagged: boolean;
  blockCode: boolean;
  imageGenEnabled: boolean;
  imageModel: string;
}

export function SettingsForm({ fields }: { fields: (keyof Settings)[] }) {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const s = useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/api/ai/settings") });
  const personas = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/personas") });
  const [f, setF] = useState<Settings | null>(null);
  useEffect(() => {
    if (s.data) setF(s.data);
  }, [s.data]);
  if (!f) return <Spinner />;
  const save = async () => {
    try {
      const patch = Object.fromEntries(fields.map((k) => [k, f[k]]));
      qc.setQueryData(["settings"], await api.put<Settings>("/api/ai/settings", patch));
      toast.success("Đã lưu cài đặt");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const num = (k: keyof Settings) => (
    <Input type="number" value={f[k] as number} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        {fields.includes("debounceMs") && <Field label="Gom tin nhắn liên tiếp (ms)" hint="Chờ khách gửi xong rồi trả lời 1 lần">{num("debounceMs")}</Field>}
        {fields.includes("contextMessages") && <Field label="Số tin nhắn ngữ cảnh gửi cho AI">{num("contextMessages")}</Field>}
        {fields.includes("maxReplyChars") && <Field label="Độ dài phản hồi tối đa (ký tự)">{num("maxReplyChars")}</Field>}
        {fields.includes("summaryEvery") && <Field label="Tạo rolling summary sau mỗi N tin">{num("summaryEvery")}</Field>}
        {fields.includes("approvalExpireHours") && <Field label="Hết hạn phản hồi chờ duyệt (giờ)">{num("approvalExpireHours")}</Field>}
        {fields.includes("defaultPersonaId") && (
          <Field label="Persona mặc định hệ thống">
            <Select
              value={f.defaultPersonaId ?? "__none"}
              onValueChange={(v) => setF({ ...f, defaultPersonaId: v === "__none" ? null : v })}
              options={[{ value: "__none", label: "Persona có đánh dấu mặc định / tích hợp sẵn" }, ...(personas.data?.items ?? []).map((p) => ({ value: p.id, label: p.name }))]}
            />
          </Field>
        )}
        {fields.includes("groupReplyStyle") && (
          <Field label="Cách BOT trả lời trong nhóm" hint="Tag @tên người hỏi và/hoặc trả lời (quote) đúng tin nhắn của họ">
            <Select
              value={f.groupReplyStyle}
              onValueChange={(v) => setF({ ...f, groupReplyStyle: v as Settings["groupReplyStyle"] })}
              options={[
                { value: "both", label: "Tag @tên + trả lời tin nhắn" },
                { value: "quote", label: "Chỉ trả lời (quote) tin nhắn" },
                { value: "tag", label: "Chỉ tag @tên" },
                { value: "none", label: "Không tag, không quote" },
              ]}
            />
          </Field>
        )}
      </div>
      {fields.includes("autoReply") && (
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Tối đa tin AI / giờ / cuộc trò chuyện" hint="0 = không giới hạn">
            <Input type="number" value={f.autoReply.maxPerConversationPerHour} onChange={(e) => setF({ ...f, autoReply: { ...f.autoReply, maxPerConversationPerHour: Number(e.target.value) } })} />
          </Field>
          <Field label="Khoảng cách tối thiểu (giây)" hint="0 = không chờ">
            <Input type="number" value={f.autoReply.minIntervalSec} onChange={(e) => setF({ ...f, autoReply: { ...f.autoReply, minIntervalSec: Number(e.target.value) } })} />
          </Field>
          <Field label="Tối đa tin AI / giờ / tài khoản" hint="0 = không giới hạn">
            <Input type="number" value={f.autoReply.maxPerAccountPerHour} onChange={(e) => setF({ ...f, autoReply: { ...f.autoReply, maxPerAccountPerHour: Number(e.target.value) } })} />
          </Field>
        </div>
      )}
      {fields.includes("sensitiveKeywords") && (
        <Field label="Từ khóa nhạy cảm (chuyển quản trị viên, không tự gửi)">
          <ListInput value={f.sensitiveKeywords} onChange={(v) => setF({ ...f, sensitiveKeywords: v })} />
        </Field>
      )}
      {fields.includes("blockCode") && (
        <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
          <span>
            Không viết code / không tạo dự án / không gửi code
            <span className="block text-xs text-muted-foreground">Áp dụng cho mọi AI. Câu trả lời có code sẽ được thay bằng lời từ chối lịch sự.</span>
          </span>
          <Switch checked={f.blockCode} onCheckedChange={(v) => setF({ ...f, blockCode: v })} />
        </label>
      )}
      {fields.includes("imageGenEnabled") && (
        <div className="grid items-end gap-3 rounded-md border p-3 md:grid-cols-2">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              Tạo ảnh bằng lệnh <code>/anh &lt;mô tả&gt;</code>
              <span className="block text-xs text-muted-foreground">Dùng Gemini, chỉ gửi khi cuộc trò chuyện ở chế độ AUTO.</span>
            </span>
            <Switch checked={f.imageGenEnabled} onCheckedChange={(v) => setF({ ...f, imageGenEnabled: v })} />
          </label>
          <Field label="Model tạo ảnh" hint="Nhẹ: gemini-3.1-flash-lite-image · Đẹp hơn: gemini-3.1-flash-image, gemini-3-pro-image">
            <Input value={f.imageModel} onChange={(e) => setF({ ...f, imageModel: e.target.value })} list="img-models" />
            <datalist id="img-models">
              {["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image", "gemini-2.5-flash-image", "gemini-3-pro-image"].map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </Field>
        </div>
      )}
      {fields.includes("autoSendFlagged") && (
        <label className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
          <span>
            Chế độ AUTO: trả lời luôn, không cần duyệt
            <span className="block text-xs text-muted-foreground">
              Tin AI báo "cần người hỗ trợ" hoặc chứa từ khóa nhạy cảm vẫn được gửi ngay, chỉ đánh dấu cần chú ý + thông báo. Tắt = giữ lại chờ duyệt.
            </span>
          </span>
          <Switch checked={f.autoSendFlagged} onCheckedChange={(v) => setF({ ...f, autoSendFlagged: v })} />
        </label>
      )}
      {fields.includes("redactSensitive") && (
        <label className="flex items-center justify-between rounded-md border p-3 text-sm">
          Che OTP / mật khẩu / số thẻ trước khi gửi nội dung sang AI provider
          <Switch checked={f.redactSensitive} onCheckedChange={(v) => setF({ ...f, redactSensitive: v })} />
        </label>
      )}
      {fields.includes("workingHours") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Giờ làm việc bắt đầu" hint="Dùng cho trigger 'Ngoài giờ làm việc' của Tự động hóa">
            <Input type="time" value={f.workingHours.start} onChange={(e) => setF({ ...f, workingHours: { ...f.workingHours, start: e.target.value } })} />
          </Field>
          <Field label="Giờ làm việc kết thúc">
            <Input type="time" value={f.workingHours.end} onChange={(e) => setF({ ...f, workingHours: { ...f.workingHours, end: e.target.value } })} />
          </Field>
        </div>
      )}
      {fields.includes("syncContactsOnLogin") && (
        <label className="flex items-center justify-between rounded-md border p-3 text-sm">
          Tự đồng bộ danh bạ & nhóm sau khi đăng nhập Zalo
          <Switch checked={f.syncContactsOnLogin} onCheckedChange={(v) => setF({ ...f, syncContactsOnLogin: v })} />
        </label>
      )}
      <Button onClick={save} disabled={!isAdmin}>
        Lưu cài đặt
      </Button>
    </div>
  );
}

export default function AiSettingsPage() {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.get<{ items: Provider[] }>("/api/ai/providers") });
  const [edit, setEdit] = useState<Provider | null | "new">(null);
  const [testing, setTesting] = useState<string | null>(null);
  const patchProvider = async (p: Provider, b: { enabled?: boolean; isDefault?: boolean }) => {
    try {
      await api.patch(`/api/ai/providers/${p.id}`, b);
      void qc.invalidateQueries({ queryKey: ["providers"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const test = async (p: Provider) => {
    setTesting(p.id);
    try {
      const r = await api.post<{ connection: { ok: boolean; message: string }; chat: { ok: boolean; message: string; latencyMs?: number } | null }>(`/api/ai/providers/${p.id}/test`);
      if (r.connection.ok && (!r.chat || r.chat.ok)) toast.success(`${p.name}: ${r.connection.message}${r.chat ? ` · chat OK (${r.chat.latencyMs}ms): ${r.chat.message}` : ""}`);
      else toast.error(`${p.name}: ${r.chat && !r.chat.ok ? r.chat.message : r.connection.message}`);
      void qc.invalidateQueries({ queryKey: ["providers"] });
    } finally {
      setTesting(null);
    }
  };
  return (
    <div className="space-y-6 p-4 lg:p-6">
      <PageHeader
        title="Cài đặt AI"
        description="Gemini là provider chính (API key tại aistudio.google.com/apikey). Có thể thêm OpenAI/OpenRouter hoặc Codex / Copilot / Claude CLI làm AI dự phòng."
        actions={
          isAdmin && (
            <Button onClick={() => setEdit("new")}>
              <Plus /> Thêm provider
            </Button>
          )
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>AI Providers</CardTitle>
          <CardDescription>
            Thứ tự dùng: provider mặc định → theo “ưu tiên”. AI đang dùng lỗi / hết hạn mức / trả rỗng thì tự chuyển sang AI kế tiếp (tối đa 6), tất cả dùng CHUNG một
            prompt (persona, bộ nhớ, kiến thức, lịch sử) nên khách không thấy khác biệt. Concurrency AI = 1.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {providers.isLoading && <Spinner />}
          {providers.data && !providers.data.items.length && <EmptyState icon={Bot} title="Chưa có provider" description="Nhấn Thêm provider, chọn Google Gemini và dán API key (hoặc đặt GEMINI_API_KEY trong .env rồi khởi động lại)." />}
          {providers.data?.items.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{p.name}</p>
                  <Badge variant="secondary">{PROVIDER_LABEL[p.type]}</Badge>
                  {p.isDefault && <Badge>Mặc định</Badge>}
                  {p.isLocal && <Badge variant="success">Local</Badge>}
                  {!p.enabled && <Badge variant="destructive">Tắt</Badge>}
                  {p.circuit !== "closed" && <Badge variant="warning">circuit {p.circuit}</Badge>}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {p.baseUrl} · model: {p.defaultModel || "—"} · ưu tiên {p.priority} {p.hasApiKey && `· key ${p.apiKeyMasked}`}
                </p>
              </div>
              {isAdmin && (
                <label className="flex items-center gap-2 text-xs" title="Bật/tắt provider này">
                  <Switch checked={p.enabled} onCheckedChange={(v) => patchProvider(p, { enabled: v })} /> {p.enabled ? "Bật" : "Tắt"}
                </label>
              )}
              {isAdmin && !p.isDefault && p.enabled && (
                <Button size="sm" variant="ghost" onClick={() => patchProvider(p, { isDefault: true })}>
                  Đặt mặc định
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => test(p)} loading={testing === p.id}>
                <Zap /> Test
              </Button>
              {isAdmin && (
                <>
                  <Button size="iconSm" variant="ghost" onClick={() => setEdit(p)} aria-label="Sửa">
                    <Pencil />
                  </Button>
                  <Button
                    size="iconSm"
                    variant="ghost"
                    onClick={() => confirm(`Xóa provider ${p.name}?`) && api.del(`/api/ai/providers/${p.id}`).then(() => qc.invalidateQueries({ queryKey: ["providers"] }))}
                    aria-label="Xóa"
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                </>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Tham số AI</CardTitle>
        </CardHeader>
        <CardContent>
          <SettingsForm fields={["debounceMs", "contextMessages", "maxReplyChars", "summaryEvery", "defaultPersonaId", "groupReplyStyle", "autoReply", "sensitiveKeywords", "autoSendFlagged", "blockCode", "imageGenEnabled", "imageModel", "redactSensitive", "approvalExpireHours"]} />
        </CardContent>
      </Card>
      {edit && <ProviderDialog initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
