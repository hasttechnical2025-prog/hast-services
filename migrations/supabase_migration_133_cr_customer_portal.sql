-- MIGRATION 133: Cổng tra cứu Counter cô lập cho Khách hàng (counter.hasttech.app/v/<token>)
-- 1. Thêm cấu hình chia sẻ link bí mật 128-bit trên từng Trạm Agent
ALTER TABLE public.soct_cr_agents
    ADD COLUMN IF NOT EXISTS portal_token TEXT,
    ADD COLUMN IF NOT EXISTS portal_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS portal_show_toner BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS portal_show_logs BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS portal_updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_soct_cr_agents_portal_token
    ON public.soct_cr_agents (portal_token)
    WHERE portal_token IS NOT NULL;

-- 2. Nhật ký từng lần đọc Counter (lưu chính xác giờ phút & hình thức đọc)
CREATE TABLE IF NOT EXISTS public.soct_cr_sync_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES public.soct_cr_agents(id) ON DELETE CASCADE,
    printer_id UUID REFERENCES public.soct_cr_printers(id) ON DELETE CASCADE,
    serial TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    trigger_type TEXT NOT NULL DEFAULT 'scheduled' CHECK (trigger_type IN ('scheduled', 'on_demand', 'install')),
    total BIGINT NOT NULL DEFAULT 0,
    bw BIGINT NOT NULL DEFAULT 0,
    color BIGINT NOT NULL DEFAULT 0,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_soct_cr_sync_logs_agent_time
    ON public.soct_cr_sync_logs (agent_id, synced_at DESC);

ALTER TABLE public.soct_cr_sync_logs ENABLE ROW LEVEL SECURITY;
