import os from "node:os";
import { mongoState, pingMongo } from "../../database/connection.js";
import { errMsg } from "../../utils/errors.js";
import { logger } from "../../utils/logger.js";
import { jobQueue } from "../../workers/jobQueue.js";
import { providerChain } from "../ai/providers/registry.js";
import { expireOld } from "../approvals/approvals.service.js";
import { getSettings } from "../system/settings.service.js";
import { zaloManager } from "../zalo/zalo.manager.js";

/** Lấy mẫu CPU (os.loadavg luôn = 0 trên Windows nên tự tính) */
let cpuPrev = os.cpus();
let cpuPercent = 0;
function sampleCpu() {
  const cur = os.cpus();
  let idle = 0;
  let total = 0;
  cur.forEach((c, i) => {
    const p = cpuPrev[i];
    if (!p) return;
    const t = (k: keyof typeof c.times) => c.times[k] - p.times[k];
    const tot = t("user") + t("nice") + t("sys") + t("idle") + t("irq");
    idle += t("idle");
    total += tot;
  });
  cpuPrev = cur;
  cpuPercent = total > 0 ? Math.round((1 - idle / total) * 1000) / 10 : 0;
}

export interface ProviderHealth {
  id: string;
  name: string;
  type: string;
  ok: boolean;
  message: string;
  latencyMs: number;
  circuit: string;
  checkedAt: string;
}
let providerHealth: ProviderHealth[] = [];
let lastProviderCheck = 0;

async function checkProviders() {
  const chain = await providerChain();
  const out: ProviderHealth[] = [];
  for (const p of chain) {
    const t = await p.testConnection();
    out.push({ id: p.id, name: p.name, type: p.type, ok: t.ok, message: t.message, latencyMs: t.latencyMs, circuit: p.circuitState, checkedAt: new Date().toISOString() });
  }
  providerHealth = out;
  lastProviderCheck = Date.now();
}

export function getProviderHealth() {
  return providerHealth;
}

export function systemMetrics() {
  const mem = process.memoryUsage();
  return {
    cpuPercent,
    cpuCount: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? "",
    memTotal: os.totalmem(),
    memFree: os.freemem(),
    processRss: mem.rss,
    heapUsed: mem.heapUsed,
    uptimeSec: Math.round(process.uptime()),
    osUptimeSec: Math.round(os.uptime()),
    platform: `${os.type()} ${os.release()}`,
    node: process.version,
  };
}

export async function readiness() {
  const mongo = mongoState() === "connected" && (await pingMongo());
  return {
    ready: mongo,
    mongo: mongo ? "ok" : mongoState(),
    zalo: zaloManager.all().map((s) => ({ accountId: s.accountId, state: s.state })),
  };
}

let timers: NodeJS.Timeout[] = [];

/** Giám sát định kỳ: CPU, AI provider (5 phút), MongoDB, hết hạn approval */
export function startMonitors() {
  timers.push(setInterval(sampleCpu, 5000));
  timers.push(
    setInterval(() => {
      if (Date.now() - lastProviderCheck > 5 * 60_000) void checkProviders().catch((e: unknown) => logger.warn({ err: errMsg(e) }, "checkProviders lỗi"));
    }, 30_000),
  );
  timers.push(
    setInterval(async () => {
      try {
        if (!(await pingMongo())) logger.warn("MongoDB không phản hồi ping");
        const s = await getSettings();
        await expireOld(s.approvalExpireHours);
      } catch (e) {
        logger.warn({ err: errMsg(e) }, "Monitor lỗi");
      }
    }, 60_000),
  );
  for (const t of timers) t.unref();
  setTimeout(() => void checkProviders().catch(() => undefined), 5000).unref();
}

export function stopMonitors() {
  timers.forEach(clearInterval);
  timers = [];
}

export function queueStats() {
  return jobQueue.stats();
}
