import type { Types } from "mongoose";
import { Job } from "../database/models.js";
import { backoffDelay } from "../utils/async.js";
import { errMsg } from "../utils/errors.js";
import { bus } from "../utils/eventBus.js";
import { logger } from "../utils/logger.js";
import { recordError } from "../modules/system/audit.js";

export type JobType = "ai_reply" | "summary";
type DbJobType = "ai_reply" | "summarize";
export interface QueuedJob {
  _id: Types.ObjectId;
  type: DbJobType;
  accountId: Types.ObjectId;
  conversationId: Types.ObjectId;
  attempts: number;
  maxAttempts: number;
  payload: Record<string, unknown>;
  createdAt: Date;
}
type Handler = (job: QueuedJob, signal: AbortSignal) => Promise<void>;

/**
 * Hàng đợi job lưu trong MongoDB (khôi phục được sau restart).
 * - Concurrency mặc định 1 (phù hợp máy cấu hình thấp / 1 model local)
 * - Không chạy chồng chéo job của cùng một cuộc trò chuyện
 * - Retry có giới hạn với backoff
 */
class JobQueue {
  private handlers = new Map<DbJobType, Handler>();
  private running = new Map<string, { conversationId: string; controller: AbortController }>();
  private timer: NodeJS.Timeout | null = null;
  private looping = false;
  private stopped = false;
  concurrency = 1;

  register(type: DbJobType, h: Handler) {
    this.handlers.set(type, h);
  }

  /** Thêm job; nếu đã có job đang chờ cùng loại cho cùng cuộc trò chuyện thì gộp vào */
  async enqueue(type: DbJobType, accountId: string, conversationId: string, payload: Record<string, unknown>, merge = true) {
    if (merge) {
      const existing = await Job.findOne({ type, conversationId, status: "queued" });
      if (existing) {
        const p = (existing.payload ?? {}) as Record<string, unknown>;
        const ids = new Set([...((p.messageIds as string[]) ?? []), ...((payload.messageIds as string[]) ?? [])]);
        existing.payload = { ...p, ...payload, messageIds: [...ids] };
        existing.markModified("payload");
        await existing.save();
        this.kick();
        return existing;
      }
    }
    const job = await Job.create({ type, accountId, conversationId, payload, status: "queued", runAfter: new Date() });
    bus.emit("ai.job", { conversationId, status: "queued" });
    this.kick();
    return job;
  }

  /** Hủy job đang chờ/đang chạy của 1 cuộc trò chuyện (khi quản trị viên chat thủ công) */
  async cancelConversation(conversationId: string, type: DbJobType = "ai_reply") {
    const r = await Job.updateMany({ conversationId, type, status: "queued" }, { $set: { status: "cancelled", finishedAt: new Date() } });
    let aborted = 0;
    for (const [, run] of this.running) {
      if (run.conversationId === conversationId) {
        run.controller.abort(new Error("Đã hủy do quản trị viên chat thủ công"));
        aborted++;
      }
    }
    if (r.modifiedCount || aborted) bus.emit("ai.job", { conversationId, status: "cancelled" });
  }

  /** MASTER OFF / Emergency stop: hủy mọi job loại này đang chờ & đang chạy */
  async cancelAll(type: DbJobType = "ai_reply") {
    await Job.updateMany({ type, status: "queued" }, { $set: { status: "cancelled", finishedAt: new Date(), lastError: "Emergency stop / MASTER OFF" } });
    for (const run of this.running.values()) run.controller.abort(new Error("Emergency stop"));
  }

  isBusy(conversationId: string) {
    return [...this.running.values()].some((r) => r.conversationId === conversationId);
  }

  stats() {
    return { running: this.running.size, concurrency: this.concurrency };
  }

  kick() {
    if (this.stopped) return;
    setImmediate(() => void this.loop());
  }

  private async loop() {
    if (this.looping) return;
    this.looping = true;
    try {
      while (!this.stopped && this.running.size < this.concurrency) {
        const busyConvs = [...this.running.values()].map((r) => r.conversationId);
        const job = await Job.findOneAndUpdate(
          { status: "queued", runAfter: { $lte: new Date() }, conversationId: { $nin: busyConvs } },
          { $set: { status: "running", startedAt: new Date() }, $inc: { attempts: 1 } },
          { sort: { runAfter: 1, createdAt: 1 }, new: true },
        ).lean<QueuedJob>();
        if (!job) break;
        void this.run(job);
      }
    } catch (e) {
      logger.warn({ err: errMsg(e) }, "Job loop lỗi");
    } finally {
      this.looping = false;
    }
  }

  private async run(job: QueuedJob) {
    const id = String(job._id);
    const conversationId = String(job.conversationId);
    const controller = new AbortController();
    this.running.set(id, { conversationId, controller });
    bus.emit("ai.job", { conversationId, status: "running" });
    try {
      const h = this.handlers.get(job.type);
      if (!h) throw new Error(`Không có handler cho job ${job.type}`);
      await h(job, controller.signal);
      await Job.updateOne({ _id: job._id }, { $set: { status: "done", finishedAt: new Date() } });
      bus.emit("ai.job", { conversationId, status: "done" });
    } catch (e) {
      if (controller.signal.aborted) {
        await Job.updateOne(
          { _id: job._id },
          this.stopped ? { $set: { status: "queued" }, $inc: { attempts: -1 } } : { $set: { status: "cancelled", finishedAt: new Date() } },
        );
        bus.emit("ai.job", { conversationId, status: "cancelled" });
      } else if (job.attempts < job.maxAttempts) {
        await Job.updateOne(
          { _id: job._id },
          { $set: { status: "queued", lastError: errMsg(e), runAfter: new Date(Date.now() + backoffDelay(job.attempts, 5000, 60_000)) } },
        );
        logger.warn({ jobId: id, err: errMsg(e) }, "Job lỗi, sẽ thử lại");
      } else {
        await Job.updateOne({ _id: job._id }, { $set: { status: "failed", lastError: errMsg(e), finishedAt: new Date() } });
        recordError(`job.${job.type}`, e, { jobId: id, conversationId });
        bus.emit("ai.job", { conversationId, status: "failed", error: errMsg(e) });
      }
    } finally {
      this.running.delete(id);
      this.kick();
    }
  }

  /** Khôi phục sau khi khởi động: job đang chạy dở -> chờ lại; job trả lời quá cũ -> hủy */
  async start() {
    this.stopped = false;
    const staleBefore = new Date(Date.now() - 30 * 60_000);
    await Job.updateMany({ type: "ai_reply", status: { $in: ["queued", "running"] }, createdAt: { $lt: staleBefore } }, {
      $set: { status: "cancelled", lastError: "Quá cũ khi khôi phục", finishedAt: new Date() },
    });
    const r = await Job.updateMany({ status: "running" }, { $set: { status: "queued" } });
    const pending = await Job.countDocuments({ status: "queued" });
    if (r.modifiedCount || pending) logger.info({ recovered: r.modifiedCount, pending }, "Khôi phục job chưa hoàn thành");
    this.timer = setInterval(() => this.kick(), 10_000);
    this.timer.unref();
    this.kick();
  }

  /** Graceful shutdown: dừng nhận job, abort job đang chạy và đưa về hàng chờ */
  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    for (const r of this.running.values()) r.controller.abort(new Error("shutdown"));
    const deadline = Date.now() + 5000;
    while (this.running.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
  }
}

export const jobQueue = new JobQueue();
