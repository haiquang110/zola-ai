import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Play, Plus, Square, Trash2, UserCog } from "lucide-react";
import { Badge, Button, Card, CardContent, Dialog, EmptyState, Field, Input, ListInput, PageHeader, Select, Spinner, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui";
import { api } from "@/services/api";
import { useIsAdmin } from "@/stores";

interface Persona {
  id?: string;
  name: string;
  description: string;
  systemPrompt: string;
  style: string;
  addressing: string;
  language: string;
  responseLength: "short" | "medium" | "long";
  temperature: number;
  providerId: string | null;
  model: string;
  knowledgeDocumentIds: string[];
  knowledgeCategories: string[];
  allowedRules: string[];
  forbiddenRules: string[];
  handoffConditions: string[];
  handoffKeywords: string[];
  isDefault: boolean;
}
const TEMPLATES: Record<string, Partial<Persona>> = {
  "Trợ lý cá nhân": { systemPrompt: "Bạn là trợ lý cá nhân, giúp trả lời tin nhắn lịch sự, ngắn gọn thay chủ tài khoản.", addressing: "xưng 'mình', gọi 'bạn'" },
  "Nhân viên CSKH": { systemPrompt: "Bạn là nhân viên chăm sóc khách hàng. Giải đáp thắc mắc dựa trên kiến thức được cung cấp, luôn lịch sự và chủ động hỏi thêm thông tin khi cần." },
  "Nhân viên bán hàng": { systemPrompt: "Bạn là nhân viên tư vấn bán hàng. Tư vấn sản phẩm phù hợp nhu cầu, báo giá theo bảng giá được cung cấp, không tự ý giảm giá.", forbiddenRules: ["Không hứa giảm giá ngoài chính sách", "Không báo giá sản phẩm không có trong bảng giá"] },
  "Thư ký": { systemPrompt: "Bạn là thư ký, ghi nhận lịch hẹn và thông tin, xác nhận lại với người gửi.", style: "trang trọng, chính xác" },
  "Trợ lý kỹ thuật": { systemPrompt: "Bạn là trợ lý kỹ thuật, hướng dẫn xử lý sự cố từng bước rõ ràng.", responseLength: "medium" },
  "Hỗ trợ đơn hàng": { systemPrompt: "Bạn hỗ trợ tra cứu và giải đáp về đơn hàng, giao hàng, đổi trả theo chính sách.", handoffConditions: ["Khách yêu cầu hủy/hoàn tiền", "Cần tra cứu mã đơn cụ thể"] },
};
const blank: Persona = {
  name: "",
  description: "",
  systemPrompt: "",
  style: "thân thiện, lịch sự",
  addressing: "xưng 'em', gọi khách là 'anh/chị'",
  language: "vi",
  responseLength: "short",
  temperature: 0.5,
  providerId: null,
  model: "",
  knowledgeDocumentIds: [],
  knowledgeCategories: [],
  allowedRules: [],
  forbiddenRules: [],
  handoffConditions: [],
  handoffKeywords: [],
  isDefault: false,
};

function PersonaEditor({ initial, onClose }: { initial: Persona; onClose(): void }) {
  const qc = useQueryClient();
  const [p, setP] = useState<Persona>(initial);
  const [testText, setTestText] = useState("Cho mình hỏi giá sản phẩm và thời gian giao hàng?");
  const [out, setOut] = useState("");
  const [meta, setMeta] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/providers") });
  const docs = useQuery({ queryKey: ["knowledge"], queryFn: () => api.get<{ items: { id: string; title: string; category: string }[] }>("/api/knowledge") });
  const set = <K extends keyof Persona>(k: K, v: Persona[K]) => setP((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => {
      const { id, ...body } = p;
      return id ? api.patch(`/api/ai/personas/${id}`, body) : api.post("/api/ai/personas", body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["personas"] });
      toast.success("Đã lưu Persona");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  /** Test streaming qua SSE (fetch + ReadableStream) */
  const runTest = async () => {
    setOut("");
    setMeta("");
    const ac = new AbortController();
    abortRef.current = ac;
    const { id: _id, ...persona } = p;
    void _id;
    try {
      const res = await fetch("/api/ai/personas/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ persona: { ...persona, name: persona.name || "Test" }, text: testText }),
        signal: ac.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(j?.error?.message ?? `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const events = buf.split("\n\n");
        buf = events.pop() ?? "";
        for (const ev of events) {
          const type = ev.match(/^event: (.+)$/m)?.[1];
          const data = JSON.parse(ev.match(/^data: (.+)$/m)?.[1] ?? "null") as unknown;
          if (type === "token") setOut((o) => o + (data as string));
          if (type === "meta") {
            const m = data as { provider: string; sources: string[] };
            setMeta(`Provider: ${m.provider}${m.sources.length ? ` · Nguồn: ${m.sources.join(", ")}` : ""}`);
          }
          if (type === "done") {
            const d = data as { latencyMs: number; model: string; handoff: boolean };
            setMeta((x) => `${x} · ${d.model} · ${(d.latencyMs / 1000).toFixed(1)}s${d.handoff ? " · ĐỀ NGHỊ CHUYỂN NHÂN VIÊN" : ""}`);
          }
          if (type === "error") throw new Error((data as { message: string }).message);
        }
      }
    } catch (e) {
      if (!ac.signal.aborted) toast.error((e as Error).message);
    } finally {
      abortRef.current = null;
    }
  };

  return (
    <Dialog
      open
      side="right"
      onOpenChange={(o) => !o && onClose()}
      title={p.id ? `Sửa Persona – ${p.name}` : "Tạo Persona"}
      className="max-w-2xl"
      footer={
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!p.name}>
          Lưu Persona
        </Button>
      }
    >
      <Tabs defaultValue="basic">
        <TabsList>
          <TabsTrigger value="basic">Cơ bản</TabsTrigger>
          <TabsTrigger value="rules">Quy tắc</TabsTrigger>
          <TabsTrigger value="kb">Knowledge & Model</TabsTrigger>
          <TabsTrigger value="test">Test</TabsTrigger>
        </TabsList>
        <TabsContent value="basic" className="space-y-3">
          {!p.id && (
            <Field label="Mẫu có sẵn">
              <Select value="__" onValueChange={(v) => v !== "__" && setP({ ...p, name: p.name || v, ...TEMPLATES[v] })} options={[{ value: "__", label: "Chọn mẫu..." }, ...Object.keys(TEMPLATES).map((k) => ({ value: k, label: k }))]} />
            </Field>
          )}
          <Field label="Tên">
            <Input value={p.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Mô tả">
            <Input value={p.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <Field label="System Prompt">
            <Textarea rows={7} value={p.systemPrompt} onChange={(e) => set("systemPrompt", e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phong cách giao tiếp">
              <Input value={p.style} onChange={(e) => set("style", e.target.value)} />
            </Field>
            <Field label="Cách xưng hô">
              <Input value={p.addressing} onChange={(e) => set("addressing", e.target.value)} />
            </Field>
            <Field label="Ngôn ngữ">
              <Select value={p.language} onValueChange={(v) => set("language", v)} options={[{ value: "vi", label: "Tiếng Việt" }, { value: "en", label: "English" }]} />
            </Field>
            <Field label="Độ dài phản hồi">
              <Select value={p.responseLength} onValueChange={(v) => set("responseLength", v as Persona["responseLength"])} options={[{ value: "short", label: "Ngắn" }, { value: "medium", label: "Vừa" }, { value: "long", label: "Dài" }]} />
            </Field>
            <Field label={`Temperature: ${p.temperature}`}>
              <input type="range" min={0} max={1.5} step={0.1} value={p.temperature} onChange={(e) => set("temperature", Number(e.target.value))} className="w-full" />
            </Field>
            <label className="flex items-center gap-2 self-end text-sm">
              <Switch checked={p.isDefault} onCheckedChange={(v) => set("isDefault", v)} /> Persona mặc định
            </label>
          </div>
        </TabsContent>
        <TabsContent value="rules" className="space-y-3">
          <Field label="Được phép">
            <ListInput value={p.allowedRules} onChange={(v) => set("allowedRules", v)} placeholder="VD: Tư vấn sản phẩm có trong bảng giá" />
          </Field>
          <Field label="Không được phép">
            <ListInput value={p.forbiddenRules} onChange={(v) => set("forbiddenRules", v)} placeholder="VD: Không hứa thời gian giao hàng cụ thể" />
          </Field>
          <Field label="Điều kiện chuyển cho quản trị viên">
            <ListInput value={p.handoffConditions} onChange={(v) => set("handoffConditions", v)} placeholder="VD: Khách khiếu nại" />
          </Field>
          <Field label="Từ khóa chuyển quản trị viên">
            <ListInput value={p.handoffKeywords} onChange={(v) => set("handoffKeywords", v)} placeholder="gặp người thật, quản lý..." />
          </Field>
        </TabsContent>
        <TabsContent value="kb" className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="AI Provider">
              <Select value={p.providerId ?? "__none"} onValueChange={(v) => set("providerId", v === "__none" ? null : v)} options={[{ value: "__none", label: "Mặc định" }, ...(providers.data?.items ?? []).map((x) => ({ value: x.id, label: x.name }))]} />
            </Field>
            <Field label="Model">
              <Input value={p.model} onChange={(e) => set("model", e.target.value)} placeholder="Mặc định của provider" />
            </Field>
          </div>
          <Field label="Danh mục kiến thức" hint="Để trống = dùng mọi tài liệu chung">
            <ListInput value={p.knowledgeCategories} onChange={(v) => set("knowledgeCategories", v)} />
          </Field>
          <Field label="Tài liệu cụ thể">
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
              {(docs.data?.items ?? []).map((d) => (
                <label key={d.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={p.knowledgeDocumentIds.includes(d.id)}
                    onChange={(e) => set("knowledgeDocumentIds", e.target.checked ? [...p.knowledgeDocumentIds, d.id] : p.knowledgeDocumentIds.filter((x) => x !== d.id))}
                  />
                  {d.title} <Badge variant="secondary">{d.category}</Badge>
                </label>
              ))}
              {!docs.data?.items.length && <p className="text-xs text-muted-foreground">Chưa có tài liệu</p>}
            </div>
          </Field>
        </TabsContent>
        <TabsContent value="test" className="space-y-3">
          <Field label="Tin nhắn thử">
            <Textarea rows={3} value={testText} onChange={(e) => setTestText(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button onClick={runTest} disabled={!!abortRef.current}>
              <Play /> Chạy thử (streaming)
            </Button>
            <Button variant="outline" onClick={() => abortRef.current?.abort()}>
              <Square /> Dừng
            </Button>
          </div>
          <div className="min-h-24 whitespace-pre-wrap rounded-md border bg-muted/30 p-3 text-sm">{out || <span className="text-muted-foreground">Kết quả sẽ hiển thị tại đây</span>}</div>
          {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
          <p className="text-xs text-muted-foreground">Test dùng cấu hình đang chỉnh (chưa cần lưu) và Knowledge Base thật, không dùng lịch sử chat.</p>
        </TabsContent>
      </Tabs>
    </Dialog>
  );
}

export default function PersonasPage() {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const list = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: Persona[] }>("/api/ai/personas") });
  const [edit, setEdit] = useState<Persona | null>(null);
  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="AI Persona"
        description="Nhân vật AI với prompt, phong cách, quy tắc và kiến thức riêng. Gán Persona cho từng nhóm/cá nhân trong cấu hình BOT."
        actions={
          isAdmin && (
            <Button onClick={() => setEdit({ ...blank })}>
              <Plus /> Tạo Persona
            </Button>
          )
        }
      />
      {list.isLoading && <Spinner />}
      {list.data && !list.data.items.length && <EmptyState icon={UserCog} title="Chưa có Persona" description="Hệ thống dùng Persona CSKH tích hợp sẵn cho tới khi bạn tạo Persona riêng." />}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.data?.items.map((p) => (
          <Card key={p.id}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center gap-2">
                <p className="font-semibold">{p.name}</p>
                {p.isDefault && <Badge>Mặc định</Badge>}
                <div className="ml-auto flex">
                  <Button size="iconSm" variant="ghost" onClick={() => setEdit(p)} aria-label="Sửa">
                    <Pencil />
                  </Button>
                  {isAdmin && (
                    <Button size="iconSm" variant="ghost" onClick={() => confirm(`Xóa Persona ${p.name}?`) && api.del(`/api/ai/personas/${p.id}`).then(() => qc.invalidateQueries({ queryKey: ["personas"] }))} aria-label="Xóa">
                      <Trash2 className="text-destructive" />
                    </Button>
                  )}
                </div>
              </div>
              <p className="text-sm text-muted-foreground">{p.description || p.systemPrompt.slice(0, 120)}</p>
              <div className="flex flex-wrap gap-1">
                <Badge variant="secondary">{p.style}</Badge>
                <Badge variant="secondary">{p.responseLength}</Badge>
                <Badge variant="secondary">t={p.temperature}</Badge>
                {p.model && <Badge variant="outline">{p.model}</Badge>}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      {edit && <PersonaEditor initial={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
