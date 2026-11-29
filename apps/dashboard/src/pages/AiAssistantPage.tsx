import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bot, Cpu, ListOrdered } from "lucide-react";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, PageHeader, Spinner, StatCard, Table, TBody, TD, TH, THead, TR } from "@/components/ui";
import { api } from "@/services/api";
import { timeAgo } from "@/lib/utils";

interface Status {
  providers: { id: string; name: string; type: string; model: string; isLocal: boolean; circuit: string }[];
  queue: { running: number; concurrency: number; debouncing: number };
  usage24h: { providerId: string; success: boolean; count: number; avgLatencyMs: number; tokens: number }[];
}
interface Usage {
  id: string;
  providerType: string;
  model: string;
  purpose: string;
  conversationId?: string;
  latencyMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  success: boolean;
  error?: string;
  at: string;
}
interface JobRow {
  id: string;
  type: string;
  status: string;
  attempts: number;
  error?: string;
  conversationId: string;
  createdAt: string;
}

/** Trạng thái AI Engine: provider, hàng đợi, lượt gọi thực tế */
export default function AiAssistantPage() {
  const st = useQuery({ queryKey: ["ai-status"], queryFn: () => api.get<Status>("/api/ai/status"), refetchInterval: 15_000 });
  const usage = useQuery({ queryKey: ["ai-usage"], queryFn: () => api.get<{ items: Usage[] }>("/api/ai/usage?limit=50"), refetchInterval: 30_000 });
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api.get<{ items: JobRow[] }>("/api/system/jobs"), refetchInterval: 15_000 });
  if (!st.data) return <div className="p-6"><Spinner /></div>;
  const ok = st.data.usage24h.filter((u) => u.success).reduce((a, u) => a + u.count, 0);
  const fail = st.data.usage24h.filter((u) => !u.success).reduce((a, u) => a + u.count, 0);
  const tokens = st.data.usage24h.reduce((a, u) => a + u.tokens, 0);
  return (
    <div className="space-y-4 p-4 lg:p-6">
      <PageHeader title="AI Assistant" description="AI Engine độc lập với Zalo Gateway: chuỗi provider, hàng đợi xử lý (concurrency 1), gom tin nhắn, lịch sử gọi AI." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Lượt gọi thành công (24h)" value={ok} tone="success" icon={Bot} />
        <StatCard label="Lượt lỗi (24h)" value={fail} tone={fail ? "destructive" : undefined} />
        <StatCard label="Token (24h)" value={tokens.toLocaleString("vi-VN")} hint="Nếu provider trả về" />
        <StatCard label="Job đang chạy" value={`${st.data.queue.running}/${st.data.queue.concurrency}`} icon={Cpu} />
        <StatCard label="Đang gom tin" value={st.data.queue.debouncing} icon={ListOrdered} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Chuỗi provider (theo thứ tự fallback)</CardTitle>
          <CardDescription>Cấu hình tại “Cài đặt AI”.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {!st.data.providers.length && <p className="text-sm text-muted-foreground">Chưa có provider đang bật</p>}
          {st.data.providers.map((p, i) => (
            <div key={p.id} className="rounded-md border px-3 py-2 text-sm">
              <span className="mr-1 text-muted-foreground">{i + 1}.</span> {p.name} <Badge variant="secondary">{p.model || "?"}</Badge> {p.isLocal && <Badge variant="success">local</Badge>}{" "}
              {p.circuit !== "closed" && <Badge variant="warning">{p.circuit}</Badge>}
            </div>
          ))}
        </CardContent>
      </Card>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Lượt gọi AI gần nhất</CardTitle>
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Lúc</TH>
                <TH>Mục đích</TH>
                <TH>Model</TH>
                <TH>Độ trễ</TH>
                <TH>Token</TH>
                <TH>KQ</TH>
              </TR>
            </THead>
            <TBody>
              {usage.data?.items.map((u) => (
                <TR key={u.id}>
                  <TD className="text-xs">{timeAgo(u.at)}</TD>
                  <TD className="text-xs">{u.purpose}</TD>
                  <TD className="text-xs">{u.model}</TD>
                  <TD className="text-xs">{u.latencyMs ? `${(u.latencyMs / 1000).toFixed(1)}s` : "—"}</TD>
                  <TD className="text-xs">{u.promptTokens || u.completionTokens ? `${u.promptTokens ?? 0}/${u.completionTokens ?? 0}` : "—"}</TD>
                  <TD>
                    <Badge variant={u.success ? "success" : "destructive"} title={u.error}>
                      {u.success ? "OK" : "Lỗi"}
                    </Badge>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {!usage.data?.items.length && <p className="p-4 text-sm text-muted-foreground">Chưa có lượt gọi</p>}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Hàng đợi job</CardTitle>
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Lúc</TH>
                <TH>Loại</TH>
                <TH>Trạng thái</TH>
                <TH>Lần thử</TH>
                <TH>Lỗi</TH>
              </TR>
            </THead>
            <TBody>
              {jobs.data?.items.map((j) => (
                <TR key={j.id}>
                  <TD className="text-xs">
                    <Link to={`/messages/${j.conversationId}`} className="hover:underline">
                      {timeAgo(j.createdAt)}
                    </Link>
                  </TD>
                  <TD className="text-xs">{j.type}</TD>
                  <TD>
                    <Badge variant={j.status === "done" ? "success" : j.status === "failed" ? "destructive" : j.status === "running" ? "default" : "secondary"}>{j.status}</Badge>
                  </TD>
                  <TD className="text-xs">{j.attempts}</TD>
                  <TD className="max-w-48 truncate text-xs text-muted-foreground">{j.error}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {!jobs.data?.items.length && <p className="p-4 text-sm text-muted-foreground">Chưa có job</p>}
        </Card>
      </div>
    </div>
  );
}
