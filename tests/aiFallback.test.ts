/**
 * - AI lỗi / hết hạn mức / trả rỗng => tự chuyển sang AI kế tiếp, cùng 1 prompt (MongoDB THẬT, provider giả qua HTTP local)
 * - Chặn code ở đầu ra, lệnh tạo ảnh /anh, provider CLI
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AiProvider } from "../apps/server/src/database/models.js";
import { looksLikeCode } from "../apps/server/src/modules/ai/ai.engine.js";
import { COMMAND_RE, IMAGE_CMDS } from "../apps/server/src/modules/ai/ai.orchestrator.js";
import { CliProvider } from "../apps/server/src/modules/ai/providers/cli.js";
import { createProvider, generate, invalidateProvider } from "../apps/server/src/modules/ai/providers/registry.js";

const URI = (process.env.MONGODB_URI ?? "").replace(/quang_zalo_ai_test$/, "quang_zalo_ai_test_fallback");
const received: Record<string, unknown[]> = { a: [], b: [], c: [] };
let server: http.Server;
let base = "";

beforeAll(async () => {
  // a: hết hạn mức (429), b: trả rỗng, c: trả lời bình thường
  server = http.createServer((req, res) => {
    const who = (req.url ?? "").split("/")[1]!;
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      received[who]?.push(JSON.parse(body || "{}").messages);
      res.setHeader("content-type", "application/json");
      if (who === "a") return res.writeHead(429).end('{"error":"quota"}');
      const content = who === "b" ? "" : "Dạ em chào anh ạ";
      res.end(JSON.stringify({ model: `m-${who}`, choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await mongoose.connect(URI);
  await mongoose.connection.db!.dropDatabase();
  for (const [i, who] of ["a", "b", "c"].entries()) {
    await AiProvider.create({ name: who, type: "custom", baseUrl: `${base}/${who}`, defaultModel: "x", isDefault: i === 0, priority: i + 1, maxRetries: 0, timeoutMs: 5000 });
  }
  invalidateProvider();
});
afterAll(async () => {
  await mongoose.disconnect();
  server.close();
});

describe("AI fallback dùng chung 1 prompt", () => {
  it("A hết hạn mức, B trả rỗng => C trả lời; cả 3 nhận đúng cùng prompt", async () => {
    const messages = [
      { role: "system" as const, content: "persona + memory + KB" },
      { role: "user" as const, content: "chào shop" },
    ];
    const r = await generate({ purpose: "test", messages });
    expect(r.content).toBe("Dạ em chào anh ạ");
    expect(r.model).toBe("m-c");
    expect(received.a).toHaveLength(1);
    expect(received.b).toHaveLength(1);
    expect(received.a[0]).toEqual(received.c[0]);
    expect(received.b[0]).toEqual(received.c[0]);
  });
});

describe("Không gửi code", () => {
  it("nhận diện code / lệnh", () => {
    expect(looksLikeCode("Dạ đây ạ:\n```python\nprint('hi')\n```")).toBe(true);
    expect(looksLikeCode("import React from 'react';\nconst App = () => {\n  return null;\n};")).toBe(true);
    expect(looksLikeCode("npm create vite@latest app\ncd app\nnpm install")).toBe(true);
  });
  it("không nhầm tin nhắn bình thường", () => {
    expect(looksLikeCode("Dạ giày size 42 còn hàng ạ. Giá 450k, freeship nội thành. Anh muốn đặt màu nào ạ?")).toBe(false);
    expect(looksLikeCode("Dạ em chào anh!\nShop mở cửa 8h - 21h.\nAnh cần gì cứ nhắn em nha.")).toBe(false);
  });
});

describe("Lệnh tạo ảnh", () => {
  it("/anh, /ảnh, /img, /vẽ là lệnh ảnh; /anhxyz không phải lệnh", () => {
    for (const c of ["/anh mèo cam", "/ảnh mèo", "/img cat", "/vẽ con mèo", "/ve meo"]) {
      const m = c.match(COMMAND_RE);
      expect(m && IMAGE_CMDS.has(m[1]!.toLowerCase())).toBe(true);
    }
    expect(COMMAND_RE.test("/anhxyz abc")).toBe(false);
    expect(COMMAND_RE.test("/aim")).toBe(false);
  });
});

describe("Provider CLI", () => {
  it("tạo được 3 loại CLI, không coi là local, chặn tên model lạ", async () => {
    for (const type of ["codex_cli", "copilot_cli", "claude_cli"] as const) {
      const p = createProvider({ id: "t", name: type, type, baseUrl: "", defaultModel: "", timeoutMs: 5000, maxRetries: 0, extraHeaders: {} });
      expect(p).toBeInstanceOf(CliProvider);
      expect(p.isLocal).toBe(false);
    }
    const bad = createProvider({ id: "t", name: "x", type: "claude_cli", baseUrl: "", defaultModel: "haiku; rm -rf /", timeoutMs: 5000, maxRetries: 0, extraHeaders: {} });
    await expect(bad.chat({ messages: [{ role: "user", content: "hi" }] })).rejects.toThrow(/model không hợp lệ/i);
  });
});
