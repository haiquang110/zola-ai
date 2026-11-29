import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, ClipboardCheck, X } from "lucide-react";
import type { ApprovalDTO } from "@qza/shared";
import { Badge, Button, Card, CardContent, EmptyState, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { api, qs } from "@/services/api";
import { timeAgo } from "@/lib/utils";

function ApprovalCard({ a }: { a: ApprovalDTO }) {
  const qc = useQueryClient();
  const [text, setText] = useState(a.draft);
  const done = () => void qc.invalidateQueries({ queryKey: ["approvals"] });
  const approve = useMutation({
    mutationFn: () => api.post(`/api/approvals/${a.id}/approve`, text !== a.draft ? { text } : {}),
    onSuccess: () => (toast.success("Đã gửi"), done()),
    onError: (e) => toast.error((e as Error).message),
  });
  const reject = useMutation({ mutationFn: () => api.post(`/api/approvals/${a.id}/reject`), onSuccess: done });
  const pending = a.status === "pending";
  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/messages/${a.conversationId}`} className="font-medium hover:underline">
            {a.conversationName ?? a.conversationId}
          </Link>
          <Badge variant={a.kind === "approval" ? "warning" : "default"}>{a.kind === "approval" ? "Chờ duyệt" : "Gợi ý"}</Badge>
          <Badge variant="secondary">{a.status}</Badge>
          <span className="ml-auto text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
        </div>
        {a.reason && <p className="rounded bg-warning/10 px-2 py-1 text-xs text-warning">Lý do: {a.reason}</p>}
        {a.sourceText && (
          <div className="rounded-md bg-muted p-2 text-sm">
            <p className="text-[11px] text-muted-foreground">Khách hỏi:</p>
            <p className="whitespace-pre-wrap">{a.sourceText}</p>
          </div>
        )}
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} disabled={!pending} />
        {!!a.sources?.length && <p className="text-xs text-muted-foreground">Nguồn kiến thức: {a.sources.join(", ")}</p>}
        {pending && (
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => reject.mutate()} loading={reject.isPending}>
              <X /> Từ chối
            </Button>
            <Button size="sm" onClick={() => approve.mutate()} loading={approve.isPending}>
              <Check /> Duyệt & gửi
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ApprovalsPage() {
  const [status, setStatus] = useState("pending");
  const [kind, setKind] = useState("approval");
  const list = useQuery({
    queryKey: ["approvals", status, kind],
    queryFn: () => api.get<{ items: ApprovalDTO[] }>(`/api/approvals${qs({ status, kind: kind === "all" ? undefined : kind })}`),
  });
  return (
    <div className="p-4 lg:p-6">
      <PageHeader
        title="Phản hồi chờ duyệt"
        description="Phản hồi AI ở chế độ APPROVAL, nội dung nhạy cảm, hoặc vượt giới hạn tần suất. Chỉ gửi khi quản trị viên đồng ý."
        actions={
          <>
            <Select
              value={kind}
              onValueChange={setKind}
              className="w-36"
              options={[
                { value: "approval", label: "Chờ duyệt" },
                { value: "suggestion", label: "Gợi ý" },
                { value: "all", label: "Tất cả" },
              ]}
            />
            <Select
              value={status}
              onValueChange={setStatus}
              className="w-36"
              options={["pending", "sent", "rejected", "expired", "failed", "all"].map((s) => ({ value: s, label: s }))}
            />
          </>
        }
      />
      {list.isLoading && <Spinner />}
      {list.data && !list.data.items.length && <EmptyState icon={ClipboardCheck} title="Không có phản hồi nào" />}
      <div className="grid gap-3 xl:grid-cols-2">
        {list.data?.items.map((a) => <ApprovalCard key={a.id} a={a} />)}
      </div>
    </div>
  );
}
