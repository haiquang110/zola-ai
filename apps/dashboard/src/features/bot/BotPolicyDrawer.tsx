import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { BOT_MEMBER_ACCESS, BOT_RESPONSE_MODES, type BotResponseMode, type BotScheduleSlot, type BotThreadType } from "@qza/shared";
import { Button, Dialog, Field, Input, ListInput, Select, Spinner, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@/components/ui";
import { api } from "@/services/api";
import { BOT_MODE_LABEL, DAYS } from "@/lib/labels";
import { cn, isActiveUntil, isIndefinite } from "@/lib/utils";
import { useIsAdmin } from "@/stores";
import { usePatchPolicy, usePolicy, useTakeover, type PolicyPatch, type PolicyView } from "./botApi";

interface Props {
  open: boolean;
  onOpenChange(o: boolean): void;
  accountId: string;
  threadType: BotThreadType;
  threadId: string;
  name: string;
}

const MEMBER_ACCESS_LABEL: Record<string, string> = { all: "Tất cả thành viên", admins: "Chỉ quản trị viên nhóm", whitelist: "Chỉ thành viên trong whitelist" };

export function BotPolicyDrawer({ open, onOpenChange, accountId, threadType, threadId, name }: Props) {
  const isAdmin = useIsAdmin();
  const policy = usePolicy(open ? accountId : undefined, threadType, threadId);
  const patch = usePatchPolicy();
  const takeover = useTakeover();
  const [form, setForm] = useState<PolicyView | null>(null);
  const personas = useQuery({ queryKey: ["personas"], queryFn: () => api.get<{ items: { id: string; name: string }[] }>("/api/ai/personas"), enabled: open });
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.get<{ items: { id: string; name: string; defaultModel: string }[] }>("/api/ai/providers"), enabled: open });
  const docs = useQuery({ queryKey: ["knowledge"], queryFn: () => api.get<{ items: { id: string; title: string }[] }>("/api/knowledge"), enabled: open });
  const models = useQuery({
    queryKey: ["models", form?.providerId],
    queryFn: () => api.get<{ items: string[] }>(`/api/ai/providers/${form?.providerId}/models`),
    enabled: open && !!form?.providerId,
  });

  useEffect(() => {
    if (policy.data) setForm(policy.data);
  }, [policy.data]);

  const set = <K extends keyof PolicyView>(k: K, v: PolicyView[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const save = async () => {
    if (!form) return;
    const p: PolicyPatch = {
      enabled: form.enabled,
      responseMode: form.responseMode,
      memberAccess: form.memberAccess,
      allowedUserIds: form.allowedUserIds,
      blockedUserIds: form.blockedUserIds,
      allowedKeywords: form.allowedKeywords,
      blockedKeywords: form.blockedKeywords,
      personaId: form.personaId,
      providerId: form.providerId,
      modelId: form.modelId,
      customSystemPrompt: form.customSystemPrompt,
      memoryEnabled: form.memoryEnabled,
      knowledgeBaseIds: form.knowledgeBaseIds,
      mentionRequired: form.mentionRequired,
      debounceMs: form.debounceMs,
      cooldownMs: form.cooldownMs,
      maxRepliesPerMinute: form.maxRepliesPerMinute,
      maxRepliesPerHour: form.maxRepliesPerHour,
      scheduleEnabled: form.scheduleEnabled,
      schedule: form.schedule,
      timezone: form.timezone,
    };
    await patch.mutateAsync({ accountId, threadType, threadId, patch: p });
    onOpenChange(false);
  };
  const numOrNull = (v: string) => (v === "" ? null : Math.max(0, Number(v)));
  const takeoverActive = isActiveUntil(form?.humanTakeoverUntil);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      side="right"
      title={`Cấu hình BOT – ${name}`}
      description={`${threadType === "GROUP" ? "Nhóm" : "Cá nhân"} · ID ${threadId}`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
          <Button onClick={save} loading={patch.isPending} disabled={!isAdmin || !form}>
            Lưu cấu hình
          </Button>
        </>
      }
    >
      {!form ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {!form.configured && <p className="rounded-md bg-warning/10 p-2 text-xs text-warning">Chưa có cấu hình – BOT mặc định KHÔNG phản hồi. Lưu để tạo cấu hình.</p>}
          {!isAdmin && <p className="rounded-md bg-muted p-2 text-xs">Chỉ quản trị viên được thay đổi cấu hình BOT.</p>}
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <p className="font-medium">BOT {form.enabled ? "ĐANG BẬT" : "ĐANG TẮT"}</p>
              <p className="text-xs text-muted-foreground">Bật/tắt riêng cho cuộc trò chuyện này</p>
            </div>
            <Switch checked={form.enabled} onCheckedChange={(v) => set("enabled", v)} disabled={!isAdmin} />
          </div>

          <div className="rounded-lg border p-3">
            <p className="mb-2 text-sm font-medium">Human takeover</p>
            {takeoverActive ? (
              <p className="mb-2 text-xs text-warning">
                Đang tạm dừng BOT {isIndefinite(form.humanTakeoverUntil) ? "đến khi bật lại thủ công" : `đến ${new Date(form.humanTakeoverUntil!).toLocaleString("vi-VN")}`}
              </p>
            ) : (
              <p className="mb-2 text-xs text-muted-foreground">BOT không bị tạm dừng</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {[0.5, 1, 5, 15, 30, 60].map((m) => (
                <Button key={m} size="sm" variant="outline" onClick={() => takeover.mutate({ accountId, threadType, threadId, minutes: m }, { onSuccess: (p) => setForm({ ...p, configured: true }) })}>
                  {m < 1 ? `${m * 60} giây` : `${m} phút`}
                </Button>
              ))}
              <Button size="sm" variant="outline" onClick={() => takeover.mutate({ accountId, threadType, threadId, minutes: null }, { onSuccess: (p) => setForm({ ...p, configured: true }) })}>
                Đến khi bật lại
              </Button>
              {takeoverActive && (
                <Button size="sm" variant="success" onClick={() => takeover.mutate({ accountId, threadType, threadId, minutes: "resume" }, { onSuccess: (p) => setForm({ ...p, configured: true }) })}>
                  Bật lại BOT
                </Button>
              )}
            </div>
          </div>

          <Tabs defaultValue="mode">
            <TabsList>
              <TabsTrigger value="mode">Chế độ</TabsTrigger>
              <TabsTrigger value="access">Quyền</TabsTrigger>
              <TabsTrigger value="ai">AI</TabsTrigger>
              <TabsTrigger value="limits">Giới hạn</TabsTrigger>
              <TabsTrigger value="schedule">Lịch</TabsTrigger>
            </TabsList>

            <TabsContent value="mode" className="space-y-3">
              <Field label="Chế độ phản hồi">
                <Select
                  value={form.responseMode}
                  onValueChange={(v) => set("responseMode", v as BotResponseMode)}
                  options={BOT_RESPONSE_MODES.filter((m) => threadType === "GROUP" || m !== "MENTION").map((m) => ({ value: m, label: BOT_MODE_LABEL[m] }))}
                />
              </Field>
              {threadType === "GROUP" && (
                <label className="flex items-center justify-between gap-2 text-sm">
                  Bắt buộc nhắc tên (@) BOT mới trả lời
                  <Switch checked={form.mentionRequired} onCheckedChange={(v) => set("mentionRequired", v)} />
                </label>
              )}
              <Field label="Từ khóa cho phép (chế độ KEYWORD)" hint="Không phân biệt dấu/hoa thường">
                <ListInput value={form.allowedKeywords} onChange={(v) => set("allowedKeywords", v)} placeholder="giá, đặt hàng..." />
              </Field>
              <Field label="Từ khóa bị chặn" hint="Tin chứa từ khóa này sẽ không được BOT trả lời">
                <ListInput value={form.blockedKeywords} onChange={(v) => set("blockedKeywords", v)} />
              </Field>
            </TabsContent>

            <TabsContent value="access" className="space-y-3">
              {threadType === "GROUP" && (
                <Field label="Ai được gọi BOT" hint="Quyền quản trị viên nhóm lấy từ getGroupInfo khi đồng bộ">
                  <Select value={form.memberAccess} onValueChange={(v) => set("memberAccess", v as PolicyView["memberAccess"])} options={BOT_MEMBER_ACCESS.map((m) => ({ value: m, label: MEMBER_ACCESS_LABEL[m]! }))} />
                </Field>
              )}
              <Field label="Whitelist (User ID)" hint={threadType === "GROUP" ? "Dùng khi chọn 'Chỉ thành viên trong whitelist'" : "Áp dụng khi bật whitelist toàn cục"}>
                <ListInput value={form.allowedUserIds} onChange={(v) => set("allowedUserIds", v)} placeholder="Nhập User ID rồi Enter" />
              </Field>
              <Field label="Blacklist (User ID)" hint="Ưu tiên cao hơn whitelist">
                <ListInput value={form.blockedUserIds} onChange={(v) => set("blockedUserIds", v)} placeholder="Nhập User ID rồi Enter" />
              </Field>
              <p className="text-xs text-muted-foreground">Quyền xác định bằng User ID, không dùng tên hiển thị.</p>
            </TabsContent>

            <TabsContent value="ai" className="space-y-3">
              <Field label="Persona">
                <Select
                  value={form.personaId ?? "__none"}
                  onValueChange={(v) => set("personaId", v === "__none" ? null : v)}
                  options={[{ value: "__none", label: "Mặc định (theo tài khoản/hệ thống)" }, ...(personas.data?.items ?? []).map((p) => ({ value: p.id, label: p.name }))]}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="AI Provider">
                  <Select
                    value={form.providerId ?? "__none"}
                    onValueChange={(v) => set("providerId", v === "__none" ? null : v)}
                    options={[{ value: "__none", label: "Mặc định" }, ...(providers.data?.items ?? []).map((p) => ({ value: p.id, label: p.name }))]}
                  />
                </Field>
                <Field label="Model">
                  <Input value={form.modelId} onChange={(e) => set("modelId", e.target.value)} list="bot-models" placeholder="Mặc định của provider" />
                  <datalist id="bot-models">{(models.data?.items ?? []).map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
              </div>
              <Field label="System Prompt riêng" hint="Bổ sung vào prompt của Persona cho cuộc trò chuyện này">
                <Textarea rows={5} value={form.customSystemPrompt} onChange={(e) => set("customSystemPrompt", e.target.value)} />
              </Field>
              <label className="flex items-center justify-between gap-2 text-sm">
                Memory riêng (tóm tắt & ghi nhớ của cuộc trò chuyện này)
                <Switch checked={form.memoryEnabled} onCheckedChange={(v) => set("memoryEnabled", v)} />
              </label>
              <Field label="Giới hạn Knowledge Base" hint="Để trống = dùng theo Persona">
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                  {(docs.data?.items ?? []).map((d) => (
                    <label key={d.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={form.knowledgeBaseIds.includes(d.id)}
                        onChange={(e) => set("knowledgeBaseIds", e.target.checked ? [...form.knowledgeBaseIds, d.id] : form.knowledgeBaseIds.filter((x) => x !== d.id))}
                      />
                      {d.title}
                    </label>
                  ))}
                  {!docs.data?.items.length && <p className="text-xs text-muted-foreground">Chưa có tài liệu</p>}
                </div>
              </Field>
            </TabsContent>

            <TabsContent value="limits" className="grid grid-cols-2 gap-3">
              <Field label="Gom tin (ms)" hint="Trống = theo hệ thống">
                <Input type="number" value={form.debounceMs ?? ""} onChange={(e) => set("debounceMs", numOrNull(e.target.value))} />
              </Field>
              <Field label="Cooldown (ms)" hint="Khoảng tối thiểu giữa 2 lần BOT gửi">
                <Input type="number" value={form.cooldownMs ?? ""} onChange={(e) => set("cooldownMs", numOrNull(e.target.value))} />
              </Field>
              <Field label="Tối đa / phút">
                <Input type="number" value={form.maxRepliesPerMinute ?? ""} onChange={(e) => set("maxRepliesPerMinute", numOrNull(e.target.value))} />
              </Field>
              <Field label="Tối đa / giờ" hint="Trống = theo hệ thống">
                <Input type="number" value={form.maxRepliesPerHour ?? ""} onChange={(e) => set("maxRepliesPerHour", numOrNull(e.target.value))} />
              </Field>
            </TabsContent>

            <TabsContent value="schedule" className="space-y-3">
              <label className="flex items-center justify-between gap-2 text-sm">
                Chỉ hoạt động theo lịch
                <Switch checked={form.scheduleEnabled} onCheckedChange={(v) => set("scheduleEnabled", v)} />
              </label>
              <Field label="Múi giờ">
                <Input value={form.timezone} onChange={(e) => set("timezone", e.target.value)} />
              </Field>
              <ScheduleEditor value={form.schedule} onChange={(v) => set("schedule", v)} />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </Dialog>
  );
}

export function ScheduleEditor({ value, onChange }: { value: BotScheduleSlot[]; onChange(v: BotScheduleSlot[]): void }) {
  const upd = (i: number, s: Partial<BotScheduleSlot>) => onChange(value.map((x, j) => (j === i ? { ...x, ...s } : x)));
  return (
    <div className="space-y-2">
      {value.map((s, i) => (
        <div key={i} className="space-y-2 rounded-md border p-2">
          <div className="flex flex-wrap gap-1">
            {DAYS.map((d, di) => (
              <button
                key={d}
                type="button"
                onClick={() => upd(i, { days: s.days.includes(di) ? s.days.filter((x) => x !== di) : [...s.days, di].sort() })}
                className={cn("rounded px-2 py-0.5 text-xs", s.days.includes(di) ? "bg-primary text-primary-foreground" : "bg-secondary")}
              >
                {d}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Input type="time" value={s.start} onChange={(e) => upd(i, { start: e.target.value })} className="w-32" />
            <span className="text-xs">đến</span>
            <Input type="time" value={s.end} onChange={(e) => upd(i, { end: e.target.value })} className="w-32" />
            <Button variant="ghost" size="iconSm" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Xóa khung giờ">
              <Trash2 />
            </Button>
          </div>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...value, { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:30" }])}>
        <Plus /> Thêm khung giờ
      </Button>
      <p className="text-xs text-muted-foreground">Không chọn ngày = mọi ngày. Hỗ trợ khung qua nửa đêm (vd 22:00 → 06:00).</p>
    </div>
  );
}
