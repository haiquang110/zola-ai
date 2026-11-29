# AGENTS.md

Hướng dẫn đầy đủ cho AI agent nằm trong **[CLAUDE.md](CLAUDE.md)** (lệnh, bản đồ mã nguồn, quy tắc bắt buộc, các bẫy đã gặp). Trạng thái chức năng và kết quả kiểm thử nằm trong **[HANDOVER.md](HANDOVER.md)**.

Tóm tắt nhanh:

- Stack: Node.js + TypeScript strict, Express 5, Socket.IO, Mongoose (MongoDB), Zod, Pino. Dashboard dùng React 19 + Vite + Tailwind v4 + Zustand + TanStack Query + Recharts. Gateway Zalo dùng zca-js 2.0.0-beta.15.
- Build: `npm run build` (thứ tự shared → server → dashboard). Test: `npm test` (cần MongoDB local).
- Mọi phản hồi tự động phải đi qua `BotPolicyService.decide()` (`apps/server/src/modules/bot/botPolicy.service.ts`).
- Mặc định BOT OFF. Không gửi tin hàng loạt. Không log hay trả về credentials.
- Khi thêm API mới: validate bằng Zod, áp quyền `adminOnly` cho thao tác thay đổi cấu hình, ghi `audit()` cho thao tác quan trọng.
- Khi thêm trường dữ liệu dùng chung: sửa `packages/shared/src/index.ts`, chạy `npm run build:shared`.
