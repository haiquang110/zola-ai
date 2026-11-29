import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Contact as ContactIcon, Trash2 } from "lucide-react";
import { Avatar, Badge, Button, Card, EmptyState, Input, ListInput, PageHeader, Select, Spinner, Switch, Table, TBody, TD, TH, THead, TR } from "@/components/ui";
import { api, qs } from "@/services/api";
import { timeAgo } from "@/lib/utils";
import { useIsAdmin } from "@/stores";
import { AccountBadge } from "@/components/AccountBadge";

interface ContactRow {
  id: string;
  accountId: string;
  zaloUid: string;
  displayName: string;
  avatar?: string;
  isFriend: boolean;
  isPrivate: boolean;
  tags: string[];
  customerStatus: string;
  lastInteractionAt?: string;
  stats?: { messagesIn: number; messagesOut: number };
  conversationId: string | null;
}
const STATUS = [
  { value: "new", label: "Mới" },
  { value: "lead", label: "Tiềm năng" },
  { value: "customer", label: "Khách hàng" },
  { value: "vip", label: "VIP" },
  { value: "inactive", label: "Không hoạt động" },
  { value: "blocked", label: "Chặn" },
];

export default function ContactsPage() {
  const qc = useQueryClient();
  const isAdmin = useIsAdmin();
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("__all");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["contacts", q, tag, page],
    queryFn: () => api.get<{ items: ContactRow[]; total: number }>(`/api/contacts${qs({ q, tag: tag === "__all" ? undefined : tag, page, limit: 30 })}`),
  });
  const tags = useQuery({ queryKey: ["contact-tags"], queryFn: () => api.get<{ items: string[] }>("/api/contacts/tags") });
  const patch = (id: string, body: Record<string, unknown>) =>
    api.patch(`/api/contacts/${id}`, body).then(() => qc.invalidateQueries({ queryKey: ["contacts"] }), (e: Error) => toast.error(e.message));

  return (
    <div className="p-4 lg:p-6">
      <PageHeader title="Liên hệ" description="Khách hàng / bạn bè Zalo. Cấu hình BOT từng người tại BOT Control → BOT cá nhân." />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} placeholder="Tìm theo tên" className="w-64" />
        <Select value={tag} onValueChange={(v) => (setTag(v), setPage(1))} className="w-48" options={[{ value: "__all", label: "Mọi tag" }, ...(tags.data?.items ?? []).map((t) => ({ value: t, label: t }))]} />
        <span className="self-center text-xs text-muted-foreground">{list.data?.total ?? 0} liên hệ</span>
      </div>
      <Card>
        {list.isLoading ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : !list.data?.items.length ? (
          <EmptyState icon={ContactIcon} title="Chưa có liên hệ" description="Liên hệ được tạo khi có tin nhắn hoặc khi đồng bộ danh bạ." />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Liên hệ</TH>
                <TH>Trạng thái</TH>
                <TH>Tag</TH>
                <TH>Tin đến / đi</TH>
                <TH>Riêng tư</TH>
                <TH>Tương tác</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {list.data.items.map((c) => (
                <TR key={c.id}>
                  <TD>
                    <div className="flex items-center gap-2">
                      <Avatar src={c.avatar} name={c.displayName} size={32} />
                      <div>
                        {c.conversationId ? (
                          <Link to={`/messages/${c.conversationId}`} className="font-medium hover:underline">
                            {c.displayName || c.zaloUid}
                          </Link>
                        ) : (
                          <span className="font-medium">{c.displayName || c.zaloUid}</span>
                        )}
                        <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <AccountBadge accountId={c.accountId} compact /> ID {c.zaloUid} · {c.isFriend ? "bạn bè" : "người lạ"}
                        </p>
                      </div>
                    </div>
                  </TD>
                  <TD>
                    <Select value={c.customerStatus} onValueChange={(v) => patch(c.id, { customerStatus: v })} options={STATUS} className="h-8 w-36 text-xs" />
                  </TD>
                  <TD className="min-w-48">
                    <ListInput value={c.tags} onChange={(tags) => patch(c.id, { tags })} placeholder="Thêm tag" />
                  </TD>
                  <TD className="text-xs">
                    {c.stats?.messagesIn ?? 0} / {c.stats?.messagesOut ?? 0}
                  </TD>
                  <TD>
                    <Switch checked={c.isPrivate} onCheckedChange={(v) => patch(c.id, { isPrivate: v })} aria-label="Riêng tư" />
                  </TD>
                  <TD className="text-xs text-muted-foreground">{timeAgo(c.lastInteractionAt)}</TD>
                  <TD>
                    {isAdmin && (
                      <Button
                        variant="ghost"
                        size="iconSm"
                        title="Xóa toàn bộ dữ liệu cá nhân"
                        onClick={async () => {
                          if (!confirm(`Xóa TOÀN BỘ dữ liệu (tin nhắn, memory, ghi chú) của ${c.displayName}? Không thể hoàn tác.`)) return;
                          await api.del(`/api/contacts/${c.id}/data`);
                          toast.success("Đã xóa dữ liệu");
                          void qc.invalidateQueries({ queryKey: ["contacts"] });
                        }}
                      >
                        <Trash2 className="text-destructive" />
                      </Button>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      {(list.data?.total ?? 0) > 30 && (
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Trước
          </Button>
          <Button size="sm" variant="outline" disabled={page * 30 >= (list.data?.total ?? 0)} onClick={() => setPage(page + 1)}>
            Sau
          </Button>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        <Badge variant="outline">Lưu ý</Badge> Liên hệ “riêng tư” không bao giờ được BOT trả lời.
      </p>
    </div>
  );
}
