import { EventEmitter } from "node:events";
import type { AiJobEvent, ApprovalDTO, GuardianEvent, BotDecisionDTO, BotPolicyDTO, BotStatusDTO, ConversationDTO, MessageDTO, NotificationEvent, ZaloQrEvent, ZaloStatusEvent } from "@qza/shared";
import type { NormalizedIncoming } from "../modules/zalo/zalo.normalize.js";
import type { NormalizedGroupEvent } from "../modules/zalo/zalo.session.js";

/** Sự kiện nội bộ (event-driven) giữa các module */
export interface BusEvents {
  "zalo.status": [ZaloStatusEvent];
  "zalo.qr": [ZaloQrEvent];
  /** Tin nhắn thô từ Gateway đã chuẩn hóa (chưa lưu) */
  "zalo.message": [NormalizedIncoming];
  "zalo.undo": [{ accountId: string; threadId: string; msgId: string }];
  /** Sự kiện nhóm (vào/rời, đổi tên, duyệt thành viên...) */
  "zalo.group_event": [NormalizedGroupEvent];
  /** Tin nhắn bị thu hồi (kèm nội dung gốc nếu đã lưu) */
  "chat.message.recalled": [{ message: MessageDTO; originalText: string; kind: string }];
  /** Group Guardian: log / vi phạm / cấu hình thay đổi */
  "guardian.event": [GuardianEvent];
  /** Tin nhắn đã lưu (mới, không trùng) */
  "chat.message.saved": [{ message: MessageDTO; conversation: ConversationDTO; isNewConversation: boolean; backfill?: boolean }];
  "chat.message.updated": [MessageDTO];
  "chat.conversation.updated": [ConversationDTO];
  /** Quản trị viên gửi tin thủ công -> hủy job AI */
  "chat.manual.sent": [{ accountId: string; conversationId: string }];
  "approval.new": [ApprovalDTO];
  "approval.updated": [ApprovalDTO];
  "ai.job": [AiJobEvent];
  notify: [NotificationEvent];
  "bot.status": [BotStatusDTO];
  "bot.policy": [BotPolicyDTO];
  "bot.decision": [{ conversationId: string; decision: BotDecisionDTO }];
}

class TypedBus extends EventEmitter<BusEvents> {}
export const bus = new TypedBus();
bus.setMaxListeners(50);

export function notify(level: NotificationEvent["level"], title: string, message: string, conversationId?: string) {
  bus.emit("notify", { level, title, message, conversationId, at: new Date().toISOString() });
}
