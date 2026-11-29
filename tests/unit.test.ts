import { describe, expect, it } from "vitest";
import { decrypt, encrypt, maskSecret } from "../apps/server/src/utils/crypto.js";
import { chunkText, containsKeyword, normalizeVi, redactSensitive } from "../apps/server/src/utils/text.js";
import { inSchedule } from "../apps/server/src/modules/bot/botPolicy.service.js";

describe("crypto AES-256-GCM", () => {
  it("mã hóa / giải mã đúng", () => {
    const enc = encrypt('{"cookie":"secret"}');
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("secret");
    expect(decrypt(enc)).toBe('{"cookie":"secret"}');
  });
  it("phát hiện dữ liệu bị sửa", () => {
    const enc = encrypt("hello");
    const parts = enc.split(":");
    parts[3] = Buffer.from("hellx").toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });
  it("che API key", () => {
    expect(maskSecret("sk-1234567890abcdef")).toBe("sk-••••cdef");
  });
});

describe("xử lý văn bản", () => {
  it("bỏ dấu tiếng Việt", () => expect(normalizeVi("Đặt Hàng Giá")).toBe("dat hang gia"));
  it("so khớp từ khóa không dấu", () => expect(containsKeyword("cho mình hỏi GIÁ sản phẩm", ["gia"])).toBe("gia"));
  it("che OTP, mật khẩu, số thẻ", () => {
    const r = redactSensitive("mã OTP 123456, mật khẩu: abc@123, thẻ 4111 1111 1111 1111");
    expect(r.redacted).toBe(true);
    expect(r.text).not.toContain("123456");
    expect(r.text).not.toContain("abc@123");
    expect(r.text).not.toContain("4111 1111");
  });
  it("không che nhầm từ thường", () => {
    expect(redactSensitive("passport của tôi").text).toBe("passport của tôi");
  });
  it("chia chunk có overlap", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Câu số ${i} nói về sản phẩm.`).join(" ");
    const c = chunkText(text, 300, 50);
    expect(c.length).toBeGreaterThan(3);
    expect(c.every((x) => x.length <= 300)).toBe(true);
  });
});

describe("lịch hoạt động BOT", () => {
  // 2026-11-30 là Thứ Hai; 03:00Z = 10:00 giờ Việt Nam
  const mondayVn10h = new Date("2026-11-30T03:00:00Z");
  it("trong khung giờ", () => expect(inSchedule([{ days: [1], start: "08:00", end: "17:00" }], "Asia/Ho_Chi_Minh", mondayVn10h)).toBe(true));
  it("ngoài khung giờ", () => expect(inSchedule([{ days: [1], start: "13:00", end: "17:00" }], "Asia/Ho_Chi_Minh", mondayVn10h)).toBe(false));
  it("sai ngày", () => expect(inSchedule([{ days: [2, 3], start: "00:00", end: "23:59" }], "Asia/Ho_Chi_Minh", mondayVn10h)).toBe(false));
  it("khung qua nửa đêm", () => expect(inSchedule([{ days: [], start: "22:00", end: "11:00" }], "Asia/Ho_Chi_Minh", mondayVn10h)).toBe(true));
});
