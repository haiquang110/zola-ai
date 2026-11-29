import { useQuery } from "@tanstack/react-query";
import { Activity, AlertTriangle, Bot, ClipboardCheck, Cpu, Database, MemoryStick, MessageSquare, Smartphone, Timer } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Card, CardContent, CardHeader, CardTitle, PageHeader, Spinner, StatCard } from "@/components/ui";
import { api } from "@/services/api";
import { formatBytes, formatDuration, timeAgo } from "@/lib/utils";

interface Overview {
  accounts: { total: number; online: number };
  conversations: number;
  messagesToday: number;
  aiMessagesToday: number;
  pendingApprovals: number;
  queuedJobs: number;
  ai24h: { calls: number; successRate: number | null; avgLatencyMs: number | null };
  activeModel: { provider: string; model: string; isLocal: boolean } | null;
  mongo: string;
  providers: { id: string; name: string; ok: boolean; message: string; latencyMs: number; circuit: string; checkedAt: string }[];
  metrics: { cpuPercent: number; memTotal: number; memFree: number; processRss: number; uptimeSec: number; cpuModel: string };
  recentErrors: { id: string; source: string; message: string; at: string }[];
}
export interface ChartRow {
  label: string;
  incoming: number;
  outgoing: number;
  aiOk: number;
  aiFail: number;
  latency: number | null;
}

const axis = { stroke: "var(--muted-foreground)", fontSize: 11 };
const tooltipStyle = { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 };

export function MessageChart({ data }: { data: ChartRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ left: -20, right: 8, top: 8 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" {...axis} tickLine={false} />
        <YAxis {...axis} allowDecimals={false} tickLine={false} />
        <Tooltip contentStyle={tooltipStyle} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area type="monotone" dataKey="incoming" name="Tin đến" stroke="var(--primary)" fill="var(--primary)" fillOpacity={0.2} />
        <Area type="monotone" dataKey="outgoing" name="Tin đi" stroke="var(--success)" fill="var(--success)" fillOpacity={0.15} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
export function AiChart({ data }: { data: ChartRow[] }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ left: -20, right: 8, top: 8 }}>
        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" {...axis} tickLine={false} />
        <YAxis {...axis} allowDecimals={false} tickLine={false} />
        <Tooltip contentStyle={tooltipStyle} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="aiOk" name="AI thành công" stackId="a" fill="var(--success)" radius={[0, 0, 0, 0]} />
        <Bar dataKey="aiFail" name="AI lỗi" stackId="a" fill="var(--destructive)" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function OverviewPage() {
  // làm mới chậm (30s) cho chỉ số hệ thống; dữ liệu chat cập nhật qua WebSocket
  const ov = useQuery({ queryKey: ["overview"], queryFn: () => api.get<Overview>("/api/system/overview"), refetchInterval: 30_000 });
  const charts = useQuery({ queryKey: ["charts", 1], queryFn: () => api.get<{ items: ChartRow[] }>("/api/system/charts?days=1"), refetchInterval: 60_000 });
  const d = ov.data;
  if (!d) return <div className="p-6">{ov.isError ? <p className="text-destructive">{(ov.error as Error).message}</p> : <Spinner />}</div>;
  const memUsed = d.metrics.memTotal - d.metrics.memFree;

  return (
    <div className="space-y-4 p-4 lg:p-6">
      <PageHeader title="Tổng quan" description="Số liệu lấy trực tiếp từ hệ thống" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <StatCard label="Tài khoản Zalo online" value={`${d.accounts.online}/${d.accounts.total}`} icon={Smartphone} tone={d.accounts.online ? "success" : undefined} />
        <StatCard label="Cuộc trò chuyện" value={d.conversations} icon={MessageSquare} />
        <StatCard label="Tin nhắn hôm nay" value={d.messagesToday} icon={Activity} />
        <StatCard label="Tin AI đã gửi hôm nay" value={d.aiMessagesToday} icon={Bot} />
        <StatCard label="Chờ duyệt" value={d.pendingApprovals} icon={ClipboardCheck} tone={d.pendingApprovals ? "warning" : undefined} />
        <StatCard
          label="Tỷ lệ AI thành công (24h)"
          value={d.ai24h.successRate === null ? "—" : `${d.ai24h.successRate}%`}
          hint={`${d.ai24h.calls} lượt gọi`}
          tone={d.ai24h.successRate !== null && d.ai24h.successRate < 80 ? "destructive" : undefined}
        />
        <StatCard label="Thời gian phản hồi TB" value={d.ai24h.avgLatencyMs === null ? "—" : `${(d.ai24h.avgLatencyMs / 1000).toFixed(1)}s`} icon={Timer} />
        <StatCard label="Model đang dùng" value={<span className="text-base">{d.activeModel?.model || "Chưa cấu hình"}</span>} hint={d.activeModel?.provider} icon={Bot} />
        <StatCard label="MongoDB" value={<span className="text-base">{d.mongo === "connected" ? "Kết nối" : d.mongo}</span>} icon={Database} tone={d.mongo === "connected" ? "success" : "destructive"} />
        <StatCard label="CPU" value={`${d.metrics.cpuPercent}%`} hint={d.metrics.cpuModel} icon={Cpu} />
        <StatCard label="RAM hệ thống" value={`${Math.round((memUsed / d.metrics.memTotal) * 100)}%`} hint={`${formatBytes(memUsed)} / ${formatBytes(d.metrics.memTotal)} · app ${formatBytes(d.metrics.processRss)}`} icon={MemoryStick} />
        <StatCard label="Uptime" value={<span className="text-base">{formatDuration(d.metrics.uptimeSec)}</span>} hint={`${d.queuedJobs} job AI đang chờ`} icon={Timer} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Tin nhắn 24 giờ qua</CardTitle>
          </CardHeader>
          <CardContent>{charts.data?.items.length ? <MessageChart data={charts.data.items} /> : <p className="py-16 text-center text-sm text-muted-foreground">Chưa có dữ liệu</p>}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Hoạt động AI 24 giờ qua</CardTitle>
          </CardHeader>
          <CardContent>{charts.data?.items.some((r) => r.aiOk || r.aiFail) ? <AiChart data={charts.data.items} /> : <p className="py-16 text-center text-sm text-muted-foreground">Chưa có lượt gọi AI</p>}</CardContent>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Trạng thái AI provider</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {!d.providers.length && <p className="text-sm text-muted-foreground">Chưa kiểm tra / chưa cấu hình provider</p>}
            {d.providers.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 rounded-md border p-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{p.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{p.message}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {p.circuit !== "closed" && <Badge variant="warning">circuit {p.circuit}</Badge>}
                  <Badge variant={p.ok ? "success" : "destructive"}>{p.ok ? `OK · ${p.latencyMs}ms` : "Lỗi"}</Badge>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="size-4 text-warning" /> Lỗi gần nhất
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {!d.recentErrors.length && <p className="text-sm text-muted-foreground">Không có lỗi</p>}
            {d.recentErrors.map((e) => (
              <div key={e.id} className="flex gap-2 text-xs">
                <span className="shrink-0 text-muted-foreground">{timeAgo(e.at)}</span>
                <Badge variant="secondary">{e.source}</Badge>
                <span className="truncate">{e.message}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
