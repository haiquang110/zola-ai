import { BOT_REASONS, type BotReason, type BotResponseMode, type ZaloState } from "@qza/shared";

export const ZALO_STATE_LABEL: Record<ZaloState, { label: string; tone: "success" | "warning" | "destructive" | "secondary" | "default" }> = {
  DISCONNECTED: { label: "Ngắt kết nối", tone: "secondary" },
  CONNECTING: { label: "Đang kết nối", tone: "default" },
  WAITING_QR: { label: "Chờ quét QR", tone: "warning" },
  QR_EXPIRED: { label: "QR hết hạn", tone: "warning" },
  AUTHENTICATED: { label: "Đã xác thực", tone: "default" },
  ONLINE: { label: "Online", tone: "success" },
  RECONNECTING: { label: "Đang kết nối lại", tone: "warning" },
  SESSION_EXPIRED: { label: "Phiên hết hạn", tone: "destructive" },
  ERROR: { label: "Lỗi", tone: "destructive" },
};

export const BOT_MODE_LABEL: Record<BotResponseMode, string> = {
  OFF: "OFF – Không trả lời",
  AUTO: "AUTO – Tự động trả lời",
  MENTION: "MENTION – Khi được nhắc",
  KEYWORD: "KEYWORD – Theo từ khóa",
  APPROVAL: "APPROVAL – Chờ duyệt",
  SUGGEST: "SUGGEST – Chỉ gợi ý",
  MANUAL: "MANUAL – Quản trị viên chat",
};
export const BOT_MODE_SHORT: Record<BotResponseMode, string> = {
  OFF: "OFF",
  AUTO: "AUTO",
  MENTION: "MENTION",
  KEYWORD: "KEYWORD",
  APPROVAL: "APPROVAL",
  SUGGEST: "SUGGEST",
  MANUAL: "MANUAL",
};

export const BOT_REASON_HINT: Record<BotReason, string> = {
  MASTER_BOT_OFF: "MASTER BOT đang tắt",
  ACCOUNT_DISABLED: "Tài khoản Zalo này không được phép chạy BOT",
  GROUP_DISABLED: "BOT đang tắt (hoặc chưa cấu hình) cho nhóm này",
  CONTACT_DISABLED: "BOT đang tắt (hoặc chưa cấu hình) cho người này",
  USER_BLOCKED: "Người gửi nằm trong blacklist",
  USER_NOT_ALLOWED: "Người gửi không thuộc danh sách được phép",
  STRANGER_BLOCKED: "Chặn phản hồi người lạ (không phải bạn bè)",
  PRIVATE_CONTACT: "Liên hệ được đánh dấu riêng tư",
  MENTION_REQUIRED: "Cần nhắc tên (@) BOT",
  KEYWORD_NOT_MATCHED: "Tin nhắn không chứa từ khóa cho phép",
  BLOCKED_KEYWORD: "Tin nhắn chứa từ khóa bị chặn",
  OUTSIDE_SCHEDULE: "Ngoài lịch hoạt động",
  HUMAN_TAKEOVER: "Quản trị viên đang tiếp quản",
  RATE_LIMITED: "Vượt giới hạn tần suất",
  DUPLICATE_MESSAGE: "Tin nhắn đã được xử lý",
  SELF_MESSAGE: "Tin do chính tài khoản gửi",
  AI_PROVIDER_ERROR: "AI provider lỗi",
  ACCOUNT_OFFLINE: "Tài khoản Zalo chưa online",
};

export const reasonLabel = (r?: string | null) => (r && r in BOT_REASONS ? BOT_REASONS[r as BotReason] : r ?? "");

export const DAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

export const PROVIDER_LABEL: Record<string, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  lmstudio: "LM Studio (local)",
  custom: "Custom (OpenAI-compatible)",
  codex_cli: "Codex CLI (OpenAI)",
  copilot_cli: "GitHub Copilot CLI",
  claude_cli: "Claude Code CLI",
};
