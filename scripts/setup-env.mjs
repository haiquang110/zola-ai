// Tạo .env từ .env.example (nếu chưa có) và sinh ENCRYPTION_KEY / JWT_SECRET ngẫu nhiên.
// Không bao giờ ghi đè khóa đã tồn tại (mất khóa = không giải mã được phiên Zalo/API key).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envPath = path.join(root, ".env");
const examplePath = path.join(root, ".env.example");

let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : fs.readFileSync(examplePath, "utf8");
const created = !fs.existsSync(envPath);

function ensure(key, gen) {
  const re = new RegExp(`^${key}=(.*)$`, "m");
  const m = content.match(re);
  if (m && m[1].trim()) return false;
  const line = `${key}=${gen()}`;
  content = m ? content.replace(re, line) : `${content.trimEnd()}\n${line}\n`;
  return true;
}
const k1 = ensure("ENCRYPTION_KEY", () => crypto.randomBytes(32).toString("base64"));
const k2 = ensure("JWT_SECRET", () => crypto.randomBytes(48).toString("base64url"));
fs.writeFileSync(envPath, content);
console.log(created ? "[env] Đã tạo .env từ .env.example" : "[env] .env đã tồn tại");
if (k1) console.log("[env] Đã sinh ENCRYPTION_KEY mới – HÃY SAO LƯU file .env (mất khóa = mất phiên Zalo & API key đã lưu)");
if (k2) console.log("[env] Đã sinh JWT_SECRET mới");
for (const d of ["logs", "storage"]) fs.mkdirSync(path.join(root, d), { recursive: true });
