import fs from "node:fs";
import path from "node:path";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { env } from "./config/env.js";
import { requireAuth } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { aiRouter } from "./modules/ai/ai.routes.js";
import { approvalsRouter } from "./modules/approvals/approvals.routes.js";
import { adminsRouter, authRouter } from "./modules/auth/auth.routes.js";
import { botRouter } from "./modules/bot/bot.routes.js";
import { automationRouter } from "./modules/automation/automation.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { contactsRouter } from "./modules/contacts/contacts.routes.js";
import { groupsRouter } from "./modules/groups/groups.routes.js";
import { knowledgeRouter } from "./modules/knowledge/knowledge.routes.js";
import { memoryRouter } from "./modules/memory/memory.routes.js";
import { readiness } from "./modules/recovery/health.js";
import { systemRouter } from "./modules/system/system.routes.js";
import { zaloRouter } from "./modules/zalo/zalo.routes.js";
import { mediaRouter } from "./modules/media/media.routes.js";
import { guardianRouter } from "./modules/guardian/guardian.routes.js";
import { toolkitRouter } from "./modules/zalo/toolkit.routes.js";


export function createApp(opts: { shutdownToken: string; onShutdown: () => void }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          "img-src": ["'self'", "data:", "blob:", "https:"],
          // video/ghi âm Zalo phát trực tiếp từ CDN
          "media-src": ["'self'", "blob:", "https:"],
          "connect-src": ["'self'", "ws:", "wss:"],
          "style-src": ["'self'", "'unsafe-inline'"],
          "script-src": ["'self'"],
          "upgrade-insecure-requests": null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: (origin, cb) => {
        // request cùng origin (không có header Origin) luôn được phép
        if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
        cb(new Error("CORS: origin không được phép"));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "3mb" }));
  app.use(cookieParser());

  // ---------- Health (công khai, không lộ thông tin nhạy cảm) ----------
  app.get("/health/live", (_req, res) => res.json({ status: "ok" }));
  app.get("/health/ready", async (_req, res) => {
    const r = await readiness();
    res.status(r.ready ? 200 : 503).json({ status: r.ready ? "ready" : "not_ready", mongo: r.mongo });
  });
  app.get("/health", async (_req, res) => {
    const r = await readiness();
    res.status(r.ready ? 200 : 503).json({
      status: r.ready ? "ok" : "degraded",
      mongo: r.mongo,
      zalo: r.zalo.map((z) => z.state),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // ---------- Dừng an toàn từ stop.cmd (chỉ localhost + token trong storage/) ----------
  app.post("/internal/shutdown", (req: Request, res: Response) => {
    const ip = req.socket.remoteAddress ?? "";
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip);
    if (!local || req.headers["x-shutdown-token"] !== opts.shutdownToken) {
      res.status(403).json({ error: { code: "FORBIDDEN", message: "Không có quyền" } });
      return;
    }
    res.json({ ok: true });
    setTimeout(opts.onShutdown, 100);
  });

  // ---------- API ----------
  const apiLimiter = rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: "draft-7", legacyHeaders: false });
  app.use("/api", apiLimiter);
  app.use("/api/auth", authRouter);
  app.use("/api/admins", adminsRouter);
  app.use("/api", requireAuth);
  app.use("/api/zalo", zaloRouter);
  app.use("/api/media", mediaRouter);
  app.use("/api/guardian", guardianRouter);
  app.use("/api/zalo-toolkit", toolkitRouter);
  app.use("/api", chatRouter);
  app.use("/api/contacts", contactsRouter);
  app.use("/api/groups", groupsRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/memory", memoryRouter);
  app.use("/api/knowledge", knowledgeRouter);
  app.use("/api/automation", automationRouter);
  app.use("/api/approvals", approvalsRouter);
  app.use("/api/system", systemRouter);
  app.use("/api/bot", botRouter);
  app.use("/api", notFoundHandler);

  // ---------- Dashboard đã build ----------
  const indexHtml = path.join(env.dashboardDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(env.dashboardDist, { index: false, maxAge: "7d", immutable: true }));
    app.get(/^\/(?!api\/|health|internal\/|socket\.io\/).*/, (_req, res) => {
      res.setHeader("cache-control", "no-cache");
      res.sendFile(indexHtml);
    });
  } else {
    app.get("/", (_req, res) => {
      res
        .type("html")
        .send("<h3>QUANG ZALO AI</h3><p>Dashboard chưa được build. Chạy <code>npm run build</code> hoặc <code>install.cmd</code>.</p>");
    });
  }

  app.use(errorHandler);
  return app;
}
