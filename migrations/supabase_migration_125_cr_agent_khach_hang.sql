-- Migration 125: Neo Trạm Agent (soct_cr_agents) trực tiếp vào Điểm máy Sổ công tác (soct_khach_hang)
-- Nguồn chân lý duy nhất cho danh sách khách hàng / điểm máy là soct_khach_hang.

ALTER TABLE public.soct_cr_agents
  ADD COLUMN IF NOT EXISTS khach_hang_id uuid REFERENCES public.soct_khach_hang(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_soct_cr_agents_kh
  ON public.soct_cr_agents (khach_hang_id)
  WHERE khach_hang_id IS NOT NULL;
