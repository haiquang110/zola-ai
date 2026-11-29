import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  BrainCircuit,
  FileText,
  Hand,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  Smile,
  Sparkles,
  StickyNote,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { AccountDTO, BotDecisionDTO, ConversationDTO, MessageDTO, Paginated } from "@qza/shared";
import { Avatar, Badge, Button, EmptyState, Input, ListInput, Select, Spinner, Textarea } from "@/components/ui";
import { BotQuickToggle } from "@/features/bot/BotQuickToggle";
import { AccountBadge, accountName, accountStripe, useAccountMap } from "@/components/AccountBadge";
import { MediaAttachment, renderZaloText } from "@/features/chat/MediaAttachment";
import { threadTypeOfKind, useTakeover } from "@/features/bot/botApi";
import { api, qs } from "@/services/api";
import { BOT_REASON_HINT, reasonLabel } from "@/lib/labels";
import { cn, formatBytes, formatTime, isIndefinite, timeAgo } from "@/lib/utils";
import { useChat } from "@/stores";
import { useActiveUntil } from "@/hooks/useActiveUntil";

const EMOJIS = "😀 😁 😂 🤣 😊 😍 😘 😎 🤔 😅 😢 😭 😡 👍 👎 👏 🙏 💪 🎉 ❤️ 💯 🔥 ✅ ❌ 📦 🚚 💰 📞 ⏰ 🙂".split(" ");
const REACTIONS = [
  { key: "LIGHTNING", icon: "⚡" },
  { key: "LIKE", icon: "👍" },
  { key: "HEART", icon: "❤️" },
  { key: "HAHA", icon: "😆" },
  { key: "WOW", icon: "😮" },
  { key: "CRY", icon: "😢" },
  { key: "ANGRY", icon: "😡" },
];

// ======================= Cột trái =======================
function ConversationList({ activeId }: { activeId?: string }) {
  const navigate = useNavigate();
  const { accountFilter, setAccountFilter } = useChat();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api.get<{ items: AccountDTO[] }>("/api/zalo/accounts") });
  const accMap = useAccountMap();
  const multiAccount = accMap.size > 1;
  const list = useInfiniteQuery({
    queryKey: ["conversations", accountFilter, q, filter],
    queryFn: ({ pageParam }) =>
      api.get<Paginated<ConversationDTO>>(`/api/conversations${qs({ accountId: accountFilter, q, filter: filter === "all" ? undefined : filter, cursor: pageParam as string | undefined })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex h-full w-full flex-col border-r md:w-80">
      <div className="space-y-2 border-b p-3">
        <Select
          value={accountFilter || "__all"}
          onValueChange={(v) => setAccountFilter(v === "__all" ? "" : v)}
          options={[{ value: "__all", label: "Tất cả tài khoản" }, ...(accounts.data?.items ?? []).map((a) => ({ value: a.id, label: `#${a.seq} · ${accountName(a)}` }))]}
        />
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm cuộc trò chuyện" className="pl-8" />
        </div>
        <div className="flex gap-1 overflow-x-auto text-xs">
          {[
            ["all", "Tất cả"],
            ["unread", "Chưa đọc"],
            ["attention", "Cần hỗ trợ"],
            ["ai_on", "BOT bật"],
            ["ai_off", "BOT tắt"],
          ].map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k!)} className={cn("whitespace-nowrap rounded-full px-2.5 py-1", filter === k ? "bg-primary text-primary-foreground" : "bg-secondary")}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {list.isLoading && <div className="p-4"><Spinner /></div>}
        {!list.isLoading && !items.length && <EmptyState icon={MessageSquare} title="Chưa có cuộc trò chuyện" description="Tin nhắn mới từ Zalo sẽ xuất hiện tại đây theo thời gian thực." />}
        {items.map((c) => {
          const botOn = !!c.bot?.enabled && c.bot.responseMode !== "OFF";
          return (
            <button
              key={c.id}
              onClick={() => navigate(`/messages/${c.id}`)}
              className={cn("flex w-full items-center gap-3 border-b border-border/50 px-3 py-2.5 text-left hover:bg-accent/50", activeId === c.id && "bg-primary/10")}
              style={multiAccount ? accountStripe(accMap.get(c.accountId)) : undefined}
            >
              <div className="relative">
                <Avatar src={c.avatar} name={c.name} size={40} />
                {c.kind === "group" && <Users className="absolute -bottom-0.5 -right-0.5 size-4 rounded-full bg-card p-0.5 text-muted-foreground" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <p className={cn("truncate text-sm", c.unreadCount ? "font-semibold" : "font-medium")}>{c.name}</p>
                  <AccountBadge accountId={c.accountId} compact />
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.lastMessageAt)}</span>
                </div>
                <div className="flex items-center gap-1">
                  <p className={cn("truncate text-xs", c.unreadCount ? "text-foreground" : "text-muted-foreground")}>{c.lastMessageText}</p>
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    {c.needsAttention && <AlertTriangle className="size-3.5 text-warning" />}
                    <span className={cn("rounded px-1 text-[10px] font-semibold", botOn ? "bg-success/15 text-success" : "bg-secondary text-muted-foreground")}>
                      {botOn ? c.bot!.responseMode : "OFF"}
                    </span>
                    {!!c.unreadCount && <span className="min-w-5 rounded-full bg-destructive px-1.5 text-center text-[10px] font-semibold text-white">{c.unreadCount}</span>}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
        {list.hasNextPage && (
          <Button variant="ghost" className="w-full" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
            Tải thêm
          </Button>
        )}
      </div>
    </div>
  );
}

// ======================= Cột giữa =======================
function MessageBubble({ m, onReply, onReact }: { m: MessageDTO; onReply(): void; onReact(icon: string): void }) {
  const out = m.direction === "out";
  const [showReact, setShowReact] = useState(false);
  const originLabel = m.origin === "ai" ? "AI" : m.origin === "guardian" ? "Guardian" : m.origin === "automation" ? "Tự động" : m.origin === "phone" ? "Điện thoại/PC" : m.origin === "manual" ? "Dashboard" : null;
  return (
    <div className={cn("group flex gap-2", out ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[75%] space-y-1", out && "items-end")}>
        {!out && m.senderName && <p className="px-1 text-[11px] text-muted-foreground">{m.senderName}</p>}
        <div
          className={cn(
            "relative rounded-2xl px-3 py-2 text-sm shadow-sm",
            out ? (m.origin === "ai" ? "bg-primary/80 text-primary-foreground" : "bg-primary text-primary-foreground") : "bg-card border",
            m.status === "failed" && "bg-destructive/20 text-destructive",
          )}
        >
          {m.quote?.text && (
            <div className={cn("mb-1 border-l-2 pl-2 text-xs opacity-80", out ? "border-white/60" : "border-primary")}>
              <span className="font-medium">{m.quote.senderName}</span>: {m.quote.text.slice(0, 120)}
            </div>
          )}
          {m.attachments.map((a, i) => (
            <MediaAttachment key={i} a={a} />
          ))}
          {m.text && !m.attachments.some((a) => a.kind === "file" && a.name === m.text) && <p className="whitespace-pre-wrap break-words">{renderZaloText(m.text)}</p>}
          <div className={cn("mt-0.5 flex items-center gap-1.5 text-[10px]", out ? "justify-end text-white/70" : "text-muted-foreground")}>
            <AccountBadge accountId={m.accountId} compact className={out ? "border-white/40 !bg-white/15 !text-white" : undefined} />
            {originLabel && out && <span>{originLabel}</span>}
            {m.aiMeta?.model && <span>· {m.aiMeta.model}</span>}
            <span>{formatTime(m.timestamp)}</span>
            {m.status === "failed" && <span className="font-semibold">Gửi lỗi</span>}
          </div>
          {!!m.aiMeta?.sources?.length && <p className={cn("mt-0.5 text-[10px]", out ? "text-white/70" : "text-muted-foreground")}>Nguồn: {m.aiMeta.sources.join(", ")}</p>}
        </div>
      </div>
      <div className={cn("flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100", out ? "order-first" : "")}>
        <Button variant="ghost" size="iconSm" onClick={onReply} title="Trả lời">
          <Reply />
        </Button>
        {!out && (
          <div className="relative">
            <Button variant="ghost" size="iconSm" onClick={() => setShowReact((v) => !v)} title="Thả cảm xúc">
              <Smile />
            </Button>
            {showReact && (
              <div className="absolute bottom-8 left-0 z-10 flex gap-1 rounded-full border bg-popover px-2 py-1 shadow">
                {REACTIONS.map((r) => (
                  <button
                    key={r.key}
                    className="text-lg hover:scale-125"
                    onClick={() => {
                      onReact(r.key);
                      setShowReact(false);
                    }}
                  >
                    {r.icon}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface Insights {
  summary: string;
  summaryUpdatedAt: string | null;
  memories: { id: string; kind: string; content: string; source: string; expiresAt: string | null }[];
  notes: { id: string; text: string; authorName?: string; createdAt: string }[];
  approvals: { id: string; kind: string; draft: string; reason?: string; sources: string[] }[];
  stats: Record<string, number>;
  firstMessageAt: string | null;
  contact: { id: string; zaloUid: string; displayName: string; avatar?: string; tags: string[]; customerStatus: string; isFriend: boolean; isPrivate: boolean } | null;
  recentJobs: { type: string; status: string; error?: string; at: string }[];
}

function ChatWindow({ conv }: { conv: ConversationDTO }) {
  const qc = useQueryClient();
  const { draft, setDraft, replyTo, setReplyTo } = useChat();
  const text = draft[conv.id] ?? "";
  const quote = replyTo[conv.id] ?? null;
  const [files, setFiles] = useState<File[]>([]);
  const [showEmoji, setShowEmoji] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stickBottom = useRef(true);
  const takeover = useTakeover();
  const tt = threadTypeOfKind(conv.kind);

  const msgs = useInfiniteQuery({
    queryKey: ["messages", conv.id],
    queryFn: ({ pageParam }) => api.get<Paginated<MessageDTO>>(`/api/conversations/${conv.id}/messages${qs({ cursor: pageParam as string | undefined, limit: 30 })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const insights = useQuery({ queryKey: ["insights", conv.id], queryFn: () => api.get<Insights>(`/api/conversations/${conv.id}/insights`) });
  const decision = useQuery<BotDecisionDTO | null>({ queryKey: ["botDecision", conv.id], queryFn: () => conv.lastBotDecision ?? null, staleTime: Infinity });
  const aiJob = useQuery<{ status: string } | null>({ queryKey: ["aiJob", conv.id], queryFn: () => null, staleTime: Infinity });
  // trang mới nhất ở đầu mảng pages, hiển thị theo thời gian tăng dần
  const all = useMemo(() => [...(msgs.data?.pages ?? [])].reverse().flatMap((p) => p.items), [msgs.data]);

  useEffect(() => {
    if (conv.unreadCount) void api.post(`/api/conversations/${conv.id}/read`);
  }, [conv.id, conv.unreadCount]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [all.length, conv.id]);

  const send = useMutation({
    mutationFn: async () => {
      if (files.length) {
        const fd = new FormData();
        files.forEach((f) => fd.append("files", f));
        fd.append("text", text);
        return api.post(`/api/conversations/${conv.id}/attachments`, fd);
      }
      return api.post(`/api/conversations/${conv.id}/messages`, { text, quoteMessageId: quote?.id });
    },
    onSuccess: () => {
      setDraft(conv.id, "");
      setReplyTo(conv.id, null);
      setFiles([]);
      stickBottom.current = true;
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const suggest = useMutation({
    mutationFn: () => api.post<{ draft: string; sources: string[] }>(`/api/conversations/${conv.id}/ai/suggest`),
    onSuccess: (r) => {
      setDraft(conv.id, r.draft);
      void qc.invalidateQueries({ queryKey: ["insights", conv.id] });
    },
    onError: (e) => toast.error(`AI lỗi: ${(e as Error).message}`),
  });
  const react = (m: MessageDTO, icon: string) =>
    api.post(`/api/messages/${m.id}/reaction`, { icon }).then(
      () => toast.success("Đã thả cảm xúc"),
      (e: Error) => toast.error(e.message),
    );

  const suggestion = insights.data?.approvals.find((a) => a.kind === "suggestion");
  const pendingApproval = insights.data?.approvals.find((a) => a.kind === "approval");
  const paused = useActiveUntil(conv.bot?.humanTakeoverUntil);
  const d = decision.data;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2">
        <Avatar src={conv.avatar} name={conv.name} size={36} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-medium">
            {conv.name} <AccountBadge accountId={conv.accountId} />
          </p>
          <p className="text-[11px] text-muted-foreground">
            {conv.kind === "group" ? `Nhóm${conv.totalMember ? ` · ${conv.totalMember} thành viên` : ""}` : "Cá nhân"} · ID {conv.threadId}
          </p>
        </div>
        <BotQuickToggle accountId={conv.accountId} threadType={tt} threadId={conv.threadId} name={conv.name} policy={conv.bot} />
        {conv.bot?.enabled &&
          (paused ? (
            <Button size="sm" variant="success" onClick={() => takeover.mutate({ accountId: conv.accountId, threadType: tt, threadId: conv.threadId, minutes: "resume" })}>
              Bật lại BOT
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => takeover.mutate({ accountId: conv.accountId, threadType: tt, threadId: conv.threadId, minutes: undefined })} title="Tạm dừng BOT theo thời gian cài đặt trong BOT Control">
              <Hand /> Tiếp quản
            </Button>
          ))}
      </div>
      {(d && !d.allowed) || paused ? (
        <div className="border-b bg-muted/40 px-4 py-1 text-xs text-muted-foreground" title={d?.detail}>
          {paused ? (
            <span className="text-warning">HUMAN TAKEOVER – BOT tạm dừng {isIndefinite(conv.bot?.humanTakeoverUntil) ? "đến khi bật lại" : `đến ${new Date(conv.bot!.humanTakeoverUntil!).toLocaleTimeString("vi-VN")}`}</span>
          ) : (
            <>
              BOT không phản hồi: <Badge variant="secondary">{reasonLabel(d!.reason)}</Badge> {d!.reason && BOT_REASON_HINT[d!.reason]} {d!.detail ? `– ${d!.detail}` : ""}
            </>
          )}
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className="flex-1 space-y-2 overflow-y-auto bg-background p-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          if (el.scrollTop < 40 && msgs.hasNextPage && !msgs.isFetchingNextPage) {
            const h = el.scrollHeight;
            void msgs.fetchNextPage().then(() => requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h)));
          }
        }}
      >
        {msgs.isFetchingNextPage && <Spinner className="mx-auto" />}
        {!msgs.hasNextPage && all.length > 0 && <p className="text-center text-[11px] text-muted-foreground">Đầu cuộc trò chuyện đã lưu</p>}
        {all.map((m) => (
          <MessageBubble key={m.id} m={m} onReply={() => setReplyTo(conv.id, { id: m.id, text: m.text, senderName: m.senderName })} onReact={(i) => react(m, i)} />
        ))}
        {aiJob.data?.status === "running" && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> AI đang soạn câu trả lời...
          </p>
        )}
      </div>

      {pendingApproval && (
        <div className="border-t bg-warning/10 px-4 py-2 text-xs">
          <span className="font-medium text-warning">Có phản hồi AI chờ duyệt</span> {pendingApproval.reason && `– ${pendingApproval.reason}`} · xem tại trang "Phản hồi chờ duyệt"
        </div>
      )}
      {suggestion && !text && (
        <div className="flex items-start gap-2 border-t bg-primary/5 px-4 py-2 text-sm">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
          <p className="line-clamp-2 flex-1">{suggestion.draft}</p>
          <Button size="sm" variant="outline" onClick={() => setDraft(conv.id, suggestion.draft)}>
            Dùng gợi ý
          </Button>
        </div>
      )}
      <div className="border-t p-3">
        {quote && (
          <div className="mb-2 flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs">
            <Reply className="size-3" /> Trả lời {quote.senderName}: <span className="truncate">{quote.text}</span>
            <button className="ml-auto" onClick={() => setReplyTo(conv.id, null)} aria-label="Bỏ trả lời">
              <X className="size-3" />
            </button>
          </div>
        )}
        {!!files.length && (
          <div className="mb-2 flex flex-wrap gap-2">
            {files.map((f, i) => (
              <div key={i} className="flex items-center gap-2 rounded-md border p-1.5 text-xs">
                {f.type.startsWith("image/") ? <img src={URL.createObjectURL(f)} alt="" className="size-10 rounded object-cover" /> : <FileText className="size-4" />}
                <span className="max-w-32 truncate">{f.name}</span>
                <span className="text-muted-foreground">{formatBytes(f.size)}</span>
                <button onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="Bỏ tệp">
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <div className="relative flex gap-0.5">
            <Button variant="ghost" size="icon" onClick={() => setShowEmoji((v) => !v)} title="Emoji">
              <Smile />
            </Button>
            {showEmoji && (
              <div className="absolute bottom-11 left-0 z-10 grid w-64 grid-cols-8 gap-1 rounded-lg border bg-popover p-2 shadow">
                {EMOJIS.map((e) => (
                  <button key={e} className="text-lg hover:scale-125" onClick={() => setDraft(conv.id, text + e)}>
                    {e}
                  </button>
                ))}
              </div>
            )}
            <Button variant="ghost" size="icon" onClick={() => fileRef.current?.click()} title="Đính kèm ảnh/tệp">
              <Paperclip />
            </Button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, 5))} />
            <Button variant="ghost" size="icon" onClick={() => suggest.mutate()} disabled={suggest.isPending} title="AI gợi ý câu trả lời">
              {suggest.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
            </Button>
          </div>
          <Textarea
            value={text}
            onChange={(e) => setDraft(conv.id, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if ((text.trim() || files.length) && !send.isPending) send.mutate();
              }
            }}
            rows={1}
            placeholder="Nhập tin nhắn (Enter để gửi, Shift+Enter xuống dòng)"
            className="max-h-40 min-h-9 flex-1 resize-none"
          />
          <Button onClick={() => send.mutate()} disabled={(!text.trim() && !files.length) || send.isPending} loading={send.isPending} size="icon" aria-label="Gửi">
            {!send.isPending && <Send />}
          </Button>
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground">Tin gửi thủ công sẽ tạm dừng BOT tại cuộc trò chuyện này theo cấu hình Human takeover.</p>
      </div>
    </div>
  );
}

// ======================= Cột phải =======================
function RightPanel({ conv }: { conv: ConversationDTO }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["insights", conv.id], queryFn: () => api.get<Insights>(`/api/conversations/${conv.id}/insights`) }).data;
  const reload = () => void qc.invalidateQueries({ queryKey: ["insights", conv.id] });
  const [note, setNote] = useState("");
  const [mem, setMem] = useState("");
  const summarize = useMutation({
    mutationFn: () => api.post<{ summary: string }>(`/api/conversations/${conv.id}/summarize`),
    onSuccess: reload,
    onError: (e) => toast.error(`Tóm tắt lỗi: ${(e as Error).message}`),
  });
  const saveTags = async (tags: string[]) => {
    await api.patch(`/api/conversations/${conv.id}`, { tags });
    if (data?.contact) await api.patch(`/api/contacts/${data.contact.id}`, { tags });
    reload();
  };
  const togglePrivate = async () => {
    if (!data?.contact) return;
    await api.patch(`/api/contacts/${data.contact.id}`, { isPrivate: !data.contact.isPrivate });
    reload();
  };
  const addNote = async () => {
    if (!note.trim()) return;
    await api.post(`/api/conversations/${conv.id}/notes`, { text: note });
    setNote("");
    reload();
  };
  const addMem = async () => {
    if (!mem.trim()) return;
    await api.post("/api/memory", { conversationId: conv.id, content: mem, kind: "long" });
    setMem("");
    reload();
  };
  const s = data?.stats ?? {};
  return (
    <aside className="hidden w-80 shrink-0 space-y-4 overflow-y-auto border-l p-4 xl:block">
      <div className="flex flex-col items-center gap-2 text-center">
        <Avatar src={conv.avatar} name={conv.name} size={64} />
        <div>
          <p className="font-semibold">{conv.name}</p>
          <p className="text-xs text-muted-foreground">ID: {conv.threadId}</p>
        </div>
        {data?.contact && (
          <div className="flex flex-wrap justify-center gap-1">
            <Badge variant={data.contact.isFriend ? "success" : "secondary"}>{data.contact.isFriend ? "Bạn bè" : "Người lạ"}</Badge>
            <Badge variant="outline">{data.contact.customerStatus}</Badge>
            {data.contact.isPrivate && <Badge variant="destructive">Riêng tư</Badge>}
          </div>
        )}
      </div>
      {data?.contact && (
        <Button variant="outline" size="sm" className="w-full" onClick={togglePrivate}>
          {data.contact.isPrivate ? "Bỏ đánh dấu riêng tư" : "Đánh dấu riêng tư (BOT không trả lời)"}
        </Button>
      )}
      <section className="space-y-1.5">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Tag khách hàng</p>
        <ListInput value={conv.tags} onChange={saveTags} placeholder="Thêm tag" />
      </section>
      <section className="space-y-1.5">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Thống kê tương tác</p>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-md bg-muted p-2">Tin đến: <b>{s.contact ?? 0}</b></div>
          <div className="rounded-md bg-muted p-2">Thủ công: <b>{(s.manual ?? 0) + (s.phone ?? 0)}</b></div>
          <div className="rounded-md bg-muted p-2">AI: <b>{s.ai ?? 0}</b></div>
          <div className="rounded-md bg-muted p-2">Tự động: <b>{s.automation ?? 0}</b></div>
        </div>
        {data?.firstMessageAt && <p className="text-[11px] text-muted-foreground">Tương tác từ {new Date(data.firstMessageAt).toLocaleDateString("vi-VN")}</p>}
      </section>
      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase text-muted-foreground">Tóm tắt cuộc trò chuyện</p>
          <Button size="sm" variant="ghost" onClick={() => summarize.mutate()} loading={summarize.isPending}>
            Tóm tắt
          </Button>
        </div>
        <p className="whitespace-pre-wrap text-sm">{data?.summary || <span className="text-muted-foreground">Chưa có</span>}</p>
      </section>
      <section className="space-y-1.5">
        <p className="flex items-center gap-1 text-xs font-semibold uppercase text-muted-foreground">
          <BrainCircuit className="size-3.5" /> AI Memory
        </p>
        {data?.memories.map((m) => (
          <div key={m.id} className="group flex items-start gap-1 text-sm">
            <Badge variant="secondary">{m.kind}</Badge>
            <span className="flex-1">{m.content}</span>
            <button className="opacity-0 group-hover:opacity-100" onClick={() => api.del(`/api/memory/${m.id}`).then(reload)} aria-label="Xóa memory">
              <Trash2 className="size-3.5 text-destructive" />
            </button>
          </div>
        ))}
        <div className="flex gap-1">
          <Input value={mem} onChange={(e) => setMem(e.target.value)} placeholder="Thêm ghi nhớ" className="h-8" onKeyDown={(e) => e.key === "Enter" && addMem()} />
          <Button size="iconSm" variant="outline" onClick={addMem} aria-label="Thêm memory">
            <Plus />
          </Button>
        </div>
      </section>
      <section className="space-y-1.5">
        <p className="flex items-center gap-1 text-xs font-semibold uppercase text-muted-foreground">
          <StickyNote className="size-3.5" /> Ghi chú khách hàng
        </p>
        {data?.notes.map((n) => (
          <div key={n.id} className="group rounded-md bg-muted p-2 text-sm">
            <p className="whitespace-pre-wrap">{n.text}</p>
            <div className="flex items-center text-[10px] text-muted-foreground">
              {n.authorName} · {timeAgo(n.createdAt)}
              <button className="ml-auto opacity-0 group-hover:opacity-100" onClick={() => api.del(`/api/conversations/${conv.id}/notes/${n.id}`).then(reload)} aria-label="Xóa ghi chú">
                <Trash2 className="size-3 text-destructive" />
              </button>
            </div>
          </div>
        ))}
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Ghi chú nội bộ (không gửi cho khách)" />
        <Button size="sm" variant="outline" className="w-full" onClick={addNote}>
          Lưu ghi chú
        </Button>
      </section>
      <section className="space-y-1">
        <p className="text-xs font-semibold uppercase text-muted-foreground">Lịch sử xử lý AI</p>
        {data?.recentJobs.map((j, i) => (
          <p key={i} className="text-xs text-muted-foreground">
            {timeAgo(j.at)} · {j.type} · <span className={j.status === "failed" ? "text-destructive" : ""}>{j.status}</span> {j.error && `– ${j.error}`}
          </p>
        ))}
        {!data?.recentJobs.length && <p className="text-xs text-muted-foreground">Chưa có</p>}
      </section>
    </aside>
  );
}

export default function MessagesPage() {
  const { id } = useParams();
  const conv = useQuery({ queryKey: ["conversation", id], queryFn: () => api.get<ConversationDTO>(`/api/conversations/${id}`), enabled: !!id });
  return (
    <div className="flex h-full min-h-0">
      <div className={cn("h-full", id ? "hidden md:block" : "w-full md:w-auto")}>
        <ConversationList activeId={id} />
      </div>
      {id && conv.data ? (
        <>
          <ChatWindow key={conv.data.id} conv={conv.data} />
          <RightPanel conv={conv.data} />
        </>
      ) : (
        <div className="hidden flex-1 items-center justify-center md:flex">
          {id && conv.isLoading ? <Spinner /> : <EmptyState icon={ImageIcon} title="Chọn một cuộc trò chuyện" description="Danh sách cập nhật realtime qua Socket.IO." />}
        </div>
      )}
    </div>
  );
}
