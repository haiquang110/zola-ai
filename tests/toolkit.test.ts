/** Zalo Toolkit: registry khớp API thật của zca-js, ép kiểu tham số đúng */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coerceArgs, TOOLKIT, TOOLKIT_EXCLUDED, toolkitByName } from "../apps/server/src/modules/zalo/zca.toolkit.js";
import { ZCA_USED } from "../apps/server/src/modules/guardian/zca.capabilities.js";

const apisDir = path.resolve(__dirname, "../node_modules/zca-js/dist/apis");
const real = new Set(fs.readdirSync(apisDir).filter((f) => f.endsWith(".d.ts")).map((f) => f.replace(/\.d\.ts$/, "")));

describe("Zalo Toolkit registry", () => {
  it("mọi API trong registry tồn tại thật trong zca-js, không trùng tên", () => {
    for (const t of TOOLKIT) expect(real.has(t.name), t.name).toBe(true);
    expect(new Set(TOOLKIT.map((t) => t.name)).size).toBe(TOOLKIT.length);
    for (const k of [...Object.keys(TOOLKIT_EXCLUDED), ...Object.keys(ZCA_USED)]) expect(real.has(k), k).toBe(true);
  });
  it("không phơi ra API lộ phiên đăng nhập", () => {
    for (const k of ["getContext", "getCookie", "custom", "login", "loginQR"]) expect(toolkitByName.has(k)).toBe(false);
  });
  it("tích hợp gần như toàn bộ API (chỉ trừ danh sách loại trừ có lý do)", () => {
    const covered = new Set([...TOOLKIT.map((t) => t.name), ...Object.keys(ZCA_USED), ...Object.keys(TOOLKIT_EXCLUDED)]);
    expect([...real].filter((a) => !covered.has(a))).toEqual([]);
  });
  it("khóa field duy nhất trong từng API", () => {
    for (const t of TOOLKIT) expect(new Set(t.fields.map((f) => f.key)).size, t.name).toBe(t.fields.length);
  });
  it("ép kiểu tham số", () => {
    const a = coerceArgs(toolkitByName.get("createAutoReply")!, { content: "Hi", isEnable: "true", startTime: "2026-12-01T08:00:00.000Z", endTime: "2026-12-01T17:00:00.000Z", scope: "0", uids: "1, 2\n3" });
    expect(a).toMatchObject({ isEnable: true, startTime: Date.parse("2026-12-01T08:00:00.000Z"), scope: "0", uids: ["1", "2", "3"] });
    expect(() => coerceArgs(toolkitByName.get("sendFriendRequest")!, {})).toThrow(/UID/);
    expect(() => coerceArgs(toolkitByName.get("updateSettings")!, { type: "khong_ton_tai", value: 1 })).toThrow(/không hợp lệ/);
    expect(() => coerceArgs(toolkitByName.get("updateLabels")!, { labelData: "{sai", version: 1 })).toThrow(/JSON/);
  });
});
