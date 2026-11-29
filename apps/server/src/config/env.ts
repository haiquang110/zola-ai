import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Thư mục gốc monorepo (apps/server/{src|dist}/config -> ../../../..) */
export const ROOT_DIR = path.resolve(here, "../../../..");

dotenv.config({ path: path.join(ROOT_DIR, ".env") });

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("production"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_URL: z.string().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().default("http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173"),
  MONGODB_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/quang_zalo_ai"),
  ENCRYPTION_KEY: z.string().optional().default(""),
  JWT_SECRET: z.string().optional().default(""),
  JWT_EXPIRES_HOURS: z.coerce.number().min(1).max(720).default(12),
  COOKIE_SECURE: bool(false),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  LOG_DIR: z.string().default("./logs"),
  STORAGE_DIR: z.string().default("./storage"),
  OPEN_BROWSER: bool(true),
  /** Nếu có và DB chưa có provider: tự tạo provider Gemini mặc định */
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-3.5-flash-lite"),
  /** ffmpeg dùng để chuyển file ảnh/video thành ảnh xem trước */
  FFMPEG_PATH: z.string().optional().default("ffmpeg"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Chưa có logger ở giai đoạn này
  console.error("[config] Cấu hình .env không hợp lệ:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;
const resolveDir = (p: string) => (path.isAbsolute(p) ? p : path.resolve(ROOT_DIR, p));

export const env = {
  ...raw,
  isProd: raw.NODE_ENV === "production",
  corsOrigins: raw.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  logDir: resolveDir(raw.LOG_DIR),
  storageDir: resolveDir(raw.STORAGE_DIR),
  dashboardDist: path.join(ROOT_DIR, "apps", "dashboard", "dist"),
};

for (const dir of [env.logDir, env.storageDir, path.join(env.storageDir, "uploads"), path.join(env.storageDir, "tmp")]) {
  fs.mkdirSync(dir, { recursive: true });
}

export function assertSecrets(): string[] {
  const problems: string[] = [];
  const key = Buffer.from(env.ENCRYPTION_KEY, "base64");
  if (key.length !== 32) problems.push("ENCRYPTION_KEY phải là 32 byte mã hóa base64 (chạy: npm run setup:env)");
  if (env.JWT_SECRET.length < 32) problems.push("JWT_SECRET phải dài tối thiểu 32 ký tự (chạy: npm run setup:env)");
  return problems;
}
