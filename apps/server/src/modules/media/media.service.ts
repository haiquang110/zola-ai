/**
 * Tạo ảnh xem trước cho file ảnh/video mà khách gửi dưới dạng "tệp".
 * - Tải file từ CDN Zalo (chỉ https + tên miền Zalo, giới hạn dung lượng) vào storage/tmp
 * - ffmpeg chuyển thành 1 ảnh JPG (ảnh: chính ảnh đó; video: 1 khung hình) lưu ở storage/media
 * - XÓA file gốc ngay sau khi chuyển: hệ thống chỉ giữ ảnh xem trước
 * Nội dung file là dữ liệu không đáng tin: chỉ đưa cho ffmpeg dưới dạng file local, không dùng shell.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "../../config/env.js";
import { Message } from "../../database/models.js";
import { errMsg } from "../../utils/errors.js";
import { bus } from "../../utils/eventBus.js";
import { logger } from "../../utils/logger.js";
import { toMessageDTO } from "../chat/chat.service.js";

export const MEDIA_DIR = path.join(env.storageDir, "media");
const TMP_DIR = path.join(env.storageDir, "tmp");
const MAX_BYTES = { image: 40 * 1024 * 1024, video: 300 * 1024 * 1024 } as const;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const FFMPEG_TIMEOUT_MS = 60_000;
/** Chỉ tải từ hạ tầng Zalo (chống SSRF từ nội dung tin nhắn) */
const ALLOWED_HOST = /(^|\.)(zdn\.vn|zadn\.vn|dlfl\.vn|zalo\.me|zaloapp\.com|zalo\.vn)$/i;
/** Tên file ảnh xem trước: <messageId>-<index>.jpg */
export const MEDIA_NAME = /^[a-f0-9]{24}-\d{1,2}\.jpg$/;

type From = "image" | "video";

function isAllowedUrl(u: string): URL | null {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && ALLOWED_HOST.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

/** Tải file từ CDN Zalo (chỉ https + tên miền Zalo, có giới hạn dung lượng) – dùng chung cho Group Guardian */
export async function downloadZaloFile(src: string, dest: string, maxBytes: number): Promise<void> {
  let url = isAllowedUrl(src);
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  const hostOf = (u: string) => {
    try {
      return new URL(u).hostname;
    } catch {
      return "?";
    }
  };
  if (!url) throw new Error(`URL không thuộc máy chủ Zalo (${hostOf(src)})`);
  for (let hop = 0; hop < 4; hop++) {
    if (!url) throw new Error("Chuyển hướng tới máy chủ không phải Zalo");
    const res = await fetch(url, { redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      url = loc ? isAllowedUrl(new URL(loc, url).toString()) : null;
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`Tải file lỗi HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > maxBytes) throw new Error(`File quá lớn (${Math.round(len / 1048576)}MB)`);
    let seen = 0;
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    body.on("data", (chunk: Buffer) => {
      seen += chunk.length;
      if (seen > maxBytes) body.destroy(new Error("File vượt giới hạn dung lượng"));
    });
    await pipeline(body, createWriteStream(dest));
    return;
  }
  throw new Error("Quá nhiều lần chuyển hướng");
}

const ffmpegBin = () => env.FFMPEG_PATH || "ffmpeg";
/** ffprobe nằm cùng thư mục với ffmpeg */
const ffprobeBin = () => {
  const f = ffmpegBin();
  const base = path.basename(f);
  return /ffmpeg/i.test(base) ? path.join(path.dirname(f), base.replace(/ffmpeg/i, "ffprobe")).replace(/^\.[\/]/, "") : "ffprobe";
};

/**
 * zca-js >= 2.x bắt buộc `imageMetadataGetter` để gửi ảnh: đọc kích thước bằng ffprobe.
 * Không đọc được => trả kích thước mặc định để vẫn gửi được ảnh.
 */
export async function imageMetadata(filePath: string): Promise<{ width: number; height: number; size: number }> {
  const size = (await fs.stat(filePath)).size;
  const dims = await new Promise<{ width: number; height: number } | null>((resolve) => {
    const p = spawn(ffprobeBin(), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", filePath], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    const t = setTimeout(() => p.kill("SIGKILL"), 10_000);
    p.on("error", () => {
      clearTimeout(t);
      resolve(null);
    });
    p.on("close", () => {
      clearTimeout(t);
      const m = out.trim().match(/^(\d+)x(\d+)/);
      resolve(m ? { width: Number(m[1]), height: Number(m[2]) } : null);
    });
  });
  return { width: dims?.width ?? 1280, height: dims?.height ?? 720, size };
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBin(), args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d: Buffer) => {
      if (err.length < 2000) err += d.toString();
    });
    const t = setTimeout(() => p.kill("SIGKILL"), FFMPEG_TIMEOUT_MS);
    p.on("error", (e) => {
      clearTimeout(t);
      reject((e as NodeJS.ErrnoException).code === "ENOENT" ? new Error("Chưa cài ffmpeg (đặt FFMPEG_PATH trong .env)") : e);
    });
    p.on("close", (code) => {
      clearTimeout(t);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg lỗi (${code}): ${err.trim().split("\n").pop() ?? ""}`));
    });
  });
}

/** Ảnh/khung hình -> JPG tối đa 1280px, giữ tỉ lệ */
async function toJpeg(input: string, output: string, from: From) {
  const common = ["-hide_banner", "-loglevel", "error", "-y"];
  // ffmpeg >= 7: encoder mjpeg yêu cầu YUV full-range
  const out = ["-frames:v", "1", "-vf", "scale='min(1280,iw)':-2:out_range=full,format=yuvj420p", "-q:v", "3", output];
  if (from === "image") {
    await runFfmpeg([...common, "-i", input, ...out]);
    if (!(await nonEmpty(output))) throw new Error("ffmpeg không tạo được ảnh");
    return;
  }
  // video: lấy khung hình ở giây thứ 1; video quá ngắn => khung hình đầu
  try {
    await runFfmpeg([...common, "-ss", "1", "-i", input, ...out]);
    if (!(await nonEmpty(output))) throw new Error("empty");
  } catch {
    await runFfmpeg([...common, "-i", input, ...out]);
  }
  if (!(await nonEmpty(output))) throw new Error("ffmpeg không tạo được ảnh");
}

const nonEmpty = (f: string) => fs.stat(f).then((s) => s.size > 0, () => false);

async function buildPreviews(messageId: string) {
  const msg = await Message.findById(messageId).lean();
  if (!msg) return;
  const atts = msg.attachments ?? [];
  let changed = false;
  for (const [i, a] of atts.entries()) {
    if (a.preview?.status !== "pending") continue;
    const from = (a.preview.from === "video" ? "video" : "image") as From;
    const name = `${messageId}-${i}.jpg`;
    const tmp = path.join(TMP_DIR, `${randomBytes(8).toString("hex")}.bin`);
    let update: Record<string, unknown>;
    try {
      if (!a.url) throw new Error("Tin nhắn không có liên kết file");
      await downloadZaloFile(a.url, tmp, MAX_BYTES[from]);
      await toJpeg(tmp, path.join(MEDIA_DIR, name), from);
      update = { status: "ready", from, url: `/api/media/${name}` };
    } catch (e) {
      logger.warn({ messageId, err: errMsg(e) }, "Không tạo được ảnh xem trước");
      update = { status: "failed", from, error: errMsg(e).slice(0, 200) };
    } finally {
      // không giữ file gốc
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
    await Message.updateOne({ _id: messageId }, { $set: { [`attachments.${i}.preview`]: update } });
    changed = true;
  }
  if (!changed) return;
  const fresh = await Message.findById(messageId).lean();
  if (fresh) bus.emit("chat.message.updated", toMessageDTO(fresh));
}

/** Hàng đợi tuần tự (1 file mỗi lúc) để không quá tải máy */
let chain: Promise<void> = Promise.resolve();
const queued = new Set<string>();
export function schedulePreview(messageId: string) {
  if (queued.has(messageId)) return;
  queued.add(messageId);
  chain = chain
    .then(() => buildPreviews(messageId))
    .catch((e: unknown) => logger.warn({ messageId, err: errMsg(e) }, "Lỗi hàng đợi ảnh xem trước"))
    .finally(() => queued.delete(messageId));
}

/** Khởi động: tạo thư mục và xử lý tiếp các file còn dang dở (tối đa 50 tin gần nhất) */
export async function initMedia() {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  const pending = await Message.find({ "attachments.preview.status": "pending" }).sort({ timestamp: -1 }).limit(50).select("_id").lean();
  for (const m of pending) schedulePreview(String(m._id));
}

/** Xóa ảnh xem trước của các tin nhắn (khi tin bị xóa/thu hồi) */
export async function removePreviews(messageId: string) {
  const files = await fs.readdir(MEDIA_DIR).catch(() => [] as string[]);
  await Promise.all(files.filter((f) => f.startsWith(`${messageId}-`)).map((f) => fs.rm(path.join(MEDIA_DIR, f), { force: true })));
}
