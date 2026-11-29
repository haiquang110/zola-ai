import mongoose, { Schema, type InferSchemaType, type Types } from "mongoose";
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, BOT_MEMBER_ACCESS, BOT_RESPONSE_MODES, MEMORY_KINDS, PROVIDER_TYPES, ROLES, ZALO_STATES } from "@qza/shared";
const opts = { timestamps: true, versionKey: false } as const;
const DAY = 86400;

// ---------- admins ----------
const adminSchema = new Schema(
  {
    username: { type: String, required: true, unique: true, lowercase: true, trim: true },
    displayName: { type: String, default: "" },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: "operator" },
    disabled: { type: Boolean, default: false },
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: Date,
  },
  { ...opts, collection: "admins" },
);
export const Admin = mongoose.model("Admin", adminSchema);

// ---------- zalo_accounts ----------
const zaloAccountSchema = new Schema(
  {
    label: { type: String, required: true },
    zaloUid: { type: String, index: { unique: true, sparse: true } },
    displayName: String,
    avatar: String,
    state: { type: String, enum: ZALO_STATES, default: "DISCONNECTED" },
    stateMessage: String,
    /** Cho phép BOT chạy trên tài khoản này */
    botEnabled: { type: Boolean, default: true },
    personaId: { type: Schema.Types.ObjectId, ref: "AiPersona", default: null },
    autoConnect: { type: Boolean, default: true },
    lastConnectedAt: Date,
    reconnectAttempts: { type: Number, default: 0 },
    /** Số thứ tự hiển thị (#1, #2...) để phân biệt danh bạ/tin nhắn thuộc tài khoản nào */
    seq: { type: Number },
    /** Màu nhận diện (#rrggbb) */
    color: { type: String },
  },
  { ...opts, collection: "zalo_accounts" },
);
zaloAccountSchema.index({ state: 1 });
export const ZaloAccount = mongoose.model("ZaloAccount", zaloAccountSchema);

// ---------- zalo_sessions (credentials mã hóa AES-256-GCM) ----------
const zaloSessionSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true, unique: true },
    encrypted: { type: String, required: true, select: false },
    lastValidatedAt: Date,
  },
  { ...opts, collection: "zalo_sessions" },
);
export const ZaloSession = mongoose.model("ZaloSession", zaloSessionSchema);

// ---------- contacts ----------
const contactSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    zaloUid: { type: String, required: true },
    displayName: { type: String, default: "" },
    zaloName: String,
    avatar: String,
    isFriend: { type: Boolean, default: false },
    tags: { type: [String], default: [] },
    /** Đánh dấu riêng tư: BOT không bao giờ phản hồi */
    isPrivate: { type: Boolean, default: false },
    customerStatus: { type: String, enum: ["new", "lead", "customer", "vip", "inactive", "blocked"], default: "new" },
    preferences: { type: [String], default: [] },
    lastInteractionAt: Date,
    stats: {
      messagesIn: { type: Number, default: 0 },
      messagesOut: { type: Number, default: 0 },
    },
  },
  { ...opts, collection: "contacts" },
);
contactSchema.index({ accountId: 1, zaloUid: 1 }, { unique: true });
contactSchema.index({ accountId: 1, displayName: 1 });
contactSchema.index({ tags: 1 });
export const Contact = mongoose.model("Contact", contactSchema);

// ---------- conversations ----------
const conversationSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    threadId: { type: String, required: true },
    kind: { type: String, enum: ["user", "group"], required: true },
    name: { type: String, default: "" },
    avatar: String,
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
    lastMessageText: String,
    lastMessageAt: Date,
    unreadCount: { type: Number, default: 0 },
    messageCount: { type: Number, default: 0 },
    needsAttention: { type: Boolean, default: false },
    tags: { type: [String], default: [] },
    /** Nhóm: admin/creator lấy từ getGroupInfo (để kiểm tra quyền gọi BOT) */
    groupAdminIds: { type: [String], default: [] },
    totalMember: Number,
    lastAutoReplyAt: Date,
    lastBotDecision: { allowed: Boolean, reason: String, detail: String, stage: String, at: Date },
  },
  { ...opts, collection: "conversations" },
);
conversationSchema.index({ accountId: 1, kind: 1, threadId: 1 }, { unique: true });
conversationSchema.index({ accountId: 1, lastMessageAt: -1 });
conversationSchema.index({ needsAttention: 1 });
export const Conversation = mongoose.model("Conversation", conversationSchema);

// ---------- messages ----------
const attachmentSchema = new Schema(
  {
    kind: String,
    url: String,
    thumbUrl: String,
    name: String,
    size: Number,
    /** Ảnh xem trước tạo từ file ảnh/video (xem modules/media) */
    preview: { status: String, from: String, url: String, error: String },
  },
  { _id: false },
);
const messageSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    msgId: { type: String, required: true },
    cliMsgId: String,
    direction: { type: String, enum: ["in", "out"], required: true },
    origin: { type: String, enum: ["contact", "manual", "ai", "automation", "phone", "guardian"], required: true },
    kind: { type: String, default: "text" },
    senderId: { type: String, required: true },
    senderName: String,
    text: { type: String, default: "" },
    attachments: { type: [attachmentSchema], default: [] },
    quote: { msgId: String, text: String, senderName: String },
    mentions: { type: [String], default: [] },
    /** Dữ liệu TMessage gốc (đã lọc) để reply/reaction qua zca-js */
    raw: { type: Schema.Types.Mixed, select: false },
    /** Nội dung gốc của tin bị thu hồi (Group Guardian – phát hiện thu hồi) */
    recalledText: { type: String, select: false },
    recalledAt: Date,
    timestamp: { type: Date, required: true },
    status: { type: String, enum: ["received", "sent", "failed", "pending"], default: "received" },
    aiMeta: { providerId: String, model: String, latencyMs: Number, sources: [String] },
    sentBy: String,
  },
  { ...opts, collection: "messages" },
);
messageSchema.index({ accountId: 1, msgId: 1 }, { unique: true });
messageSchema.index({ conversationId: 1, timestamp: -1, _id: -1 });
messageSchema.index({ accountId: 1, timestamp: -1 });
messageSchema.index({ timestamp: -1 });
export const Message = mongoose.model("Message", messageSchema);

// ---------- ai_providers ----------
const aiProviderSchema = new Schema(
  {
    name: { type: String, required: true },
    type: { type: String, enum: PROVIDER_TYPES, required: true },
    baseUrl: { type: String, default: "" },
    apiKeyEnc: { type: String, select: false },
    defaultModel: { type: String, default: "" },
    enabled: { type: Boolean, default: true },
    isDefault: { type: Boolean, default: false },
    /** Thứ tự fallback (nhỏ hơn = ưu tiên) */
    priority: { type: Number, default: 100 },
    timeoutMs: { type: Number, default: 60000 },
    maxRetries: { type: Number, default: 1 },
    extraHeaders: { type: Map, of: String, default: {} },
  },
  { ...opts, collection: "ai_providers" },
);
export const AiProvider = mongoose.model("AiProvider", aiProviderSchema);

// ---------- ai_personas ----------
const aiPersonaSchema = new Schema(
  {
    name: { type: String, required: true },
    description: { type: String, default: "" },
    systemPrompt: { type: String, default: "" },
    style: { type: String, default: "thân thiện, lịch sự" },
    addressing: { type: String, default: "xưng 'em', gọi khách là 'anh/chị'" },
    language: { type: String, default: "vi" },
    responseLength: { type: String, enum: ["short", "medium", "long"], default: "short" },
    temperature: { type: Number, default: 0.5, min: 0, max: 2 },
    providerId: { type: Schema.Types.ObjectId, ref: "AiProvider", default: null },
    model: { type: String, default: "" },
    knowledgeDocumentIds: { type: [Schema.Types.ObjectId], default: [] },
    knowledgeCategories: { type: [String], default: [] },
    allowedRules: { type: [String], default: [] },
    forbiddenRules: { type: [String], default: [] },
    handoffConditions: { type: [String], default: [] },
    handoffKeywords: { type: [String], default: [] },
    isDefault: { type: Boolean, default: false },
  },
  { ...opts, collection: "ai_personas" },
);
export const AiPersona = mongoose.model("AiPersona", aiPersonaSchema);

// ---------- ai_memories ----------
const aiMemorySchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
    kind: { type: String, enum: MEMORY_KINDS, default: "long" },
    content: { type: String, required: true },
    source: { type: String, enum: ["ai", "admin"], default: "ai" },
    /** TTL cho dữ liệu tạm (short-term) */
    expiresAt: { type: Date, default: null },
  },
  { ...opts, collection: "ai_memories" },
);
aiMemorySchema.index({ accountId: 1, conversationId: 1, kind: 1, updatedAt: -1 });
aiMemorySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const AiMemory = mongoose.model("AiMemory", aiMemorySchema);

// ---------- conversation_summaries ----------
const summarySchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true, unique: true },
    summary: { type: String, default: "" },
    upToMessageAt: Date,
    messageCount: { type: Number, default: 0 },
  },
  { ...opts, collection: "conversation_summaries" },
);
export const ConversationSummary = mongoose.model("ConversationSummary", summarySchema);

// ---------- knowledge_documents / knowledge_chunks ----------
const knowledgeDocSchema = new Schema(
  {
    title: { type: String, required: true },
    category: { type: String, default: "general" },
    sourceType: { type: String, enum: ["text", "txt", "markdown", "pdf", "json", "faq"], default: "text" },
    content: { type: String, default: "", select: false },
    personaIds: { type: [Schema.Types.ObjectId], default: [] },
    tags: { type: [String], default: [] },
    enabled: { type: Boolean, default: true },
    chunkCount: { type: Number, default: 0 },
    charCount: { type: Number, default: 0 },
  },
  { ...opts, collection: "knowledge_documents" },
);
knowledgeDocSchema.index({ category: 1 });
knowledgeDocSchema.index({ title: "text", tags: "text" }, { default_language: "none" });
export const KnowledgeDocument = mongoose.model("KnowledgeDocument", knowledgeDocSchema);

const knowledgeChunkSchema = new Schema(
  {
    documentId: { type: Schema.Types.ObjectId, ref: "KnowledgeDocument", required: true },
    index: { type: Number, required: true },
    text: { type: String, required: true },
    /** bản không dấu để tìm kiếm tiếng Việt */
    searchText: { type: String, required: true },
    category: String,
    personaIds: { type: [Schema.Types.ObjectId], default: [] },
    enabled: { type: Boolean, default: true },
  },
  { ...opts, collection: "knowledge_chunks" },
);
knowledgeChunkSchema.index({ documentId: 1, index: 1 }, { unique: true });
knowledgeChunkSchema.index({ searchText: "text" }, { default_language: "none" });
export const KnowledgeChunk = mongoose.model("KnowledgeChunk", knowledgeChunkSchema);

// ---------- automation_rules ----------
const automationRuleSchema = new Schema(
  {
    name: { type: String, required: true },
    enabled: { type: Boolean, default: true },
    priority: { type: Number, default: 100 },
    trigger: { type: String, enum: AUTOMATION_TRIGGERS, required: true },
    conditions: {
      accountIds: { type: [String], default: [] },
      conversationIds: { type: [String], default: [] },
      contactIds: { type: [String], default: [] },
      contactTags: { type: [String], default: [] },
      keywords: { type: [String], default: [] },
      messageKinds: { type: [String], default: [] },
      aiModes: { type: [String], default: [] },
      threadKinds: { type: [String], default: [] },
      customerStatuses: { type: [String], default: [] },
      timeRange: { start: String, end: String, days: [Number] },
    },
    actions: [
      {
        _id: false,
        type: { type: String, enum: AUTOMATION_ACTIONS, required: true },
        text: String,
        tag: String,
        mode: String,
        minutes: Number,
        /** add_reaction: khóa trong AUTO_REACTIONS */
        icon: String,
      },
    ],
    stopProcessing: { type: Boolean, default: false },
    /** Không lặp lại hành động cho cùng cuộc trò chuyện trong khoảng này (phút) */
    cooldownMinutes: { type: Number, default: 60 },
    lastFiredAt: { type: Map, of: Date, default: {} },
    fireCount: { type: Number, default: 0 },
  },
  { ...opts, collection: "automation_rules" },
);
export const AutomationRule = mongoose.model("AutomationRule", automationRuleSchema);

// ---------- approval_requests ----------
const approvalSchema = new Schema(
  {
    kind: { type: String, enum: ["approval", "suggestion"], required: true },
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    status: { type: String, enum: ["pending", "approved", "rejected", "sent", "failed", "expired"], default: "pending" },
    draft: { type: String, required: true },
    reason: String,
    sourceText: String,
    sourceMessageIds: { type: [String], default: [] },
    sources: { type: [String], default: [] },
    providerId: String,
    model: String,
    decidedBy: String,
    decidedAt: Date,
    sentMessageId: String,
    error: String,
  },
  { ...opts, collection: "approval_requests" },
);
approvalSchema.index({ status: 1, createdAt: -1 });
approvalSchema.index({ conversationId: 1, status: 1 });
export const ApprovalRequest = mongoose.model("ApprovalRequest", approvalSchema);

// ---------- customer_notes ----------
const noteSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    contactId: { type: Schema.Types.ObjectId, ref: "Contact", default: null },
    text: { type: String, required: true },
    authorName: String,
    source: { type: String, enum: ["admin", "automation", "ai"], default: "admin" },
  },
  { ...opts, collection: "customer_notes" },
);
noteSchema.index({ conversationId: 1, createdAt: -1 });
export const CustomerNote = mongoose.model("CustomerNote", noteSchema);

// ---------- system_settings ----------
const settingSchema = new Schema(
  { key: { type: String, required: true, unique: true }, value: Schema.Types.Mixed },
  { ...opts, collection: "system_settings" },
);
export const SystemSetting = mongoose.model("SystemSetting", settingSchema);

// ---------- audit_logs ----------
const auditSchema = new Schema(
  {
    actorId: String,
    actorName: String,
    action: { type: String, required: true },
    target: String,
    meta: Schema.Types.Mixed,
    ip: String,
    at: { type: Date, default: Date.now },
  },
  { versionKey: false, collection: "audit_logs" },
);
auditSchema.index({ at: -1 });
auditSchema.index({ at: 1 }, { expireAfterSeconds: 180 * DAY });
export const AuditLog = mongoose.model("AuditLog", auditSchema);

// ---------- ai_usage_logs ----------
const usageSchema = new Schema(
  {
    providerId: String,
    providerType: String,
    model: String,
    purpose: String,
    accountId: String,
    conversationId: String,
    latencyMs: Number,
    promptTokens: Number,
    completionTokens: Number,
    success: Boolean,
    error: String,
    at: { type: Date, default: Date.now },
  },
  { versionKey: false, collection: "ai_usage_logs" },
);
usageSchema.index({ at: -1 });
usageSchema.index({ at: 1 }, { expireAfterSeconds: 90 * DAY });
export const AiUsageLog = mongoose.model("AiUsageLog", usageSchema);

// ---------- jobs ----------
const jobSchema = new Schema(
  {
    type: { type: String, enum: ["ai_reply", "summarize"], required: true },
    accountId: { type: Schema.Types.ObjectId, required: true },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, enum: ["queued", "running", "done", "failed", "cancelled"], default: "queued" },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 2 },
    runAfter: { type: Date, default: Date.now },
    payload: Schema.Types.Mixed,
    lastError: String,
    startedAt: Date,
    finishedAt: Date,
  },
  { ...opts, collection: "jobs" },
);
jobSchema.index({ status: 1, runAfter: 1 });
jobSchema.index({ conversationId: 1, status: 1 });
jobSchema.index({ finishedAt: 1 }, { expireAfterSeconds: 7 * DAY });
export const Job = mongoose.model("Job", jobSchema);

// ---------- error_logs ----------
const errorLogSchema = new Schema(
  {
    source: { type: String, required: true },
    message: { type: String, required: true },
    stack: String,
    meta: Schema.Types.Mixed,
    at: { type: Date, default: Date.now },
  },
  { versionKey: false, collection: "error_logs" },
);
errorLogSchema.index({ at: -1 });
errorLogSchema.index({ at: 1 }, { expireAfterSeconds: 30 * DAY });
export const ErrorLog = mongoose.model("ErrorLog", errorLogSchema);

export type ConversationDoc = InferSchemaType<typeof conversationSchema> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export type MessageDoc = InferSchemaType<typeof messageSchema> & { _id: Types.ObjectId };
export type PersonaDoc = InferSchemaType<typeof aiPersonaSchema> & { _id: Types.ObjectId };
export type ProviderDoc = InferSchemaType<typeof aiProviderSchema> & { _id: Types.ObjectId };
export type ContactDoc = InferSchemaType<typeof contactSchema> & { _id: Types.ObjectId };
export type AccountDoc = InferSchemaType<typeof zaloAccountSchema> & { _id: Types.ObjectId };
export type RuleDoc = InferSchemaType<typeof automationRuleSchema> & { _id: Types.ObjectId };
export type ApprovalDoc = InferSchemaType<typeof approvalSchema> & { _id: Types.ObjectId; createdAt: Date };

// ---------- bot_policies ----------
const scheduleSlotSchema = new Schema({ days: { type: [Number], default: [] }, start: String, end: String }, { _id: false });
const botPolicySchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    threadId: { type: String, required: true },
    threadType: { type: String, enum: ["USER", "GROUP"], required: true },
    enabled: { type: Boolean, default: false },
    responseMode: { type: String, enum: BOT_RESPONSE_MODES, default: "SUGGEST" },
    memberAccess: { type: String, enum: BOT_MEMBER_ACCESS, default: "all" },
    allowedUserIds: { type: [String], default: [] },
    blockedUserIds: { type: [String], default: [] },
    allowedKeywords: { type: [String], default: [] },
    blockedKeywords: { type: [String], default: [] },
    personaId: { type: Schema.Types.ObjectId, ref: "AiPersona", default: null },
    providerId: { type: Schema.Types.ObjectId, ref: "AiProvider", default: null },
    modelId: { type: String, default: "" },
    customSystemPrompt: { type: String, default: "" },
    memoryEnabled: { type: Boolean, default: true },
    knowledgeBaseIds: { type: [Schema.Types.ObjectId], default: [] },
    mentionRequired: { type: Boolean, default: false },
    debounceMs: { type: Number, default: null },
    cooldownMs: { type: Number, default: null },
    maxRepliesPerMinute: { type: Number, default: null },
    maxRepliesPerHour: { type: Number, default: null },
    scheduleEnabled: { type: Boolean, default: false },
    schedule: { type: [scheduleSlotSchema], default: [] },
    timezone: { type: String, default: "Asia/Ho_Chi_Minh" },
    humanTakeoverUntil: { type: Date, default: null },
  },
  { ...opts, collection: "bot_policies" },
);
botPolicySchema.index({ accountId: 1, threadId: 1, threadType: 1 }, { unique: true });
botPolicySchema.index({ enabled: 1, threadType: 1 });
export const BotPolicy = mongoose.model("BotPolicy", botPolicySchema);
export type BotPolicyDoc = InferSchemaType<typeof botPolicySchema> & { _id: Types.ObjectId; updatedAt: Date };

// ---------- bot_logs (nhật ký quyết định BOT – KHÔNG chứa nội dung tin nhắn) ----------
const botLogSchema = new Schema(
  {
    accountId: String,
    conversationId: String,
    threadId: String,
    threadType: String,
    senderId: String,
    msgId: String,
    stage: String,
    allowed: Boolean,
    reason: String,
    detail: String,
    at: { type: Date, default: Date.now },
  },
  { versionKey: false, collection: "bot_logs" },
);
botLogSchema.index({ at: -1 });
botLogSchema.index({ conversationId: 1, at: -1 });
botLogSchema.index({ at: 1 }, { expireAfterSeconds: 14 * DAY });
export const BotLog = mongoose.model("BotLog", botLogSchema);

// ================= GROUP GUARDIAN =================
// ---------- group_guards: cấu hình bảo vệ độc lập cho từng nhóm ----------
const guardFeatureSchema = new Schema(
  {
    mode: { type: String, enum: ["OFF", "MANUAL", "AUTO"], default: "OFF" },
    penalty: { type: String, enum: ["none", "delete", "warn", "delete_warn", "kick", "ban"], default: "none" },
    params: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false },
);
const groupGuardSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    groupId: { type: String, required: true },
    enabled: { type: Boolean, default: false },
    features: { type: Map, of: guardFeatureSchema, default: {} },
    warnLimit: { type: Number, default: 3 },
    warnLimitAction: { type: String, enum: ["none", "kick", "ban"], default: "none" },
    warnWindowHours: { type: Number, default: 24 },
    whitelistUsers: { type: [String], default: [] },
    blacklistUsers: { type: [String], default: [] },
    bannedKeywords: { type: [String], default: [] },
    allowedDomains: { type: [String], default: [] },
    blockedDomains: { type: [String], default: [] },
    protectedName: { type: String, default: null },
    /** Ảnh nhóm đã lưu (storage/guard/<accountId>-<groupId>.jpg) */
    protectedAvatar: { type: Boolean, default: false },
  },
  { ...opts, collection: "group_guards" },
);
groupGuardSchema.index({ accountId: 1, groupId: 1 }, { unique: true });
export const GroupGuard = mongoose.model("GroupGuard", groupGuardSchema);

// ---------- guard_violations: lịch sử vi phạm & xử phạt ----------
const guardViolationSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    groupId: { type: String, required: true },
    userId: { type: String, required: true },
    userName: String,
    feature: { type: String, required: true },
    detail: { type: String, default: "" },
    excerpt: String,
    messageId: { type: Schema.Types.ObjectId, ref: "Message", default: null },
    status: { type: String, enum: ["pending", "actioned", "dismissed", "failed"], default: "pending" },
    action: { type: String, default: null },
    /** Lần cảnh cáo được tính vào giới hạn */
    warned: { type: Boolean, default: false },
    error: String,
    resolvedBy: String,
  },
  { ...opts, collection: "guard_violations" },
);
guardViolationSchema.index({ accountId: 1, groupId: 1, createdAt: -1 });
guardViolationSchema.index({ accountId: 1, groupId: 1, userId: 1, warned: 1, createdAt: -1 });
guardViolationSchema.index({ status: 1, createdAt: -1 });
guardViolationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * DAY });
export const GuardViolation = mongoose.model("GuardViolation", guardViolationSchema);

// ---------- guard_logs: sự kiện nhóm & hành động quản trị ----------
const guardLogSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    groupId: { type: String, required: true },
    type: { type: String, required: true },
    level: { type: String, enum: ["info", "warning", "error"], default: "info" },
    message: { type: String, default: "" },
    actorId: String,
    targetIds: { type: [String], default: [] },
  },
  { ...opts, collection: "guard_logs" },
);
guardLogSchema.index({ accountId: 1, groupId: 1, createdAt: -1 });
guardLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * DAY });
export const GuardLog = mongoose.model("GuardLog", guardLogSchema);

// ---------- guard_schedules: hẹn giờ gửi thông báo vào nhóm ----------
const guardScheduleSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: "ZaloAccount", required: true },
    groupId: { type: String, required: true },
    text: { type: String, required: true },
    mentionAll: { type: Boolean, default: false },
    repeat: { type: String, enum: ["none", "daily", "weekly"], default: "none" },
    enabled: { type: Boolean, default: true },
    nextRunAt: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastError: String,
    createdBy: String,
  },
  { ...opts, collection: "guard_schedules" },
);
guardScheduleSchema.index({ enabled: 1, nextRunAt: 1 });
guardScheduleSchema.index({ accountId: 1, groupId: 1 });
export const GuardSchedule = mongoose.model("GuardSchedule", guardScheduleSchema);

