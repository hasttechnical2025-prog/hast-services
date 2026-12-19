-- Migration 114: Công tắc phân quyền Tra cứu hàng hóa & Lập BBGĐ máy thuê cho KTV trên /ktv
-- Mặc định false (chỉ KTV được Admin bật trong Quản lý tài khoản mới thấy và dùng được).
-- Idempotent.

ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_tra_kho BOOLEAN NOT NULL DEFAULT false;
