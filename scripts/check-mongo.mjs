// Kiểm tra kết nối MongoDB theo MONGODB_URI trong .env. Exit code 0 = OK.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "apps", "server", "package.json"));
let uri = "mongodb://127.0.0.1:27017/quang_zalo_ai";
const envPath = path.join(root, ".env");
if (fs.existsSync(envPath)) {
  const m = fs.readFileSync(envPath, "utf8").match(/^MONGODB_URI=(.+)$/m);
  if (m) uri = m[1].trim();
}
let mongoose;
try {
  mongoose = require("mongoose");
} catch {
  console.error("[mongo] Chưa cài dependencies (npm install)");
  process.exit(2);
}
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.db.admin().ping();
  const host = uri.replace(/\/\/[^@]*@/, "//***@");
  console.log(`[mongo] Kết nối OK: ${host}`);
  await mongoose.disconnect();
  process.exit(0);
} catch (e) {
  console.error(`[mongo] KHÔNG kết nối được MongoDB: ${e.message}`);
  console.error("[mongo] Cài MongoDB Community Server (dịch vụ Windows 'MongoDB') hoặc sửa MONGODB_URI trong .env");
  process.exit(1);
}
