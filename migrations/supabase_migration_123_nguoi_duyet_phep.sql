-- MIGRATION 123: Phân công duyệt nghỉ phép đích danh theo từng nhân sự.
-- Mỗi tài khoản xin nghỉ (role = 'ktv') thuộc tối đa 1 người duyệt (nguoi_duyet_phep_id).
-- NULL = chưa phân công (chỉ admin duyệt được). Admin luôn duyệt được tất cả (dự phòng).
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS nguoi_duyet_phep_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_nguoi_duyet_phep
  ON public.soct_users(nguoi_duyet_phep_id)
  WHERE nguoi_duyet_phep_id IS NOT NULL;
