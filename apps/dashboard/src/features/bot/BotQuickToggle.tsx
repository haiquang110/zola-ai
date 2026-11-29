import { useState } from "react";
import { Settings2 } from "lucide-react";
import type { BotPolicyDTO, BotThreadType } from "@qza/shared";
import { Badge, Button, Switch } from "@/components/ui";
import { BOT_MODE_SHORT } from "@/lib/labels";
import { useIsAdmin } from "@/stores";
import { BotPolicyDrawer } from "./BotPolicyDrawer";
import { usePatchPolicy } from "./botApi";
import { useActiveUntil } from "@/hooks/useActiveUntil";

/** Công tắc BOT ON/OFF + mở cấu hình chi tiết. Dùng trong cửa sổ chat và các bảng danh sách. */
export function BotQuickToggle({
  accountId,
  threadType,
  threadId,
  name,
  policy,
  compact,
}: {
  accountId: string;
  threadType: BotThreadType;
  threadId: string;
  name: string;
  policy: Pick<BotPolicyDTO, "enabled" | "responseMode" | "humanTakeoverUntil"> | null;
  compact?: boolean;
}) {
  const isAdmin = useIsAdmin();
  const patch = usePatchPolicy();
  const [open, setOpen] = useState(false);
  const enabled = !!policy?.enabled && policy.responseMode !== "OFF";
  const paused = useActiveUntil(policy?.humanTakeoverUntil);
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={enabled}
        disabled={!isAdmin || patch.isPending}
        onCheckedChange={(v) =>
          patch.mutate({
            accountId,
            threadType,
            threadId,
            patch: v ? { enabled: true, ...(policy?.responseMode === "OFF" || !policy ? { responseMode: "SUGGEST" } : {}) } : { enabled: false },
          })
        }
        aria-label="BOT ON/OFF"
      />
      {!compact && (
        <Badge variant={enabled ? (paused ? "warning" : "success") : "secondary"}>
          {enabled ? (paused ? "TẠM DỪNG" : BOT_MODE_SHORT[policy!.responseMode]) : "BOT OFF"}
        </Badge>
      )}
      <Button variant="ghost" size="iconSm" onClick={() => setOpen(true)} title="Cấu hình BOT">
        <Settings2 />
      </Button>
      {open && <BotPolicyDrawer open={open} onOpenChange={setOpen} accountId={accountId} threadType={threadType} threadId={threadId} name={name} />}
    </div>
  );
}
