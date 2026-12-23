-- Migration 124: Module Đọc Counter Tự Động (Counter Reader)
-- Tích hợp an toàn vào App Sổ công tác:
--   - 5 bảng tách biệt tiền tố soct_cr_* (không sửa cấu trúc bảng cũ của Sổ công tác)
--   - Bật RLS deny-all trên mọi bảng mới (chỉ truy cập qua supabaseAdmin ở server API)
--   - Khớp 1-1 với soct_khach_hang (theo serial / id) và đẩy trực tiếp vào soct_thue_cpc_counter

CREATE TABLE IF NOT EXISTS public.soct_cr_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ma_khach_hang text NOT NULL,
  ten_diem text NOT NULL,
  dia_chi text DEFAULT '',
  ghi_chu text DEFAULT '',
  agent_key_hash text NOT NULL UNIQUE,
  agent_key_prefix text NOT NULL,
  schedule_json jsonb NOT NULL DEFAULT '{"recurring":[{"day":25,"time":"16:30"}],"specificDates":[],"catchUpMissed":true,"shiftWeekendToFriday":true}'::jsonb,
  on_demand_requested_at timestamptz,
  last_heartbeat_at timestamptz,
  last_sync_at timestamptz,
  last_host text,
  agent_version text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_approval', 'revoked')),
  consent_signed boolean NOT NULL DEFAULT false,
  consent_department text,
  consent_at timestamptz,
  consent_ktv text,
  created_by uuid REFERENCES public.soct_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_agents_ma_kh ON public.soct_cr_agents (ma_khach_hang);
CREATE INDEX IF NOT EXISTS idx_soct_cr_agents_status ON public.soct_cr_agents (status);

CREATE TABLE IF NOT EXISTS public.soct_cr_install_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  agent_id uuid REFERENCES public.soct_cr_agents(id) ON DELETE CASCADE,
  mode text NOT NULL DEFAULT 'existing' CHECK (mode IN ('existing', 'new_site')),
  temp_site_name text,
  created_by uuid REFERENCES public.soct_users(id) ON DELETE SET NULL,
  created_by_name text,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  download_token text UNIQUE,
  download_expires_at timestamptz,
  download_used_at timestamptz,
  consent_department text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_install_codes_code ON public.soct_cr_install_codes (code);
CREATE INDEX IF NOT EXISTS idx_soct_cr_install_codes_token ON public.soct_cr_install_codes (download_token);

CREATE TABLE IF NOT EXISTS public.soct_cr_printers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  serial text NOT NULL UNIQUE,
  agent_id uuid REFERENCES public.soct_cr_agents(id) ON DELETE SET NULL,
  khach_hang_id uuid REFERENCES public.soct_khach_hang(id) ON DELETE SET NULL,
  ma_may_override text,
  brand text NOT NULL DEFAULT 'Other',
  model text NOT NULL DEFAULT 'Unknown',
  full_model text,
  ip text,
  location text DEFAULT '',
  is_color boolean NOT NULL DEFAULT false,
  total bigint NOT NULL DEFAULT 0,
  bw bigint NOT NULL DEFAULT 0,
  color bigint NOT NULL DEFAULT 0,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  anomaly_note text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_printers_agent ON public.soct_cr_printers (agent_id);
CREATE INDEX IF NOT EXISTS idx_soct_cr_printers_kh ON public.soct_cr_printers (khach_hang_id);

CREATE TABLE IF NOT EXISTS public.soct_cr_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  printer_id uuid NOT NULL REFERENCES public.soct_cr_printers(id) ON DELETE CASCADE,
  serial text NOT NULL,
  reading_date date NOT NULL,
  total bigint NOT NULL DEFAULT 0,
  bw bigint NOT NULL DEFAULT 0,
  color bigint NOT NULL DEFAULT 0,
  ip text,
  anomaly_note text,
  synced_sct_month text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (printer_id, reading_date)
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_readings_printer_date ON public.soct_cr_readings (printer_id, reading_date DESC);

CREATE TABLE IF NOT EXISTS public.soct_cr_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('offline', 'counter_drop', 'new_site')),
  severity text NOT NULL DEFAULT 'amber' CHECK (severity IN ('amber', 'rose')),
  printer_id uuid REFERENCES public.soct_cr_printers(id) ON DELETE CASCADE,
  agent_id uuid REFERENCES public.soct_cr_agents(id) ON DELETE CASCADE,
  message text NOT NULL,
  resolved boolean NOT NULL DEFAULT false,
  resolved_by uuid REFERENCES public.soct_users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_alerts_open ON public.soct_cr_alerts (resolved, created_at DESC);

-- Bật RLS deny-all trên toàn bộ bảng mới (bắt buộc theo GOTCHA #7 của Sổ công tác)
ALTER TABLE public.soct_cr_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_install_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_printers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_alerts ENABLE ROW LEVEL SECURITY;

-- Khởi tạo cấu hình mặc định cho Counter Reader trong soct_cau_hinh
INSERT INTO public.soct_cau_hinh (khoa, gia_tri)
VALUES
  ('cr_telegram_config', '{"enabled":true,"chatId":"","alertOfflineHours":48,"alertCounterDrop":true,"sendOnScheduleClose":true}'),
  ('cr_role_permissions', '{}')
ON CONFLICT (khoa) DO NOTHING;
