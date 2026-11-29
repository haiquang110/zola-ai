import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BrainCircuit, Check, Pencil, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, Spinner, Table, TBody, TD, TH, THead, TR } from "@/components/ui";
import { api, qs } from "@/services/api";
import { timeAgo } from "@/lib/utils";

interface Mem {
  id: string;
  conversationId: string;
  conversationName: string;
  kind: string;
  content: string;
  source: string;
  expiresAt: string | null;
  updatedAt: string;
}
const KIND_LABEL: Record<string, string> = { short: "Ngắn hạn", long: "Dài hạn", preference: "Sở thích", profile: "Hồ sơ" };

export default function MemoryPage() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("__all");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const list = useQuery({ queryKey: ["memory", q, kind, page], queryFn: () => api.get<{ items: Mem[]; total: number }>(`/api/memory${qs({ q, kind: kind === "__all" ? undefined : kind, page, limit: 50 })}`) });
  const reload = () => void qc.invalidateQueries({ queryKey: ["memory"] });
  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="AI Memory"
        description="Ghi nhớ được cô lập theo từng tài khoản và cuộc trò chuyện – không bao giờ chia sẻ giữa các khách. Short-term memory tự hết hạn (TTL)."
      />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Tìm nội dung" className="w-64" />
        <Select value={kind} onValueChange={(v) => (setKind(v), setPage(1))} className="w-40" options={[{ value: "__all", label: "Mọi loại" }, ...Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))]} />
        <span className="self-center text-xs text-muted-foreground">{list.data?.total ?? 0} mục</span>
      </div>
      <Card>
        {list.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : !list.data?.items.length ? (
          <EmptyState icon={BrainCircuit} title="Chưa có ghi nhớ" description="AI tự trích xuất ghi nhớ khi tạo rolling summary; bạn cũng có thể thêm trong cột phải của cửa sổ chat." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Cuộc trò chuyện</TH>
                <TH>Loại</TH>
                <TH>Nội dung</TH>
                <TH>Nguồn</TH>
                <TH>Hết hạn</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((m) => (
                <TR key={m.id}>
                  <TD>
                    <Link to={`/messages/${m.conversationId}`} className="hover:underline">
                      {m.conversationName}
                    </Link>
                  </TD>
                  <TD>
                    <Badge variant="secondary">{KIND_LABEL[m.kind] ?? m.kind}</Badge>
                  </TD>
                  <TD className="min-w-64">
                    {editing?.id === m.id ? (
                      <div className="flex gap-1">
                        <Input value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} className="h-8" />
                        <Button
                          size="iconSm"
                          onClick={() =>
                            api.patch(`/api/memory/${m.id}`, { content: editing.text }).then(() => {
                              setEditing(null);
                              reload();
                            }, (e: Error) => toast.error(e.message))
                          }
                          aria-label="Lưu"
                        >
                          <Check />
                        </Button>
                      </div>
                    ) : (
                      m.content
                    )}
                  </TD>
                  <TD className="text-xs">{m.source === "ai" ? "AI" : "Quản trị viên"}</TD>
                  <TD className="text-xs text-muted-foreground">{m.expiresAt ? new Date(m.expiresAt).toLocaleString("vi-VN") : "—"}</TD>
                  <TD>
                    <div className="flex">
                      <Button size="iconSm" variant="ghost" onClick={() => setEditing({ id: m.id, text: m.content })} aria-label="Sửa">
                        <Pencil />
                      </Button>
                      <Button size="iconSm" variant="ghost" onClick={() => api.del(`/api/memory/${m.id}`).then(reload)} aria-label="Xóa">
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
      <div className="mt-3 flex justify-between text-xs text-muted-foreground">
        <span>Cập nhật {timeAgo(new Date())}</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Trước
          </Button>
          <Button size="sm" variant="outline" disabled={page * 50 >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>
            Sau
          </Button>
        </div>
      </div>
    </div>
  );
}
