import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { assertSecrets, env } from "./config/env.js";
import { closeMongo, connectMongo } from "./database/connection.js";
import { createApp } from "./app.js";
import { registerAiOrchestrator } from "./modules/ai/ai.orchestrator.js";
import { bootstrapProviders } from "./modules/ai/providers/registry.js";
import { initMedia } from "./modules/media/media.service.js";
import { registerChatHandlers } from "./modules/chat/chat.service.js";
import { registerGuardian, stopGuardian } from "./modules/guardian/guardian.service.js";
import { startMonitors, stopMonitors } from "./modules/recovery/health.js";
import { recordError } from "./modules/system/audit.js";
import { getSettings } from "./modules/system/settings.service.js";
import { zaloManager } from "./modules/zalo/zalo.manager.js";
import { createSocket } from "./socket/index.js";
import { randomToken } from "./utils/crypto.js";
import { logger } from "./utils/logger.js";
import { jobQueue } from "./workers/jobQueue.js";

const RUNTIME_FILE = path.join(env.storageDir, "runtime.json");

async function main() {
  const problems = assertSecrets();
  if (problems.length) {
    for (const p of problems) logger.fatal(p);
    await new Promise((r) => setTimeout(r, 200));
    process.exit(1);
  }

  logger.info({ host: env.HOST, port: env.PORT }, "Khởi động QUANG ZALO AI V1");
  await connectMongo();
  await getSettings();
  await bootstrapProviders();
  await initMedia();

  registerChatHandlers();
  registerAiOrchestrator();
  registerGuardian();

  const shutdownToken = randomToken();
  let shuttingDown = false;
  const server = http.createServer();
  const io = createSocket(server);

  const shutdown = async (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ reason }, "Đang dừng an toàn...");
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    try {
      server.close();
      stopMonitors();
      stopGuardian();
      await jobQueue.stop(); // job đang chạy -> trả về hàng chờ
      await zaloManager.shutdown();
      await io.close();
      await closeMongo();
    } catch (e) {
      logger.error({ err: String(e) }, "Lỗi khi dừng");
    }
    fs.rmSync(RUNTIME_FILE, { force: true });
    logger.info("Đã dừng.");
    setTimeout(() => process.exit(0), 300);
  };

  const app = createApp({ shutdownToken, onShutdown: () => void shutdown("stop.cmd") });
  server.on("request", app);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(env.PORT, env.HOST, () => resolve());
  });
  fs.writeFileSync(RUNTIME_FILE, JSON.stringify({ pid: process.pid, port: env.PORT, host: env.HOST, token: shutdownToken, startedAt: new Date().toISOString() }));

  const url = `http://${env.HOST === "0.0.0.0" || env.HOST === "127.0.0.1" ? "localhost" : env.HOST}:${env.PORT}`;
  logger.info(`Dashboard: ${url}`);
  if (env.HOST !== "127.0.0.1" && env.HOST !== "localhost") {
    logger.warn("Server đang mở ngoài localhost. Hãy đặt sau HTTPS reverse proxy, bật COOKIE_SECURE và giới hạn CORS_ORIGINS.");
  }

  await jobQueue.start();
  startMonitors();
  void zaloManager.init().catch((e: unknown) => recordError("zalo.init", e));

  if (env.OPEN_BROWSER && process.argv.includes("--open") && process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("unhandledRejection", (e) => recordError("unhandledRejection", e));
  process.on("uncaughtException", (e) => {
    recordError("uncaughtException", e);
  });
}

main().catch(async (e: unknown) => {
  logger.fatal({ err: e instanceof Error ? e.message : String(e) }, "Khởi động thất bại");
  if (String(e).includes("ECONNREFUSED") || String(e).includes("MongooseServerSelectionError")) {
    logger.fatal("Không kết nối được MongoDB. Kiểm tra dịch vụ MongoDB và MONGODB_URI trong .env");
  }
  if (String(e).includes("EADDRINUSE")) logger.fatal(`Cổng ${env.PORT} đang được sử dụng. Đổi PORT trong .env hoặc chạy stop.cmd`);
  await new Promise((r) => setTimeout(r, 300));
  process.exit(1);
});
