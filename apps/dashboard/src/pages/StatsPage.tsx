import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle, PageHeader, Select, Spinner, StatCard } from "@/components/ui";
import { api } from "@/services/api";
import { AiChart, MessageChart, type ChartRow } from "./OverviewPage";

export default function StatsPage() {
  const [days, setDays] = useState("7");
  const charts = useQuery({ queryKey: ["charts", days], queryFn: () => api.get<{ items: ChartRow[] }>(`/api/system/charts?days=${days}`) });
  const rows = charts.data?.items ?? [];
  const sum = (k: keyof ChartRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const lat = rows.filter((r) => r.latency);
  return (
    <div className="space-y-4 p-4 lg:p-6">
      <PageHeader
        title="Thống kê"
        actions={
          <Select
            value={days}
            onValueChange={setDays}
            className="w-36"
            options={[
              { value: "1", label: "24 giờ" },
              { value: "7", label: "7 ngày" },
              { value: "30", label: "30 ngày" },
            ]}
          />
        }
      />
      {charts.isLoading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Tin đến" value={sum("incoming")} />
            <StatCard label="Tin đi" value={sum("outgoing")} />
            <StatCard label="Lượt AI thành công" value={sum("aiOk")} tone="success" />
            <StatCard label="Lượt AI lỗi" value={sum("aiFail")} tone={sum("aiFail") ? "destructive" : undefined} />
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Tin nhắn</CardTitle>
              </CardHeader>
              <CardContent>{rows.length ? <MessageChart data={rows} /> : <p className="py-16 text-center text-sm text-muted-foreground">Chưa có dữ liệu</p>}</CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Hoạt động AI</CardTitle>
              </CardHeader>
              <CardContent>{rows.some((r) => r.aiOk || r.aiFail) ? <AiChart data={rows} /> : <p className="py-16 text-center text-sm text-muted-foreground">Chưa có dữ liệu</p>}</CardContent>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Độ trễ AI trung bình (ms)</CardTitle>
              </CardHeader>
              <CardContent>
                {lat.length ? (
                  <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={lat} margin={{ left: -10, right: 8, top: 8 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="label" stroke="var(--muted-foreground)" fontSize={11} />
                      <YAxis stroke="var(--muted-foreground)" fontSize={11} />
                      <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} />
                      <Line type="monotone" dataKey="latency" name="Độ trễ" stroke="var(--warning)" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">Chưa có dữ liệu</p>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
