-- MIGRATION 120: Bật Row Level Security (RLS) cho bảng soct_ot (Làm thêm giờ).
-- Bảng soct_ot được tạo ở migration 108 (sau migration 102 khóa toàn bộ bảng trước đó)
-- nên bị sót lệnh ENABLE ROW LEVEL SECURITY.
-- Không tạo policy cho anon/authenticated -> chặn truy cập trực tiếp qua anon key;
-- mọi API server vẫn đọc/ghi bình thường qua service_role.
-- Idempotent. Chạy trong Supabase SQL Editor.

ALTER TABLE public.soct_ot ENABLE ROW LEVEL SECURITY;
