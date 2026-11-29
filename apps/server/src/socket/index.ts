import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { SOCKET_EVENTS } from "@qza/shared";
import { env } from "../config/env.js";
import { AUTH_COOKIE, verifyToken } from "../middleware/auth.js";
import { bus } from "../utils/eventBus.js";
import { logger } from "../utils/logger.js";

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** Socket.IO có xác thực (cookie phiên Dashboard). Chỉ phát dữ liệu đã chuẩn hóa – không bao giờ có credentials. */
export function createSocket(server: HttpServer) {
  const io = new Server(server, {
    cors: { origin: env.corsOrigins, credentials: true },
    serveClient: false,
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  io.use(async (socket, next) => {
    const token = parseCookie(socket.handshake.headers.cookie, AUTH_COOKIE) ?? (socket.handshake.auth?.token as string | undefined);
    const user = await verifyToken(token);
    if (!user) return next(new Error("UNAUTHORIZED"));
    socket.data.user = user;
    next();
  });

  io.on("connection", (socket) => {
    void socket.join("dashboard");
    logger.debug({ user: socket.data.user?.username }, "Socket connected");
  });

  const room = () => io.to("dashboard");
  bus.on("zalo.status", (e) => room().emit(SOCKET_EVENTS.zaloStatus, e));
  bus.on("zalo.qr", (e) => room().emit(SOCKET_EVENTS.zaloQr, e));
  bus.on("chat.message.saved", (e) => room().emit(SOCKET_EVENTS.messageNew, { message: e.message, conversation: e.conversation, backfill: !!e.backfill }));
  bus.on("chat.message.updated", (m) => room().emit(SOCKET_EVENTS.messageUpdated, m));
  bus.on("chat.conversation.updated", (c) => room().emit(SOCKET_EVENTS.conversationUpdated, c));
  bus.on("approval.new", (a) => room().emit(SOCKET_EVENTS.approvalNew, a));
  bus.on("approval.updated", (a) => room().emit(SOCKET_EVENTS.approvalUpdated, a));
  bus.on("ai.job", (j) => room().emit(SOCKET_EVENTS.aiJob, j));
  bus.on("notify", (n) => room().emit(SOCKET_EVENTS.notification, n));
  bus.on("bot.status", (s) => room().emit(SOCKET_EVENTS.botStatus, s));
  bus.on("bot.policy", (p) => room().emit(SOCKET_EVENTS.botPolicy, p));
  bus.on("bot.decision", (d) => room().emit("bot:decision", d));
  bus.on("guardian.event", (e) => room().emit(SOCKET_EVENTS.guardian, e));
  return io;
}
