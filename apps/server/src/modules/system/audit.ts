import type { Request } from "express";
import { AuditLog, ErrorLog } from "../../database/models.js";
import { logger } from "../../utils/logger.js";
import { errMsg } from "../../utils/errors.js";

export async function audit(req: Request | null, action: string, target?: string, meta?: Record<string, unknown>) {
  try {
    await AuditLog.create({
      actorId: req?.user?.id ?? "system",
      actorName: req?.user?.username ?? "system",
      action,
      target,
      meta,
      ip: req?.ip,
    });
  } catch (e) {
    logger.warn({ err: errMsg(e) }, "Không ghi được audit log");
  }
}

/** Ghi lỗi vào log file + collection error_logs (không bao giờ ném lỗi) */
export function recordError(source: string, err: unknown, meta?: Record<string, unknown>) {
  const message = errMsg(err);
  logger.error({ source, err: message, ...meta }, `[${source}] ${message}`);
  ErrorLog.create({
    source,
    message: message.slice(0, 2000),
    stack: err instanceof Error ? err.stack?.slice(0, 4000) : undefined,
    meta,
  }).catch(() => undefined);
}
