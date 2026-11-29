import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Pencil, Plus, Trash2, Workflow } from "lucide-react";
import { AUTO_REACTION_LABEL, AUTO_REACTIONS, AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, BOT_RESPONSE_MODES, type AutomationActionType, type AutomationTrigger, type AutoReaction } from "@qza/shared";
import { Badge, Button, Card, CardContent, Dialog, EmptyState, Field, Input, ListInput, PageHeader, Select, Spinner, Switch, Textarea } from "@/components/ui";
import { api } from "@/services/api";
import { DAYS } from "@/lib/labels";
import { cn } from "@/lib/utils";

const TRIGGER_LABEL: Record<AutomationTrigger, string> = {
  message_received: "Nhận tin nhắn mới",
  keyword: "Tin nhắn chứa từ khóa",
  contact: "Tin từ liên hệ được chọn",
  group_message: "Tin nhắn trong nhóm",
  off_hours: "Ngoài giờ làm việc",
  needs_support: "Cuộc trò chuyện cần hỗ trợ",
};
const ACTION_LABEL: Record<AutomationActionType, string> = {
  reply_template: "Trả lời mẫu",
  ai_reply: "Tạo phản hồi AI",
  queue_approval: "Đưa AI vào hàng chờ duyệt",
  add_tag: "Gán tag khách hàng",
  create_note: "Tạo ghi chú",
  notify_admin: "Thông báo quản trị viên",
  set_mode: "Chuyển chế độ BOT",
  pause_ai: "Tạm dừng BOT (phút)",
  add_reaction: "Thả cảm xúc vào tin nhắn",
};
interface Action {
  type: AutomationActionType;
  text?: string;
  tag?: string;
  mode?: string;
  minutes?: number;
  icon?: AutoReaction;
}
interface Rule {
  id?: string;
  name: string;
  enabled: boolean;
  priority: number;
  trigger: AutomationTrigger;
  conditions: { keywords: string[]; contactIds: string[]; contactTags: string[]; threadKinds: string[]; aiModes: string[]; customerStatuses: string[]; messageKinds: string[]; accountIds: string[]; conversationIds: string[]; timeRange?: { start?: string; end?: string; days: number[] } };
  actions: Action[];
  stopProcessing: boolean;
  cooldownMinutes: number;
  fireCount?: number;
}
const blank: Rule = {
  name: "",
  enabled: true,
  priority: 100,
  trigger: "keyword",
  conditions: { keywords: [], contactIds: [], contactTags: [], threadKinds: [], aiModes: [], customerStatuses: [], messageKinds: [], accountIds: [], conversationIds: [] },
  actions: [{ type: "reply_template", text: "" }],
  stopProcessing: false,
  cooldownMinutes: 60,
};

function RuleEditor({ initial, onClose }: { initial: Rule; onClose(): void }) {
  const qc = useQueryClient();
  const [r, setR] = useState<Rule>(initial);
  const c = r.conditions;
  const setC = (k: keyof Rule["conditions"], v: unknown) => setR({ ...r, conditions: { ...c, [k]: v } });
  const setA = (i: number, a: Partial<Action>) => setR({ ...r, actions: r.actions.map((x, j) => (j === i ? { ...x, ...a } : x)) });
  const save = useMutation({
    mutationFn: () => {
      const { id, fireCount: _f, ...body } = r;
      void _f;
      return id ? api.patch(`/api/automation/rules/${id}`, body) : api.post("/api/automation/rules", body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["rules"] });
      onClose();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <Dialog open side="right" onOpenChange={(o) => !o && onClose()} title={r.id ? "Sửa quy tắc" : "Tạo quy tắc"} footer={<Button onClick={() => save.mutate()} loading={save.isPending} disabled={!r.name}>Lưu</Button>}>
      <div className="space-y-4">
        <Field label="Tên quy tắc">
          <Input value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Trigger">
            <Select value={r.trigger} onValueChange={(v) => setR({ ...r, trigger: v as AutomationTrigger })} options={AUTOMATION_TRIGGERS.map((t) => ({ value: t, label: TRIGGER_LABEL[t] }))} />
          </Field>
          <Field label="Ưu tiên (nhỏ chạy trước)">
            <Input type="number" value={r.priority} onChange={(e) => setR({ ...r, priority: Number(e.target.value) })} />
          </Field>
        </div>
        <div className="space-y-3 rounded-lg border p-3">
          <p className="text-sm font-medium">Điều kiện (để trống = bất kỳ)</p>
          <Field label="Từ khóa">
            <ListInput value={c.keywords} onChange={(v) => setC("keywords", v)} placeholder="giá, ship, bảo hành..." />
          </Field>
          <Field label="Tag khách hàng">
            <ListInput value={c.contactTags} onChange={(v) => setC("contactTags", v)} />
          </Field>
          <Field label="Contact ID (trigger 'liên hệ được chọn')">
            <ListInput value={c.contactIds} onChange={(v) => setC("contactIds", v)} />
          </Field>
          <Field label="Loại hội thoại">
            <div className="flex gap-3 text-sm">
              {[["user", "Cá nhân"], ["group", "Nhóm"]].map(([k, l]) => (
                <label key={k} className="flex items-center gap-1">
                  <input type="checkbox" checked={c.threadKinds.includes(k!)} onChange={(e) => setC("threadKinds", e.target.checked ? [...c.threadKinds, k] : c.threadKinds.filter((x) => x !== k))} /> {l}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Chế độ BOT hiện tại">
            <div className="flex flex-wrap gap-2 text-xs">
              {BOT_RESPONSE_MODES.map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input type="checkbox" checked={c.aiModes.includes(m)} onChange={(e) => setC("aiModes", e.target.checked ? [...c.aiModes, m] : c.aiModes.filter((x) => x !== m))} /> {m}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Trạng thái khách">
            <ListInput value={c.customerStatuses} onChange={(v) => setC("customerStatuses", v)} placeholder="new, lead, customer, vip" />
          </Field>
          <Field label="Loại tin nhắn">
            <ListInput value={c.messageKinds} onChange={(v) => setC("messageKinds", v)} placeholder="text, image, file, sticker" />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Khung giờ từ">
              <Input type="time" value={c.timeRange?.start ?? ""} onChange={(e) => setC("timeRange", { days: [], ...c.timeRange, start: e.target.value })} />
            </Field>
            <Field label="đến">
              <Input type="time" value={c.timeRange?.end ?? ""} onChange={(e) => setC("timeRange", { days: [], ...c.timeRange, end: e.target.value })} />
            </Field>
          </div>
          <div className="flex gap-1">
            {DAYS.map((d, i) => {
              const days = c.timeRange?.days ?? [];
              return (
                <button key={d} type="button" className={cn("rounded px-2 py-0.5 text-xs", days.includes(i) ? "bg-primary text-primary-foreground" : "bg-secondary")} onClick={() => setC("timeRange", { ...c.timeRange, days: days.includes(i) ? days.filter((x) => x !== i) : [...days, i] })}>
                  {d}
                </button>
              );
            })}
          </div>
        </div>
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm font-medium">Hành động</p>
          {r.actions.map((a, i) => (
            <div key={i} className="space-y-2 rounded-md bg-muted/40 p-2">
              <div className="flex gap-2">
                <Select value={a.type} onValueChange={(v) => setA(i, { type: v as AutomationActionType })} options={AUTOMATION_ACTIONS.map((t) => ({ value: t, label: ACTION_LABEL[t] }))} />
                <Button size="icon" variant="ghost" onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })} aria-label="Xóa hành động">
                  <Trash2 />
                </Button>
              </div>
              {["reply_template", "create_note", "notify_admin"].includes(a.type) && (
                <Textarea rows={2} value={a.text ?? ""} onChange={(e) => setA(i, { text: e.target.value })} placeholder="Hỗ trợ {name}, {time}, {start}, {end}" />
              )}
              {a.type === "add_tag" && <Input value={a.tag ?? ""} onChange={(e) => setA(i, { tag: e.target.value })} placeholder="Tag" />}
              {a.type === "set_mode" && <Select value={a.mode ?? "SUGGEST"} onValueChange={(v) => setA(i, { mode: v })} options={BOT_RESPONSE_MODES.map((m) => ({ value: m, label: m }))} />}
              {a.type === "pause_ai" && <Input type="number" value={a.minutes ?? 60} onChange={(e) => setA(i, { minutes: Number(e.target.value) })} />}
              {a.type === "add_reaction" && (
                <Select
                  value={a.icon ?? "LIGHTNING"}
                  onValueChange={(v) => setA(i, { icon: v as AutoReaction })}
                  options={AUTO_REACTIONS.map((k) => ({ value: k, label: AUTO_REACTION_LABEL[k] }))}
                />
              )}
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setR({ ...r, actions: [...r.actions, { type: "add_tag", tag: "" }] })}>
            <Plus /> Thêm hành động
          </Button>
          <p className="text-xs text-muted-foreground">Trả lời mẫu, phản hồi AI và thả cảm xúc vẫn phải qua BotPolicy (BOT phải bật ở chế độ tự gửi tại cuộc trò chuyện). Không gửi hàng loạt – chỉ phản hồi trong cuộc trò chuyện phát sinh sự kiện.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cooldown mỗi cuộc trò chuyện (phút)">
            <Input type="number" value={r.cooldownMinutes} onChange={(e) => setR({ ...r, cooldownMinutes: Number(e.target.value) })} />
          </Field>
          <label className="flex items-center gap-2 self-end text-sm">
            <Switch checked={r.stopProcessing} onCheckedChange={(v) => setR({ ...r, stopProcessing: v })} /> Dừng xử lý tiếp (không gọi AI)
          </label>
        </div>
      </div>
    </Dialog>
  );
}

export default function AutomationPage() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => api.get<{ items: Rule[] }>("/api/automation/rules") });
  const [edit, setEdit] = useState<Rule | null>(null);
  const toggle = (r: Rule) => api.patch(`/api/automation/rules/${r.id}`, { enabled: !r.enabled }).then(() => qc.invalidateQueries({ queryKey: ["rules"] }));
  return (
    <div className="p-4 lg:p-6">
      <PageHeader title="Tự động hóa" description="Quy tắc: Trigger → Điều kiện → Hành động." actions={<Button onClick={() => setEdit({ ...blank, conditions: { ...blank.conditions } })}><Plus /> Tạo quy tắc</Button>} />
      {rules.isLoading && <Spinner />}
      {rules.data && !rules.data.items.length && <EmptyState icon={Workflow} title="Chưa có quy tắc" description="VD: Ngoài giờ làm việc → Trả lời mẫu 'Shop sẽ phản hồi lúc {start}'." />}
      <div className="grid gap-3 lg:grid-cols-2">
        {rules.data?.items.map((r) => (
          <Card key={r.id}>
            <CardContent className="space-y-2 p-4">
              <div className="flex items-center gap-2">
                <Switch checked={r.enabled} onCheckedChange={() => toggle(r)} aria-label="Bật quy tắc" />
                <p className="font-medium">{r.name}</p>
                <Badge variant="secondary">#{r.priority}</Badge>
                <div className="ml-auto flex">
                  <Button size="iconSm" variant="ghost" onClick={() => setEdit(r)} aria-label="Sửa">
                    <Pencil />
                  </Button>
                  <Button size="iconSm" variant="ghost" onClick={() => confirm("Xóa quy tắc?") && api.del(`/api/automation/rules/${r.id}`).then(() => qc.invalidateQueries({ queryKey: ["rules"] }))} aria-label="Xóa">
                    <Trash2 className="text-destructive" />
                  </Button>
                </div>
              </div>
              <p className="text-sm">
                <Badge>{TRIGGER_LABEL[r.trigger]}</Badge> {r.conditions.keywords.length > 0 && <span className="text-muted-foreground">từ khóa: {r.conditions.keywords.join(", ")}</span>}
              </p>
              <div className="flex flex-wrap gap-1">{r.actions.map((a, i) => <Badge key={i} variant="outline">{ACTION_LABEL[a.type]}</Badge>)}</div>
              <p className="text-xs text-muted-foreground">Đã kích hoạt {r.fireCount ?? 0} lần · cooldown {r.cooldownMinutes} phút {r.stopProcessing && "· dừng xử lý tiếp"}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      {edit && <RuleEditor initial={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
