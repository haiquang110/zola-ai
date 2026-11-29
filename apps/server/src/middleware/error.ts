import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../utils/errors.js";
import { recordError } from "../modules/system/audit.js";

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: `Không tìm thấy ${req.method} ${req.path}` } });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  const e = err as { type?: string; status?: number; code?: string; message?: string };
  if (e?.type === "entity.too.large" || e?.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: { code: "TOO_LARGE", message: "Dữ liệu/tệp quá lớn" } });
    return;
  }
  if (e?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "BAD_JSON", message: "JSON không hợp lệ" } });
    return;
  }
  if ((err as { code?: number })?.code === 11000) {
    res.status(409).json({ error: { code: "DUPLICATE", message: "Dữ liệu đã tồn tại" } });
    return;
  }
  recordError("http", err, { method: req.method, path: req.path });
  res.status(500).json({ error: { code: "INTERNAL", message: "Lỗi máy chủ" } });
}
