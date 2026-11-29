# CLAUDE.md – Hướng dẫn cho AI developer

Dự án: **QUANG ZALO AI V1**. Monorepo npm workspaces, TypeScript strict, Windows-first.

## Lệnh

```bash
npm install                # root (workspaces)
npm run setup:env          # tạo .env + ENCRYPTION_KEY/JWT_SECRET (không ghi đè khóa cũ)
npm run build              # shared -> server -> dashboard (thứ tự bắt buộc: shared trước)
npm run typecheck
npm test                   # vitest trong apps/server, test ở ../../tests, cần MongoDB local
npm run dev:server         # tsx watch
npm run dev:dashboard      # Vite :5173, proxy /api /socket.io -> VITE_API_TARGET (mặc định :3010)
```

Máy dev hiện tại: cổng 3000 bị project khác chiếm, nên `.env` dùng `PORT=3060`. Test e2e chạy server từ `apps/server/dist` ⇒ **`npm run build` trước `npm test`**.

## Bản đồ mã nguồn

| Đường dẫn | Vai trò |
|---|---|
| `packages/shared/src/index.ts` | DTO, enum, `SOCKET_EVENTS`, `BOT_REASONS`. Sửa xong phải `npm run build:shared`. |
| `apps/server/src/main.ts` | Bootstrap, graceful shutdown, `storage/runtime.json` (pid + token cho stop.cmd) |
| `apps/server/src/app.ts` | Express: helmet, CORS, rate limit, mount routes, phục vụ `apps/dashboard/dist` |
| `config/env.ts` | Parse .env bằng Zod. `ROOT_DIR` = gốc monorepo |
| `database/models.ts` | **Toàn bộ** Mongoose schema + index (26 collection, gồm `group_guards`, `guard_violations`, `guard_logs`, `guard_schedules`) |
| `modules/zalo/zalo.session.ts` | 1 phiên zca-js / tài khoản: state machine, QR, login bằng credentials, listener, backoff, health |
| `modules/zalo/zalo.manager.ts` | Quản lý nhiều phiên, khôi phục khi khởi động, đồng bộ bạn bè/nhóm, tạo policy mặc định OFF |
| `modules/zalo/zalo.normalize.ts` | zca-js `Message` → `NormalizedIncoming` (schema nội bộ) |
| `modules/chat/chat.service.ts` | Lưu tin (unique accountId+msgId), cập nhật hội thoại, `sendToConversation` (kiểm tra BotPolicy pre_send) |
| `modules/bot/botPolicy.service.ts` | **`decide()` – cửa kiểm soát duy nhất cho phản hồi tự động**, takeover, master, nhật ký |
| `modules/ai/ai.orchestrator.ts` | Sự kiện tin nhắn → automation → `decide` → debounce → job → AI → deliver theo chế độ |
| `modules/ai/ai.engine.ts` | Dựng prompt (persona, policy prompt, memory, KB, an toàn), `generateReply` |
| `modules/ai/providers/*` | `AIProvider` + Gemini (mặc định, tạo từ `GEMINI_API_KEY`, kèm `generateImage`)/OpenAI-compatible/**CLI** (`cli.ts`: Codex, Copilot, Claude Code), registry + fallback (tối đa 6, cùng 1 prompt, trả rỗng = lỗi) + usage log. Ollama đã gỡ; bootstrap tự xóa provider `ollama` cũ trong DB |
| `modules/media/*` | File ảnh/video khách gửi dạng tệp → tải từ CDN Zalo (chỉ https + domain Zalo) → ffmpeg ra JPG ở `storage/media` → **xóa file gốc**. Phục vụ qua `/api/media/:name` (cần đăng nhập). `FFMPEG_PATH` trong .env |
| `apps/dashboard/src/components/AccountBadge.tsx` | Nhãn `#số` + màu tài khoản (`seq`, `color` trong `zalo_accounts`, gán bởi `assignAccountSeq`). Dùng ở hội thoại, tin nhắn, danh bạ, nhóm |
| `modules/guardian/*` | **Group Guardian**: `guardian.detect.ts` (bộ phát hiện thuần: spam, link, từ cấm, chỉ văn bản), `guardian.service.ts` (cấu hình từng nhóm, quyền trưởng/phó, xử phạt, sự kiện nhóm, thu hồi, hẹn giờ, thống kê), `guardian.routes.ts` (`/api/guardian`), `zca.capabilities.ts` (báo cáo API zca-js đã/chưa dùng – đọc thật từ `dist/apis`) |
| `modules/zalo/zca.toolkit.ts` + `toolkit.routes.ts` | **Zalo Toolkit**: registry ~120 API zca-js (field → form tự sinh, level read/write/danger, `run` gọi đúng chữ ký typing). `/api/zalo-toolkit`. Danger cần `confirm = tên API`; write/danger chỉ admin; audit che dữ liệu nhạy cảm. `TOOLKIT_EXCLUDED` = API cố ý không phơi ra |
| `workers/jobQueue.ts` | Hàng đợi job lưu trong MongoDB, concurrency 1, retry, recovery, cancel |
| `modules/*/…routes.ts` | REST API (Zod validate) |
| `apps/dashboard/src/pages/*` | 19 trang, lazy-load (mới: `GuardianPage`, `ToolkitPage`, `HelpPage` – checklist cài đặt theo trạng thái thật) |
| `apps/dashboard/src/features/bot/*` | BotPolicyDrawer, BotQuickToggle (dùng ở chat, nhóm, BOT Control) |
| `apps/dashboard/src/hooks/useRealtime.ts` | Socket.IO → cập nhật cache TanStack Query (không polling) |

## Quy tắc BẮT BUỘC

1. **Mọi tin tự động** (AI, automation, lệnh nhóm) phải gọi `decide()`: một lần trước khi gọi AI, và một lần nữa trước khi gửi. Lần thứ hai đã có sẵn trong `sendToConversation` cho origin `ai`/`automation`, trừ khi `humanApproved: true`. Không thêm đường gửi nào bỏ qua bước này.
   - **Ngoại lệ duy nhất: Group Guardian** (origin `guardian`) – theo yêu cầu chủ dự án, Guardian độc lập với AI Chat nên KHÔNG qua `decide()`. Thay vào đó `autoAllowed()` bắt buộc: MASTER BOT bật + tài khoản cho phép BOT + Guardian của nhóm bật + chức năng ở AUTO. Không bao giờ xử lý trưởng/phó nhóm, tài khoản BOT, whitelist. Kick/ban/xóa tin/duyệt luôn kiểm tra BOT là trưởng/phó (`requireBotAdmin`) trước.
   - Tin Guardian phải gửi qua `sendToConversation` (đăng ký `pendingSends`), nếu không selfListen sẽ coi là chủ tài khoản tự nhắn => HUMAN TAKEOVER.
2. Không có policy, hoặc không xác định được quyền ⇒ **không phản hồi**. Policy mới tạo ra luôn có `enabled: false`.
3. Xác định quyền bằng `accountId + threadId + threadType + senderId`. **Không** dùng tên hiển thị.
4. Không bao giờ log hay trả về frontend: cookie, imei, credentials, apiKey, password. Pino đã có `redact` sẵn.
5. Nội dung tin Zalo là dữ liệu không đáng tin. Không thực thi lệnh hệ thống, không cho nó thay đổi prompt/cấu hình. Lệnh nhóm chỉ gồm `/ai /ask /summary /help` và `/anh` (`/ảnh /img /vẽ`, tạo ảnh Gemini, chỉ chế độ AUTO, gửi qua `sendToConversation`), và `/ai pause|resume` chỉ dành cho quản trị viên nhóm.
6. Không tự ý gọi API zca-js chưa kiểm tra. Typing của zca-js nằm ở `node_modules/zca-js/dist/**/*.d.ts`.
7. Express 5: lấy route param bằng `param(req, "key")` (từ `middleware/validate.ts`).
8. Không commit `.env`, `storage/`, `logs/`.

## Bẫy đã gặp

- Listener của zca-js **không tự reconnect**. `start()` sau khi socket đã đóng sẽ báo "Already started" nếu chưa `stop()`. Vì vậy reconnect = `teardownApi()` rồi `login` lại.
- Bật `selfListen: true` để nhận tin chủ tài khoản gửi từ PC/điện thoại (dùng cho human takeover). Tin do BOT/Dashboard gửi được phân biệt nhờ bộ đếm `pendingSends` và việc msgId đã được lưu trước.
- `Message` của zca-js mutate `data.uidFrom` từ "0" thành uid của mình. Quote dùng `SendMessageQuote` (`buildQuote`, đổi uidFrom "0" thành ownUid); reaction dùng `{ data: {msgId, cliMsgId}, threadId, type }`.
- zca-js phải >= 2.x. Bản 2.0.0-beta.15 tách `set-cookie` bằng `split(", ")`, làm hỏng cookie có `Expires` và mất `zpsid`/`zpw_sek`, nên QR quét xong vẫn báo "Can't login". Gói 2.4.0 có `index.d.ts` lỗi (`export * from "./dist"`), nên `apps/server/tsconfig.json` phải map `paths` → `dist/index.d.ts`.
- Thả cảm xúc: khóa `AUTO_REACTIONS` (shared) map sang mã Zalo trong `REACTION_CODE` (zalo.session). `LIGHTNING` (⚡ sấm sét) = `"/-li"` (zca-js đặt tên `SUN`, nhưng đã xác nhận trên Zalo thật là tia chớp). Action automation `add_reaction` phải qua `decide()` (cần deliveryMode AUTO) + `checkSendRate`.
- ffmpeg >= 7: encoder mjpeg từ chối YUV limited-range, nên bộ lọc phải có `out_range=full,format=yuvj420p`.
- Lọc từ tục tiếng Việt: KHÔNG so khớp sau khi bỏ dấu với từ có dấu ("lồn"/"lớn", "cặc"/"các", "buồi"/"buổi"). `matchWord`: từ có dấu so nguyên dấu, từ không dấu (viết tắt) so sau khi bỏ dấu, theo ranh giới từ.
- `updateGroupSettings` của zca-js ghi đè TOÀN BỘ cài đặt nhóm => luôn trộn với `groupInfo().setting` hiện tại trước khi gọi.
- zca-js "exports" chỉ có "." => không `require.resolve("zca-js/package.json")`; dò ngược từ entry chính.
- Giới hạn trả lời tự động (`autoReply.*`, policy `maxRepliesPerHour`): 0 = không giới hạn (mặc định). Hết quota Gemini (HTTP 429) => `quotaAlert` báo quản trị viên (1 lần/10 phút). `checkSendRate` 30 tin/phút/tài khoản vẫn giữ để chống Zalo khóa tài khoản.
- Tag người hỏi: `sendToConversation({ tagUserId })` – chỉ nhóm, không tag tài khoản BOT, không áp dụng khi gửi file; thêm `@Tên ` vào đầu và dời `pos` các mention khác. Tên lấy từ tin gần nhất của người đó trong nhóm, rồi danh bạ. AI (`deliver`) truyền `senderId`; duyệt (approvals) lấy người gửi tin gốc từ `sourceMessageIds`. Cài đặt `groupReplyStyle` (tag/quote/both/none, mặc định both) quyết định tag và/hoặc quote tin gốc (`replyToMessageId`). Luôn `stripLeadingTags` để bỏ "@Tên" AI tự viết (AI bắt chước tiền tố tag trong lịch sử => tag lặp "@A @A @A"); `ai.engine` cũng bỏ tiền tố này khỏi tin BOT trong lịch sử.
- Chế độ AUTO + cài đặt `autoSendFlagged` (mặc định bật): tin AI có `[[HANDOFF]]` hoặc khớp từ khóa nhạy cảm vẫn **gửi luôn** (chỉ `needsAttention` + thông báo), không vào hàng duyệt. Text rỗng/rò rỉ canary vẫn luôn chờ duyệt. `containsKeyword` so chuỗi con sau khi bỏ dấu nên "kiện" khớp cả "sự kiện".
- Provider CLI (`providers/cli.ts`): KHÔNG BAO GIỜ dùng shell và không đưa nội dung tin vào dòng lệnh qua cmd.exe. Codex/Claude nhận hội thoại qua stdin, Copilot qua `-p` nhưng chạy thẳng `node npm-loader.js` (đọc từ shim `.cmd`). Luôn tắt tool (Claude `--tools ""`, Codex `--disable shell_tool…` + `-s read-only`, Copilot `--available-tools ""` + `--deny-tool shell/write`), cwd = `storage/cli-sandbox` rỗng, env đã lọc (không có ENCRYPTION_KEY/JWT_SECRET/API key). Tên model kiểm tra bằng regex.
- `blockCode` (mặc định bật): prompt cấm code + `looksLikeCode` thay câu trả lời có code bằng `CODE_REFUSAL`.
- Model ảnh Gemini (`*-image`) cần API key có billing; key miễn phí trả 429.
- `os.loadavg()` luôn trả 0 trên Windows, nên CPU được tự lấy mẫu (`recovery/health.ts`).
- Query `$or: []` rỗng gây lỗi MongoDB. Phải kiểm tra mảng rỗng trước.

## Bàn giao (2026-11-29)

**Trạng thái:** typecheck + build sạch, `npm test` 90/90 (10 file). Đã chạy thật: đăng nhập QR (zca-js 2.4.0), realtime, thả ⚡ (`/-li` xác nhận là tia chớp). Chưa kiểm thử trên Zalo thật: Group Guardian (kick/ban/xóa tin/duyệt), đa số API Toolkit, ảnh nhạy cảm (Gemini Vision), ảnh xem trước từ file ở CDN thật.

**Độ phủ zca-js 2.4.0:** 169/174 API (37 có giao diện riêng + Toolkit). Không phơi ra: `custom`, `getCookie`, `logout` (quản lý qua trang Tài khoản), `lostFocus`, `syncMessages`. Danh sách cập nhật tự động tại Dashboard → Group Guardian → "Giới hạn zca-js" hoặc `GET /api/guardian/capabilities`.

**Khi thêm API zca-js mới:**
1. Đọc `node_modules/zca-js/dist/apis/<tên>.d.ts`.
2. Có giao diện riêng → thêm method vào `ZaloAccountSession` + ghi vào `ZCA_USED` (`guardian/zca.capabilities.ts`).
3. Chỉ cần form → thêm mục vào `TOOLKIT` (`zalo/zca.toolkit.ts`), chọn đúng `level`; gửi vào cuộc trò chuyện thì đặt `threadKey` (để tin tự gửi được ghi là `manual`).
4. `tests/toolkit.test.ts` bắt buộc mọi API thật đều thuộc USED / TOOLKIT / EXCLUDED – nâng cấp zca-js mà có API mới thì test này fail để nhắc.

**Việc nên làm tiếp:**
- Kiểm thử Guardian trên một nhóm thử (BOT là phó nhóm), chế độ THỦ CÔNG trước.
- Thống kê Guardian dùng aggregate trên `messages` – nhóm rất lớn có thể cần index `{conversationId, senderId, timestamp}`.
- `checkSendRate` 30 tin/phút/tài khoản là cố định (chống Zalo khóa) – có thể đưa vào Cài đặt nếu cần.
- Tài liệu người dùng: README.md; trang Hướng dẫn trong Dashboard (`HelpPage.tsx`) – cập nhật khi thêm tính năng.

