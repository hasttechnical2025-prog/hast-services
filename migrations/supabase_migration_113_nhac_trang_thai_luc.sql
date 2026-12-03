-- Migration 113: Dấu thời gian lần cuối ADMIN nhắc KTV cập nhật trạng thái (nút 🔔 ở Giao việc).
-- Dùng để khóa nhắc lại trong 30 phút (chống spam KTV). Server là nguồn chốt; cột này KHÔNG được
-- đưa vào baseSelect của danh sách giao việc (tránh phình payload đường nóng) — chỉ đọc trong
-- endpoint /api/admin/cong-viec/nhac-trang-thai. Nullable, mặc định chưa nhắc.
-- Idempotent — chạy lại không lỗi.

ALTER TABLE soct_cong_viec ADD COLUMN IF NOT EXISTS nhac_tt_luc TIMESTAMPTZ;

COMMENT ON COLUMN soct_cong_viec.nhac_tt_luc IS
  'Lần cuối admin bấm nhắc KTV cập nhật trạng thái qua Telegram (giờ UTC). Khóa nhắc lại 30 phút.';
