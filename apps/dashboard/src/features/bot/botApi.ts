import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { BotPolicyDTO, BotThreadType } from "@qza/shared";
import { api, qs } from "@/services/api";

export type PolicyView = BotPolicyDTO & { configured?: boolean };
export type PolicyPatch = Partial<Omit<BotPolicyDTO, "id" | "accountId" | "threadId" | "threadType" | "updatedAt">>;

export const threadTypeOfKind = (kind: "user" | "group"): BotThreadType => (kind === "group" ? "GROUP" : "USER");

export function usePolicy(accountId?: string, threadType?: BotThreadType, threadId?: string) {
  return useQuery({
    queryKey: ["bot", "policy", accountId, threadType, threadId],
    queryFn: () => api.get<PolicyView>(`/api/bot/policies/${threadType}/${threadId}${qs({ accountId })}`),
    enabled: !!accountId && !!threadType && !!threadId,
  });
}

export function usePatchPolicy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { accountId: string; threadType: BotThreadType; threadId: string; patch: PolicyPatch }) =>
      api.patch<BotPolicyDTO>(`/api/bot/policies/${v.threadType}/${v.threadId}`, { accountId: v.accountId, ...v.patch }),
    onSuccess: (p) => {
      qc.setQueryData(["bot", "policy", p.accountId, p.threadType, p.threadId], { ...p, configured: true });
      void qc.invalidateQueries({ queryKey: ["bot", "groups"] });
      void qc.invalidateQueries({ queryKey: ["bot", "contacts"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
}

export function useTakeover() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { accountId: string; threadType: BotThreadType; threadId: string; minutes?: number | null | "resume" }) =>
      v.minutes === "resume"
        ? api.post<BotPolicyDTO>(`/api/bot/policies/${v.threadType}/${v.threadId}/resume`, { accountId: v.accountId })
        : api.post<BotPolicyDTO>(`/api/bot/policies/${v.threadType}/${v.threadId}/takeover`, { accountId: v.accountId, minutes: v.minutes }),
    onSuccess: (p) => {
      qc.setQueryData(["bot", "policy", p.accountId, p.threadType, p.threadId], { ...p, configured: true });
      void qc.invalidateQueries({ queryKey: ["bot"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });
}
