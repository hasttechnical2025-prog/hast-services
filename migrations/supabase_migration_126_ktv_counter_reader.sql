-- Migration 126: Công tắc bật/tắt Counter Reader cho từng KTV trên /ktv (giống can_tra_kho, can_bbgd_thue)
ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_counter_reader BOOLEAN NOT NULL DEFAULT false;
