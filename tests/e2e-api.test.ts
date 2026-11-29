/**
 * E2E: chạy server THẬT (apps/server/dist/main.js) trên database & cổng riêng, kiểm thử qua HTTP.
 * Không kết nối Zalo (không có tài khoản thật trong môi trường test).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { io as ioc } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const PORT = 3091;
const BASE = `http://127.0.0.1:${PORT}`;
const DB = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_e2e");
const STORAGE = path.join(ROOT, "storage", "e2e");
let proc: ChildProcess;

const jar: Record<string, string> = {};
async function call(method: string, url: string, body?: unknown, who = "admin") {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(jar[who] ? { cookie: jar[who]! } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get("set-cookie");
  if (sc) jar[who] = sc.split(";")[0]!;
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, text, headers: res.headers };
}

beforeAll(async () => {
  await mongoose.connect(DB);
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(STORAGE, { recursive: true, force: true });
  proc = spawn(process.execPath, [path.join(ROOT, "apps/server/dist/main.js")], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "test", PORT: String(PORT), HOST: "127.0.0.1", MONGODB_URI: DB, OPEN_BROWSER: "false", STORAGE_DIR: STORAGE, LOG_LEVEL: "warn", GEMINI_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/health/ready`)).ok) return;
    } catch {
      /* chưa sẵn sàng */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Server không khởi động");
}, 60_000);

afterAll(async () => {
  const rt = JSON.parse(fs.readFileSync(path.join(STORAGE, "runtime.json"), "utf8")) as { token: string };
  await fetch(`${BASE}/internal/shutdown`, { method: "POST", headers: { "x-shutdown-token": rt.token } });
  await new Promise((r) => proc.once("exit", r));
  await mongoose.connect(DB);
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(STORAGE, { recursive: true, force: true });
}, 30_000);

describe("E2E API (server thật + MongoDB thật)", () => {
  it("health endpoints", async () => {
    expect((await call("GET", "/health")).json.status).toBe("ok");
    expect((await call("GET", "/health/live")).json.status).toBe("ok");
    expect((await call("GET", "/health/ready")).json.status).toBe("ready");
  });

  it("chặn truy cập trái phép khi chưa đăng nhập", async () => {
    for (const u of ["/api/system/status", "/api/bot/status", "/api/conversations", "/api/zalo/accounts", "/api/ai/providers"]) {
      expect((await call("GET", u, undefined, "anon")).status).toBe(401);
    }
  });

  it("không có mật khẩu mặc định; tạo admin đầu tiên với mật khẩu mạnh", async () => {
    expect((await call("GET", "/api/auth/setup-status", undefined, "anon")).json.needsSetup).toBe(true);
    expect((await call("POST", "/api/auth/login", { username: "admin", password: "admin" }, "anon")).status).toBe(401);
    expect((await call("POST", "/api/auth/setup", { username: "qadmin", password: "weak" })).status).toBe(400);
    const r = await call("POST", "/api/auth/setup", { username: "qadmin", password: "StrongPass123" });
    expect(r.status).toBe(201);
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect((await call("POST", "/api/auth/setup", { username: "second", password: "StrongPass123" }, "anon")).status).toBe(409);
  });

  it("đăng nhập / sai mật khẩu", async () => {
    expect((await call("POST", "/api/auth/login", { username: "qadmin", password: "WrongPass123" }, "bad")).status).toBe(401);
    const r = await call("POST", "/api/auth/login", { username: "qadmin", password: "StrongPass123" });
    expect(r.json.user.role).toBe("admin");
    expect((await call("GET", "/api/auth/me")).json.user.username).toBe("qadmin");
  });

  it("RBAC: operator không được đổi cấu hình BOT / tạo provider", async () => {
    expect((await call("POST", "/api/admins", { username: "op1", password: "Operator1234", role: "operator" })).status).toBe(201);
    await call("POST", "/api/auth/login", { username: "op1", password: "Operator1234" }, "op");
    expect((await call("GET", "/api/bot/status", undefined, "op")).status).toBe(200);
    expect((await call("PATCH", "/api/bot/status", { masterEnabled: false }, "op")).status).toBe(403);
    expect((await call("POST", "/api/bot/emergency-stop", {}, "op")).status).toBe(403);
    expect((await call("POST", "/api/ai/providers", { name: "x", type: "gemini" }, "op")).status).toBe(403);
    expect((await call("GET", "/api/system/audit-logs", undefined, "op")).status).toBe(403);
  });

  it("bảo vệ credentials: API key mã hóa, không trả về; không có endpoint lộ cookie", async () => {
    const r = await call("POST", "/api/ai/providers", { name: "OpenAI test", type: "openai", apiKey: "sk-test-SECRET-1234567890", defaultModel: "gpt-4o-mini", enabled: false });
    expect(r.status).toBe(201);
    const list = await call("GET", "/api/ai/providers");
    expect(list.text).not.toContain("SECRET");
    expect(list.text).not.toContain("apiKeyEnc");
    expect(list.json.items[0].apiKeyMasked).toMatch(/^sk-••••/);
    await mongoose.connect(DB);
    const raw = await mongoose.connection.db!.collection("ai_providers").findOne({});
    expect(String(raw?.apiKeyEnc)).toMatch(/^v1:/);
    expect(String(raw?.apiKeyEnc)).not.toContain("SECRET");
    await mongoose.disconnect();
    const acc = await call("POST", "/api/zalo/accounts", { label: "Test" });
    expect(acc.status).toBe(201);
    const accounts = await call("GET", "/api/zalo/accounts");
    expect(accounts.text).not.toMatch(/cookie|imei|encrypted/i);
  });

  it("BOT API: master switch, policy CRUD, bulk, takeover, emergency stop, validation", async () => {
    const accountId = (await call("GET", "/api/zalo/accounts")).json.items[0].id as string;
    expect((await call("GET", `/api/bot/policies/GROUP/123?accountId=${accountId}`)).json).toMatchObject({ enabled: false, configured: false });
    const p = await call("PATCH", "/api/bot/policies/GROUP/123", { accountId, enabled: true, responseMode: "MENTION", blockedUserIds: ["9"] });
    expect(p.json).toMatchObject({ enabled: true, responseMode: "MENTION", blockedUserIds: ["9"] });
    expect((await call("PATCH", "/api/bot/policies/GROUP/123", { accountId, responseMode: "HACK" })).status).toBe(400);
    expect((await call("PATCH", "/api/bot/policies/GROUP/123", { accountId: "000000000000000000000000", enabled: true })).status).toBe(400);
    expect((await call("PATCH", "/api/bot/policies/EVIL/123", { accountId, enabled: true })).status).toBe(400);
    const b = await call("POST", "/api/bot/policies/bulk-update", {
      targets: [
        { accountId, threadType: "USER", threadId: "u1" },
        { accountId, threadType: "USER", threadId: "u2" },
      ],
      patch: { enabled: true, responseMode: "APPROVAL" },
    });
    expect(b.json.updated).toBe(2);
    const t = await call("POST", "/api/bot/policies/USER/u1/takeover", { accountId, minutes: null }, "op");
    expect(new Date(t.json.humanTakeoverUntil).getUTCFullYear()).toBe(9999);
    expect((await call("POST", "/api/bot/policies/USER/u1/resume", { accountId }, "op")).json.humanTakeoverUntil).toBeNull();
    expect((await call("POST", "/api/bot/policies/bulk-update", { disableAll: "USER" })).json.updated).toBe(2);
    const stop = await call("POST", "/api/bot/emergency-stop", {});
    expect(stop.json.masterEnabled).toBe(false);
    expect((await call("PATCH", "/api/bot/status", { masterEnabled: true })).json.masterEnabled).toBe(true);
    const list = await call("GET", "/api/bot/policies");
    expect(list.json.items.length).toBe(3);
    const audit = await call("GET", "/api/system/audit-logs");
    expect(audit.json.items.some((a: { action: string }) => a.action === "bot.emergency_stop")).toBe(true);
  });

  it("Socket.IO yêu cầu xác thực", async () => {
    const tryConnect = (cookie?: string) =>
      new Promise<string>((resolve) => {
        const s = ioc(BASE, { transports: ["websocket"], extraHeaders: cookie ? { cookie } : {}, reconnection: false, timeout: 4000 });
        s.on("connect", () => (s.close(), resolve("ok")));
        s.on("connect_error", (e) => (s.close(), resolve(e.message)));
      });
    expect(await tryConnect()).toBe("UNAUTHORIZED");
    expect(await tryConnect(jar.admin)).toBe("ok");
  });

  it("phục vụ Dashboard đã build + security headers", async () => {
    const r = await call("GET", "/", undefined, "anon");
    expect(r.status).toBe(200);
    expect(r.text).toContain('<div id="root">');
    expect(r.headers.get("content-security-policy")).toBeTruthy();
    expect(r.headers.get("x-powered-by")).toBeNull();
    expect((await call("GET", "/messages/abc", undefined, "anon")).text).toContain('<div id="root">');
  });

  it("chặn shutdown nội bộ khi sai token", async () => {
    expect((await call("POST", "/internal/shutdown", {}, "anon")).status).toBe(403);
  });

  it("Zalo Toolkit & Guardian: phân quyền, xác nhận thao tác nguy hiểm, không gọi Zalo khi sai", async () => {
    const list = await call("GET", "/api/zalo-toolkit/apis");
    expect(list.status).toBe(200);
    expect(list.json.items.length).toBeGreaterThan(100);
    expect(list.json.items.some((i: { name: string }) => i.name === "getContext" || i.name === "getCookie")).toBe(false);
    const acc = await call("POST", "/api/zalo/accounts", { label: "Toolkit test" });
    const id = acc.json.id as string;
    // operator không được chạy API thay đổi dữ liệu
    expect((await call("POST", `/api/zalo-toolkit/${id}/blockUser`, { args: { userId: "123" } }, "op")).status).toBe(403);
    // thao tác nguy hiểm thiếu xác nhận => 400 (không chạm tới Zalo)
    expect((await call("POST", `/api/zalo-toolkit/${id}/disperseGroup`, { args: { groupId: "123" } })).status).toBe(400);
    // thiếu tham số bắt buộc => 400
    expect((await call("POST", `/api/zalo-toolkit/${id}/sendFriendRequest`, { args: {} })).status).toBe(400);
    // API không có trong toolkit => 404
    expect((await call("POST", `/api/zalo-toolkit/${id}/getCookie`, { args: {} })).status).toBe(404);
    // tài khoản chưa đăng nhập => 503, không crash
    expect((await call("POST", `/api/zalo-toolkit/${id}/getOwnId`, { args: {} })).status).toBe(503);
    // Guardian: mặc định tắt; operator không được đổi cấu hình
    const g = await call("GET", `/api/guardian/${id}/123456/config`);
    expect(g.json.enabled).toBe(false);
    expect((await call("PATCH", `/api/guardian/${id}/123456/config`, { enabled: true }, "op")).status).toBe(403);
    expect((await call("PATCH", `/api/guardian/${id}/123456/config`, { enabled: true, features: { antiSpam: { mode: "MANUAL" } } })).json.features.antiSpam.mode).toBe("MANUAL");
    const caps = await call("GET", "/api/guardian/capabilities");
    expect(caps.json.total).toBe(caps.json.used.length + caps.json.unused.length);
  });
});

