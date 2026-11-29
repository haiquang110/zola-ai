export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

/** Exponential backoff có jitter, giới hạn trần */
export function backoffDelay(attempt: number, baseMs = 2000, maxMs = 5 * 60_000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(exp * (0.8 + Math.random() * 0.4));
}

/** Kết hợp signal ngoài với timeout */
export function timeoutSignal(ms: number, outer?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(ms);
  return outer ? AbortSignal.any([outer, t]) : t;
}

/** Circuit breaker đơn giản theo khóa */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  constructor(
    private threshold = 5,
    private cooldownMs = 60_000,
  ) {}
  get isOpen(): boolean {
    if (this.failures < this.threshold) return false;
    if (Date.now() - this.openedAt > this.cooldownMs) {
      // half-open: cho thử 1 lần
      this.failures = this.threshold - 1;
      return false;
    }
    return true;
  }
  success() {
    this.failures = 0;
  }
  failure() {
    this.failures++;
    if (this.failures >= this.threshold) this.openedAt = Date.now();
  }
  get state() {
    return this.isOpen ? "open" : this.failures > 0 ? "degraded" : "closed";
  }
}
