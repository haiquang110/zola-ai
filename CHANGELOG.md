# CHANGELOG

## 2026-11-29 (cập nhật)
- BOT trả lời trong **nhóm** sẽ **tag (@) người hỏi** ở đầu câu trả lời (mention thật của Zalo) – cả khi AI tự gửi (AUTO) lẫn khi quản trị viên duyệt (APPROVAL). Tin cá nhân không tag.
- Model AI mặc định: **gemini-3.5-flash-lite** (`GEMINI_MODEL`).

## 2026-11-29

### Group Guardian (mới) – menu "Group Guardian", API `/api/guardian`
- Cấu hình độc lập từng nhóm, công tắc tổng Guardian riêng, **độc lập với AI Chat** (công tắc AI Chat nằm ngay cạnh).
- Mỗi chức năng có chế độ **TẮT / THỦ CÔNG / TỰ ĐỘNG**, mặc định TẮT; tùy chỉnh điều kiện (tham số) và hình thức phạt:
  - Chống spam (số tin / cửa sổ thời gian, lặp nội dung)
  - Chặn link & quảng cáo (whitelist/blacklist tên miền, link mời nhóm Zalo, từ khóa quảng cáo; không tính email)
  - Lọc chửi tục / tiêu cực (danh sách mặc định + từ khóa riêng; so khớp có dấu, tránh bắt nhầm)
  - Ảnh nhạy cảm (Gemini Vision – zca-js không có nhận diện ảnh)
  - Chỉ cho phép văn bản (tùy chọn cho phép sticker)
  - Phát hiện thu hồi tin (lưu nội dung gốc; AUTO: đăng lại vào nhóm)
  - Duyệt thành viên (AUTO duyệt, từ chối/kick người trong blacklist; THỦ CÔNG duyệt trên Dashboard)
  - Chào thành viên mới (tag tên), thông báo rời nhóm / bị mời ra
  - Bảo vệ tên & ảnh nhóm (lưu bản gốc, tự khôi phục khi người không phải trưởng/phó đổi)
- Hình thức phạt: chỉ ghi nhận, xóa tin, cảnh cáo (tag + đếm), xóa + cảnh cáo, kick, ban; đủ N lần cảnh cáo trong X giờ → kick/ban.
- Thành viên: danh sách + vai trò, kick, ban/unban, thêm/gỡ phó nhóm, chuyển trưởng nhóm, whitelist/blacklist, duyệt/từ chối chờ duyệt.
- Cài đặt nhóm: khóa/mở chat, chặn đổi tên/ảnh, duyệt thành viên, quyền ghim/ghi chú/bình chọn, lịch sử tin cho người mới, ẩn thành viên (cộng đồng).
- Link nhóm: xem, tạo link mới, tắt link. Đổi tên nhóm.
- Bảng tin: ghi chú (ghim/bỏ ghim), bình chọn (tạo/khóa), nhắc hẹn (tạo/xóa), Tag All (@All), hẹn giờ gửi thông báo (một lần/hằng ngày/hằng tuần, có @All).
- Lịch sử vi phạm & xử phạt (xử lý / bỏ qua vi phạm chờ), nhật ký sự kiện nhóm realtime, thống kê 7 ngày.
- Kiểm tra vai trò tài khoản BOT (trưởng/phó/thành viên) trước mọi thao tác quản trị; hiển thị rõ khi thiếu quyền.
- Tab "Giới hạn zca-js": danh sách API zca-js đã/chưa tích hợp (đọc thật từ gói).

### Khác
- Bỏ giới hạn trả lời tự động mặc định (10 tin/giờ/cuộc trò chuyện, 120 tin/giờ/tài khoản, cách nhau 8 giây) → 0 = không giới hạn; cảnh báo khi Gemini hết quota.
- Realtime dashboard: tự tải lại sau khi kết nối lại; thông báo tin mới (toast, âm báo, thông báo Windows, tùy chọn nhóm); badge tin mới; tự làm mới khi quay lại tab.
- HUMAN TAKEOVER: hỗ trợ 30 giây / 1 phút; nút "Tiếp quản" theo cài đặt chung; banner tự biến mất khi hết giờ.
- Gửi ảnh từ dashboard: sửa lỗi `Missing imageMetadataGetter` (zca-js 2.x) bằng ffprobe.
- File ảnh/video: thêm CDN `dlfl.vn`.
- Trước đó cùng ngày: nâng zca-js 2.4.0 (sửa lỗi QR "Can't login"), gỡ Ollama → Gemini, tự thả ⚡, xem sticker/video/ghi âm, ảnh xem trước từ file (ffmpeg), số & màu tài khoản.

### Zalo Toolkit & tài liệu (cùng ngày)
- **Zalo Toolkit** (menu mới): form tự sinh cho ~120 API zca-js còn lại – tài khoản & hồ sơ, bạn bè, sticker/GIF, gửi link/video/ghi âm/danh thiếp/thẻ ngân hàng, chuyển tiếp, thu hồi, ghim/ẩn/lưu trữ/tắt thông báo/tự xóa hội thoại, nhãn, tin nhắn nhanh, trả lời tự động của Zalo, nhóm (tạo/rời/giải tán/mời/link/lời mời/bình chọn/nhắc hẹn), catalog sản phẩm, tài khoản ngân hàng. Tổng độ phủ 169/174 API.
- Mức độ read/write/danger; thao tác không hoàn tác phải gõ tên API để xác nhận; chỉ admin được thay đổi; audit log che dữ liệu nhạy cảm.
- **Trang Hướng dẫn**: checklist cài đặt theo trạng thái thật + giải thích từng chức năng.
- README.md viết lại chi tiết (cài đặt, `.env`, cách hoạt động, từng trang, Guardian, Toolkit, xử lý sự cố). CLAUDE.md thêm phần bàn giao.
