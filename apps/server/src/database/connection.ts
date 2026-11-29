import mongoose from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

mongoose.set("strictQuery", true);

export async function connectMongo(): Promise<void> {
  mongoose.connection.on("disconnected", () => logger.warn("MongoDB mất kết nối"));
  mongoose.connection.on("reconnected", () => logger.info("MongoDB đã kết nối lại"));
  mongoose.connection.on("error", (e) => logger.error({ err: e }, "MongoDB lỗi"));
  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 8000,
    maxPoolSize: 10,
    autoIndex: true,
  });
  logger.info({ db: mongoose.connection.name }, "Đã kết nối MongoDB");
}

export function mongoState(): "connected" | "connecting" | "disconnected" | "disconnecting" {
  const s = mongoose.connection.readyState;
  return s === 1 ? "connected" : s === 2 ? "connecting" : s === 3 ? "disconnecting" : "disconnected";
}

export async function pingMongo(): Promise<boolean> {
  try {
    if (!mongoose.connection.db) return false;
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

export async function closeMongo() {
  await mongoose.disconnect();
}
