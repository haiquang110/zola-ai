// Kiểu dữ liệu & hằng số dùng chung giữa server và dashboard.

export const ZALO_STATES = [
  "DISCONNECTED",
  "CONNECTING",
  "WAITING_QR",
  "QR_EXPIRED",
  "AUTHENTICATED",
  "ONLINE",
  "RECONNECTING",
  "SESSION_EXPIRED",
  "ERROR",
] as const;
export type ZaloState = (typeof ZALO_STATES)[number];

export const AI_MODES = ["OFF", "SUGGEST", "APPROVAL", "AUTO"] as const;
export type AiMode = (typeof AI_MODES)[number];
/** "INHERIT" = dùng cấu hình cấp cao hơn */
export type AiModeSetting = AiMode | "INHERIT";

export const ROLES = ["admin", "operator"] as const;
export type Role = (typeof ROLES)[number];

export type ThreadKind = "user" | "group";
export type MessageDirection = "in" | "out";
/** Nguồn gửi của tin nhắn đi */
export type MessageOrigin = "contact" | "manual" | "ai" | "automation" | "phone" | "guardian";
export type MessageKind = "text" | "image" | "file" | "sticker" | "video" | "voice" | "link" | "other";

export const GROUP_REPLY_MODES = ["none", "mention", "keyword", "allowed_members", "rules"] as const;
export type GroupReplyMode = (typeof GROUP_REPLY_MODES)[number];

export const PROVIDER_TYPES = ["gemini", "openai", "openrouter", "lmstudio", "custom", "codex_cli", "copilot_cli", "claude_cli"] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export const CLI_PROVIDER_TYPES = ["codex_cli", "copilot_cli", "claude_cli"] as const;
export type CliProviderType = (typeof CLI_PROVIDER_TYPES)[number];
/** Model gợi ý – đánh dấu "nhẹ" để trả lời tin nhắn nhanh, tốn ít hạn mức */
export const CLI_MODEL_PRESETS: Record<CliProviderType, { id: string; light?: boolean }[]> = {
  claude_cli: [{ id: "haiku", light: true }, { id: "sonnet" }, { id: "opus" }],
  codex_cli: [{ id: "gpt-6-luna", light: true }, { id: "gpt-5.6-luna", light: true }, { id: "gpt-6.2-sol" }, { id: "gpt-6.2-astra" }],
  copilot_cli: [
    { id: "claude-haiku-5.5", light: true },
    { id: "gemini-3.8-flash", light: true },
    { id: "mai-code-2-flash", light: true },
    { id: "auto" },
    { id: "gpt-6.2-sol" },
    { id: "claude-sonnet-5.5" },
  ],
};


export type ApprovalStatus = "pending" | "approved" | "rejected" | "sent" | "failed" | "expired";
export type ApprovalKind = "approval" | "suggestion";

export const AUTOMATION_TRIGGERS = [
  "message_received",
  "keyword",
  "contact",
  "group_message",
  "off_hours",
  "needs_support",
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_ACTIONS = [
  "reply_template",
  "ai_reply",
  "queue_approval",
  "add_tag",
  "create_note",
  "notify_admin",
  "set_mode",
  "pause_ai",
  "add_reaction",
] as const;
export type AutomationActionType = (typeof AUTOMATION_ACTIONS)[number];

/** Cảm xúc BOT được phép tự thả (khóa map sang mã reaction của Zalo ở server) */
export const AUTO_REACTIONS = ["LIGHTNING", "HEART", "LIKE", "HAHA", "WOW", "CRY", "ANGRY", "OK", "ROSE"] as const;
export type AutoReaction = (typeof AUTO_REACTIONS)[number];
export const AUTO_REACTION_LABEL: Record<AutoReaction, string> = {
  LIGHTNING: "⚡ Sấm sét",
  HEART: "❤️ Tim",
  LIKE: "👍 Thích",
  HAHA: "😆 Haha",
  WOW: "😮 Wow",
  CRY: "😢 Khóc",
  ANGRY: "😡 Giận",
  OK: "👌 OK",
  ROSE: "🌹 Hoa hồng",
};

export const MEMORY_KINDS = ["short", "long", "preference", "profile"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export interface AttachmentDTO {
  kind: MessageKind;
  url?: string;
  thumbUrl?: string;
  name?: string;
  size?: number;
  /** File ảnh/video được server chuyển thành ảnh xem trước (file gốc không lưu lại) */
  preview?: { status: "pending" | "ready" | "failed"; from: "image" | "video"; url?: string; error?: string };
}

export interface MessageDTO {
  id: string;
  accountId: string;
  conversationId: string;
  msgId: string;
  direction: MessageDirection;
  origin: MessageOrigin;
  kind: MessageKind;
  senderId: string;
  senderName?: string;
  text: string;
  attachments: AttachmentDTO[];
  quote?: { msgId?: string; text?: string; senderName?: string };
  timestamp: string;
  status: "received" | "sent" | "failed" | "pending";
  aiMeta?: { providerId?: string; model?: string; latencyMs?: number; sources?: string[] };
}

export interface ConversationDTO {
  id: string;
  accountId: string;
  threadId: string;
  kind: ThreadKind;
  name: string;
  avatar?: string;
  lastMessageText?: string;
  lastMessageAt?: string;
  unreadCount: number;
  needsAttention: boolean;
  tags: string[];
  contactId?: string | null;
  totalMember?: number;
  /** Chính sách BOT (null = chưa cấu hình => BOT không phản hồi) */
  bot: BotPolicyDTO | null;
  lastBotDecision?: BotDecisionDTO | null;
}

export interface AccountDTO {
  id: string;
  label: string;
  state: ZaloState;
  stateMessage?: string;
  zaloUid?: string;
  displayName?: string;
  avatar?: string;
  botEnabled: boolean;
  autoConnect: boolean;
  hasSession: boolean;
  lastConnectedAt?: string | null;
  reconnectAttempts: number;
  /** Số thứ tự tài khoản (#1, #2...) */
  seq: number;
  /** Màu nhận diện tài khoản (#rrggbb) */
  color: string;
}

/** Bảng màu nhận diện tài khoản (tương phản tốt trên nền tối & sáng) */
export const ACCOUNT_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#a855f7", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#14b8a6"] as const;
export const accountColorFor = (seq: number) => ACCOUNT_COLORS[(Math.max(1, seq) - 1) % ACCOUNT_COLORS.length]!;

export interface ZaloStatusEvent {
  accountId: string;
  state: ZaloState;
  message?: string;
  displayName?: string;
  avatar?: string;
  zaloUid?: string;
}

export interface ZaloQrEvent {
  accountId: string;
  /** base64 PNG (không gồm prefix data:) hoặc null khi hết hạn */
  image: string | null;
  expiresAt?: string;
  scanned?: { displayName: string; avatar: string };
}

export interface ApprovalDTO {
  id: string;
  kind: ApprovalKind;
  accountId: string;
  conversationId: string;
  conversationName?: string;
  status: ApprovalStatus;
  draft: string;
  reason?: string;
  sourceText?: string;
  sources?: string[];
  createdAt: string;
}

export interface NotificationEvent {
  level: "info" | "warning" | "error";
  title: string;
  message: string;
  conversationId?: string;
  at: string;
}

/** Tên sự kiện Socket.IO */
export const SOCKET_EVENTS = {
  zaloStatus: "zalo:status",
  zaloQr: "zalo:qr",
  messageNew: "message:new",
  messageUpdated: "message:updated",
  conversationUpdated: "conversation:updated",
  approvalNew: "approval:new",
  approvalUpdated: "approval:updated",
  aiJob: "ai:job",
  notification: "notification",
  botStatus: "bot:status",
  botPolicy: "bot:policy",
  guardian: "guardian:event",
} as const;

export interface AiJobEvent {
  conversationId: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  error?: string;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

// ================= BOT ACCESS CONTROL =================
export const BOT_RESPONSE_MODES = ["OFF", "AUTO", "MENTION", "KEYWORD", "APPROVAL", "SUGGEST", "MANUAL"] as const;
export type BotResponseMode = (typeof BOT_RESPONSE_MODES)[number];
export type BotThreadType = "USER" | "GROUP";
export const BOT_MEMBER_ACCESS = ["all", "admins", "whitelist"] as const;
export type BotMemberAccess = (typeof BOT_MEMBER_ACCESS)[number];

/** Mã lý do BOT không phản hồi (hiển thị trên Dashboard) */
export const BOT_REASONS = {
  MASTER_BOT_OFF: "MASTER BOT OFF",
  ACCOUNT_DISABLED: "ACCOUNT DISABLED",
  GROUP_DISABLED: "GROUP DISABLED",
  CONTACT_DISABLED: "CONTACT DISABLED",
  USER_BLOCKED: "USER BLOCKED",
  USER_NOT_ALLOWED: "USER NOT ALLOWED",
  STRANGER_BLOCKED: "STRANGER BLOCKED",
  PRIVATE_CONTACT: "PRIVATE CONTACT",
  MENTION_REQUIRED: "MENTION REQUIRED",
  KEYWORD_NOT_MATCHED: "KEYWORD NOT MATCHED",
  BLOCKED_KEYWORD: "BLOCKED KEYWORD",
  OUTSIDE_SCHEDULE: "OUTSIDE SCHEDULE",
  HUMAN_TAKEOVER: "HUMAN TAKEOVER",
  RATE_LIMITED: "RATE LIMITED",
  DUPLICATE_MESSAGE: "DUPLICATE MESSAGE",
  SELF_MESSAGE: "SELF MESSAGE",
  AI_PROVIDER_ERROR: "AI PROVIDER ERROR",
  ACCOUNT_OFFLINE: "ACCOUNT OFFLINE",
} as const;
export type BotReason = keyof typeof BOT_REASONS;

export interface BotScheduleSlot {
  /** 0 = Chủ nhật ... 6 = Thứ bảy */
  days: number[];
  start: string;
  end: string;
}

export interface BotPolicyDTO {
  id: string;
  accountId: string;
  threadId: string;
  threadType: BotThreadType;
  enabled: boolean;
  responseMode: BotResponseMode;
  memberAccess: BotMemberAccess;
  allowedUserIds: string[];
  blockedUserIds: string[];
  allowedKeywords: string[];
  blockedKeywords: string[];
  personaId: string | null;
  providerId: string | null;
  modelId: string;
  customSystemPrompt: string;
  memoryEnabled: boolean;
  knowledgeBaseIds: string[];
  mentionRequired: boolean;
  debounceMs: number | null;
  cooldownMs: number | null;
  maxRepliesPerMinute: number | null;
  maxRepliesPerHour: number | null;
  scheduleEnabled: boolean;
  schedule: BotScheduleSlot[];
  timezone: string;
  /** null = không tiếp quản; năm 9999 = tạm dừng đến khi bật lại thủ công */
  humanTakeoverUntil: string | null;
  updatedAt?: string;
}

export interface BotDecisionDTO {
  allowed: boolean;
  reason?: BotReason;
  detail?: string;
  stage: "pre_ai" | "pre_send";
  at: string;
}

export interface BotStatusDTO {
  masterEnabled: boolean;
  blockStrangers: boolean;
  whitelistEnforced: boolean;
  globalWhitelist: string[];
  globalBlacklist: string[];
  takeoverMinutes: number;
  accounts: { id: string; label: string; botEnabled: boolean; state: ZaloState }[];
  counts: { groupsOn: number; groupsTotal: number; usersOn: number; usersTotal: number; takeovers: number };
  updatedAt: string;
}

export const INDEFINITE_TAKEOVER = "9999-12-31T00:00:00.000Z";

// ================= GROUP GUARDIAN =================
/** OFF: tắt · MANUAL: chỉ phát hiện + ghi nhận, quản trị viên tự xử lý trên Dashboard · AUTO: tự xử lý theo hình thức phạt */
export const GUARD_MODES = ["OFF", "MANUAL", "AUTO"] as const;
export type GuardMode = (typeof GUARD_MODES)[number];

export const GUARD_FEATURES = [
  "antiSpam",
  "antiLink",
  "badWords",
  "sensitiveImage",
  "textOnly",
  "recallDetect",
  "memberApproval",
  "welcome",
  "leaveNotice",
  "protectInfo",
] as const;
export type GuardFeature = (typeof GUARD_FEATURES)[number];

/** Hình thức xử phạt khi vi phạm */
export const GUARD_PENALTIES = ["none", "delete", "warn", "delete_warn", "kick", "ban"] as const;
export type GuardPenalty = (typeof GUARD_PENALTIES)[number];
export const GUARD_PENALTY_LABEL: Record<GuardPenalty, string> = {
  none: "Chỉ ghi nhận",
  delete: "Xóa tin nhắn",
  warn: "Cảnh cáo",
  delete_warn: "Xóa tin + cảnh cáo",
  kick: "Mời ra khỏi nhóm",
  ban: "Chặn khỏi nhóm (ban)",
};

export interface GuardFeatureInfo {
  label: string;
  desc: string;
  /** Có hình thức xử phạt (vi phạm nội dung) */
  hasPenalty: boolean;
  /** Giới hạn của zca-js / Zalo cần hiển thị cho quản trị viên */
  limit?: string;
}
export const GUARD_FEATURE_INFO: Record<GuardFeature, GuardFeatureInfo> = {
  antiSpam: { label: "Chống spam", desc: "Gửi quá nhiều tin trong thời gian ngắn hoặc lặp lại cùng nội dung.", hasPenalty: true },
  antiLink: { label: "Chặn link / quảng cáo", desc: "Tin chứa đường link (trừ tên miền cho phép), link mời nhóm Zalo hoặc từ khóa quảng cáo.", hasPenalty: true },
  badWords: { label: "Lọc nội dung tiêu cực / chửi tục", desc: "Tin chứa từ khóa cấm (danh sách mặc định + từ khóa tự thêm).", hasPenalty: true },
  sensitiveImage: {
    label: "Ảnh nhạy cảm",
    desc: "Phân loại ảnh bằng Gemini Vision.",
    hasPenalty: true,
    limit: "zca-js không có nhận diện ảnh. Cần provider Google Gemini đang bật; ảnh được gửi lên Google để phân loại.",
  },
  textOnly: { label: "Chỉ cho phép văn bản", desc: "Ảnh, video, file, sticker, ghi âm... bị coi là vi phạm.", hasPenalty: true },
  recallDetect: {
    label: "Phát hiện thu hồi tin nhắn",
    desc: "Ghi lại nội dung tin bị thu hồi. AUTO: đăng lại thông báo kèm nội dung vào nhóm.",
    hasPenalty: false,
    limit: "Chỉ thấy được nội dung những tin đã nhận khi server đang chạy.",
  },
  memberApproval: {
    label: "Duyệt thành viên",
    desc: "Yêu cầu tham gia nhóm. AUTO: tự duyệt (từ chối người trong blacklist). MANUAL: duyệt trên Dashboard.",
    hasPenalty: false,
    limit: "Cần bật \"Duyệt thành viên\" trong cài đặt nhóm và tài khoản BOT là trưởng/phó nhóm.",
  },
  welcome: { label: "Chào thành viên mới", desc: "Gửi lời chào (tag tên) khi có người vào nhóm.", hasPenalty: false },
  leaveNotice: { label: "Thông báo rời nhóm", desc: "Gửi thông báo khi thành viên rời hoặc bị mời ra khỏi nhóm.", hasPenalty: false },
  protectInfo: {
    label: "Bảo vệ tên & ảnh nhóm",
    desc: "Người không phải trưởng/phó đổi tên hoặc ảnh nhóm => AUTO: khôi phục theo bản đã lưu.",
    hasPenalty: false,
    limit: "Nên bật thêm \"Chặn thành viên đổi tên & ảnh nhóm\" (blockName) trong cài đặt nhóm – đó là bảo vệ gốc của Zalo.",
  },
};

export interface GuardFeatureConfig {
  mode: GuardMode;
  penalty: GuardPenalty;
  params: Record<string, number | string | boolean>;
}

export interface GroupGuardDTO {
  accountId: string;
  groupId: string;
  /** Công tắc tổng Group Guardian của nhóm (độc lập với AI Chat) */
  enabled: boolean;
  features: Record<GuardFeature, GuardFeatureConfig>;
  /** Số lần cảnh cáo tối đa trước khi áp dụng warnLimitAction */
  warnLimit: number;
  warnLimitAction: "none" | "kick" | "ban";
  /** Cảnh cáo được tính trong N giờ gần nhất */
  warnWindowHours: number;
  whitelistUsers: string[];
  blacklistUsers: string[];
  bannedKeywords: string[];
  allowedDomains: string[];
  blockedDomains: string[];
  protectedName?: string | null;
  protectedAvatar: boolean;
  updatedAt?: string | null;
}

export type GuardViolationStatus = "pending" | "actioned" | "dismissed" | "failed";
export interface GuardViolationDTO {
  id: string;
  accountId: string;
  groupId: string;
  groupName?: string;
  userId: string;
  userName?: string;
  feature: GuardFeature;
  detail: string;
  excerpt?: string;
  messageId?: string | null;
  status: GuardViolationStatus;
  action?: GuardPenalty | null;
  error?: string | null;
  createdAt: string;
}

export interface GuardLogDTO {
  id: string;
  accountId: string;
  groupId: string;
  type: string;
  level: "info" | "warning" | "error";
  message: string;
  actorId?: string | null;
  targetIds: string[];
  createdAt: string;
}

export type GuardRepeat = "none" | "daily" | "weekly";
export interface GuardScheduleDTO {
  id: string;
  accountId: string;
  groupId: string;
  text: string;
  mentionAll: boolean;
  repeat: GuardRepeat;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastError?: string | null;
}

export type GroupRole = "owner" | "deputy" | "member";
export interface GroupMemberDTO {
  id: string;
  name: string;
  avatar?: string;
  role: GroupRole;
}
export interface GroupAdminInfoDTO {
  accountId: string;
  groupId: string;
  name: string;
  avatar?: string;
  desc?: string;
  totalMember: number;
  ownerId: string;
  adminIds: string[];
  ownUid: string;
  /** Vai trò của tài khoản BOT trong nhóm – quyết định thao tác nào khả dụng */
  botRole: GroupRole;
  setting: Record<string, number>;
  members: GroupMemberDTO[];
  hasMoreMember: boolean;
  isCommunity: boolean;
}

export interface GuardianEvent {
  kind: "log" | "violation" | "config";
  accountId: string;
  groupId: string;
  log?: GuardLogDTO;
  violation?: GuardViolationDTO;
}
