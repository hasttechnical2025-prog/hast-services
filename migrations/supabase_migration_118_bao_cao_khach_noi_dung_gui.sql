-- Migration 118: Lưu bản nội dung báo cáo sửa chữa office đã chỉnh sửa khi gửi khách
-- Mục đích:
--   Giữ nguyên cột `noi_dung` (bản thô KTV gửi lên từ hiện trường) để đối chiếu,
--   đồng thời lưu đúng đoạn tin nhắn office đã gọt vào `noi_dung_gui` khi đánh dấu Đã gửi.
--   Khi mở lại tab "Đã gửi" (hoặc trả lại "Chờ gửi"), hiển thị nguyên văn `noi_dung_gui` nếu có.

ALTER TABLE public.soct_bao_cao_khach
  ADD COLUMN IF NOT EXISTS noi_dung_gui TEXT;
