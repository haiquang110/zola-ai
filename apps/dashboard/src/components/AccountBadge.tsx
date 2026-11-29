import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { accountColorFor, type AccountDTO } from "@qza/shared";
import { api } from "@/services/api";
import { cn } from "@/lib/utils";

/** Danh sách tài khoản Zalo (dùng chung cache ["accounts"], được useRealtime làm mới) */
export function useAccounts() {
  return useQuery({ queryKey: ["accounts"], queryFn: () => api.get<{ items: AccountDTO[] }>("/api/zalo/accounts"), staleTime: 60_000 });
}

export function useAccountMap() {
  const q = useAccounts();
  return useMemo(() => new Map((q.data?.items ?? []).map((a) => [a.id, a])), [q.data]);
}

export const accountName = (a?: AccountDTO) => (a ? a.displayName || a.label : "?");
export const accountColor = (a?: AccountDTO) => (a ? a.color || accountColorFor(a.seq || 1) : "#64748b");

/**
 * Nhãn nhận diện tài khoản: chấm màu + "#số" (+ tên khi không compact).
 * Mọi danh bạ / hội thoại / tin nhắn hiển thị nhãn này để biết thuộc tài khoản nào.
 */
export function AccountBadge({ accountId, compact = false, className }: { accountId?: string | null; compact?: boolean; className?: string }) {
  const map = useAccountMap();
  const a = accountId ? map.get(accountId) : undefined;
  if (!a) return null;
  const color = accountColor(a);
  return (
    <span
      title={`Tài khoản #${a.seq} · ${accountName(a)}`}
      className={cn("inline-flex max-w-40 shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold leading-4", className)}
      style={{ borderColor: `${color}66`, backgroundColor: `${color}1f`, color }}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      #{a.seq}
      {!compact && <span className="truncate font-medium">{accountName(a)}</span>}
    </span>
  );
}

/** Viền màu bên trái theo tài khoản (dùng cho dòng danh sách; lấy `a` từ useAccountMap()) */
export function accountStripe(a?: AccountDTO): React.CSSProperties | undefined {
  return a ? { boxShadow: `inset 3px 0 0 ${accountColor(a)}` } : undefined;
}
