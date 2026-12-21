-- Migration 121: Bật RLS mặc định deny-all cho toàn bộ 5 bảng Bảo hành hãng (FBVN).
-- Các bảng này được tạo ở migration 104 (sau migration 102_rls_deny_all.sql) nên chưa bật RLS.
-- Tất cả truy vấn app đều đi qua API routes sử dụng service_role (supabaseAdmin),
-- không bị ảnh hưởng bởi RLS; bật RLS chặn hoàn toàn truy cập trực tiếp bằng anon key.

ALTER TABLE public.soct_bh_plinvoice ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_bh_dmhang ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_bh_fbvn ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_bh_forma_seq ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_bh_bb_seq ENABLE ROW LEVEL SECURITY;
