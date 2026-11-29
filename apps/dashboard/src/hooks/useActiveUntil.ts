import { useEffect, useState } from "react";
import { isActiveUntil } from "@/lib/utils";

/**
 * Như isActiveUntil nhưng tự render lại đúng lúc hết hạn
 * (VD: tạm dừng BOT 30 giây => banner HUMAN TAKEOVER tự biến mất, không cần tải lại trang).
 */
export function useActiveUntil(iso?: string | null): boolean {
  const [, tick] = useState(0);
  const active = isActiveUntil(iso);
  useEffect(() => {
    if (!active || !iso) return;
    const ms = new Date(iso).getTime() - Date.now() + 250;
    if (ms > 2_147_000_000) return; // "đến khi bật lại" hoặc rất xa: không cần hẹn giờ
    const t = setTimeout(() => tick((n) => n + 1), Math.max(ms, 0));
    return () => clearTimeout(t);
  }, [active, iso]);
  return active;
}
