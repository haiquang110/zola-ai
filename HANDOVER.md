# HANDOVER – QUANG ZALO AI V1

Ngày bàn giao: 2026-11-28 · Phiên bản: 1.0.0 · zca-js: **2.0.0-beta.15** (phiên bản thực tế đang cài)

## 1. Tổng quan

Trợ lý AI cho Zalo có Dashboard quản trị. Chạy trên Windows bằng Node.js + MongoDB. Project được nâng cấp từ demo gốc `server.js` (đăng nhập QR, lưu `cookies.json`, listener in log). Demo gốc đã được **backup trong `legacy/`**. Toàn bộ nghiệp vụ đã chuyển sang TypeScript strict.

## 2. Kiến trúc

```
Zalo (zca-js) ──► ZaloAccountSession (1 phiên / tài khoản, state machine, backoff)
                     │ normalize → NormalizedIncoming
                     ▼
               EventBus "zalo.message"
                     ▼
ChatService: lưu tin (unique accountId+msgId), hội thoại, liên hệ ──► Socket.IO → Dashboard
                     │ "chat.message.saved"
                     ▼
AI Orchestrator: Automation → BotPolicyService.decide(pre_ai) → debounce → JobQueue (MongoDB, concurrency 1)
                     ▼
Job: decide(pre_ai) lần 2 → AI Engine (persona + policy prompt + summary + memory + KB) → ProviderRegistry (fallback)
                     ▼
Deliver: SUGGEST → gợi ý │ APPROVAL / nhạy cảm → hàng chờ duyệt │ AUTO → sendToConversation → decide(pre_send) → zca-js
```

- **Event-driven**: `utils/eventBus.ts` là typed EventEmitter. Các module không gọi chéo trực tiếp vào Gateway.
- **Monorepo**: `packages/shared` (types), `apps/server`, `apps/dashboard`.
- **Database**: 22 collection (20 collection theo yêu cầu, thêm `bot_policies` và `bot_logs`). Xem `apps/server/src/database/models.ts`.

## 3. Chức năng đã hoàn thành (có mã nguồn chạy thật)

| Nhóm | Chức năng |
|---|---|
| Zalo Gateway | Đăng nhập QR trên Dashboard (QR realtime, đếm ngược, hết hạn, tạo lại, hủy, đã quét/từ chối), lưu phiên mã hóa AES-256-GCM, khôi phục phiên khi khởi động, reconnect exponential backoff (tối đa 12 lần, trần 5 phút), phát hiện phiên hết hạn (`SESSION_EXPIRED`), phát hiện listener chết (health check 60s), chống trùng listener, xử lý `DuplicateConnection`/`KickConnection`, đăng xuất (xóa phiên), nhiều tài khoản, chống gắn 1 Zalo vào 2 mục |
| Chat | 3 cột kiểu Zalo PC: danh sách hội thoại (tìm kiếm, lọc chưa đọc / cần hỗ trợ / BOT bật-tắt, cursor pagination), tin nhắn realtime, cuộn tải lịch sử (cursor), gửi văn bản, gửi ảnh/tệp (≤5 tệp, 25MB), trả lời (quote), thả cảm xúc, emoji, preview tệp, thu hồi (undo) cập nhật realtime; cột phải: thông tin liên hệ, tag, ghi chú, AI Memory, tóm tắt, thống kê, lịch sử job AI, đánh dấu riêng tư, công tắc BOT + tiếp quản |
| Chống trùng / vòng lặp | Unique index `(accountId, msgId)`; xử lý tuần tự theo thread; không phản hồi tin `isSelf`; phân biệt tin BOT gửi với tin chủ tài khoản gửi từ PC/điện thoại; chặn "đã có trả lời" trước và sau khi gọi AI; giới hạn 30 tin/phút/tài khoản |
| BOT Access Control | `BotPolicyService.decide()` kiểm tra đủ 13 bước theo yêu cầu; MASTER ON/OFF; Emergency Stop; BOT theo tài khoản; policy riêng mỗi nhóm/cá nhân (7 chế độ, whitelist/blacklist, chỉ QTV nhóm, từ khóa cho phép/chặn, persona, provider, model, system prompt riêng, memory riêng, giới hạn KB, debounce, cooldown, tối đa/phút, tối đa/giờ, lịch theo múi giờ, takeover); chặn người lạ; liên hệ riêng tư; bulk update; tắt toàn bộ nhóm/cá nhân; nhật ký quyết định (không lưu nội dung); hiển thị lý do BOT không phản hồi; đồng bộ realtime giữa các trình duyệt |
| Human takeover | Tin gửi thủ công (Dashboard **hoặc** Zalo PC/điện thoại qua `selfListen`) sẽ hủy job AI, hết hạn gợi ý, tạm dừng BOT 5/15/30/60 phút hoặc đến khi bật lại (cấu hình được). Có nút Tiếp quản / Bật lại trong cửa sổ chat |
| AI Engine | `AIProvider` thống nhất: Gemini (mặc định), OpenAI, OpenRouter, LM Studio, Custom; kiểm tra kết nối, liệt kê model, chat, streaming (SSE), timeout, abort, retry giới hạn, circuit breaker, đo độ trễ, đếm token (nếu provider trả về), fallback tối đa 3 provider, ghi `ai_usage_logs` |
| Chế độ AI | OFF / SUGGEST / APPROVAL / AUTO (+ MENTION / KEYWORD / MANUAL); nội dung nhạy cảm hoặc AI không đủ thông tin (`[[HANDOFF]]`) ⇒ chuyển duyệt + cờ "cần hỗ trợ" + thông báo |
| Persona | CRUD, 6 mẫu có sẵn, test streaming trên Dashboard (dùng cấu hình chưa lưu + KB thật) |
| Memory | Short-term (TTL), long-term, sở thích, rolling summary (tự tạo sau mỗi N tin), cửa sổ ngữ cảnh giới hạn, giới hạn token, cô lập theo cuộc trò chuyện; xem/sửa/xóa trên Dashboard |
| Knowledge Base | Nhập văn bản, TXT, MD, JSON, FAQ JSON, PDF có lớp chữ (unpdf), CSV; chia chunk có overlap; truy xuất bằng MongoDB text index trên bản không dấu; gán theo Persona/danh mục; trang thử truy xuất; hiển thị nguồn đã dùng trên tin nhắn/phản hồi chờ duyệt |
| Automation | 6 trigger, 9 loại điều kiện, 8 hành động, cooldown mỗi hội thoại, dừng xử lý tiếp; trả lời mẫu vẫn qua BotPolicy |
| Group AI | Chế độ theo policy nhóm; nhắc tên theo uid (`mentions`); lệnh `/ai /ask /summary /help`; `/ai pause|resume` chỉ cho QTV nhóm |
| Dashboard | 16 trang tiếng Việt, dark mode, responsive, lazy loading, realtime qua Socket.IO (không polling dữ liệu chat; chỉ số CPU/RAM làm mới 30s) |
| Bảo mật | Đăng nhập bắt buộc, **không có mật khẩu mặc định** (tạo admin đầu tiên chỉ từ localhost), bcrypt cost 12, RBAC admin/operator, JWT trong cookie httpOnly SameSite=strict + thu hồi phiên bằng tokenVersion, AES-256-GCM cho cookie Zalo và API key (khóa trong `.env`), Zod validate mọi input, xác thực Socket.IO, rate limit (login 10/15 phút, API 600/phút), CORS allowlist, Helmet + CSP, audit log, Pino redact, chỉ lắng nghe 127.0.0.1, xóa dữ liệu cá nhân theo hội thoại/liên hệ, che OTP/mật khẩu/số thẻ trước khi gửi sang AI, chống prompt injection (dữ liệu không tin cậy + canary token) |
| Auto Recovery | Health `/health`, `/health/live`, `/health/ready`, `/api/system/status`; giám sát Zalo/AI provider/MongoDB định kỳ; job lưu DB và tự khôi phục (job quá 30 phút bị hủy); retry có backoff; graceful shutdown (job đang chạy được đưa về hàng chờ); log xoay vòng hằng ngày (giữ 14 file, mỗi file ≤20MB); khởi động cùng Windows |
| Windows | `install.cmd`, `start.cmd`, `stop.cmd` (dừng an toàn bằng token), `restart.cmd`, `scripts/autostart-install.cmd` |

## 4. Chưa hoàn thành / giới hạn

| Hạng mục | Tình trạng |
|---|---|
| Đồng bộ toàn bộ lịch sử của một cuộc trò chuyện | zca-js beta.15 **không có** API lấy lịch sử theo từng thread. Chỉ có `listener.requestOldMessages(threadType)` (lấy tin gần đây của mọi thread), hàm này được gọi 1 lần sau khi kết nối |
| Đăng xuất phía máy chủ Zalo | zca-js không có API logout. "Đăng xuất" chỉ xóa phiên đã lưu. Cần gỡ thiết bị trong ứng dụng Zalo trên điện thoại để thu hồi hoàn toàn |
| Gửi sticker, quản lý nhóm (thêm/xóa thành viên…) | API có trong zca-js nhưng **chưa đưa lên UI** (để sang V2) |
| Đánh dấu đã đọc phía Zalo (`sendSeenEvent`) | Chưa dùng. "Đã đọc" chỉ có trong Dashboard |
| Vector search / embeddings | Chưa có. Đang dùng text search MongoDB (nhẹ, phù hợp máy yếu) |
| Phản hồi sự kiện nhóm (thành viên vào/rời) | Cố ý **không** xử lý `group_event` |
| Ảnh/tệp khách gửi | Hiển thị bằng URL CDN của Zalo, không tải về máy. AI chỉ đọc phần chữ |
| Log stdout | Định dạng JSON (pino), chưa có pretty-print |

## 5. Cài đặt

1. Cài **Node.js ≥ 20.11** (đang dùng v22.21.0) và **MongoDB Community Server** (dịch vụ Windows "MongoDB").
2. Chạy `install.cmd`. Script sẽ tạo `.env` từ `.env.example`, sinh `ENCRYPTION_KEY` / `JWT_SECRET`, chạy npm install, kiểm tra MongoDB, build và typecheck.
3. **Sao lưu `.env`.**

## 6. Khởi động

- `start.cmd`: kiểm tra cấu hình và MongoDB, khởi động 1 tiến trình (backend + Dashboard đã build), tự mở trình duyệt. Thêm `--no-browser` để không mở trình duyệt.
- `stop.cmd` / `restart.cmd`.
- Địa chỉ: `http://localhost:<PORT>`. Mặc định 3000. **Trên máy này đang đặt `PORT=3010`** vì cổng 3000 đã bị `E:\VanPhongAINEW\server\index.js` dùng.
- Lần đầu mở Dashboard: tạo tài khoản quản trị (mật khẩu ≥ 10 ký tự, có cả chữ và số).

## 7. Đăng nhập Zalo

1. Vào **Tài khoản Zalo** → **Thêm tài khoản** → **Tạo & hiển thị QR**.
2. Mở Zalo trên điện thoại → biểu tượng QR → quét mã → xác nhận trên điện thoại. Mã hết hạn sau 100 giây; bấm "Tạo lại QR" nếu cần.
3. Khi trạng thái chuyển **Online**, hệ thống tự đồng bộ bạn bè và nhóm, đồng thời tạo policy BOT ở trạng thái **OFF**.
4. Vào **BOT Control** để bật BOT cho đúng nhóm / người cần thiết.
5. Restart server sẽ tự khôi phục phiên. Nếu báo `SESSION_EXPIRED` thì quét QR lại.
6. Không mở đồng thời Zalo Web trên trình duyệt khác bằng cùng tài khoản: Zalo sẽ đóng kết nối và hệ thống báo `ERROR`, không tự giành lại kết nối.

## 8. MongoDB

`MONGODB_URI=mongodb://127.0.0.1:27017/quang_zalo_ai`. Index tự tạo khi khởi động (`autoIndex`). TTL tự dọn: `audit_logs` 180 ngày, `ai_usage_logs` 90 ngày, `error_logs` 30 ngày, `bot_logs` 14 ngày, `jobs` đã xong 7 ngày, short-term memory theo `expiresAt`. Kiểm tra kết nối: `npm run check:mongo`.

## 9. Cấu hình AI

- **Google Gemini (mặc định)**: lấy API key tại aistudio.google.com/apikey, đặt `GEMINI_API_KEY=` (và `GEMINI_MODEL`, mặc định `gemini-3.5-flash-lite`) trong `.env`. Lần khởi động đầu khi DB chưa có provider, hệ thống tự tạo provider "Google Gemini" (key mã hóa). Vào **Cài đặt AI** → **Test** để kiểm tra. Ollama đã bị gỡ bỏ; provider Ollama cũ trong DB sẽ tự bị xóa khi khởi động.
- **Gemini / OpenAI / OpenRouter**: cần API key hợp lệ. Bản web miễn phí (ChatGPT Free, Gemini app) **không** có API tương ứng.
- **LM Studio**: bật Local Server (`http://127.0.0.1:1234/v1`).
- **Custom**: bất kỳ endpoint nào tương thích OpenAI `/chat/completions`.
- Thứ tự dùng: provider mặc định → theo "ưu tiên" (fallback). Policy hoặc Persona có thể chỉ định provider/model riêng.

## 10. Danh sách API (tất cả `/api/*` cần đăng nhập, trừ `/api/auth/*` công khai)

| Nhóm | Endpoint |
|---|---|
| Health | `GET /health`, `GET /health/live`, `GET /health/ready`, `GET /api/system/status` |
| Auth | `GET /api/auth/setup-status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/change-password` |
| Admins (admin) | `GET/POST /api/admins`, `PATCH/DELETE /api/admins/:id` |
| Zalo | `GET/POST /api/zalo/accounts`, `PATCH/DELETE /api/zalo/accounts/:id`, `POST …/:id/qr`, `GET …/:id/qr`, `POST …/:id/qr/cancel`, `POST …/:id/reconnect`, `POST …/:id/disconnect`, `POST …/:id/logout`, `POST …/:id/sync` |
| Chat | `GET /api/conversations`, `GET/PATCH /api/conversations/:id`, `POST …/:id/read`, `GET/POST …/:id/messages`, `POST …/:id/attachments`, `POST /api/messages/:id/reaction`, `POST …/:id/ai/suggest`, `POST …/:id/summarize`, `GET …/:id/insights`, `POST …/:id/notes`, `DELETE …/:id/notes/:noteId`, `DELETE …/:id/data` |
| Contacts / Groups | `GET /api/contacts`, `GET /api/contacts/tags`, `PATCH /api/contacts/:id`, `DELETE /api/contacts/:id/data`, `GET /api/groups` |
| **BOT** | `GET/PATCH /api/bot/status`, `GET /api/bot/groups`, `GET /api/bot/contacts`, `GET /api/bot/policies`, `GET/PATCH /api/bot/policies/:threadType/:threadId`, `POST /api/bot/policies/bulk-update`, `POST /api/bot/policies/sync`, `POST /api/bot/emergency-stop`, `POST /api/bot/policies/:threadType/:threadId/takeover`, `POST …/resume`, `GET /api/bot/logs` |
| AI | `GET/POST /api/ai/providers`, `PATCH/DELETE /api/ai/providers/:id`, `POST …/:id/test`, `GET …/:id/models`, `POST /api/ai/providers/test-config`, `GET/POST /api/ai/personas`, `PATCH/DELETE /api/ai/personas/:id`, `POST /api/ai/personas/test` (SSE), `GET/PUT /api/ai/settings`, `GET /api/ai/status`, `GET /api/ai/usage` |
| Memory | `GET/POST /api/memory`, `PATCH/DELETE /api/memory/:id`, `DELETE /api/memory/conversation/:id`, `PUT /api/memory/summary/:id` |
| Knowledge | `GET/POST /api/knowledge`, `POST /api/knowledge/upload`, `GET /api/knowledge/categories`, `GET /api/knowledge/search`, `GET/PATCH/DELETE /api/knowledge/:id` |
| Automation | `GET/POST /api/automation/rules`, `PATCH/DELETE /api/automation/rules/:id` |
| Approvals | `GET /api/approvals`, `POST /api/approvals/:id/approve`, `POST /api/approvals/:id/reject` |
| System | `GET /api/system/overview`, `GET /api/system/charts`, `GET /api/system/audit-logs` (admin), `GET /api/system/error-logs`, `GET /api/system/jobs` |
| Nội bộ | `POST /internal/shutdown` (chỉ localhost + token trong `storage/runtime.json`) |

Thao tác thay đổi cấu hình BOT/AI/hệ thống yêu cầu vai trò **admin**. Operator được: xem, chat, duyệt phản hồi, tiếp quản / bật lại BOT.

Socket.IO (cần cookie phiên): `zalo:status`, `zalo:qr`, `message:new`, `message:updated`, `conversation:updated`, `approval:new`, `approval:updated`, `ai:job`, `notification`, `bot:status`, `bot:policy`, `bot:decision`.

## 11. Kết quả kiểm thử

### 11.1 Đã chạy thực tế, PASS
| Hạng mục | Cách kiểm |
|---|---|
| `npm install`, typecheck (shared + server + dashboard), build backend, build Dashboard | `install.cmd` chạy trọn vẹn trên máy này (Windows 10, Node 22.21) |
| Kết nối MongoDB | `scripts/check-mongo.mjs` + toàn bộ test dùng MongoDB thật |
| `start.cmd` → `/health` OK, Dashboard được phục vụ; `stop.cmd` dừng an toàn | Chạy thật |
| **Tạo mã QR Zalo thật** | `ZaloAccountSession.startQrLogin()` nhận QR từ máy chủ Zalo (CONNECTING → WAITING_QR), hủy QR → DISCONNECTED. Phát hiện và đã sửa bug: hủy QR bị ghi đè thành ERROR |
| `npm test`: **48/48 PASS** | 4 file vitest (mục 11.2) |

### 11.2 Bộ test tự động (`npm test`)
- `tests/unit.test.ts` (12): AES-GCM (mã hóa, phát hiện sửa đổi), che API key, bỏ dấu, từ khóa, che OTP/mật khẩu/số thẻ, chia chunk, lịch hoạt động theo múi giờ.
- `tests/botPolicy.test.ts` (18, MongoDB thật): nhóm A bật / nhóm B tắt; người A bật / người B tắt; người lạ không được trả lời; liên hệ riêng tư; **blacklist ghi đè whitelist**; chỉ QTV nhóm; MASTER OFF; tài khoản tắt; tin tự gửi; MENTION theo uid; KEYWORD và từ khóa chặn; ngoài lịch; takeover có hạn / vô hạn / resume; MANUAL; rate limit; APPROVAL/SUGGEST; **cấu hình còn nguyên sau khi kết nối lại DB**; unique index.
- `tests/pipeline.test.ts` (8, MongoDB thật + **AI MOCK**): luồng SUGGEST đầu-cuối; không lưu trùng và không xử lý trùng cùng msgId; tin chủ tài khoản tự gửi ⇒ không trả lời và kích hoạt takeover; **tắt BOT khi AI đang tạo câu trả lời ⇒ không gửi / không vào hàng duyệt**; **MASTER OFF hủy tác vụ đang chạy**, tin mới vẫn được lưu; AUTO khi Zalo offline ⇒ không gửi (`ACCOUNT_OFFLINE`); **Memory không rò rỉ giữa hội thoại** và tắt được theo policy; người lạ mới mặc định OFF.
- `tests/e2e-api.test.ts` (10, **server build thật** + MongoDB thật, cổng 3091): health; chặn truy cập trái phép (401); không có mật khẩu mặc định / chặn mật khẩu yếu / không tạo admin thứ hai qua setup; đăng nhập đúng/sai; **RBAC operator bị 403**; **API key mã hóa trong DB, không bao giờ trả về; API tài khoản không chứa cookie/imei**; BOT API (policy CRUD, validate, bulk, takeover, emergency stop, audit); **Socket.IO từ chối khi chưa xác thực**; phục vụ Dashboard + CSP; chặn shutdown sai token.

### 11.3 Kiểm bằng MOCK
- AI provider trong `pipeline.test.ts` là endpoint OpenAI-compatible giả lập chạy local. Test này kiểm luồng xử lý, **không** đánh giá chất lượng câu trả lời.
- Tin nhắn Zalo trong `pipeline.test.ts` được bơm vào bus `zalo.message` đúng định dạng Gateway phát ra. Test này **không** đi qua kết nối Zalo thật.

### 11.4 CHƯA chạy (cần tài khoản/cấu hình của bạn)
- Đăng nhập Zalo trọn vẹn sau khi quét QR, khôi phục phiên sau restart, nhận tin realtime thật, gửi tin thử, reconnect khi mất mạng thật: **cần bạn quét QR**.
- AI provider thật: chưa có API key Gemini để kiểm thử thật.
- Hiển thị Dashboard trên trình duyệt: đã build, phục vụ và typecheck thành công, nhưng **chưa được kiểm bằng mắt** trên trình duyệt trong phiên này.
- Gửi ảnh/tệp, reaction, quote tới Zalo thật.

### 11.5 Thất bại
- Không còn test thất bại. (1 lỗi trong lúc viết test E2E là lỗi của chính test, do username quá ngắn, và đã sửa.)

**Checklist cần làm sau khi bàn giao:** quét QR → gửi 1 tin từ một tài khoản Zalo **thử nghiệm** của bạn → xác nhận thấy tin realtime → bật BOT chế độ SUGGEST cho đúng cuộc trò chuyện đó → kiểm tra gợi ý → chuyển AUTO → restart server → xác nhận phiên tự khôi phục.

## 12. Lỗi / vấn đề còn tồn tại
- Mỗi lần reconnect sẽ đăng nhập lại toàn bộ (gọi `login` bằng credentials), không chỉ khởi động lại websocket. Cách này an toàn hơn nhưng tốn thêm vài request.
- `healthCheck` đọc trường private `ws` của Listener zca-js (read-only) vì thư viện không công khai trạng thái socket. Có thể gãy nếu zca-js đổi nội bộ.
- Truy xuất KB bằng `$text` là so khớp từ, chưa phải ngữ nghĩa. Câu hỏi diễn đạt khác hẳn tài liệu có thể không tìm được.
- Recharts 2.x đã ngừng phát triển (npm báo deprecated). Nên nâng lên v3.

## 13. Giới hạn của zca-js 2.0.0-beta.15 (đã kiểm tra trong `node_modules/zca-js/dist/*.d.ts`)
- Có: `loginQR` (callback Generated/Expired/Scanned/Declined/GotLoginInfo, `abort`), `login(credentials)`, Listener (`message`, `undo`, `reaction`, `group_event`, `old_messages`, `closed`, …), `sendMessage` (text / quote / mentions / attachments là đường dẫn file / ttl), `addReaction`, `getAllFriends`, `getAllGroups`, `getGroupInfo` (adminIds, creatorId, totalMember), `getUserInfo`, `fetchAccountInfo`, `sendSticker`, `undo`, `sendSeenEvent`…
- Không có: logout, lịch sử tin nhắn theo thread, reconnect tự động, trạng thái online của listener.
- Là bản **beta**. Đã khóa đúng phiên bản `2.0.0-beta.15` trong `apps/server/package.json`. Cần test lại trước khi nâng cấp.

## 14. Rủi ro khi dùng API không chính thức
- Vi phạm điều khoản của Zalo, có thể bị khóa hoặc giới hạn tài khoản. Nên dùng tài khoản phụ hoặc tài khoản thử nghiệm trước.
- Zalo đổi giao thức thì Gateway có thể ngừng hoạt động mà không báo trước.
- Phiên đăng nhập có giá trị như mật khẩu: bảo vệ `.env` và DB, không mở Dashboard ra Internet khi chưa có HTTPS + reverse proxy.
- Tự động trả lời sai có thể ảnh hưởng uy tín. Nên bắt đầu bằng SUGGEST/APPROVAL, chỉ bật AUTO cho từng cuộc trò chuyện đã được thử.

## 15. Đề xuất V2
- Vector search: embeddings Gemini (`text-embedding-004` hoặc mới hơn) + cosine trong MongoDB, hoặc Atlas Vector Search.
- Gửi sticker, quản lý nhóm, lên lịch tin nhắn (có giới hạn chống spam).
- Đọc ảnh bằng model vision local, chuyển giọng nói thành văn bản cho tin thoại.
- 2FA cho Dashboard, HTTPS tích hợp, phân quyền theo tài khoản Zalo.
- Webhook / API cho hệ thống bán hàng (tra cứu đơn hàng thật).
- Bộ test E2E giao diện bằng Playwright.
- Pretty log cho console, xuất báo cáo CSV.
