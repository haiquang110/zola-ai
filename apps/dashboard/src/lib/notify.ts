/** Âm báo ngắn (WebAudio, không cần file âm thanh) + thông báo của hệ điều hành */
let ctx: AudioContext | null = null;
let lastBeep = 0;

export function beep() {
  const now = Date.now();
  if (now - lastBeep < 800) return; // nhiều tin cùng lúc => chỉ kêu 1 lần
  lastBeep = now;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    const t = ctx.currentTime;
    for (const [i, freq] of [880, 1320].entries()) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.12);
      o.stop(t + i * 0.12 + 0.2);
    }
  } catch {
    /* trình duyệt chặn âm thanh khi chưa tương tác – bỏ qua */
  }
}

export const desktopSupported = () => typeof window !== "undefined" && "Notification" in window;

export async function requestDesktopPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!desktopSupported()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  return Notification.requestPermission();
}

export function desktopNotify(title: string, body: string, tag: string, onClick: () => void) {
  if (!desktopSupported() || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, tag, icon: "/favicon.ico", silent: true });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    /* ignore */
  }
}
