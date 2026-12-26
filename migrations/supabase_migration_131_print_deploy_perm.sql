-- Migration 131: Per-KTV toggle for Print & Scan SMB Deployment (/deploy)
-- Mirror soct_users.can_counter_reader (mig 126): Admin enables per KTV in Hệ thống > Tài khoản.

ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_print_deploy BOOLEAN NOT NULL DEFAULT false;
