-- Migration 129: Mở rộng loại cảnh báo soct_cr_alerts cho mực & vật tư tiêu hao (Counter Reader)
-- Hỗ trợ: 'low_toner' (sắp hết / hết mực) và 'supply_alert' (đầy hộp mực thải / hết vật tư 0%)

ALTER TABLE public.soct_cr_alerts
  DROP CONSTRAINT IF EXISTS soct_cr_alerts_type_check;

ALTER TABLE public.soct_cr_alerts
  ADD CONSTRAINT soct_cr_alerts_type_check
  CHECK (type IN ('offline', 'counter_drop', 'new_site', 'low_toner', 'supply_alert'));
