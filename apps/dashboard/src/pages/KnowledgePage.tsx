import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileUp, Library, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Dialog, EmptyState, Field, Input, ListInput, PageHeader, Select, Spinner, Switch, Table, TBody, TD, TH, THead, TR, Textarea } from "@/components/ui";
import { api, qs } from "@/services/api";
import { timeAgo } from "@/lib/utils";

interface Doc {
  id: string;
  title: string;
  category: string;
  sourceType: string;
  personaIds: string[];
  tags: string[];
  enabled: boolean;
  chunkCount: number;
  charCount: number;
  updatedAt: string;
  content?: string;
}
const CATS = ["general", "faq", "san-pham", "bang-gia", "chinh-sach-ban-hang", "chinh-sach-bao-hanh"];

function DocDialog({ initial, onClose }: { initial: Doc | null; onClose(): void }) {
  const qc = useQueryClient();
  const personas = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/personas") });
  const full = useQuery({ queryKey: ["knowledge", initial?.id], queryFn: () => api.get<Doc>(`/api/knowledge/${initial!.id}`), enabled: !!initial });
  const [f, setF] = useState({ title: initial?.title ?? "", category: initial?.category ?? "general", sourceType: initial?.sourceType ?? "text", content: "", personaIds: initial?.personaIds ?? [], tags: initial?.tags ?? [], enabled: initial?.enabled ?? true });
  const loaded = useRef(false);
  if (full.data && !loaded.current) {
    loaded.current = true;
    setF((x) => ({ ...x, content: full.data.content ?? "" }));
  }
  const save = useMutation({
    mutationFn: () => (initial ? api.patch(`/api/knowledge/${initial.id}`, f) : api.post("/api/knowledge", f)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["knowledge"] });
      toast.success("Đã lưu & chia nhỏ tài liệu");
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog open side="right" onOpenChange={(o) => !o && onClose()} title={initial ? "Sửa tài liệu" : "Thêm tài liệu"} footer={<Button onClick={() => save.mutate()} loading={save.isPending}>Lưu</Button>}>
      <div className="space-y-3">
        <Field label="Tiêu đề">
          <Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Danh mục">
            <Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} list="kb-cats" />
            <datalist id="kb-cats">{CATS.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Định dạng nội dung">
            <Select
              value={f.sourceType}
              onValueChange={(v) => setF({ ...f, sourceType: v })}
              options={[
                { value: "text", label: "Văn bản" },
                { value: "markdown", label: "Markdown" },
                { value: "faq", label: 'FAQ JSON [{"q":"","a":""}]' },
                { value: "json", label: "JSON" },
              ]}
            />
          </Field>
        </div>
        <Field label="Nội dung">{full.isLoading ? <Spinner /> : <Textarea rows={14} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} />}</Field>
        <Field label="Chỉ dùng cho Persona" hint="Không chọn = dùng chung cho mọi Persona">
          <div className="flex flex-wrap gap-2">
            {(personas.data?.items ?? []).map((p) => (
              <label key={p.id} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={f.personaIds.includes(p.id)} onChange={(e) => setF({ ...f, personaIds: e.target.checked ? [...f.personaIds, p.id] : f.personaIds.filter((x) => x !== p.id) })} />
                {p.name}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Tag">
          <ListInput value={f.tags} onChange={(tags) => setF({ ...f, tags })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={f.enabled} onCheckedChange={(v) => setF({ ...f, enabled: v })} /> Đang sử dụng
        </label>
      </div>
    </Dialog>
  );
}

export default function KnowledgePage() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("__all");
  const [edit, setEdit] = useState<Doc | null | "new">(null);
  const [searchQ, setSearchQ] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadCat, setUploadCat] = useState("general");
  const docs = useQuery({ queryKey: ["knowledge", q, cat], queryFn: () => api.get<{ items: Doc[] }>(`/api/knowledge${qs({ q, category: cat === "__all" ? undefined : cat })}`) });
  const cats = useQuery({ queryKey: ["knowledge-cats"], queryFn: () => api.get<{ items: string[] }>("/api/knowledge/categories") });
  const search = useMutation({ mutationFn: () => api.get<{ items: { chunkId: string; title: string; category: string; text: string; score: number }[] }>(`/api/knowledge/search${qs({ q: searchQ })}`) });
  const upload = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("category", uploadCat);
    try {
      const r = await api.post<{ chunkCount: number; chars: number }>("/api/knowledge/upload", fd);
      toast.success(`Đã nhập ${file.name}: ${r.chars} ký tự, ${r.chunkCount} đoạn`);
      void qc.invalidateQueries({ queryKey: ["knowledge"] });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="space-y-4 p-4 lg:p-6">
      <PageHeader
        title="Knowledge Base"
        description="Kiến thức cho AI: sản phẩm, bảng giá, chính sách, FAQ. Tự động chia nhỏ và truy xuất bằng MongoDB text index (không dấu)."
        actions={
          <>
            <Input value={uploadCat} onChange={(e) => setUploadCat(e.target.value)} className="w-40" list="kb-cats2" title="Danh mục cho file upload" />
            <datalist id="kb-cats2">{CATS.map((c) => <option key={c} value={c} />)}</datalist>
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <FileUp /> Nhập file (TXT, MD, JSON, PDF)
            </Button>
            <input ref={fileRef} type="file" accept=".txt,.md,.markdown,.json,.pdf,.csv" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <Button onClick={() => setEdit("new")}>
              <Plus /> Thêm văn bản
            </Button>
          </>
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>Thử truy xuất kiến thức</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex gap-2">
            <Input value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Nhập câu hỏi của khách để xem AI sẽ dùng đoạn kiến thức nào" onKeyDown={(e) => e.key === "Enter" && searchQ && search.mutate()} />
            <Button onClick={() => search.mutate()} disabled={!searchQ} loading={search.isPending}>
              <Search /> Tìm
            </Button>
          </div>
          {search.data?.items.map((h) => (
            <div key={h.chunkId} className="rounded-md border p-2 text-sm">
              <p className="text-xs text-muted-foreground">
                {h.title} · {h.category} · điểm {h.score.toFixed(2)}
              </p>
              <p className="line-clamp-3">{h.text}</p>
            </div>
          ))}
          {search.data && !search.data.items.length && <p className="text-sm text-muted-foreground">Không có kết quả</p>}
        </CardContent>
      </Card>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lọc theo tiêu đề" className="w-64" />
        <Select value={cat} onValueChange={setCat} className="w-56" options={[{ value: "__all", label: "Mọi danh mục" }, ...(cats.data?.items ?? []).map((c) => ({ value: c, label: c }))]} />
      </div>
      <Card>
        {docs.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : !docs.data?.items.length ? (
          <EmptyState icon={Library} title="Chưa có tài liệu" />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Tiêu đề</TH>
                <TH>Danh mục</TH>
                <TH>Loại</TH>
                <TH>Kích thước</TH>
                <TH>Trạng thái</TH>
                <TH>Cập nhật</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {docs.data.items.map((d) => (
                <TR key={d.id}>
                  <TD className="font-medium">{d.title}</TD>
                  <TD>
                    <Badge variant="secondary">{d.category}</Badge>
                  </TD>
                  <TD className="text-xs">{d.sourceType}</TD>
                  <TD className="text-xs">
                    {d.charCount.toLocaleString("vi-VN")} ký tự · {d.chunkCount} đoạn
                  </TD>
                  <TD>
                    <Badge variant={d.enabled ? "success" : "secondary"}>{d.enabled ? "Dùng" : "Tắt"}</Badge>
                  </TD>
                  <TD className="text-xs text-muted-foreground">{timeAgo(d.updatedAt)}</TD>
                  <TD>
                    <div className="flex">
                      <Button size="iconSm" variant="ghost" onClick={() => setEdit(d)} aria-label="Sửa">
                        <Pencil />
                      </Button>
                      <Button size="iconSm" variant="ghost" onClick={() => confirm(`Xóa "${d.title}"?`) && api.del(`/api/knowledge/${d.id}`).then(() => qc.invalidateQueries({ queryKey: ["knowledge"] }))} aria-label="Xóa">
                        <Trash2 className="text-destructive" />
                      </Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {edit && <DocDialog initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
