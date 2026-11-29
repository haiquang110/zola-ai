// Dừng server an toàn: gọi /internal/shutdown bằng token trong storage/runtime.json (chỉ localhost).
// Nếu không phản hồi, kết thúc đúng PID đã ghi (không đụng tới tiến trình node khác).
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "storage", "runtime.json");
if (!fs.existsSync(file)) {
  console.log("[stop] Server không chạy (không có storage/runtime.json)");
  process.exit(0);
}
const rt = JSON.parse(fs.readFileSync(file, "utf8"));
const host = rt.host === "0.0.0.0" ? "127.0.0.1" : rt.host;
try {
  const res = await fetch(`http://${host}:${rt.port}/internal/shutdown`, {
    method: "POST",
    headers: { "x-shutdown-token": rt.token },
    signal: AbortSignal.timeout(5000),
  });
  if (res.ok) {
    console.log("[stop] Đã gửi lệnh dừng an toàn. Đang chờ...");
    for (let i = 0; i < 40 && fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 500));
    console.log(fs.existsSync(file) ? "[stop] Server chưa dừng hẳn" : "[stop] Server đã dừng.");
    process.exit(0);
  }
} catch {
  /* fallthrough */
}
try {
  process.kill(rt.pid, 0);
  if (process.platform === "win32") execSync(`taskkill /PID ${rt.pid} /T /F`, { stdio: "ignore" });
  else process.kill(rt.pid, "SIGTERM");
  console.log(`[stop] Đã kết thúc tiến trình PID ${rt.pid}`);
} catch {
  console.log("[stop] Tiến trình không còn chạy");
}
fs.rmSync(file, { force: true });
