-- Migration 112: Mã chấm công cho KTV — khóa nối đồng bộ nghỉ phép sang app Chấm công 2027.
-- App Chấm công 2027 (Supabase riêng) khóa nối bằng ma_nv (ST001...). soct_users vốn chỉ có
-- full_name → thêm cột này, admin điền cho từng tài khoản role 'ktv'. Nullable, chỉ KTV dùng.
-- Idempotent — chạy lại không lỗi.

ALTER TABLE soct_users ADD COLUMN IF NOT EXISTS ma_cham_cong TEXT;

COMMENT ON COLUMN soct_users.ma_cham_cong IS
  'Mã NV bên app Chấm công 2027 (ST001...), dùng làm khóa nối webhook đồng bộ nghỉ phép. Chỉ điền cho role ktv.';
