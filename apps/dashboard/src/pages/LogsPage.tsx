import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, PageHeader, Table, TBody, TD, TH, THead, TR, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { api, qs } from "@/services/api";
import { useIsAdmin } from "@/stores";

interface Audit {
  id: string;
  actorName: string;
  action: string;
  target?: string;
  meta?: Record<string, unknown>;
  ip?: string;
  at: string;
}
interface Err {
  id: string;
  source: string;
  message: string;
  at: string;
}

function Pager({ page, setPage, total, size = 50 }: { page: number; setPage(p: number): void; total: number; size?: number }) {
  return (
    <div className="flex items-center justify-end gap-2 p-3 text-xs">
      <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
        Trước
      </Button>
      Trang {page}/{Math.max(1, Math.ceil(total / size))}
      <Button size="sm" variant="outline" disabled={page * size >= total} onClick={() => setPage(page + 1)}>
        Sau
      </Button>
    </div>
  );
}

export default function LogsPage() {
  const isAdmin = useIsAdmin();
  const [ap, setAp] = useState(1);
  const [ep, setEp] = useState(1);
  const audit = useQuery({ queryKey: ["audit", ap], queryFn: () => api.get<{ items: Audit[]; total: number }>(`/api/system/audit-logs${qs({ page: ap })}`), enabled: isAdmin });
  const errors = useQuery({ queryKey: ["errors", ep], queryFn: () => api.get<{ items: Err[]; total: number }>(`/api/system/error-logs${qs({ page: ep })}`) });
  return (
    <div className="p-4 lg:p-6">
      <PageHeader title="Nhật ký hoạt động" description="Audit log thao tác quan trọng (giữ 180 ngày) và log lỗi (giữ 30 ngày). Không ghi cookie, mật khẩu, API key. Log file xoay vòng hằng ngày trong thư mục logs/." />
      <Tabs defaultValue={isAdmin ? "audit" : "errors"}>
        <TabsList>
          {isAdmin && <TabsTrigger value="audit">Audit log</TabsTrigger>}
          <TabsTrigger value="errors">Lỗi hệ thống</TabsTrigger>
        </TabsList>
        {isAdmin && (
          <TabsContent value="audit">
            <Card>
              <Table>
                <THead>
                  <TR>
                    <TH>Thời gian</TH>
                    <TH>Người thực hiện</TH>
                    <TH>Hành động</TH>
                    <TH>Đối tượng</TH>
                    <TH>Chi tiết</TH>
                    <TH>IP</TH>
                  </TR>
                </THead>
                <TBody>
                  {audit.data?.items.map((a) => (
                    <TR key={a.id}>
                      <TD className="whitespace-nowrap text-xs">{new Date(a.at).toLocaleString("vi-VN")}</TD>
                      <TD className="text-xs">{a.actorName}</TD>
                      <TD>
                        <Badge variant={a.action.includes("failed") || a.action.includes("emergency") ? "destructive" : "secondary"}>{a.action}</Badge>
                      </TD>
                      <TD className="max-w-40 truncate font-mono text-xs">{a.target}</TD>
                      <TD className="max-w-72 truncate text-xs text-muted-foreground">{a.meta ? JSON.stringify(a.meta) : ""}</TD>
                      <TD className="text-xs">{a.ip}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Pager page={ap} setPage={setAp} total={audit.data?.total ?? 0} />
            </Card>
          </TabsContent>
        )}
        <TabsContent value="errors">
          <Card>
            <Table>
              <THead>
                <TR>
                  <TH>Thời gian</TH>
                  <TH>Nguồn</TH>
                  <TH>Thông báo</TH>
                </TR>
              </THead>
              <TBody>
                {errors.data?.items.map((e) => (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap text-xs">{new Date(e.at).toLocaleString("vi-VN")}</TD>
                    <TD>
                      <Badge variant="destructive">{e.source}</Badge>
                    </TD>
                    <TD className="text-xs">{e.message}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            {!errors.data?.items.length && <p className="p-4 text-sm text-muted-foreground">Không có lỗi</p>}
            <Pager page={ep} setPage={setEp} total={errors.data?.total ?? 0} />
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
