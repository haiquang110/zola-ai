export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "ERROR",
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, "BAD_REQUEST", details);
export const unauthorized = (msg = "Chưa đăng nhập") => new HttpError(401, msg, "UNAUTHORIZED");
export const forbidden = (msg = "Không có quyền") => new HttpError(403, msg, "FORBIDDEN");
export const notFound = (msg = "Không tìm thấy") => new HttpError(404, msg, "NOT_FOUND");
export const conflict = (msg: string) => new HttpError(409, msg, "CONFLICT");
export const unavailable = (msg: string) => new HttpError(503, msg, "UNAVAILABLE");

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/** Lỗi mạng tạm thời (nên retry) */
export function isNetworkError(e: unknown): boolean {
  const m = errMsg(e).toLowerCase();
  const code = (e as { code?: string; cause?: { code?: string } } | null)?.cause?.code ?? (e as { code?: string })?.code;
  return (
    ["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(
      String(code),
    ) ||
    m.includes("fetch failed") ||
    m.includes("network") ||
    m.includes("timeout") ||
    m.includes("socket hang up")
  );
}
