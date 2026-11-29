import { z } from "zod";
import { SystemSetting } from "../../database/models.js";

export const settingsSchema = z.object({
  /** MASTER BOT: tắt => dừng toàn bộ phản hồi tự động (Zalo/listener/chat thủ công vẫn chạy) */
  masterBotEnabled: z.boolean().default(true),
  /** Chặn BOT phản hồi người lạ (không phải bạn bè) */
  blockStrangers: z.boolean().default(true),
  /** Bật whitelist toàn cục: chỉ người trong whitelist (toàn cục hoặc của thread) được BOT trả lời */
  whitelistEnforced: z.boolean().default(false),
  globalWhitelist: z.array(z.string().max(32)).max(5000).default([]),
  /** Blacklist toàn cục – ưu tiên cao hơn whitelist */
  globalBlacklist: z.array(z.string().max(32)).max(5000).default([]),
  /** Gom tin nhắn liên tiếp (ms) */
  debounceMs: z.number().int().min(0).max(120_000).default(6000),
  contextMessages: z.number().int().min(2).max(50).default(12),
  maxReplyChars: z.number().int().min(50).max(4000).default(800),
  /** Tạo rolling summary sau mỗi N tin nhắn mới */
  summaryEvery: z.number().int().min(5).max(500).default(30),
  autoReply: z
    .object({
      // 0 = không giới hạn (mặc định) – BOT trả lời đến khi provider AI (Gemini) hết hạn mức
      maxPerConversationPerHour: z.number().int().min(0).max(10_000).default(0),
      minIntervalSec: z.number().int().min(0).max(3600).default(0),
      maxPerAccountPerHour: z.number().int().min(0).max(100_000).default(0),
    })
    .default({}),
  /** Khi quản trị viên chat thủ công: tạm dừng BOT N phút (5/15/30/60), -1 = đến khi bật lại thủ công, 0 = không tạm dừng */
  /** -1 = đến khi bật lại thủ công, 0 = không tạm dừng, số lẻ được phép (0.5 = 30 giây) */
  humanTakeoverMinutes: z.number().min(-1).max(1440).default(30),
  workingHours: z
    .object({
      start: z.string().regex(/^\d{2}:\d{2}$/).default("08:00"),
      end: z.string().regex(/^\d{2}:\d{2}$/).default("21:00"),
      days: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5, 6]),
    })
    .default({}),
  /** Từ khóa nhạy cảm => chuyển người quản trị (không AUTO) */
  sensitiveKeywords: z
    .array(z.string())
    .default(["khiếu nại", "kiện", "luật sư", "hoàn tiền", "lừa đảo", "công an", "tự tử", "otp", "mật khẩu", "chuyển khoản nhầm"]),
  /** Che OTP/mật khẩu/số thẻ trước khi gửi sang provider (luôn bật với provider ngoài) */
  redactSensitive: z.boolean().default(true),
  defaultPersonaId: z.string().nullable().default(null),
  approvalExpireHours: z.number().int().min(1).max(720).default(24),
  /** Mức độ trả lời tối đa */
  aiTimeoutMs: z.number().int().min(5000).max(300_000).default(90_000),
  /** Tự đồng bộ danh bạ/nhóm sau khi đăng nhập */
  syncContactsOnLogin: z.boolean().default(true),
  /** Nhóm: cách BOT trả lời người hỏi – tag @tên, trả lời (quote) đúng tin nhắn, cả hai, hoặc không */
  groupReplyStyle: z.enum(["tag", "quote", "both", "none"]).default("both"),
  /** Chế độ AUTO: tin AI có dấu hiệu cần hỗ trợ / từ khóa nhạy cảm vẫn gửi luôn (chỉ báo quản trị viên), không chờ duyệt */
  autoSendFlagged: z.boolean().default(true),
  /** Không viết/gửi code, không tạo dự án (áp dụng mọi provider) */
  blockCode: z.boolean().default(true),
  /** Tạo ảnh bằng lệnh /anh <mô tả> (Gemini image model) */
  imageGenEnabled: z.boolean().default(true),
  imageModel: z.string().max(80).default("gemini-3.1-flash-lite-image"),
});
export type SystemSettings = z.infer<typeof settingsSchema>;

const KEY = "global";
let cache: SystemSettings | null = null;

export async function getSettings(): Promise<SystemSettings> {
  if (cache) return cache;
  const doc = await SystemSetting.findOne({ key: KEY }).lean();
  cache = settingsSchema.parse(doc?.value ?? {});
  return cache;
}

/** Bản đồng bộ (có thể lấy giá trị mặc định nếu chưa tải) */
export function settingsSync(): SystemSettings {
  return cache ?? settingsSchema.parse({});
}

export async function updateSettings(patch: Partial<SystemSettings>): Promise<SystemSettings> {
  const current = await getSettings();
  const next = settingsSchema.parse({ ...current, ...patch });
  await SystemSetting.updateOne({ key: KEY }, { $set: { value: next } }, { upsert: true });
  cache = next;
  return next;
}

/** Trả về true nếu hiện tại nằm ngoài giờ làm việc */
export function isOffHours(s: SystemSettings, now = new Date()): boolean {
  const { start, end, days } = s.workingHours;
  if (!days.includes(now.getDay())) return true;
  return !inTimeRange(now, start, end);
}

export function inTimeRange(now: Date, start: string, end: string): boolean {
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = toMin(start);
  const b = toMin(end);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}
