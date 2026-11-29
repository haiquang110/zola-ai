import { AUTO_REACTIONS, type AiMode, type AutoReaction, type AutomationTrigger, type MessageDTO, type ThreadKind } from "@qza/shared";
import { AutomationRule, Contact, Conversation, CustomerNote, Message, type BotPolicyDoc, type ContactDoc, type ConversationDoc, type RuleDoc } from "../../database/models.js";
import { decide, logDecision, takeover, threadTypeOf, updatePolicy } from "../bot/botPolicy.service.js";
import { errMsg } from "../../utils/errors.js";
import { notify } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { containsKeyword } from "../../utils/text.js";
import { BotBlockedError, checkSendRate, sendToConversation, emitConversation } from "../chat/chat.service.js";
import { inTimeRange, isOffHours, type SystemSettings } from "../system/settings.service.js";
import { zaloManager } from "../zalo/zalo.manager.js";

export interface AutomationContext {
  trigger: AutomationTrigger | "message";
  conv: ConversationDoc;
  message?: MessageDTO;
  contact?: ContactDoc | null;
  mode: AiMode;
  settings: SystemSettings;
  policy?: BotPolicyDoc | null;
}

export interface AutomationHooks {
  scheduleAi(conversationId: string, opts: { forced: boolean; forceMode?: AiMode; immediate?: boolean }): Promise<void>;
}
let hooks: AutomationHooks | null = null;
export function setAutomationHooks(h: AutomationHooks) {
  hooks = h;
}

let ruleCache: { at: number; rules: RuleDoc[] } | null = null;
export function invalidateRules() {
  ruleCache = null;
}
async function loadRules(): Promise<RuleDoc[]> {
  if (ruleCache && Date.now() - ruleCache.at < 30_000) return ruleCache.rules;
  const rules = await AutomationRule.find({ enabled: true }).sort({ priority: 1, createdAt: 1 }).lean<RuleDoc[]>();
  ruleCache = { at: Date.now(), rules };
  return rules;
}

function triggerMatches(rule: RuleDoc, ctx: AutomationContext): boolean {
  const t = rule.trigger as AutomationTrigger;
  if (ctx.trigger === "needs_support") return t === "needs_support";
  if (t === "needs_support") return false;
  const text = ctx.message?.text ?? "";
  switch (t) {
    case "message_received":
      return true;
    case "keyword":
      return !!containsKeyword(text, rule.conditions?.keywords ?? []);
    case "contact":
      return !!ctx.conv.contactId && (rule.conditions?.contactIds ?? []).includes(String(ctx.conv.contactId));
    case "group_message":
      return ctx.conv.kind === "group";
    case "off_hours":
      return isOffHours(ctx.settings);
    default:
      return false;
  }
}

function conditionsMatch(rule: RuleDoc, ctx: AutomationContext): boolean {
  const c = rule.conditions;
  if (!c) return true;
  const any = <T>(arr: T[] | undefined | null) => !!arr && arr.length > 0;
  if (any(c.accountIds) && !c.accountIds.includes(String(ctx.conv.accountId))) return false;
  if (any(c.conversationIds) && !c.conversationIds.includes(String(ctx.conv._id))) return false;
  if (any(c.threadKinds) && !c.threadKinds.includes(ctx.conv.kind)) return false;
  // "aiModes" = chế độ phản hồi BOT của thread (OFF nếu chưa cấu hình)
  if (any(c.aiModes) && !c.aiModes.includes(ctx.policy?.enabled ? ctx.policy.responseMode : "OFF")) return false;
  if (any(c.messageKinds) && ctx.message && !c.messageKinds.includes(ctx.message.kind)) return false;
  if (rule.trigger !== "keyword" && any(c.keywords) && !containsKeyword(ctx.message?.text ?? "", c.keywords)) return false;
  if (any(c.contactTags)) {
    const tags = new Set([...(ctx.contact?.tags ?? []), ...(ctx.conv.tags ?? [])]);
    if (!c.contactTags.some((t) => tags.has(t))) return false;
  }
  if (any(c.customerStatuses) && !c.customerStatuses.includes(ctx.contact?.customerStatus ?? "new")) return false;
  if (c.timeRange?.start && c.timeRange?.end) {
    const now = new Date();
    if (any(c.timeRange.days) && !c.timeRange.days.includes(now.getDay())) return false;
    if (!inTimeRange(now, c.timeRange.start, c.timeRange.end)) return false;
  }
  return true;
}

function render(tpl: string, ctx: AutomationContext): string {
  return tpl
    .replace(/\{name\}/g, ctx.contact?.displayName || ctx.conv.name || "")
    .replace(/\{time\}/g, new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }))
    .replace(/\{start\}/g, ctx.settings.workingHours.start)
    .replace(/\{end\}/g, ctx.settings.workingHours.end);
}

/**
 * Tự thả cảm xúc vào tin nhắn vừa nhận. Phải qua BotPolicy decide() như mọi hành động tự động:
 * chỉ thực hiện khi BOT được phép tự gửi (deliveryMode AUTO) tại cuộc trò chuyện này.
 */
async function autoReact(ctx: AutomationContext, icon: AutoReaction): Promise<void> {
  const m = ctx.message;
  if (!m || m.direction !== "in") return;
  const session = zaloManager.peek(String(ctx.conv.accountId));
  if (!session?.isOnline) return;
  if (session.ownUid && m.senderId === session.ownUid) return;
  const d = await decide({ stage: "pre_send", conv: ctx.conv, ownUid: session.ownUid, senderId: m.senderId, source: "automation" });
  if (!d.allowed || d.deliveryMode !== "AUTO") {
    const blocked = d.allowed ? { ...d, allowed: false, reason: "HUMAN_TAKEOVER" as const, detail: "Chế độ yêu cầu duyệt" } : d;
    await logDecision(ctx.conv, blocked, "pre_send", { msgId: m.msgId, senderId: m.senderId });
    return;
  }
  const doc = await Message.findOne({ _id: m.id, conversationId: ctx.conv._id }).select("+raw").lean();
  if (!doc?.raw) return;
  checkSendRate(String(ctx.conv.accountId));
  await session.react(ctx.conv.threadId, ctx.conv.kind as ThreadKind, doc.raw as never, icon);
}

export interface AutomationOutcome {
  matched: string[];
  stop: boolean;
  aiScheduled: boolean;
}

/** Đánh giá & thực thi quy tắc. Không bao giờ gửi tin hàng loạt: chỉ phản hồi trong cuộc trò chuyện phát sinh sự kiện. */
export async function runAutomation(ctx: AutomationContext): Promise<AutomationOutcome> {
  const out: AutomationOutcome = { matched: [], stop: false, aiScheduled: false };
  const rules = await loadRules();
  const convId = String(ctx.conv._id);
  for (const rule of rules) {
    try {
      if (!triggerMatches(rule, ctx) || !conditionsMatch(rule, ctx)) continue;
      const last = (rule.lastFiredAt as unknown as Record<string, Date | string> | undefined)?.[convId];
      if (last && rule.cooldownMinutes > 0 && Date.now() - new Date(last).getTime() < rule.cooldownMinutes * 60_000) continue;

      out.matched.push(rule.name);
      await AutomationRule.updateOne({ _id: rule._id }, { $set: { [`lastFiredAt.${convId}`]: new Date() }, $inc: { fireCount: 1 } });
      invalidateRules();
      for (const a of rule.actions ?? []) {
        switch (a.type) {
          case "reply_template":
            // vẫn phải qua BotPolicy (kiểm tra trong sendToConversation)
            if (a.text) {
              try {
                await sendToConversation({ conversationId: convId, text: render(a.text, ctx), origin: "automation", sentBy: `rule:${rule.name}`, replyToSenderId: ctx.message?.senderId });
              } catch (e) {
                if (!(e instanceof BotBlockedError)) throw e;
              }
            }
            break;
          case "ai_reply":
            await hooks?.scheduleAi(convId, { forced: true });
            out.aiScheduled = true;
            break;
          case "queue_approval":
            await hooks?.scheduleAi(convId, { forced: true, forceMode: "APPROVAL" });
            out.aiScheduled = true;
            break;
          case "add_tag":
            if (a.tag) {
              await Conversation.updateOne({ _id: convId }, { $addToSet: { tags: a.tag } });
              if (ctx.conv.contactId) await Contact.updateOne({ _id: ctx.conv.contactId }, { $addToSet: { tags: a.tag } });
            }
            break;
          case "create_note":
            if (a.text)
              await CustomerNote.create({
                accountId: ctx.conv.accountId,
                conversationId: convId,
                contactId: ctx.conv.contactId,
                text: render(a.text, ctx),
                authorName: `Tự động: ${rule.name}`,
                source: "automation",
              });
            break;
          case "notify_admin":
            notify("warning", `Quy tắc: ${rule.name}`, render(a.text || "Có sự kiện cần chú ý", ctx) + ` – ${ctx.conv.name}`, convId);
            break;
          case "set_mode":
            if (a.mode && ["OFF", "AUTO", "MENTION", "KEYWORD", "APPROVAL", "SUGGEST", "MANUAL"].includes(a.mode)) {
              await updatePolicy(String(ctx.conv.accountId), threadTypeOf(ctx.conv.kind), ctx.conv.threadId, {
                responseMode: a.mode as "OFF",
                ...(a.mode === "OFF" ? { enabled: false } : {}),
              });
            }
            break;
          case "pause_ai":
            await takeover(String(ctx.conv.accountId), threadTypeOf(ctx.conv.kind), ctx.conv.threadId, a.minutes ?? 60);
            break;
          case "add_reaction": {
            const icon = (AUTO_REACTIONS as readonly string[]).includes(a.icon ?? "") ? (a.icon as AutoReaction) : "LIGHTNING";
            await autoReact(ctx, icon);
            break;
          }
        }
      }
      await emitConversation(convId);
      if (rule.stopProcessing) {
        out.stop = true;
        break;
      }
    } catch (e) {
      logger.warn({ rule: rule.name, err: errMsg(e) }, "Quy tắc tự động hóa lỗi");
    }
  }
  return out;
}
