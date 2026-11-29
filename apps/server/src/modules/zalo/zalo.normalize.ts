import type { AttachmentDTO, MessageKind, ThreadKind } from "@qza/shared";
import { ThreadType, type Message as ZMessage, type TMessage } from "zca-js";

/** Internal message schema – độc lập với định dạng zca-js */
export interface NormalizedIncoming {
  accountId: string;
  ownUid: string;
  threadId: string;
  kind: ThreadKind;
  msgId: string;
  cliMsgId?: string;
  isSelf: boolean;
  senderId: string;
  senderName: string;
  text: string;
  msgKind: MessageKind;
  attachments: AttachmentDTO[];
  quote?: { msgId?: string; text?: string; senderName?: string };
  mentions: string[];
  timestamp: Date;
  /** Bản sao dữ liệu gốc (không chứa thông tin xác thực) để reply/reaction */
  raw: TMessage;
  /** true nếu đến từ old_messages (đồng bộ lịch sử) */
  backfill: boolean;
}

function kindFromMsgType(msgType: string): MessageKind {
  if (msgType === "webchat") return "text";
  if (msgType === "chat.photo" || msgType === "chat.gif" || msgType === "chat.doodle") return "image";
  if (msgType === "chat.sticker") return "sticker";
  if (msgType === "share.file") return "file";
  if (msgType === "chat.video.msg") return "video";
  if (msgType === "chat.voice") return "voice";
  if (msgType === "chat.recommended" || msgType === "chat.link") return "link";
  return "other";
}

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif", "jfif"]);
const VIDEO_EXT = new Set(["mp4", "mov", "m4v", "avi", "mkv", "webm", "3gp", "wmv", "flv", "mpg", "mpeg", "ts"]);

/** File gửi dưới dạng "tệp" nhưng thực chất là ảnh/video => server tạo ảnh xem trước */
export function previewSourceOf(name?: string, ext?: string): "image" | "video" | null {
  const e = (ext || name?.split(".").pop() || "").toLowerCase().replace(/^\./, "");
  if (IMAGE_EXT.has(e)) return "image";
  if (VIDEO_EXT.has(e)) return "video";
  return null;
}

/** Ảnh sticker Zalo theo id (tin chat.sticker không kèm URL) */
export const stickerUrl = (id: string | number) => `https://zalo-api.zadn.vn/api/emoticon/sticker/webpc?eid=${encodeURIComponent(String(id))}&size=130`;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

export function normalizeMessage(accountId: string, ownUid: string, m: ZMessage, backfill = false): NormalizedIncoming {
  const d = m.data;
  const msgKind = kindFromMsgType(d.msgType);
  let text = "";
  const attachments: AttachmentDTO[] = [];

  if (typeof d.content === "string") {
    text = d.content;
  } else if (d.content && typeof d.content === "object") {
    const c = d.content as Record<string, unknown>;
    const title = str(c.title) ?? "";
    const desc = str(c.description) ?? "";
    let params: Record<string, unknown> = {};
    try {
      params = typeof c.params === "string" ? (JSON.parse(c.params) as Record<string, unknown>) : {};
    } catch {
      /* ignore */
    }
    if (msgKind === "link") text = [title, str(c.href)].filter(Boolean).join("\n");
    else text = title || desc;
    if (msgKind === "sticker") {
      const id = c.id ?? c.sticker_id;
      if (typeof id === "string" || typeof id === "number") {
        const url = stickerUrl(id);
        attachments.push({ kind: "sticker", url, thumbUrl: url });
      }
    } else if (msgKind !== "text") {
      const name = msgKind === "file" ? title || undefined : undefined;
      const url = str(c.href) ?? str(c.normalUrl);
      const from = msgKind === "file" && url ? previewSourceOf(name, str(params.fileExt)) : null;
      attachments.push({
        kind: msgKind,
        url,
        thumbUrl: str(c.thumb) ?? str(c.thumbUrl),
        name,
        size: typeof params.fileSize === "string" ? Number(params.fileSize) || undefined : typeof params.fileSize === "number" ? params.fileSize : undefined,
        ...(from ? { preview: { status: "pending" as const, from } } : {}),
      });
    }
  }

  const quote = d.quote
    ? { msgId: d.quote.globalMsgId ? String(d.quote.globalMsgId) : undefined, text: d.quote.msg, senderName: d.quote.fromD }
    : undefined;

  const mentions =
    m.type === ThreadType.Group && Array.isArray(m.data.mentions) ? m.data.mentions.map((x) => String(x.uid)) : [];

  const tsNum = Number(d.ts);
  return {
    accountId,
    ownUid,
    threadId: m.threadId,
    kind: m.type === ThreadType.Group ? "group" : "user",
    msgId: String(d.msgId),
    cliMsgId: d.cliMsgId ? String(d.cliMsgId) : undefined,
    isSelf: m.isSelf,
    senderId: String(d.uidFrom),
    senderName: d.dName ?? "",
    text: text ?? "",
    msgKind,
    attachments,
    quote,
    mentions,
    timestamp: Number.isFinite(tsNum) && tsNum > 0 ? new Date(tsNum) : new Date(),
    raw: JSON.parse(JSON.stringify(d)) as TMessage,
    backfill,
  };
}
