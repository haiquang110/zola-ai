/** Bỏ dấu tiếng Việt + lowercase để so khớp từ khóa */
export function normalizeVi(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

export function containsKeyword(text: string, keywords: string[]): string | null {
  const n = normalizeVi(text);
  for (const k of keywords) {
    const nk = normalizeVi(k);
    if (nk && n.includes(nk)) return k;
  }
  return null;
}

/**
 * Che dữ liệu nhạy cảm trước khi gửi sang AI provider bên ngoài:
 * OTP, mật khẩu, số thẻ, token/cookie dài.
 */
export function redactSensitive(text: string): { text: string; redacted: boolean } {
  let redacted = false;
  const rep = (re: RegExp, by: string) => {
    text = text.replace(re, () => {
      redacted = true;
      return by;
    });
  };
  // mật khẩu: xxx / password: xxx / mk xxx
  rep(/(\b(?:mật\s*khẩu|mat\s*khau|password|passwd|pass|mk)\b\s*(?:[:=]|là|la)?\s*)(\S+)/giu, "$1[ĐÃ ẨN]");
  // OTP / mã xác thực
  rep(/((?:otp|mã\s*(?:xác\s*(?:thực|nhận)|otp|kích\s*hoạt)|ma\s*xac\s*(?:thuc|nhan))\D{0,12})(\d{4,8})/giu, "$1[OTP]");
  // số thẻ 13-19 chữ số (cho phép khoảng trắng / gạch)
  rep(/\b(?:\d[ -]?){13,19}\b/g, "[SỐ THẺ]");
  // chuỗi bí mật dài (token, cookie)
  rep(/\b[A-Za-z0-9_\-]{40,}\b/g, "[TOKEN]");
  return { text, redacted };
}

/** Chia văn bản thành các chunk ~size ký tự, có overlap, ưu tiên cắt ở ranh giới đoạn/câu */
export function chunkText(text: string, size = 900, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const slice = clean.slice(start, end);
      const cut = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "), slice.lastIndexOf("\n"));
      if (cut > size * 0.5) end = start + cut + 1;
    }
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks.filter(Boolean);
}

/** Ước lượng token thô (~4 ký tự/token) */
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Bỏ các "@Tên" lặp lại ở đầu tin (AI hay bắt chước tiền tố tag trong lịch sử) */
export function stripLeadingTags(text: string, names: string[]): string {
  const labels = [...new Set(names.map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!labels.length) return text;
  const esc = labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`^(?:\\s*@(?:${esc})[\\s,:;!.-]*)+`, "u");
  const out = text.replace(re, "");
  return out.trim() ? out.trimStart() : text;
}
