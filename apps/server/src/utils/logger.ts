import path from "node:path";
import pino from "pino";
import { env } from "../config/env.js";

/** Các trường KHÔNG BAO GIỜ được ghi log */
const REDACT = [
  "password",
  "passwordHash",
  "cookie",
  "cookies",
  "credentials",
  "apiKey",
  "token",
  "secret",
  "imei",
  "authorization",
  "*.password",
  "*.passwordHash",
  "*.cookie",
  "*.cookies",
  "*.credentials",
  "*.apiKey",
  "*.token",
  "*.secret",
  "*.imei",
  "req.headers.cookie",
  "req.headers.authorization",
];

const targets: pino.TransportTargetOptions[] = [
  { target: "pino/file", level: env.LOG_LEVEL, options: { destination: 1 } },
];
if (env.NODE_ENV !== "test") {
  targets.push({
    target: "pino-roll",
    level: env.LOG_LEVEL,
    options: {
      file: path.join(env.logDir, "app"),
      frequency: "daily",
      size: "20m",
      limit: { count: 14 },
      mkdir: true,
      extension: ".log",
    },
  });
}

export const logger = pino(
  {
    level: env.LOG_LEVEL,
    redact: { paths: REDACT, censor: "[REDACTED]" },
    base: { app: "qza" },
    timestamp: pino.stdTimeFunctions.isoTime,
  },
  pino.transport({ targets }),
);

export type Logger = typeof logger;
