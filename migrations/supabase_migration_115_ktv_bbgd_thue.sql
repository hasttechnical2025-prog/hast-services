-- Migration 115: Tách độc lập 3 quyền chức năng trên /ktv cho từng KTV:
--   1. can_quet_bao_tri (mặc định TRUE để không làm gián đoạn KTV đang quét sổ bảo trì)
--   2. can_bbgd_thue    (mặc định FALSE; backfill TRUE cho KTV đã được bật can_tra_kho)
--   3. can_tra_kho      (đã thêm ở migration 114)
-- Admin bật/tắt riêng từng công tắc trong Hệ thống > Tài khoản.
-- Idempotent.

ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_bbgd_thue BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_quet_bao_tri BOOLEAN NOT NULL DEFAULT true;

UPDATE public.soct_users
  SET can_bbgd_thue = true
  WHERE role = 'ktv' AND can_tra_kho = true;
