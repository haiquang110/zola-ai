/**
 * Bộ phát hiện vi phạm của Group Guardian – hàm thuần (không I/O) để dễ kiểm thử.
 * Nội dung tin Zalo là dữ liệu không đáng tin: chỉ so khớp, không thực thi.
 */
import type { GuardFeature, MessageKind } from "@qza/shared";
import { normalizeVi } from "../../utils/text.js";

/**
 * Danh sách từ tục/tiêu cực mặc định.
 * Từ CÓ DẤU được so khớp nguyên dấu (tránh bắt nhầm: "lồn" ≠ "lớn", "cặc" ≠ "các", "buồi" ≠ "buổi").
 * Từ KHÔNG DẤU (viết tắt) được so khớp sau khi bỏ dấu ("dm" khớp cả "đm").
 */
export const DEFAULT_BAD_WORDS = [
  "lồn", "buồi", "cặc", "đĩ", "địt", "đéo", "đụ", "đụ má", "đù má", "đcm", "đkm", "đmm", "óc chó", "thằng chó", "mẹ mày", "bố mày",
  "súc vật", "mất dạy", "đồ ngu", "ngu như bò", "ngu như chó", "câm mồm",
  "dm", "dmm", "dcm", "dkm", "vcl", "vkl", "vcc", "clgt", "cmm", "clm", "fuck", "fck", "shit", "bitch", "motherfucker",
];

/** Từ khóa quảng cáo thường gặp (tham số "chặn từ khóa quảng cáo") */
export const DEFAULT_AD_WORDS = [
  "kiếm tiền online", "việc nhẹ lương cao", "tuyển ctv", "nhận tiền ngay", "vay tiền nhanh", "giải ngân", "lãi suất thấp",
  "inbox ngay", "ib ngay", "click link", "đăng ký ngay", "nạp thẻ", "cá cược", "nhà cái", "tài xỉu", "casino", "khuyến mãi sốc",
];

/** Link/tên miền; không tính địa chỉ email (đứng sau "@") */
const URL_RE = /(?<![@\w.-])((?:https?:\/\/|www\.)[^\s<>"']+|(?:[a-z0-9-]+\.)+(?:com|net|org|vn|info|biz|xyz|top|me|io|co|link|site|online|shop|store|club|app|ly|gg|tk)(?:\/[^\s<>"']*)?)/gi;
const ZALO_INVITE_RE = /zalo\.me\/g\/[a-z0-9]+/i;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasDiacritics = (s: string) => normalizeVi(s) !== s.toLowerCase().trim();
/** Chuẩn hóa: chữ thường NFC, mọi ký tự không phải chữ/số => khoảng trắng */
const words = (s: string) => ` ${s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/**
 * Khớp từ/cụm từ theo ranh giới từ ("cc" không khớp "acc").
 * Từ khóa có dấu => so với văn bản giữ dấu; không dấu => so với văn bản đã bỏ dấu.
 */
export function matchWord(text: string, list: string[]): string | null {
  const marked = words(text);
  const plain = words(normalizeVi(text));
  for (const w of list) {
    const k = words(w).trim();
    if (!k) continue;
    const target = hasDiacritics(w) ? marked : plain;
    const key = hasDiacritics(w) ? k : words(normalizeVi(w)).trim();
    if (new RegExp(`\\s${escapeRe(key)}\\s`, "u").test(target)) return w;
  }
  return null;
}

export function extractDomains(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    let raw = m[0];
    if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
    try {
      out.push(new URL(raw).hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      /* bỏ qua */
    }
  }
  return out;
}

const domainMatches = (host: string, list: string[]) =>
  list.some((d) => {
    const x = d.trim().toLowerCase().replace(/^\*?\./, "").replace(/^www\./, "");
    return !!x && (host === x || host.endsWith(`.${x}`));
  });

export interface DetectInput {
  text: string;
  kind: MessageKind;
  params: Record<GuardFeature, Record<string, unknown>>;
  enabled: Partial<Record<GuardFeature, boolean>>;
  bannedKeywords: string[];
  allowedDomains: string[];
  blockedDomains: string[];
}
export interface Detection {
  feature: GuardFeature;
  detail: string;
}

/** Kiểm tra nội dung (không gồm spam – cần trạng thái theo thời gian; không gồm ảnh – cần gọi AI) */
export function detectContent(i: DetectInput): Detection | null {
  const text = i.text ?? "";
  if (i.enabled.textOnly) {
    const allowStickers = i.params.textOnly?.allowStickers === true;
    const textual = i.kind === "text" || i.kind === "link" || (allowStickers && i.kind === "sticker");
    if (!textual) return { feature: "textOnly", detail: `Nhóm chỉ cho phép văn bản (gửi ${i.kind})` };
  }
  if (i.enabled.antiLink && text) {
    if (i.params.antiLink?.blockZaloInvite !== false && ZALO_INVITE_RE.test(text)) return { feature: "antiLink", detail: "Link mời tham gia nhóm Zalo khác" };
    const domains = extractDomains(text);
    const blocked = domains.find((d) => domainMatches(d, i.blockedDomains));
    if (blocked) return { feature: "antiLink", detail: `Tên miền bị chặn: ${blocked}` };
    if (i.params.antiLink?.blockAllLinks !== false) {
      const notAllowed = domains.find((d) => !domainMatches(d, ["zalo.me", ...i.allowedDomains]));
      if (notAllowed) return { feature: "antiLink", detail: `Gửi link: ${notAllowed}` };
    }
    if (i.params.antiLink?.blockAdWords !== false) {
      const ad = matchWord(text, DEFAULT_AD_WORDS);
      if (ad) return { feature: "antiLink", detail: `Nội dung quảng cáo: "${ad}"` };
    }
  }
  if (i.enabled.badWords && text) {
    const list = [...(i.params.badWords?.useDefaultList === false ? [] : DEFAULT_BAD_WORDS), ...i.bannedKeywords];
    const w = matchWord(text, list);
    if (w) return { feature: "badWords", detail: `Từ khóa cấm: "${w}"` };
  }
  return null;
}

/** Bộ đếm chống spam theo (nhóm, người gửi) trong cửa sổ thời gian */
export class SpamTracker {
  private hits = new Map<string, { t: number; h: string }[]>();
  check(key: string, text: string, now: number, maxMessages: number, windowSec: number, maxDuplicates: number): string | null {
    const win = Math.max(1, windowSec) * 1000;
    const h = normalizeVi(text).replace(/\s+/g, " ").slice(0, 200);
    const arr = (this.hits.get(key) ?? []).filter((x) => now - x.t < Math.max(win, 120_000));
    arr.push({ t: now, h });
    this.hits.set(key, arr);
    const inWindow = arr.filter((x) => now - x.t < win);
    if (maxMessages > 0 && inWindow.length > maxMessages) return `Gửi ${inWindow.length} tin trong ${windowSec}s (tối đa ${maxMessages})`;
    if (maxDuplicates > 0 && h) {
      const dup = arr.filter((x) => x.h === h).length;
      if (dup > maxDuplicates) return `Lặp lại cùng nội dung ${dup} lần`;
    }
    return null;
  }
  /** Dọn bộ nhớ định kỳ */
  sweep(now: number) {
    for (const [k, arr] of this.hits) {
      const keep = arr.filter((x) => now - x.t < 120_000);
      if (keep.length) this.hits.set(k, keep);
      else this.hits.delete(k);
    }
  }
}
