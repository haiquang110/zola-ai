# QUANG ZALO AI V1

Trợ lý AI và bộ quản trị cho Zalo, kèm Dashboard tiếng Việt. Chạy trực tiếp trên Windows bằng Node.js + MongoDB, không cần Docker.

> Lần đầu dùng: mở Dashboard và vào mục **Hướng dẫn** (đầu thanh menu). Trang này có checklist kiểm tra trạng thái thật (tài khoản online, AI, MASTER BOT) và hướng dẫn từng chức năng.

## Mục lục

1. [Tính năng](#tính-năng)
2. [Yêu cầu](#yêu-cầu)
3. [Cài đặt & chạy](#cài-đặt--chạy)
4. [Cấu hình `.env`](#cấu-hình-env)
5. [Bắt đầu nhanh (5 bước)](#bắt-đầu-nhanh-5-bước)
6. [Cách hệ thống hoạt động](#cách-hệ-thống-hoạt-động)
7. [Hướng dẫn từng trang Dashboard](#hướng-dẫn-từng-trang-dashboard)
8. [Group Guardian](#group-guardian)
9. [Zalo Toolkit (toàn bộ API zca-js)](#zalo-toolkit-toàn-bộ-api-zca-js)
10. [Bảo mật](#bảo-mật)
11. [Phát triển & kiểm thử](#phát-triển--kiểm-thử)
12. [Xử lý sự cố](#xử-lý-sự-cố)
13. [Lưu ý pháp lý / rủi ro](#lưu-ý-pháp-lý--rủi-ro)

## Tính năng

| Nhóm | Mô tả |
|---|---|
| **Zalo Gateway** | [zca-js](https://github.com/RFS-ADRENO/zca-js) `2.4.0` (API không chính thức). Đăng nhập QR trên Dashboard, khôi phục phiên tự động, tự kết nối lại (exponential backoff), nhiều tài khoản cùng lúc, mỗi tài khoản có **số (#1, #2…) và màu nhận diện**. |
| **Chat realtime** | Giao diện 3 cột kiểu Zalo PC (Socket.IO). Gửi tin, ảnh, tệp, trả lời (quote), thả cảm xúc. Xem **ảnh, sticker, GIF, video, ghi âm**. Ảnh/video gửi dạng *file* được tự chuyển thành **ảnh xem trước** (ffmpeg), file gốc không lưu lại. Thông báo tin mới (toast, âm báo, thông báo Windows), badge tin chưa xem. |
| **AI** | Google **Gemini** (mặc định), OpenAI, OpenRouter, LM Studio, Custom (OpenAI-compatible), **Codex CLI / GitHub Copilot CLI / Claude Code CLI** (dùng CLI đã đăng nhập trên máy, chạy chế độ chỉ trả lời, tắt mọi công cụ). Bật/tắt từng AI, chọn model nhẹ. AI lỗi/hết hạn mức tự chuyển sang AI kế tiếp (tối đa 6) với cùng một prompt. Không viết/gửi code. Tạo ảnh bằng `/anh <mô tả>` (Gemini). Báo động khi Gemini hết quota. |
| **BOT Access Control** | MASTER BOT, quyền theo tài khoản / nhóm / cá nhân, whitelist/blacklist, lịch hoạt động, HUMAN TAKEOVER (từ 30 giây), Emergency Stop. **Mọi cuộc trò chuyện mới đều TẮT.** |
| **Chế độ phản hồi** | OFF, SUGGEST, APPROVAL, AUTO, MENTION, KEYWORD, MANUAL. Lệnh nhóm `/ai`, `/ask`, `/summary`, `/help`. Trong nhóm, BOT **tag (@) người hỏi** khi trả lời. |
| **AI nâng cao** | Persona, Knowledge Base (TXT/MD/JSON/FAQ/PDF), AI Memory (theo từng khách, rolling summary). |
| **Tự động hóa** | Trigger (tin mới, từ khóa, liên hệ, nhóm, ngoài giờ, cần hỗ trợ) → hành động (trả lời mẫu, AI, hàng duyệt, tag, ghi chú, báo admin, đổi chế độ, tạm dừng, **thả cảm xúc ⚡**). |
| **Group Guardian** | Quản trị nhóm: chống spam, chặn link/quảng cáo, lọc chửi tục, ảnh nhạy cảm, chỉ văn bản, phát hiện thu hồi, duyệt thành viên, chào/tạm biệt, bảo vệ tên/ảnh nhóm, kick/ban, quản lý phó nhóm, khóa chat, link nhóm, ghi chú/bình chọn/nhắc hẹn, Tag All, hẹn giờ thông báo, lịch sử vi phạm, thống kê. Mỗi chức năng có chế độ **TẮT / THỦ CÔNG / TỰ ĐỘNG**. |
| **Zalo Toolkit** | Giao diện cho **169/174 API** của zca-js 2.4.0: bạn bè, hồ sơ, sticker/GIF, ghim/ẩn/lưu trữ/tắt thông báo hội thoại, tin nhắn nhanh, trả lời tự động của Zalo, catalog sản phẩm, tài khoản ngân hàng… 5 API còn lại cố ý không phơi ra (có lý do). |

## Yêu cầu

- Windows 10/11, **Node.js ≥ 20.11** (khuyến nghị 22 LTS)
- **MongoDB Community Server** chạy dịch vụ local (`mongodb://127.0.0.1:27017`)
- **API key Google Gemini**: https://aistudio.google.com/apikey
- **ffmpeg** (tùy chọn, để chuyển file ảnh/video thành ảnh xem trước và đọc kích thước ảnh khi gửi): `winget install Gyan.FFmpeg`

## Cài đặt & chạy

```bat
install.cmd     :: kiểm tra Node/npm/MongoDB, tạo .env + khóa ngẫu nhiên, npm install, build, typecheck
start.cmd       :: khởi động server + Dashboard, tự mở trình duyệt
stop.cmd        :: dừng an toàn (graceful shutdown)
restart.cmd     :: dừng rồi chạy lại (cần sau mỗi lần sửa .env hoặc cập nhật mã)
scripts\autostart-install.cmd   :: khởi động cùng Windows (gỡ: autostart-remove.cmd)
```

Dashboard mặc định chạy ở `http://localhost:3000` (đổi `PORT` trong `.env`). Lần đầu mở Dashboard sẽ yêu cầu **tạo tài khoản quản trị**. Việc này chỉ làm được từ chính máy chủ.

> **Sao lưu file `.env`.** File này chứa `ENCRYPTION_KEY`. Mất khóa thì không giải mã được phiên Zalo và API key đã lưu.

## Cấu hình `.env`

| Biến | Ý nghĩa | Mặc định |
|---|---|---|
| `HOST` / `PORT` | Địa chỉ lắng nghe. Chỉ đổi `HOST=0.0.0.0` khi đã có HTTPS reverse proxy | `127.0.0.1` / `3000` |
| `CORS_ORIGINS` | Origin được phép (phân tách dấu phẩy) | localhost |
| `MONGODB_URI` | Chuỗi kết nối MongoDB | `mongodb://127.0.0.1:27017/quang_zalo_ai` |
| `ENCRYPTION_KEY`, `JWT_SECRET` | Do `npm run setup:env` sinh. **Không đổi** sau khi đã dùng | — |
| `GEMINI_API_KEY` | Nếu có và DB chưa có provider: tự tạo provider "Google Gemini" (key được mã hóa) | trống |
| `GEMINI_MODEL` | Model mặc định | `gemini-3.5-flash-lite` |
| `FFMPEG_PATH` | Đường dẫn ffmpeg (để `ffmpeg` nếu đã có trong PATH) | `ffmpeg` |
| `OPEN_BROWSER` | Tự mở trình duyệt khi start | `true` |
| `LOG_LEVEL`, `LOG_DIR`, `STORAGE_DIR` | Log & thư mục dữ liệu | `info`, `./logs`, `./storage` |

## Bắt đầu nhanh (5 bước)

1. **Tài khoản Zalo** → *Thêm tài khoản* → *Đăng nhập QR*. Quét mã bằng Zalo trên điện thoại rồi bấm Đăng nhập trên điện thoại.
2. **Cài đặt AI** → *Thêm provider* → Google Gemini → dán API key → *Test*.
3. Bật **MASTER BOT** (công tắc ở góc dưới thanh bên trái).
4. **BOT Control** → *Đồng bộ* → bật BOT cho từng nhóm hoặc người và chọn chế độ (khuyên dùng **SUGGEST** hoặc **APPROVAL** trước, sau đó mới chuyển sang **AUTO**).
5. Thử bằng cách nhắn từ **một tài khoản Zalo khác**. Tin bạn tự gửi từ chính tài khoản đang chạy BOT sẽ bật HUMAN TAKEOVER, không kích hoạt BOT.

## Cách hệ thống hoạt động

```
Zalo ──(zca-js listener)──► ZaloAccountSession ──► chuẩn hóa tin ──► chat.service (lưu MongoDB, chống trùng)
                                                                          │
                       ┌──────────────────────────────────────────────────┼─────────────────────────┐
                       ▼                                                  ▼                         ▼
              Tự động hóa (rule)                              Group Guardian (nhóm)        Socket.IO → Dashboard
                       │                                       phát hiện vi phạm / sự kiện
                       ▼
     BotPolicy.decide()  (lần 1: trước khi gọi AI)
                       │ được phép
                       ▼
           debounce → hàng đợi job (MongoDB) → AI (Gemini) → giao theo chế độ
                                                             │ AUTO: decide() lần 2 → gửi Zalo
                                                             │ APPROVAL/SUGGEST: vào hàng duyệt
```

- **Mọi tin tự động** (AI, tự động hóa, lệnh nhóm) đi qua `decide()` hai lần: trước khi gọi AI và ngay trước khi gửi. `decide()` kiểm tra lần lượt: MASTER BOT → tài khoản được phép → tin của chính mình → trùng lặp → policy cuộc trò chuyện (không có = KHÔNG trả lời) → người lạ / riêng tư → blacklist/whitelist → lịch hoạt động → HUMAN TAKEOVER → điều kiện chế độ (mention / từ khóa) → giới hạn tần suất (0 = không giới hạn).
- **Group Guardian** độc lập với AI Chat, nhưng vẫn dừng theo MASTER BOT / Emergency Stop. Guardian không bao giờ xử lý trưởng/phó nhóm, tài khoản BOT hoặc người trong whitelist.
- **HUMAN TAKEOVER**: khi chủ tài khoản tự nhắn (điện thoại, PC, dashboard), BOT tạm dừng ở cuộc trò chuyện đó trong khoảng thời gian cấu hình (30 giây … đến khi bật lại).
- **Realtime**: mọi sự kiện đẩy qua Socket.IO. Dashboard tự tải lại dữ liệu sau khi mất kết nối, không dùng polling.
- **Giới hạn gửi**: 30 tin/phút/tài khoản (luôn bật, để Zalo không khóa tài khoản vì spam). Giới hạn trả lời AI theo giờ mặc định là 0 (không giới hạn), dừng khi Gemini hết quota.

## Hướng dẫn từng trang Dashboard

| Trang | Dùng để |
|---|---|
| **Hướng dẫn** | Checklist cài đặt có trạng thái thật + giải thích từng chức năng. |
| **Tổng quan / Thống kê** | Số liệu tin nhắn, AI, độ trễ, biểu đồ. |
| **Tin nhắn** | Chat 3 cột. Bộ lọc theo tài khoản (#số), chưa đọc, cần hỗ trợ, BOT bật/tắt. Trên đầu khung chat: công tắc BOT, *Tiếp quản* (tạm dừng BOT), gợi ý AI. Di chuột vào tin để trả lời hoặc thả cảm xúc. |
| **Tài khoản Zalo** | Thêm tài khoản, đăng nhập QR, ngắt/kết nối lại, cho phép BOT, persona mặc định, **đổi màu nhận diện**. |
| **Liên hệ / Nhóm chat** | Danh bạ & nhóm đã đồng bộ, nhãn `#số` cho biết thuộc tài khoản nào. |
| **BOT Control** | MASTER BOT, chặn người lạ, thời gian tạm dừng khi bạn tự chat (30 giây…), bật/tắt hàng loạt, chế độ từng cuộc trò chuyện, nhật ký quyết định (vì sao BOT trả lời / không trả lời). |
| **Group Guardian** | Xem [phần riêng](#group-guardian). |
| **Zalo Toolkit** | Xem [phần riêng](#zalo-toolkit-toàn-bộ-api-zca-js). |
| **AI Assistant** | Hỏi thử AI với cấu hình hiện tại, xem chuỗi provider. |
| **AI Persona** | Tính cách, giọng văn, quy tắc, provider/model riêng. |
| **Knowledge Base** | Tải tài liệu cho AI tra cứu (có ghi nguồn). |
| **AI Memory** | Xem/sửa trí nhớ AI theo từng khách. |
| **Tự động hóa** | Quy tắc trigger → điều kiện → hành động, cooldown theo cuộc trò chuyện. Ví dụ thả ⚡ cho mọi tin: trigger "Tin nhắn mới", hành động "Thả cảm xúc → ⚡ Sấm sét", cooldown **0**. |
| **Phản hồi chờ duyệt** | Duyệt / sửa / từ chối câu trả lời AI ở chế độ APPROVAL. |
| **Nhật ký hoạt động** | Audit log (thao tác quản trị) và log lỗi. |
| **Cài đặt AI** | Provider, giới hạn trả lời (0 = không giới hạn), debounce. |
| **Cài đặt hệ thống** | Quản trị viên, giờ làm việc, whitelist/blacklist toàn cục. |

**Thông báo:** biểu tượng 🔔 cạnh tên ứng dụng dùng để bật/tắt thông báo trên dashboard, âm báo, thông báo cho tin nhóm và thông báo Windows. Chấm xanh/đỏ cho biết trạng thái kết nối realtime.

## Group Guardian

Menu **Group Guardian** → chọn nhóm (danh sách hiện số vi phạm chờ xử lý).

**Điều kiện:** tài khoản BOT phải là **trưởng hoặc phó nhóm** thì mới xóa tin, kick, ban, duyệt hay đổi cài đặt được. Thông tin về quyền hiện ngay đầu trang nhóm. Thêm hoặc gỡ phó nhóm và chuyển trưởng nhóm thì cần tài khoản BOT là **trưởng nhóm**.

| Tab | Nội dung |
|---|---|
| **Bảo vệ** | 10 chức năng, mỗi chức năng **TẮT / THỦ CÔNG / TỰ ĐỘNG** + tham số + hình thức phạt. Bấm *Lưu chức năng*. |
| **Danh sách & xử phạt** | Số lần cảnh cáo tối đa, hành động khi đủ (kick/ban), khoảng thời gian tính; whitelist/blacklist thành viên; từ khóa cấm; tên miền cho phép/chặn. |
| **Thành viên** | Danh sách + vai trò; whitelist/blacklist; thêm/gỡ phó nhóm; chuyển trưởng nhóm; kick; ban; danh sách bị chặn (bỏ chặn); chờ duyệt (duyệt/từ chối). |
| **Cài đặt nhóm** | Khóa/mở chat, chặn đổi tên & ảnh, duyệt thành viên, quyền ghim/ghi chú/bình chọn, lịch sử tin cho người mới; link tham gia (xem/tạo mới/tắt); đổi tên; lưu & khôi phục tên/ảnh nhóm. |
| **Bảng tin & thông báo** | Tag All (@All), hẹn giờ thông báo (một lần/hằng ngày/hằng tuần), ghi chú (ghim/bỏ ghim), bình chọn (tạo/khóa), nhắc hẹn (tạo/xóa). |
| **Vi phạm** | Lịch sử vi phạm; vi phạm *Chờ xử lý* có nút xóa tin / cảnh cáo / kick / ban / bỏ qua. |
| **Nhật ký & thống kê** | Sự kiện nhóm realtime (vào/rời, thu hồi, đổi tên, quyền…), tin nhắn theo ngày, thành viên tích cực, vi phạm theo loại. |
| **Giới hạn zca-js** | API đã/chưa tích hợp (đọc thật từ gói). |

| Chức năng | Tham số chính | Ghi chú / giới hạn |
|---|---|---|
| Chống spam | số tin tối đa / N giây, số lần lặp nội dung | |
| Chặn link / quảng cáo | chặn mọi link (trừ tên miền cho phép), link mời nhóm Zalo, từ khóa quảng cáo | không tính email |
| Lọc chửi tục | danh sách mặc định + từ khóa riêng | từ có dấu so khớp nguyên dấu (không bắt nhầm "lớn", "các", "buổi") |
| Ảnh nhạy cảm | — | zca-js không có nhận diện ảnh: dùng **Gemini Vision**, ảnh được gửi lên Google |
| Chỉ văn bản | cho phép sticker | |
| Phát hiện thu hồi | — | chỉ thấy tin đã nhận khi server đang chạy; TỰ ĐỘNG = đăng lại vào nhóm |
| Duyệt thành viên | từ chối blacklist, kick blacklist khi vào | cần bật "Duyệt thành viên" trong cài đặt nhóm |
| Chào / tạm biệt | nội dung với `{name}`, `{group}` | tag tên người mới |
| Bảo vệ tên & ảnh | — | cần *Lưu tên & ảnh hiện tại* trước; nên bật thêm "Chặn thành viên đổi tên & ảnh nhóm" |

**Cách dùng an toàn:** bật Guardian → đặt chức năng ở **THỦ CÔNG** → theo dõi tab *Vi phạm* 1–2 ngày. Khi thấy phát hiện đúng thì mới chuyển sang **TỰ ĐỘNG**.

## Zalo Toolkit (toàn bộ API zca-js)

Menu **Zalo Toolkit**:
1. Chọn tài khoản thực hiện.
2. Chọn chức năng (lọc theo nhóm hoặc tìm theo tên).
3. Điền form (ô ID cuộc trò chuyện có gợi ý từ danh sách hội thoại).
4. Bấm **Thực hiện** và xem kết quả JSON.

- Mức độ: **xám** = chỉ đọc · **vàng** = thay đổi dữ liệu / gửi tin (chỉ admin) · **đỏ** = không hoàn tác được (phải gõ đúng tên API để xác nhận, chỉ admin).
- Nhóm chức năng: Tài khoản & hồ sơ, Bạn bè, Gửi tin & media, Hội thoại, Tin nhắn nhanh & trả lời tự động, Nhóm, Business & ngân hàng.
- Mọi thao tác thay đổi đều ghi audit log (số tài khoản ngân hàng, mã PIN, số điện thoại được che).
- **Không phơi ra:** `login`, `loginQR`, `logout` (quản lý ở trang Tài khoản), `getContext`, `getCookie` (lộ phiên đăng nhập), `custom` (gọi endpoint tùy ý), `syncMessages`, `lostFocus` (nội bộ).

## Bảo mật

- Chỉ lắng nghe localhost; không có mật khẩu mặc định; bcrypt; RBAC (admin / operator).
- Cookie Zalo và API key được mã hóa AES-256-GCM, không bao giờ trả về trình duyệt; Pino redact.
- Helmet (CSP), CORS allowlist, rate limit, audit log.
- Nội dung tin Zalo được xử lý như dữ liệu không đáng tin, không bao giờ được thực thi.
- Tải file từ tin nhắn chỉ chấp nhận https và tên miền Zalo (chống SSRF), có giới hạn dung lượng.

## Phát triển & kiểm thử

```bash
npm install
npm run setup:env
npm run dev:server        # backend (tsx watch)
npm run dev:dashboard     # Vite :5173, proxy /api tới backend
npm run typecheck
npm run build             # shared → server → dashboard
npm test                  # vitest: unit, BotPolicy, pipeline, Guardian, Toolkit, E2E (cần MongoDB local)
```

Kiểm thử dùng MongoDB thật (database riêng `*_test`) và **phiên Zalo giả**. Test không kick, ban hay gửi tin thật.

```
apps/server      Backend TypeScript (Express 5, Socket.IO, Mongoose, Zod, Pino)
apps/dashboard   React 19 + Vite + Tailwind v4 + UI kiểu shadcn + Zustand + TanStack Query
packages/shared  Kiểu dữ liệu & hằng số dùng chung
tests/           Kiểm thử vitest
scripts/         setup-env, check-mongo, stop, autostart
legacy/          Bản demo gốc (tham khảo, không chạy)
```

Tài liệu cho AI developer / bàn giao kỹ thuật: [CLAUDE.md](CLAUDE.md). Lịch sử thay đổi: [CHANGELOG.md](CHANGELOG.md). Chi tiết vận hành cũ: [HANDOVER.md](HANDOVER.md).

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| Quét QR xong báo "Can't login" | Cần zca-js ≥ 2.x (đã nâng 2.4.0). Tạo lại QR, quét và xác nhận trong 100 giây. |
| BOT không trả lời | Xem *BOT Control → nhật ký quyết định* để biết lý do (chưa bật BOT, cần mention, HUMAN TAKEOVER, người lạ…). Nhắn từ tài khoản khác, không phải tài khoản đang chạy BOT. |
| "HUMAN TAKEOVER – BOT tạm dừng đến …" | Bạn vừa tự nhắn. Bấm *Tiếp tục BOT* hoặc giảm thời gian tạm dừng trong BOT Control. |
| "AI hết hạn mức" | Gemini báo hết quota (HTTP 429). Chờ hạn mức khôi phục hoặc thêm provider dự phòng. |
| Dashboard không cập nhật | Chấm đỏ = mất realtime, hệ thống tự kết nối lại. Kiểm tra server còn chạy (`restart.cmd`). |
| Không có ảnh xem trước cho file | Cài ffmpeg hoặc đặt `FFMPEG_PATH`. Xem `logs/`. |
| Guardian không xử phạt | Tài khoản BOT phải là trưởng/phó nhóm; Guardian của nhóm bật; chức năng ở TỰ ĐỘNG; MASTER BOT bật. |
| Tài khoản bị ngắt "đang mở ở Zalo Web/PC khác" | Đóng phiên Zalo Web khác rồi *Kết nối lại*. |

## Lưu ý pháp lý / rủi ro

zca-js là thư viện không chính thức, mô phỏng Zalo Web. Zalo có thể thay đổi giao thức hoặc khóa tài khoản dùng tự động hóa. Không dùng để spam hay gửi tin hàng loạt. Hệ thống được thiết kế để không gửi tin hàng loạt.
