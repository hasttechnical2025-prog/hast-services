-- ============================================================
-- GỘP TOÀN BỘ MIGRATION 02 -> 12 (idempotent, AN TOÀN DỮ LIỆU)
-- Chạy 1 lần trên Supabase SQL Editor. Chạy lại KHÔNG mất dữ liệu.
-- DB MỚI: chạy supabase_schema.sql TRƯỚC, rồi chạy file này.
-- DB ĐANG DÙNG: chạy thẳng file này cũng được (chỉ thêm cái còn thiếu).
-- ============================================================


-- ─────────────────────────────────────────────
-- supabase_migration_02_pool_workflow.sql
-- ─────────────────────────────────────────────
-- MIGRATION 02: Workflow "pool + nhận việc" cho KTV và đăng nhập QR
-- Chạy trong Supabase SQL Editor. Tất cả đều idempotent (chạy lại không lỗi).

-- 1. Trạng thái hoạt động của nhân viên (dùng để vô hiệu hóa KTV nghỉ việc)
ALTER TABLE public.soct_users
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. Token đăng nhập cố định cho QR (mỗi KTV một token; NULL = chưa tạo QR)
--    Token được sinh & thu hồi từ phía ứng dụng (Node crypto), không sinh ở đây.
ALTER TABLE public.soct_users
    ADD COLUMN IF NOT EXISTS login_token TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS soct_users_login_token_key
    ON public.soct_users (login_token)
    WHERE login_token IS NOT NULL;

-- 3. (Realtime) Không cần bật RLS/publication cho client vì app dùng cơ chế
--    Supabase Realtime "Broadcast" phát từ server sau mỗi thay đổi công việc,
--    client chỉ lắng nghe tín hiệu rồi refetch qua API đã xác thực. Không mở
--    quyền đọc trực tiếp bảng cho anon key -> dữ liệu vẫn kín.


-- ─────────────────────────────────────────────
-- supabase_migration_03_vattu_financials.sql
-- ─────────────────────────────────────────────
-- MIGRATION 03: Tài chính theo từng dòng vật tư + bỏ tiền ở cấp công việc
-- Chạy trong Supabase SQL Editor. Idempotent (chạy lại không lỗi).

-- 1. Thêm các cột tài chính cho từng dòng vật tư
ALTER TABLE public.soct_chi_tiet_vat_tu
    ADD COLUMN IF NOT EXISTS don_gia   NUMERIC(15, 2) NOT NULL DEFAULT 0,  -- đơn giá 1 đơn vị
    ADD COLUMN IF NOT EXISTS vat       NUMERIC(5, 2)  NOT NULL DEFAULT 0,  -- % VAT (VD 10.00 = 10%)
    ADD COLUMN IF NOT EXISTS thanh_tien NUMERIC(15, 2) NOT NULL DEFAULT 0, -- = don_gia * so_luong (chưa VAT)
    ADD COLUMN IF NOT EXISTS hoa_don   BOOLEAN NOT NULL DEFAULT FALSE;     -- dòng này có xuất hóa đơn không

-- 2. Bỏ tiền ở cấp công việc (chuyển sang tính theo tổng vật tư)
ALTER TABLE public.soct_cong_viec
    DROP COLUMN IF EXISTS so_tien,
    DROP COLUMN IF EXISTS loai_thanh_toan;


-- ─────────────────────────────────────────────
-- supabase_migration_04_bao_tri_giam_dinh.sql
-- ─────────────────────────────────────────────
-- MIGRATION 04: Module Bảo trì & Giám định + hợp đồng bảo trì trên khách hàng
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Hợp đồng bảo trì gắn với khách hàng
ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS loai_hd TEXT,             -- VD: MF, HĐBT
    ADD COLUMN IF NOT EXISTS ngay_het_han_hdbt DATE;   -- ngày hết hạn hợp đồng bảo trì

-- 2. Bảo trì theo tháng (mỗi máy tối đa 1 lần/tháng)
CREATE TABLE IF NOT EXISTS public.soct_bao_tri (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ma_may TEXT NOT NULL,
    thang_nam TEXT NOT NULL,                            -- YYYY-MM
    ngay DATE,
    ktv_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT uniq_bao_tri_may_thang UNIQUE (ma_may, thang_nam)
);
CREATE INDEX IF NOT EXISTS idx_bao_tri_thang ON public.soct_bao_tri(thang_nam);
CREATE INDEX IF NOT EXISTS idx_bao_tri_ma_may ON public.soct_bao_tri(ma_may);

-- 3. Giám định: biên bản
CREATE TABLE IF NOT EXISTS public.soct_giam_dinh (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ma_may TEXT,
    id_khach_hang UUID REFERENCES public.soct_khach_hang(id) ON DELETE SET NULL,
    ngay_giam_dinh DATE,
    ktv_giam_dinh TEXT,
    vi_tri TEXT,
    so_dem BIGINT,
    tinh_trang_may TEXT,
    da_bao_gia BOOLEAN NOT NULL DEFAULT FALSE,
    da_thay BOOLEAN NOT NULL DEFAULT FALSE,
    ngay_thay DATE,
    so_report TEXT,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_giam_dinh_ma_may ON public.soct_giam_dinh(ma_may);
CREATE INDEX IF NOT EXISTS idx_giam_dinh_da_thay ON public.soct_giam_dinh(da_thay);

-- 4. Giám định: vật tư đề xuất thay (bắt buộc liên kết Kho)
CREATE TABLE IF NOT EXISTS public.soct_giam_dinh_vat_tu (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_giam_dinh UUID NOT NULL REFERENCES public.soct_giam_dinh(id) ON DELETE CASCADE,
    ma_hang TEXT NOT NULL REFERENCES public.soct_kho_hang(ma_hang) ON DELETE CASCADE,
    so_luong INT NOT NULL DEFAULT 1,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gd_vat_tu_gd ON public.soct_giam_dinh_vat_tu(id_giam_dinh);


-- ─────────────────────────────────────────────
-- supabase_migration_05_danh_muc_cau_hinh.sql
-- ─────────────────────────────────────────────
-- MIGRATION 05: Danh mục dropdown tùy chỉnh + cấu hình hệ thống
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Danh mục dropdown (admin tự thêm/sửa/ẩn)
CREATE TABLE IF NOT EXISTS public.soct_danh_muc (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nhom TEXT NOT NULL,          -- loai_cong_viec | loai_hd | ktv_giam_dinh | tinh_trang_may
    gia_tri TEXT NOT NULL,
    thu_tu INT NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT uniq_danh_muc UNIQUE (nhom, gia_tri)
);
CREATE INDEX IF NOT EXISTS idx_danh_muc_nhom ON public.soct_danh_muc(nhom);

-- Seed mặc định: Loại công việc
INSERT INTO public.soct_danh_muc (nhom, gia_tri, thu_tu) VALUES
    ('loai_cong_viec', 'Lắp máy', 1),
    ('loai_cong_viec', 'Sửa máy', 2),
    ('loai_cong_viec', 'Giao mực', 3),
    ('loai_cong_viec', 'Thay vật tư', 4),
    ('loai_cong_viec', 'Bảo trì', 5),
    ('loai_cong_viec', 'Bảo hành', 6),
    ('loai_cong_viec', 'Hỗ trợ thầu', 7),
    ('loai_cong_viec', 'Hỗ trợ đại lý', 8),
    ('loai_cong_viec', 'Khiếu nại', 9),
    ('loai_cong_viec', 'Kiểm tra', 10),
    ('loai_cong_viec', 'Khác', 11)
ON CONFLICT (nhom, gia_tri) DO NOTHING;

-- Seed mặc định: Loại hợp đồng (kèm Máy thuê, Máy CPC)
INSERT INTO public.soct_danh_muc (nhom, gia_tri, thu_tu) VALUES
    ('loai_hd', 'HĐBT', 1),
    ('loai_hd', 'MF', 2),
    ('loai_hd', 'Máy thuê', 3),
    ('loai_hd', 'Máy CPC', 4)
ON CONFLICT (nhom, gia_tri) DO NOTHING;

-- (ktv_giam_dinh và tinh_trang_may để trống, admin tự thêm dần)

-- 2. Cấu hình hệ thống (key-value)
CREATE TABLE IF NOT EXISTS public.soct_cau_hinh (
    khoa TEXT PRIMARY KEY,
    gia_tri TEXT
);
INSERT INTO public.soct_cau_hinh (khoa, gia_tri) VALUES
    ('hdbt_canh_bao_thang', '2')   -- cảnh báo HĐBT sắp hết hạn trước N tháng
ON CONFLICT (khoa) DO NOTHING;


-- ─────────────────────────────────────────────
-- supabase_migration_06_dat_hang.sql
-- ─────────────────────────────────────────────
-- MIGRATION 06: Đặt hàng nhiều mã trên một đơn (bảng + trigger)
-- IDEMPOTENT + AN TOÀN DỮ LIỆU: dùng IF NOT EXISTS, KHÔNG drop bảng để chạy lại
-- không mất dữ liệu Đặt hàng / Hàng về. Chạy trong Supabase SQL Editor.

-- 2. Đơn đặt hàng (header)
CREATE TABLE IF NOT EXISTS public.soct_dat_hang (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ngay_dat DATE NOT NULL DEFAULT CURRENT_DATE,
    nha_cung_cap TEXT,
    so_don_hang TEXT,
    da_dat BOOLEAN NOT NULL DEFAULT FALSE,       -- nháp -> đã đặt (đã gửi NCC)
    hoan_thanh BOOLEAN NOT NULL DEFAULT FALSE,   -- tự động: mọi dòng đã đủ hàng
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Chi tiết dòng hàng của đơn
CREATE TABLE IF NOT EXISTS public.soct_dat_hang_ct (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_dat_hang UUID NOT NULL REFERENCES public.soct_dat_hang(id) ON DELETE CASCADE,
    ma_hang TEXT NOT NULL REFERENCES public.soct_kho_hang(ma_hang) ON DELETE CASCADE,
    sl_dat INT NOT NULL CHECK (sl_dat > 0),
    hoan_thanh BOOLEAN NOT NULL DEFAULT FALSE,   -- tự động: dòng này nhận đủ
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dat_hang_ct_don ON public.soct_dat_hang_ct(id_dat_hang);

-- 4. Các đợt hàng về (theo từng dòng hàng)
CREATE TABLE IF NOT EXISTS public.soct_hang_ve_dot (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_dat_hang_ct UUID NOT NULL REFERENCES public.soct_dat_hang_ct(id) ON DELETE CASCADE,
    ngay_nhan DATE NOT NULL DEFAULT CURRENT_DATE,
    so_luong_nhan INT NOT NULL CHECK (so_luong_nhan > 0),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hang_ve_ct ON public.soct_hang_ve_dot(id_dat_hang_ct);

-- 5. Trigger: hàng về -> cộng tồn kho + thống kê tháng + tự đánh dấu dòng/đơn hoàn thành
CREATE OR REPLACE FUNCTION public.soct_fn_handle_hang_ve_dot()
RETURNS TRIGGER AS $$
DECLARE
    v_ct_id UUID;
    v_ma_hang TEXT;
    v_sl_dat INT;
    v_id_dat_hang UUID;
    v_ngay_nhan DATE;
    v_thang_nam TEXT;
    v_sl_moi INT := 0;
    v_sl_cu INT := 0;
    v_diff INT;
    v_tong_nhan INT;
    v_tong_dong INT;
    v_dong_du INT;
BEGIN
    IF (TG_OP = 'INSERT') THEN
        v_ct_id := NEW.id_dat_hang_ct; v_ngay_nhan := NEW.ngay_nhan; v_sl_moi := NEW.so_luong_nhan;
    ELSIF (TG_OP = 'UPDATE') THEN
        v_ct_id := NEW.id_dat_hang_ct; v_ngay_nhan := NEW.ngay_nhan; v_sl_moi := NEW.so_luong_nhan; v_sl_cu := OLD.so_luong_nhan;
    ELSIF (TG_OP = 'DELETE') THEN
        v_ct_id := OLD.id_dat_hang_ct; v_ngay_nhan := OLD.ngay_nhan; v_sl_cu := OLD.so_luong_nhan;
    END IF;

    v_thang_nam := to_char(v_ngay_nhan, 'YYYY-MM');
    v_diff := v_sl_moi - v_sl_cu;

    SELECT ma_hang, sl_dat, id_dat_hang INTO v_ma_hang, v_sl_dat, v_id_dat_hang
    FROM public.soct_dat_hang_ct WHERE id = v_ct_id;
    IF v_ma_hang IS NULL THEN
        RAISE EXCEPTION 'Không tìm thấy dòng hàng của đơn';
    END IF;

    -- Cập nhật tồn kho
    UPDATE public.soct_kho_hang SET ton_kho = ton_kho + v_diff WHERE ma_hang = v_ma_hang;

    -- Thống kê nhập theo tháng
    IF v_diff <> 0 THEN
        INSERT INTO public.soct_nhap_hang_thang (ma_hang, thang_nam, so_luong_nhap)
        VALUES (v_ma_hang, v_thang_nam, GREATEST(0, v_diff))
        ON CONFLICT (ma_hang, thang_nam)
        DO UPDATE SET so_luong_nhap = GREATEST(0, public.soct_nhap_hang_thang.so_luong_nhap + v_diff);
    END IF;

    -- Dòng hàng đủ chưa
    SELECT COALESCE(SUM(so_luong_nhan), 0) INTO v_tong_nhan
    FROM public.soct_hang_ve_dot WHERE id_dat_hang_ct = v_ct_id;
    UPDATE public.soct_dat_hang_ct SET hoan_thanh = (v_tong_nhan >= v_sl_dat) WHERE id = v_ct_id;

    -- Đơn hoàn thành khi mọi dòng đủ
    SELECT COUNT(*), COUNT(*) FILTER (WHERE hoan_thanh) INTO v_tong_dong, v_dong_du
    FROM public.soct_dat_hang_ct WHERE id_dat_hang = v_id_dat_hang;
    UPDATE public.soct_dat_hang SET hoan_thanh = (v_tong_dong > 0 AND v_dong_du = v_tong_dong)
    WHERE id = v_id_dat_hang;

    IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER soct_tr_handle_hang_ve_dot
AFTER INSERT OR UPDATE OR DELETE ON public.soct_hang_ve_dot
FOR EACH ROW EXECUTE FUNCTION public.soct_fn_handle_hang_ve_dot();


-- ─────────────────────────────────────────────
-- supabase_migration_07_rls.sql
-- ─────────────────────────────────────────────
-- MIGRATION 07: Bật RLS chặn anon trên mọi bảng (BẢO MẬT PRODUCTION)
-- Lý do: NEXT_PUBLIC_SUPABASE_ANON_KEY lộ trong bundle trình duyệt. Nếu không bật RLS,
-- bất kỳ ai có anon key đều đọc/ghi thẳng DB qua REST của Supabase, bỏ qua kiểm quyền ở API.
--
-- App truy cập DB HOÀN TOÀN qua service role (trong các API route) -> service role BỎ QUA RLS,
-- nên bật RLS mà KHÔNG tạo policy nào = chặn sạch anon/authenticated, app vẫn chạy bình thường.
-- Realtime dùng cơ chế Broadcast (không phụ thuộc RLS bảng) -> không ảnh hưởng.
--
-- Idempotent: chạy lại nhiều lần không lỗi.

ALTER TABLE public.soct_users              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_khach_hang         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_kho_hang           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_nhap_hang_thang    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_dat_hang           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_dat_hang_ct        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_hang_ve_dot        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cong_viec          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_chi_tiet_vat_tu    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_bao_tri            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_giam_dinh          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_giam_dinh_vat_tu   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_danh_muc           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cau_hinh           ENABLE ROW LEVEL SECURITY;

-- (Cố ý KHÔNG tạo policy: RLS bật + không policy = deny-all cho anon/authenticated.
--  Nếu sau này cần cho client đọc trực tiếp bảng nào, mới thêm policy cụ thể cho bảng đó.)


-- ─────────────────────────────────────────────
-- supabase_migration_08_bao_cao.sql
-- ─────────────────────────────────────────────
-- MIGRATION 08: Chuẩn bị dữ liệu cho Báo cáo tháng
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Thêm "Số lượng" vào phiếu giao việc
--    (VD: 1 phiếu Lắp máy nhưng lắp 2 máy -> số vụ việc = 1, số lượng = 2)
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS so_luong INT NOT NULL DEFAULT 1;

-- 2. Thêm "Hãng" cho máy của khách hàng (Konica / Fuji / Khác) -> dùng cho Mục 2 báo cáo
ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS hang TEXT;

-- 3. Seed danh mục nhóm 'hang'
INSERT INTO public.soct_danh_muc (nhom, gia_tri, thu_tu) VALUES
    ('hang', 'Konica', 1),
    ('hang', 'Fuji', 2),
    ('hang', 'Khác', 3)
ON CONFLICT (nhom, gia_tri) DO NOTHING;

-- Cột mới kế thừa RLS đã bật ở migration 07 (không cần policy mới).


-- ─────────────────────────────────────────────
-- supabase_migration_09_doanh_so.sql
-- ─────────────────────────────────────────────
-- MIGRATION 09: Doanh số theo tháng (nhập từ kế toán) cho Báo cáo tháng
-- Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_doanh_so_thang (
    thang_nam TEXT PRIMARY KEY,               -- YYYY-MM
    thuc_te   NUMERIC(15, 2) NOT NULL DEFAULT 0,  -- Doanh số thực tế (kế toán)
    ke_hoach  NUMERIC(15, 2) NOT NULL DEFAULT 0,  -- Doanh số kế hoạch
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- RLS: chặn anon như các bảng khác (chỉ truy cập qua service role ở API)
ALTER TABLE public.soct_doanh_so_thang ENABLE ROW LEVEL SECURITY;


-- ─────────────────────────────────────────────
-- supabase_migration_10_phieu_cung.sql
-- ─────────────────────────────────────────────
-- MIGRATION 10: Kiểm soát hoàn trả phiếu cứng (bản giấy) sau khi KTV hoàn thành việc
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Trạng thái nộp phiếu cứng trên phiếu công tác
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS da_nop_phieu BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS ngay_nop_phieu DATE;

-- 2. Ngưỡng cảnh báo trễ (số ngày kể từ ngày làm mà chưa nộp phiếu) — mặc định 3
INSERT INTO public.soct_cau_hinh (khoa, gia_tri) VALUES
    ('phieu_cung_canh_bao_ngay', '3')
ON CONFLICT (khoa) DO NOTHING;


-- ─────────────────────────────────────────────
-- supabase_migration_11_cong_no.sql
-- ─────────────────────────────────────────────
-- MIGRATION 11: Công nợ / trạng thái hóa đơn cấp phiếu cho luồng Báo giá
-- Chạy trong Supabase SQL Editor. Idempotent.

-- Trạng thái hóa đơn 3 mức ở cấp phiếu:
--   'Chưa hóa đơn' (mặc định) -> 'Đã báo giá' -> 'Đã lên hóa đơn'
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS trang_thai_hd TEXT NOT NULL DEFAULT 'Chưa hóa đơn';

CREATE INDEX IF NOT EXISTS idx_cong_viec_trang_thai_hd ON public.soct_cong_viec(trang_thai_hd);


-- ─────────────────────────────────────────────
-- supabase_migration_12_audit_log.sql
-- ─────────────────────────────────────────────
-- MIGRATION 12: Audit log (nhật ký thao tác) cho admin theo dõi
-- Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id   UUID,
    user_name TEXT,
    user_role TEXT,
    action    TEXT NOT NULL,
    detail    TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON public.soct_audit_log(created_at DESC);

-- RLS: chặn anon như các bảng khác
ALTER TABLE public.soct_audit_log ENABLE ROW LEVEL SECURITY;

-- ─────────────────────────────────────────────
-- supabase_migration_13_tra_vat_tu.sql
-- ─────────────────────────────────────────────
-- MIGRATION 13: Trả vật tư về kho (khách không lấy nữa sau khi phiếu Hoàn thành)
-- Chạy trong Supabase SQL Editor. Idempotent.

-- Cờ đánh dấu dòng vật tư đã được trả về kho (giữ dòng để đối soát) + ngày trả
ALTER TABLE public.soct_chi_tiet_vat_tu
    ADD COLUMN IF NOT EXISTS da_tra BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.soct_chi_tiet_vat_tu
    ADD COLUMN IF NOT EXISTS ngay_tra DATE;

-- ─────────────────────────────────────────────
-- supabase_migration_14_da_nhan.sql
-- ─────────────────────────────────────────────
-- MIGRATION 14: Thêm trạng thái "Đã nhận" (Chờ nhận -> Đã nhận -> Đang làm -> Hoàn thành/Lắp tiếp)
ALTER TABLE public.soct_cong_viec DROP CONSTRAINT IF EXISTS soct_cong_viec_ket_qua_check;
ALTER TABLE public.soct_cong_viec
  ADD CONSTRAINT soct_cong_viec_ket_qua_check
  CHECK (ket_qua IN ('Chờ nhận', 'Đã nhận', 'Đang làm', 'Hoàn thành', 'Lắp tiếp'));

UPDATE public.soct_cong_viec
   SET ket_qua = 'Đã nhận'
 WHERE ktv_id IS NOT NULL AND ket_qua = 'Chờ nhận';

-- ─────────────────────────────────────────────
-- supabase_migration_15_unique_report_sync_hd.sql
-- ─────────────────────────────────────────────
-- MIGRATION 15: UNIQUE số phiếu + đồng bộ trang_thai_hd với cờ hoa_don
UPDATE public.soct_cong_viec SET report = trim(report)
 WHERE report IS NOT NULL AND report <> trim(report);
DELETE FROM public.soct_cong_viec a USING public.soct_cong_viec b
 WHERE a.report IS NOT NULL AND a.report <> '' AND a.report = b.report
   AND (a.created_at, a.ctid) > (b.created_at, b.ctid);
CREATE UNIQUE INDEX IF NOT EXISTS uq_soct_cong_viec_report
    ON public.soct_cong_viec (report) WHERE report IS NOT NULL AND report <> '';
UPDATE public.soct_cong_viec c SET trang_thai_hd = 'Đã lên hóa đơn'
 WHERE c.trang_thai_hd IS DISTINCT FROM 'Đã lên hóa đơn'
   AND EXISTS (SELECT 1 FROM public.soct_chi_tiet_vat_tu v WHERE v.id_cong_viec = c.id AND v.hoa_don = TRUE);

-- ─────────────────────────────────────────────
-- supabase_migration_16_created_by.sql
-- ─────────────────────────────────────────────
-- MIGRATION 16: Lưu người tạo phiếu (hiển thị trong tin nhắn Telegram)
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;

-- MIGRATION 17: Hỗ trợ 2 KTV (KTV chính + KTV kèm)
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS ktv2_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;
-- MIGRATION 18: Báo cáo KTV (Nhật ký công việc) và Ngày nghỉ lễ
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Bổ sung các cột báo cáo vào bảng Công việc chính
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS counter INT,
    ADD COLUMN IF NOT EXISTS ghi_chu_ktv TEXT;

-- 2. Bảng lưu trữ ngày nghỉ lễ theo quy định (để loại trừ khỏi báo cáo & nhắc nhở)
CREATE TABLE IF NOT EXISTS public.soct_ngay_nghi (
    ngay DATE PRIMARY KEY,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Bảng nhật ký công việc ngoài luồng (việc không tên) của KTV
CREATE TABLE IF NOT EXISTS public.soct_nhat_ky_ktv (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ktv_id UUID NOT NULL REFERENCES public.soct_users(id) ON DELETE CASCADE,
    ngay DATE NOT NULL DEFAULT CURRENT_DATE,
    noi_dung TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nhat_ky_ktv_date ON public.soct_nhat_ky_ktv(ktv_id, ngay);

-- 4. Bảng chốt trạng thái báo cáo ngày của KTV
CREATE TABLE IF NOT EXISTS public.soct_trang_thai_bao_cao (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ktv_id UUID NOT NULL REFERENCES public.soct_users(id) ON DELETE CASCADE,
    ngay_bao_cao DATE NOT NULL,
    da_nop BOOLEAN NOT NULL DEFAULT FALSE,
    thoi_gian_nop TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT soct_trang_thai_bao_cao_unique UNIQUE (ktv_id, ngay_bao_cao)
);
CREATE INDEX IF NOT EXISTS idx_tt_bao_cao ON public.soct_trang_thai_bao_cao(ktv_id, ngay_bao_cao);
-- MIGRATION 19: Thêm cờ telegram_sent để chặn Webhook DB bắn trùng tin nhắn lẻ tẻ khi giao việc hàng loạt
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS telegram_sent BOOLEAN NOT NULL DEFAULT FALSE;

-- ─────────────────────────────────────────────
-- supabase_migration_20_webauthn.sql
-- ─────────────────────────────────────────────
-- MIGRATION 20: Đăng nhập sinh trắc học (WebAuthn / Passkey)
CREATE TABLE IF NOT EXISTS public.soct_webauthn_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.soct_users(id) ON DELETE CASCADE,
    credential_id TEXT NOT NULL UNIQUE,
    public_key TEXT NOT NULL,
    counter BIGINT NOT NULL DEFAULT 0,
    transports TEXT,
    device_label TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_used_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS idx_webauthn_user ON public.soct_webauthn_credentials(user_id);
ALTER TABLE public.soct_webauthn_credentials ENABLE ROW LEVEL SECURITY;

-- ─────────────────────────────────────────────
-- supabase_migration_21_tinh_trang_bao_cao.sql
-- ─────────────────────────────────────────────
INSERT INTO public.soct_danh_muc (nhom, gia_tri, thu_tu) VALUES
    ('tinh_trang_bao_cao', 'HĐBT', 1),
    ('tinh_trang_bao_cao', 'Làm giám định', 2),
    ('tinh_trang_bao_cao', 'Theo dõi thêm', 3),
    ('tinh_trang_bao_cao', 'Khác', 4)
ON CONFLICT (nhom, gia_tri) DO NOTHING;


-- MIGRATION 22: Module Billing Máy thuê / CPC
-- Idempotent (ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS). KHÔNG reset DB.
-- Áp dụng cho soct_khach_hang có loai_hd IN ('Máy thuê','Máy CPC').
-- Độc lập hoàn toàn với Sổ công tác (soct_cong_viec) — không tạo loai_cong_viec mới.

-- 1. Mở rộng soct_khach_hang: thông tin hợp đồng thuê/CPC + thông tin in bảng kê
ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS phi_thue_thang NUMERIC(15,2),              -- phí thuê máy cố định/tháng, NULL nếu CPC thuần / máy trong gói cơ bản của HĐ khung
    ADD COLUMN IF NOT EXISTS don_gia_bw NUMERIC(15,2) DEFAULT 0,        -- đơn giá / bản đen trắng
    ADD COLUMN IF NOT EXISTS don_gia_mau NUMERIC(15,2) DEFAULT 0,       -- đơn giá / bản màu
    ADD COLUMN IF NOT EXISTS dinh_muc_mien_phi_bw INT DEFAULT 0,        -- số bản BW miễn phí, trừ trước khi tính tiền
    ADD COLUMN IF NOT EXISTS dinh_muc_mien_phi_mau INT DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cam_ket_toi_thieu_bw INT DEFAULT 0,        -- số bản BW cam kết tối thiểu (dùng ít vẫn tính đủ)
    ADD COLUMN IF NOT EXISTS cam_ket_toi_thieu_mau INT DEFAULT 0,
    ADD COLUMN IF NOT EXISTS vat_thue_cpc NUMERIC(5,2) DEFAULT 8,       -- % VAT riêng cho billing thuê/CPC
    ADD COLUMN IF NOT EXISTS trach_nhiem_ky_thuat TEXT DEFAULT 'Nội bộ',-- 'Nội bộ' | 'Đối tác ngoài' (chỉ phân loại, không có logic xác minh)
    ADD COLUMN IF NOT EXISTS ten_doi_tac_ky_thuat TEXT,                 -- chỉ dùng khi 'Đối tác ngoài' (VD: BVN)
    ADD COLUMN IF NOT EXISTS ngay_chot_so TEXT,                         -- VD '25' hoặc 'Cuối tháng' — free text tham khảo
    -- 4 field phục vụ in bảng kê (đã chốt: thêm cột thay vì để trống)
    ADD COLUMN IF NOT EXISTS vi_tri_dat_may TEXT,
    ADD COLUMN IF NOT EXISTS nguoi_lien_he TEXT,
    ADD COLUMN IF NOT EXISTS email TEXT,
    ADD COLUMN IF NOT EXISTS ngay_lap_may DATE,
    ADD COLUMN IF NOT EXISTS id_hop_dong_khung UUID;                    -- FK gắn ở bước 2 (sau khi bảng khung tồn tại)

-- CHECK cho trach_nhiem_ky_thuat (ADD CONSTRAINT không có IF NOT EXISTS -> bọc DO)
DO $$ BEGIN
    ALTER TABLE public.soct_khach_hang
        ADD CONSTRAINT chk_khach_hang_trach_nhiem_kt
        CHECK (trach_nhiem_ky_thuat IN ('Nội bộ', 'Đối tác ngoài'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Hợp đồng khung (nhiều máy gộp 1 bảng kê)
CREATE TABLE IF NOT EXISTS public.soct_thue_cpc_hop_dong_khung (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ten_hop_dong TEXT NOT NULL,
    phi_co_ban NUMERIC(15,2) NOT NULL DEFAULT 0,       -- phí cơ bản cố định ở cấp HĐ khung
    vat_thue_cpc NUMERIC(5,2) NOT NULL DEFAULT 8,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- FK soct_khach_hang.id_hop_dong_khung -> soct_thue_cpc_hop_dong_khung (idempotent)
DO $$ BEGIN
    ALTER TABLE public.soct_khach_hang
        ADD CONSTRAINT fk_khach_hang_hop_dong_khung
        FOREIGN KEY (id_hop_dong_khung)
        REFERENCES public.soct_thue_cpc_hop_dong_khung(id)
        ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Counter hàng tháng — màn nhập riêng, độc lập Sổ công tác
CREATE TABLE IF NOT EXISTS public.soct_thue_cpc_counter (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_khach_hang UUID NOT NULL REFERENCES public.soct_khach_hang(id) ON DELETE CASCADE,
    thang_nam TEXT NOT NULL,           -- 'YYYY-MM', cùng format soct_bao_tri.thang_nam
    so_bw BIGINT,                      -- chỉ số công-tơ BW cuối kỳ tháng này
    so_mau BIGINT,                     -- chỉ số công-tơ màu cuối kỳ tháng này
    nguoi_nhap UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    ghi_chu TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT uniq_thue_cpc_counter UNIQUE (id_khach_hang, thang_nam)
);
CREATE INDEX IF NOT EXISTS idx_thue_cpc_counter_thang ON public.soct_thue_cpc_counter(thang_nam);
CREATE INDEX IF NOT EXISTS idx_thue_cpc_counter_kh ON public.soct_thue_cpc_counter(id_khach_hang);

-- 4. Bảng kê (header)
CREATE TABLE IF NOT EXISTS public.soct_thue_cpc_bk (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thang_nam TEXT NOT NULL,
    loai TEXT NOT NULL DEFAULT 'rieng' CHECK (loai IN ('rieng', 'gop')),
    id_khach_hang UUID REFERENCES public.soct_khach_hang(id) ON DELETE SET NULL,                 -- dùng khi loai='rieng'
    id_hop_dong_khung UUID REFERENCES public.soct_thue_cpc_hop_dong_khung(id) ON DELETE SET NULL,-- dùng khi loai='gop'
    tong_truoc_vat NUMERIC(15,2) NOT NULL DEFAULT 0,
    vat_rate NUMERIC(5,2) NOT NULL DEFAULT 8,
    tong_sau_vat NUMERIC(15,2) NOT NULL DEFAULT 0,
    so_hoa_don_ke_toan TEXT,           -- nullable, kế toán ghi sau khi xuất hóa đơn thật
    created_by UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_bk_loai CHECK (
        (loai = 'rieng' AND id_khach_hang IS NOT NULL) OR
        (loai = 'gop' AND id_hop_dong_khung IS NOT NULL)
    )
);
CREATE INDEX IF NOT EXISTS idx_thue_cpc_bk_thang ON public.soct_thue_cpc_bk(thang_nam);

-- 5. Bảng kê (dòng chi tiết — 1 dòng / máy)
CREATE TABLE IF NOT EXISTS public.soct_thue_cpc_bk_ct (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_bk UUID NOT NULL REFERENCES public.soct_thue_cpc_bk(id) ON DELETE CASCADE,
    id_khach_hang UUID NOT NULL REFERENCES public.soct_khach_hang(id) ON DELETE CASCADE,
    so_bw_dau_ky BIGINT,
    so_bw_cuoi_ky BIGINT,
    so_mau_dau_ky BIGINT,
    so_mau_cuoi_ky BIGINT,
    so_bw_tinh_phi BIGINT NOT NULL DEFAULT 0,
    so_mau_tinh_phi BIGINT NOT NULL DEFAULT 0,
    tien_ban_in NUMERIC(15,2) NOT NULL DEFAULT 0,
    phi_thue_co_dinh NUMERIC(15,2) NOT NULL DEFAULT 0,
    thanh_tien NUMERIC(15,2) NOT NULL DEFAULT 0        -- = tien_ban_in + phi_thue_co_dinh (chưa VAT)
);
CREATE INDEX IF NOT EXISTS idx_thue_cpc_bk_ct_bk ON public.soct_thue_cpc_bk_ct(id_bk);
CREATE INDEX IF NOT EXISTS idx_thue_cpc_bk_ct_kh ON public.soct_thue_cpc_bk_ct(id_khach_hang);

-- 6. RLS: bật chặn anon, KHÔNG tạo policy (giống migration 07 — app chỉ vào qua service role)
ALTER TABLE public.soct_thue_cpc_hop_dong_khung ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_thue_cpc_counter        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_thue_cpc_bk             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_thue_cpc_bk_ct          ENABLE ROW LEVEL SECURITY;


-- MIGRATION 23: Thêm serial máy cho soct_khach_hang.
-- Đặc biệt cần cho máy thuê / CPC; máy thường có thể để trống.
-- Nullable, KHÔNG unique (nhiều máy có thể chưa nhập serial) -> không phá luồng hiện tại.
-- Idempotent.

ALTER TABLE public.soct_khach_hang ADD COLUMN IF NOT EXISTS serial TEXT;


-- MIGRATION 24: Cấu trúc hóa "ngày chốt số" của máy thuê/CPC để nhắc lấy counter tự động.
-- Thêm chot_so_ngay (1-31) + chot_so_cuoi_thang. Backfill từ ngay_chot_so (text) cũ. Idempotent.

ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS chot_so_ngay SMALLINT,
    ADD COLUMN IF NOT EXISTS chot_so_cuoi_thang BOOLEAN NOT NULL DEFAULT false;

-- Backfill: text có chữ "cuối" -> cờ cuối tháng
UPDATE public.soct_khach_hang
SET chot_so_cuoi_thang = true
WHERE chot_so_cuoi_thang = false
  AND ngay_chot_so IS NOT NULL
  AND (lower(ngay_chot_so) LIKE '%cuối%' OR lower(ngay_chot_so) LIKE '%cuoi%');

-- Backfill: lấy số trong text -> chot_so_ngay (kẹp 1..31)
UPDATE public.soct_khach_hang
SET chot_so_ngay = LEAST(GREATEST(regexp_replace(ngay_chot_so, '\D', '', 'g')::int, 1), 31)
WHERE chot_so_ngay IS NULL
  AND chot_so_cuoi_thang = false
  AND ngay_chot_so IS NOT NULL
  AND regexp_replace(ngay_chot_so, '\D', '', 'g') ~ '^\d+$';


-- MIGRATION 25: Thêm cột "NV Kinh doanh" cho máy thuê/CPC (soct_khach_hang).
-- Giá trị chọn từ danh mục nhóm 'nv_kinh_doanh' (admin tạo trong Hệ thống > Danh mục).
-- Nullable, không phá luồng hiện tại. Idempotent.

ALTER TABLE public.soct_khach_hang ADD COLUMN IF NOT EXISTS nv_kinh_doanh TEXT;


-- MIGRATION 26: Thêm dữ liệu cấp hợp đồng khung cho bảng kê đa máy (gộp).
-- Đơn giá & miễn phí & card reader đặt ở CẤP HỢP ĐỒNG KHUNG (dùng chung mọi máy trong khung).
-- Idempotent.

ALTER TABLE public.soct_thue_cpc_hop_dong_khung
    ADD COLUMN IF NOT EXISTS don_gia_bw NUMERIC(15,2) DEFAULT 0,     -- đơn giá / bản đen trắng (chung khung)
    ADD COLUMN IF NOT EXISTS don_gia_mau NUMERIC(15,2) DEFAULT 0,    -- đơn giá / bản màu (chung khung)
    ADD COLUMN IF NOT EXISTS mien_phi_bw INT DEFAULT 0,              -- số bản đen trắng miễn phí (chung khung)
    ADD COLUMN IF NOT EXISTS mien_phi_mau INT DEFAULT 0,             -- số bản màu miễn phí (chung khung)
    ADD COLUMN IF NOT EXISTS card_reader NUMERIC(15,2) DEFAULT 0;    -- giá card reader / option (chung khung)


-- ============================================================
-- MIGRATION 27: Đăng ký nghỉ phép / ốm của KTV
-- ============================================================
-- MIGRATION 27: Đăng ký nghỉ phép / ốm của KTV (và office role kiêm KTV).
-- KTV tự đăng ký trên app -> tech_admin/admin duyệt. Khác soct_ngay_nghi (nghỉ lễ toàn cty).
-- Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_nghi_phep (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.soct_users(id) ON DELETE CASCADE,
    loai TEXT NOT NULL DEFAULT 'phep' CHECK (loai IN ('phep', 'om', 'viec_rieng')),
    tu_ngay DATE NOT NULL,
    den_ngay DATE NOT NULL,
    buoi TEXT NOT NULL DEFAULT 'ca_ngay' CHECK (buoi IN ('ca_ngay', 'sang', 'chieu')),
    so_ngay NUMERIC(4,1) NOT NULL DEFAULT 1,
    ly_do TEXT,
    trang_thai TEXT NOT NULL DEFAULT 'cho_duyet' CHECK (trang_thai IN ('cho_duyet', 'da_duyet', 'tu_choi')),
    nguoi_duyet_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    ghi_chu_duyet TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    decided_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_nghi_phep_user     ON public.soct_nghi_phep(user_id);
CREATE INDEX IF NOT EXISTS idx_nghi_phep_trang    ON public.soct_nghi_phep(trang_thai);
CREATE INDEX IF NOT EXISTS idx_nghi_phep_khoang   ON public.soct_nghi_phep(tu_ngay, den_ngay);

-- RLS: bật chặn anon, KHÔNG tạo policy (app chỉ vào qua service role)
ALTER TABLE public.soct_nghi_phep ENABLE ROW LEVEL SECURITY;


-- ============================================================
-- MIGRATION 28: Lịch bảo trì theo tháng + tạm dừng theo dõi
-- ============================================================
-- MIGRATION 28: Lịch bảo trì theo tháng cho từng máy + tạm dừng theo dõi bảo trì.
-- Bối cảnh: có máy bảo trì 2-3 tháng/lần (theo HĐ) nhưng danh sách "chưa bảo trì" đang
-- ngầm định MỌI máy HĐBT/MF phải bảo trì hằng tháng -> tháng không cần bảo trì vẫn bị đòi.
-- Có máy khách đã bỏ nhưng còn trong HĐ (giữ để quyết toán cuối năm) -> cần ẩn khỏi danh
-- sách đòi bảo trì mà KHÔNG tạo bản ghi bảo trì giả.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_khach_hang
    -- Các tháng phải bảo trì trong năm, VD '2,4,6,8,10,12'.
    -- NULL/rỗng = bảo trì HẰNG THÁNG (giữ nguyên hành vi cũ -> máy đang có không phải nhập lại).
    ADD COLUMN IF NOT EXISTS thang_bao_tri TEXT,
    -- 'YYYY-MM': tạm dừng theo dõi bảo trì KỂ TỪ tháng này (máy khách đã bỏ, còn trong HĐ).
    -- NULL = đang theo dõi bình thường. Xem tháng cũ hơn -> máy vẫn hiện như trước khi ngừng.
    ADD COLUMN IF NOT EXISTS tam_dung_tu_thang TEXT,
    -- Lý do tạm dừng, VD 'khách bỏ máy từ 3/2026'
    ADD COLUMN IF NOT EXISTS ghi_chu_bao_tri TEXT;


-- ============================================================
-- MIGRATION 29: Mốc bắt đầu theo dõi bảo trì (máy lắp giữa năm)
-- ============================================================
-- MIGRATION 29: Mốc BẮT ĐẦU theo dõi bảo trì của máy (đối xứng với tam_dung_tu_thang).
-- Bối cảnh: máy lắp giữa năm (VD mua T6/2026) đang bị tính "thiếu bảo trì" cho T1-T5 —
-- lúc đó máy còn chưa tồn tại. "Số lần theo HĐ" cũng sai (ghi 12 thay vì 7).
-- Hai mốc bat_dau_tu_thang + tam_dung_tu_thang kẹp lại = khoảng máy còn hiệu lực trong năm.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_khach_hang
    -- 'YYYY-MM': bắt đầu theo dõi bảo trì TỪ tháng này (tháng lắp máy).
    -- NULL = coi như đã có máy từ trước (giữ nguyên hành vi cũ cho toàn bộ máy hiện có).
    ADD COLUMN IF NOT EXISTS bat_dau_tu_thang TEXT;


-- ============================================================
-- MIGRATION 30: Thời gian xử lý phiếu (lead time KTV)
-- ============================================================
-- MIGRATION 30: Đo "thời gian xử lý phiếu" (lead time) của KTV: bấm Đang làm -> Hoàn thành.
-- Trước đây đổi trạng thái CHỈ ghi đè ket_qua, không lưu mốc giờ -> không đo được.
-- 3 cột đều GHI MỘT LẦN (set khi đang NULL) để việc gửi lại (hàng đợi offline) không
-- ghi đè: gửi bao nhiêu lần cũng ra một kết quả (idempotent).
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS bat_dau_luc     TIMESTAMP WITH TIME ZONE, -- lần ĐẦU bấm "Đang làm"
    ADD COLUMN IF NOT EXISTS hoan_thanh_luc  TIMESTAMP WITH TIME ZONE, -- lúc bấm "Hoàn thành"
    -- Thời lượng KTV XÁC NHẬN (phút) tại hộp thoại Hoàn thành — có thể chỉnh tay để bù
    -- thời gian đi bộ/mất sóng. Đây là con số dùng để hiển thị & tính trung bình.
    ADD COLUMN IF NOT EXISTS so_phut_xu_ly   INTEGER;

CREATE INDEX IF NOT EXISTS idx_cong_viec_so_phut ON public.soct_cong_viec(so_phut_xu_ly) WHERE so_phut_xu_ly IS NOT NULL;
-- MIGRATION 31: Khách hàng cụm (một khách - nhiều máy) phục vụ gom công nợ.
-- Mỗi dòng soct_khach_hang thực chất là 1 ĐIỂM MÁY. Nhiều điểm máy có thể thuộc
-- cùng một khách hàng thật (khách cụm), VD: Phòng TCCB có nhiều máy ở nhiều phòng.
--
-- Thiết kế AN TOÀN, thuần THÊM MỚI (không viết đè dữ liệu cũ):
--  - Bảng cụm dùng mã khách hàng (dãy số) nhập tay làm khóa.
--  - Điểm máy trỏ về cụm qua cột ma_khach_cum CHO PHÉP TRỐNG.
--  - Máy CHƯA gán cụm -> công nợ vẫn coi mỗi điểm máy là 1 khách (như hiện tại).
--    => chưa gán không bao giờ vỡ, gán tới đâu gom tới đó.
-- Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_khach_cum (
    ma_khach_hang  TEXT PRIMARY KEY,          -- dãy số, nhập tay (VD 12345)
    ten_khach_hang TEXT NOT NULL,
    dia_chi        TEXT,
    created_at     TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Điểm máy trỏ về cụm. ON DELETE SET NULL: xóa cụm -> máy tự về "lẻ", không mất máy.
-- ON UPDATE CASCADE: đổi mã cụm thì các máy theo cùng.
ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS ma_khach_cum TEXT
        REFERENCES public.soct_khach_cum(ma_khach_hang) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS idx_khach_hang_ma_khach_cum ON public.soct_khach_hang(ma_khach_cum);
-- MIGRATION 32: Bảng biệt danh/viết tắt cho Trợ lý AI (resolver khớp tên khách).
-- VD: "TCCB" -> "Tổ chức cán bộ", "PV06" -> "Cục Hồ sơ nghiệp vụ", "dầu khí" -> "dầu khí".
-- Trợ lý dùng để mở rộng từ khóa trước khi tìm khách hàng => khớp tên gần như bất bại.
-- Admin tự thêm dần. Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_alias (
    tu_khoa    TEXT PRIMARY KEY,   -- biệt danh/viết tắt (lưu chữ thường, không dấu khi tra)
    mo_rong    TEXT NOT NULL,      -- cụm từ chuẩn để tìm trong tên/địa chỉ khách
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
-- MIGRATION 33: Nhật ký câu hỏi Trợ lý AI — để admin biết user hỏi gì, và tìm các
-- câu "trượt" (không ra kết quả / none) mà bổ sung biệt danh hoặc tool.
-- Chạy trong Supabase SQL Editor. Idempotent.

CREATE TABLE IF NOT EXISTS public.soct_tro_ly_log (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cau_hoi    TEXT NOT NULL,
    tool       TEXT,                -- tool được chọn: tonKho/datHang/congNo/giamDinh/baoTri/thueCpc/none
    so_ket_qua INT,                 -- số dòng kết quả (0 = trượt / không tìm thấy)
    nguoi_hoi  TEXT,                -- tên người hỏi
    role       TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tro_ly_log_created ON public.soct_tro_ly_log(created_at DESC);
-- MIGRATION 34: Lưu thêm CÂU TRẢ LỜI + THAM SỐ AI hiểu, vào nhật ký Trợ lý.
-- Vì chỉ có "số kết quả" thì không phát hiện được ca AI trả lời SAI dù vẫn ra dữ liệu
-- (VD trả "không tìm thấy" nhưng bảng có 1 dòng). Có câu trả lời + tham số mới soi được.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_tro_ly_log
    ADD COLUMN IF NOT EXISTS tra_loi TEXT,   -- câu trả lời AI đưa ra
    ADD COLUMN IF NOT EXISTS tham_so TEXT;   -- JSON: AI hiểu câu hỏi thế nào (mã hàng/khách/địa chỉ...)
-- MIGRATION 35: Đánh dấu máy thuê/CPC là MÁY MÀU hay ĐEN TRẮNG.
-- Mục đích: ở tab "Nhập counter", máy ĐEN TRẮNG sẽ KHÓA ô nhập counter Màu cho đỡ nhầm,
-- và tô màu phần model để nhìn phát biết liền.
-- NULL = chưa xác định -> code coi như máy màu (không khóa gì) cho an toàn.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS may_mau BOOLEAN;

-- Seed tự động: máy đã cấu hình ĐƠN GIÁ / ĐỊNH MỨC / CAM KẾT phần MÀU -> là máy màu;
-- còn lại (không có gì về màu) -> đen trắng. Admin chỉnh tay các ngoại lệ sau.
UPDATE public.soct_khach_hang
SET may_mau = (
        COALESCE(don_gia_mau, 0) > 0
     OR COALESCE(dinh_muc_mien_phi_mau, 0) > 0
     OR COALESCE(cam_ket_toi_thieu_mau, 0) > 0
    )
WHERE may_mau IS NULL
  AND loai_hd IN ('Máy thuê', 'Máy CPC');
-- MIGRATION 36: Ghi thêm CHỈ SỐ COUNTER tại thời điểm bảo trì.
-- Dùng để theo dõi sản lượng in giữa 2 lần bảo trì (chênh lệch counter).
-- KHÁC với counter billing máy thuê/CPC (soct_thue_cpc_counter) và counter trên
-- phiếu công việc (soct_cong_viec.counter) — 3 miền dữ liệu khác mục đích.
-- Để TRỐNG (NULL) được: KTV không đọc được số thì bỏ qua.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_bao_tri
    ADD COLUMN IF NOT EXISTS counter BIGINT;
-- MIGRATION 37: Triển khai Kanban Kế Toán
-- Chạy trong Supabase SQL Editor. Idempotent.

-- 1. Cập nhật CHECK constraint cho cột role của bảng soct_users để chấp nhận 'kthc'
DO $$
DECLARE
    constraint_name text;
BEGIN
    SELECT conname INTO constraint_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE rel.relname = 'soct_users'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%role%';

    IF constraint_name IS NOT NULL THEN
        EXECUTE 'ALTER TABLE public.soct_users DROP CONSTRAINT ' || quote_ident(constraint_name);
    END IF;
END $$;

ALTER TABLE public.soct_users
    ADD CONSTRAINT soct_users_role_check CHECK (role IN ('admin', 'tech_admin', 'staff', 'ktv', 'kthc'));

-- 2. Thêm các cột cho soct_khach_hang
ALTER TABLE public.soct_khach_hang
    ADD COLUMN IF NOT EXISTS ma_so_thue TEXT,
    ADD COLUMN IF NOT EXISTS email_ke_toan TEXT;

-- 3. Thêm cột so_hoa_don cho soct_cong_viec
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS so_hoa_don TEXT;
-- MIGRATION 38: Thông tin kế toán theo cụm
-- Chuyển mã số thuế và email kế toán về bảng khách cụm để tránh lặp lại dữ liệu
-- cho mỗi điểm máy. Khách hàng lẻ vẫn giữ các cột này.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_khach_cum
    ADD COLUMN IF NOT EXISTS ma_so_thue TEXT,
    ADD COLUMN IF NOT EXISTS email_ke_toan TEXT;
-- MIGRATION 39: Bổ sung ngày xuất hóa đơn
-- Lưu trữ ngày kế toán thực tế xuất hóa đơn để tính toán tuổi nợ đọng trên Kanban.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS ngay_xuat_hd DATE;
-- MIGRATION 40: Lưu trữ Telegram Message ID
-- Phục vụ tính năng tự động sửa (edit) nội dung tin nhắn báo việc trống
-- khi KTV đã vào nhận việc để tránh rác Group và dọn sạch hàng đợi ảo.
-- Chạy trong Supabase SQL Editor. Idempotent.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS telegram_message_id BIGINT;


-- ===== MIGRATION 41: Tên hàng hóa riêng khi xuất hóa đơn =====
-- MIGRATION 41: Tên hàng hóa riêng khi xuất hóa đơn
-- Cùng 1 mã hàng nhưng một số khách đặc biệt cần tên hiển thị khác trên hóa đơn.
-- Hai cấp ghi đè, ưu tiên từ trên xuống:
--   (1) ten_hang_hd  : ghi đè cho RIÊNG một dòng phiếu (ca lẻ ~5-10%).
--   (2) soct_ten_hang_rieng : tên MẶC ĐỊNH theo (khách + mã hàng), tự áp mọi phiếu của khách.
--   (3) soct_kho_hang.ten_hang : tên mặc định gốc ở kho.
--   (4) ma_hang : phòng khi trống.
-- Idempotent. Chạy trong Supabase SQL Editor.

-- (1) Ghi đè theo từng dòng vật tư
ALTER TABLE public.soct_chi_tiet_vat_tu
    ADD COLUMN IF NOT EXISTS ten_hang_hd TEXT;

-- (2) Tên mặc định theo khách. scope_key = 'cum:<ma_khach_cum>' hoặc 'may:<id_khach_hang>'
--     (khớp đúng cách gom nhóm khách ở Công nợ / Kanban).
CREATE TABLE IF NOT EXISTS public.soct_ten_hang_rieng (
    scope_key  TEXT NOT NULL,
    ma_hang    TEXT NOT NULL,
    ten_hang   TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_key, ma_hang)
);
ALTER TABLE public.soct_ten_hang_rieng ENABLE ROW LEVEL SECURITY;


-- ===== MIGRATION 42: Nguồn nhận việc (giao trực tiếp vs KTV tự nhận) =====
-- MIGRATION 42: Nguồn nhận việc — phân biệt phiếu GIAO TRỰC TIẾP vs KTV TỰ NHẬN
-- 'giao'    : tech_admin/staff/admin gán KTV (tạo có KTV, hoặc sửa gán KTV, hoặc KTV kèm lên chính)
-- 'tu_nhan' : KTV tự bấm nhận từ pool trên app
-- NULL      : chưa có KTV (Chờ nhận)
-- Idempotent. Chạy trong Supabase SQL Editor.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS nguon_nhan TEXT;


-- ===== MIGRATION 43: Backfill ngay_xuat_hd (khôi phục thẻ Kanban biến mất) =====
-- MIGRATION 43: Khôi phục ngày xuất hóa đơn bị thiếu (thẻ Kanban biến mất)
-- Trước đây khi "Hoàn tất xuất hóa đơn", code KHÔNG set ngay_xuat_hd -> NULL, mà GET Kanban
-- lọc cột "Chờ thanh toán" theo ngay_xuat_hd IS NOT NULL -> các thẻ đã lên hóa đơn bị ẩn.
-- Bản vá đã tự chốt ngay_xuat_hd khi lên hóa đơn. Câu này khôi phục các phiếu CŨ đã lên
-- hóa đơn / đã thanh toán nhưng còn thiếu ngày (lấy ngày phiếu làm mốc, fallback hôm nay).
-- An toàn chạy lại (chỉ đụng dòng đang NULL). Chạy trong Supabase SQL Editor.

UPDATE public.soct_cong_viec
SET ngay_xuat_hd = COALESCE(ngay_xuat_hd, ngay, CURRENT_DATE)
WHERE trang_thai_hd IN ('Đã lên hóa đơn', 'Đã thanh toán')
  AND ngay_xuat_hd IS NULL;


-- ===== MIGRATION 44: Đối soát công nợ lịch sử trước 01/08/2026 =====
-- MIGRATION 44: Đối soát công nợ lịch sử — phiếu TRƯỚC 01/08/2026 coi như đã thanh toán
-- Sau backfill (mig 43), nhiều phiếu 'Đã lên hóa đơn' lịch sử tràn lên cột "Chờ thanh toán".
-- Quyết định vận hành: phiếu có NGÀY PHIẾU (ngay) trước 01/08/2026 coi như đã lên hóa đơn +
-- đã thu tiền xong -> chuyển 'Đã thanh toán' để làm sạch cột Chờ thanh toán.
-- Chạy trong Supabase SQL Editor. An toàn chạy lại (chỉ đụng dòng đang 'Đã lên hóa đơn').

UPDATE public.soct_cong_viec
SET trang_thai_hd = 'Đã thanh toán'
WHERE trang_thai_hd = 'Đã lên hóa đơn'
  AND ngay < '2026-08-01';

-- ── CỬA ĐỐI SOÁT LẠI TOÀN BỘ (chạy khi cần rà soát công nợ cũ) ───────────────────
-- Kéo tất cả phiếu trước 01/08/2026 trở lại "Chờ thanh toán":
-- UPDATE public.soct_cong_viec
-- SET trang_thai_hd = 'Đã lên hóa đơn'
-- WHERE trang_thai_hd = 'Đã thanh toán'
--   AND ngay < '2026-08-01';


-- ===== MIGRATION 45: Giá riêng theo khách =====
-- MIGRATION 45: Giá riêng theo khách (mở rộng bảng tên riêng thành "tên + giá mẫu")
-- soct_ten_hang_rieng giờ lưu MẪU (template) theo khách: tên và/hoặc đơn giá cho từng mã hàng.
-- Áp vào phiếu bằng NÚT (không tự điền ngầm) -> tech_admin buộc rà soát trước khi đẩy kế toán.
-- Idempotent. Chạy trong Supabase SQL Editor.

ALTER TABLE public.soct_ten_hang_rieng
    ADD COLUMN IF NOT EXISTS don_gia NUMERIC(15, 2);

-- Cho phép chỉ lưu GIÁ (không kèm tên) hoặc chỉ tên.
ALTER TABLE public.soct_ten_hang_rieng
    ALTER COLUMN ten_hang DROP NOT NULL;


-- ===== MIGRATION 46: Người lập hóa đơn =====
-- MIGRATION 46: Lưu NGƯỜI LẬP HÓA ĐƠN (để hiển thị trên thẻ Kanban + đối chiếu trách nhiệm)
-- Ghi khi kế toán "Hoàn tất xuất hóa đơn" (chuyển sang 'Đã lên hóa đơn').
-- Idempotent. Chạy trong Supabase SQL Editor.

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS nguoi_xuat_hd UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;


-- ===== MIGRATION 47: Thu tiền theo số hóa đơn =====
-- MIGRATION 47: Theo dõi số tiền đã thu theo SỐ HÓA ĐƠN (công nợ phải thu)
-- Kế toán thu theo hóa đơn; lưu 1 con số lũy kế cho mỗi số HĐ. So với tổng SAU VAT của hóa đơn:
--  đã thu < tổng -> còn nợ (thẻ ở Chờ thanh toán); = tổng -> chuyển Đã thanh toán; > tổng -> trả dư.
-- Idempotent. Chạy trong Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.soct_hd_thu (
  so_hoa_don     TEXT PRIMARY KEY,
  so_tien_da_thu NUMERIC(15, 2) NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.soct_hd_thu ENABLE ROW LEVEL SECURITY;


-- ===== MIGRATION 48: Chuyển việc KTV + mốc nhận/nhắc =====
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS moi_ktv_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS moi_boi    UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS moi_luc    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS nhan_luc   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS nhac_luc   TIMESTAMPTZ;


-- ===== MIGRATION 49: Map model máy thuê -> mã mực =====
CREATE TABLE IF NOT EXISTS public.soct_muc_may_thue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_may TEXT NOT NULL,
    ma_hang   TEXT NOT NULL REFERENCES public.soct_kho_hang(ma_hang) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (model_may, ma_hang)
);
CREATE INDEX IF NOT EXISTS idx_muc_may_thue_model ON public.soct_muc_may_thue (model_may);


-- ===== MIGRATION 50: mien_phi (phiếu xuất miễn phí MF) =====
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS mien_phi BOOLEAN NOT NULL DEFAULT false;


-- ===== MIGRATION 51: BBBG + ĐNTT =====
ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS bbbg_luc TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dntt_luc TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS so_dntt  TEXT;
CREATE TABLE IF NOT EXISTS public.soct_dntt_seq (
    nam INT PRIMARY KEY,
    seq INT NOT NULL DEFAULT 0
);
CREATE OR REPLACE FUNCTION public.next_dntt_seq(p_nam INT) RETURNS INT AS $$
    INSERT INTO public.soct_dntt_seq (nam, seq) VALUES (p_nam, 1)
    ON CONFLICT (nam) DO UPDATE SET seq = soct_dntt_seq.seq + 1
    RETURNING seq;
$$ LANGUAGE sql;


-- ============================================================================
-- MIGRATION 52: lam_tron (chênh lệch làm tròn tổng sau thuế)
-- ============================================================================

ALTER TABLE public.soct_cong_viec
    ADD COLUMN IF NOT EXISTS lam_tron INTEGER NOT NULL DEFAULT 0;


-- ============================================================================
-- MIGRATION 53: MF (miễn phí) -> trạng thái tài chính KẾT THÚC 'Miễn phí' (ra khỏi Kanban/Công nợ)
-- ============================================================================

UPDATE public.soct_cong_viec
SET trang_thai_hd = 'Miễn phí'
WHERE mien_phi = true
  AND trang_thai_hd IN ('Chờ xuất HĐ', 'Đang xử lý HĐ', 'Chưa hóa đơn', 'Đã báo giá');


-- ============================================================================
-- MIGRATION 54: thu_tu vật tư (kéo-thả sắp xếp dòng ở cột "Chờ lên hóa đơn")
-- ============================================================================

ALTER TABLE public.soct_chi_tiet_vat_tu
    ADD COLUMN IF NOT EXISTS thu_tu INT NOT NULL DEFAULT 0;

WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY id_cong_viec ORDER BY created_at, id) - 1 AS rn
    FROM public.soct_chi_tiet_vat_tu
)
UPDATE public.soct_chi_tiet_vat_tu c
SET thu_tu = r.rn
FROM ranked r
WHERE c.id = r.id;


-- ============================================================================
-- MIGRATION 55: Đẩy bảng kê Thuê/CPC sang Kanban (don_vi_tinh, nguon, ten_khach_hd, link bk, mã DV)
-- ============================================================================

ALTER TABLE public.soct_chi_tiet_vat_tu ADD COLUMN IF NOT EXISTS don_vi_tinh TEXT;
ALTER TABLE public.soct_cong_viec       ADD COLUMN IF NOT EXISTS nguon TEXT;
ALTER TABLE public.soct_cong_viec       ADD COLUMN IF NOT EXISTS ten_khach_hd TEXT;
ALTER TABLE public.soct_thue_cpc_bk      ADD COLUMN IF NOT EXISTS id_cong_viec UUID REFERENCES public.soct_cong_viec(id) ON DELETE SET NULL;
INSERT INTO public.soct_kho_hang (ma_hang, ten_hang, ton_kho) VALUES
    ('DVTM',  'Dịch vụ thuê máy', 0),
    ('DVBDT', 'Số bản sử dụng đen trắng trong kỳ', 0),
    ('DVBM',  'Số bản sử dụng màu trong kỳ', 0),
    ('DVCR',  'Dịch vụ đầu đọc thẻ', 0)
ON CONFLICT (ma_hang) DO NOTHING;


-- ============================================================================
-- MIGRATION 56: Chưa hoàn thành (làm nhiều buổi) — đổi ket_qua + ngay_hen + phieu_goc_id
-- ============================================================================

ALTER TABLE public.soct_cong_viec DROP CONSTRAINT IF EXISTS soct_cong_viec_ket_qua_check;
UPDATE public.soct_cong_viec SET ket_qua = 'Chưa hoàn thành' WHERE ket_qua = 'Lắp tiếp';
ALTER TABLE public.soct_cong_viec
    ADD CONSTRAINT soct_cong_viec_ket_qua_check
    CHECK (ket_qua IN ('Chờ nhận', 'Đã nhận', 'Đang làm', 'Hoàn thành', 'Chưa hoàn thành'));
ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS ngay_hen DATE;
ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS phieu_goc_id UUID REFERENCES public.soct_cong_viec(id) ON DELETE SET NULL;


-- ============================================================================
-- MIGRATION 57: ly_do_tra (kế toán trả phiếu Cột 2 -> Cột 1 kèm lý do)
-- ============================================================================

ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS ly_do_tra TEXT;


-- ============================================================================
-- MIGRATION 58: dntt_lan (đếm số lần xuất ĐNTT)
-- ============================================================================

ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS dntt_lan INT NOT NULL DEFAULT 0;


-- ============================================================================
-- MIGRATION 59: ky_hoa_don (tự sinh tên dòng thuê máy DVTM theo kỳ + tên máy trên HĐ)
-- ============================================================================

ALTER TABLE public.soct_khach_hang ADD COLUMN IF NOT EXISTS kieu_ky TEXT NOT NULL DEFAULT 'thang';
ALTER TABLE public.soct_khach_hang ADD COLUMN IF NOT EXISTS ten_may_hd TEXT;

ALTER TABLE public.soct_khach_hang DROP CONSTRAINT IF EXISTS soct_khach_hang_kieu_ky_check;
ALTER TABLE public.soct_khach_hang ADD CONSTRAINT soct_khach_hang_kieu_ky_check
  CHECK (kieu_ky IN ('thang', 'tu_den'));


-- ============================================================================
-- MIGRATION 60: minvoice_xuat (chống hóa đơn đúp khi xuất M-invoice)
-- ============================================================================

ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS minvoice_luc TIMESTAMPTZ;
ALTER TABLE public.soct_cong_viec ADD COLUMN IF NOT EXISTS minvoice_lan INT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.stamp_minvoice(p_ids uuid[])
RETURNS void LANGUAGE sql AS $$
  UPDATE public.soct_cong_viec
  SET minvoice_luc = now(),
      minvoice_lan = COALESCE(minvoice_lan, 0) + 1
  WHERE id = ANY(p_ids)
    AND trang_thai_hd = 'Đang xử lý HĐ';
$$;


-- ============================================================================
-- MIGRATION 61: dvt_ten_hang_rieng (ĐVT trong mẫu tên/giá theo khách)
-- ============================================================================

ALTER TABLE public.soct_ten_hang_rieng ADD COLUMN IF NOT EXISTS don_vi_tinh TEXT;


-- ============================================================================
-- MIGRATION 62: kho_reactive (đồng bộ tồn kho phản ứng ở tầng DB)
-- ============================================================================
-- (Nội dung đầy đủ ở migrations/supabase_migration_62_kho_reactive.sql — dán cả file vào đây khi chạy DB mới)
DROP TRIGGER IF EXISTS soct_tr_handle_hoan_thanh_cong_viec ON public.soct_cong_viec;
DROP FUNCTION IF EXISTS public.soct_fn_handle_hoan_thanh_cong_viec();
CREATE OR REPLACE FUNCTION public.soct_kho_apply(p_ma_hang text, p_delta numeric)
RETURNS void AS $$
BEGIN
  IF p_ma_hang IS NULL OR COALESCE(p_delta,0) = 0 THEN RETURN; END IF;
  UPDATE public.soct_kho_hang SET ton_kho = COALESCE(ton_kho,0) - p_delta WHERE ma_hang = p_ma_hang;
END; $$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION public.soct_phieu_consumes(p_id uuid)
RETURNS boolean AS $$
DECLARE v_ket text; v_nguon text;
BEGIN
  SELECT ket_qua, nguon INTO v_ket, v_nguon FROM public.soct_cong_viec WHERE id = p_id;
  RETURN v_ket = 'Hoàn thành' AND COALESCE(v_nguon,'') <> 'thue_cpc';
END; $$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION public.soct_fn_vattu_kho()
RETURNS TRIGGER AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR TG_OP = 'UPDATE') THEN
    IF NOT COALESCE(OLD.da_tra,false) AND public.soct_phieu_consumes(OLD.id_cong_viec) THEN
      PERFORM public.soct_kho_apply(OLD.ma_hang, -COALESCE(OLD.so_luong,0)); -- hoàn lại tiêu thụ cũ
    END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
    IF NOT COALESCE(NEW.da_tra,false) AND public.soct_phieu_consumes(NEW.id_cong_viec) THEN
      PERFORM public.soct_kho_apply(NEW.ma_hang, COALESCE(NEW.so_luong,0)); -- áp tiêu thụ mới
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS soct_tr_vattu_kho ON public.soct_chi_tiet_vat_tu;
CREATE TRIGGER soct_tr_vattu_kho
AFTER INSERT OR UPDATE OR DELETE ON public.soct_chi_tiet_vat_tu
FOR EACH ROW EXECUTE FUNCTION public.soct_fn_vattu_kho();
CREATE OR REPLACE FUNCTION public.soct_fn_phieu_kho()
RETURNS TRIGGER AS $$
DECLARE was boolean; now_ boolean; r RECORD;
BEGIN
  was  := (OLD.ket_qua = 'Hoàn thành' AND COALESCE(OLD.nguon,'') <> 'thue_cpc');
  now_ := (NEW.ket_qua = 'Hoàn thành' AND COALESCE(NEW.nguon,'') <> 'thue_cpc');
  IF was = now_ THEN RETURN NEW; END IF;
  FOR r IN
    SELECT ma_hang, so_luong FROM public.soct_chi_tiet_vat_tu
    WHERE id_cong_viec = NEW.id AND NOT COALESCE(da_tra,false)
  LOOP
    IF now_ THEN
      PERFORM public.soct_kho_apply(r.ma_hang, COALESCE(r.so_luong,0));   -- bật tiêu thụ -> trừ kho
    ELSE
      PERFORM public.soct_kho_apply(r.ma_hang, -COALESCE(r.so_luong,0));  -- tắt tiêu thụ -> hoàn kho
    END IF;
  END LOOP;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS soct_tr_phieu_kho ON public.soct_cong_viec;
CREATE TRIGGER soct_tr_phieu_kho
AFTER UPDATE OF ket_qua, nguon ON public.soct_cong_viec
FOR EACH ROW EXECUTE FUNCTION public.soct_fn_phieu_kho();


-- ============================================================================
-- MIGRATION 63: hang_ve_ma_thuc (nhận hàng theo mã thực — đặt A về B)
-- ============================================================================

-- 1. Cột mã thực nhận (NULL = dùng mã của dòng đặt — tương thích dữ liệu cũ).
ALTER TABLE public.soct_hang_ve_dot ADD COLUMN IF NOT EXISTS ma_hang TEXT;

-- 2. Backfill: đợt hàng về cũ -> mã = mã của dòng đặt (không đổi tồn kho, chỉ ghi rõ dữ liệu).
UPDATE public.soct_hang_ve_dot hv
SET ma_hang = ct.ma_hang
FROM public.soct_dat_hang_ct ct
WHERE hv.id_dat_hang_ct = ct.id AND hv.ma_hang IS NULL;

-- 3. Viết lại trigng: cộng/trừ kho + thống kê nhập theo MÃ THỰC của đợt (hoàn OLD, áp NEW).
CREATE OR REPLACE FUNCTION public.soct_fn_handle_hang_ve_dot()
RETURNS TRIGGER AS $$
DECLARE
    v_ct_id UUID; v_sl_dat INT; v_id_dat_hang UUID;
    v_tong_nhan INT; v_tong_dong INT; v_dong_du INT; v_line_ma TEXT;
    o_ma TEXT; o_q INT; o_th TEXT;
    n_ma TEXT; n_q INT; n_th TEXT;
BEGIN
    -- HOÀN đợt CŨ (UPDATE/DELETE) theo mã thực cũ
    IF (TG_OP = 'UPDATE' OR TG_OP = 'DELETE') THEN
        SELECT ma_hang INTO v_line_ma FROM public.soct_dat_hang_ct WHERE id = OLD.id_dat_hang_ct;
        o_ma := COALESCE(OLD.ma_hang, v_line_ma);
        o_q := COALESCE(OLD.so_luong_nhan, 0);
        o_th := to_char(OLD.ngay_nhan, 'YYYY-MM');
        UPDATE public.soct_kho_hang SET ton_kho = ton_kho - o_q WHERE ma_hang = o_ma;
        IF o_q <> 0 THEN
            INSERT INTO public.soct_nhap_hang_thang (ma_hang, thang_nam, so_luong_nhap)
            VALUES (o_ma, o_th, 0)
            ON CONFLICT (ma_hang, thang_nam)
            DO UPDATE SET so_luong_nhap = GREATEST(0, public.soct_nhap_hang_thang.so_luong_nhap - o_q);
        END IF;
    END IF;

    -- ÁP đợt MỚI (INSERT/UPDATE) theo mã thực mới
    IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
        SELECT ma_hang INTO v_line_ma FROM public.soct_dat_hang_ct WHERE id = NEW.id_dat_hang_ct;
        n_ma := COALESCE(NEW.ma_hang, v_line_ma);
        n_q := COALESCE(NEW.so_luong_nhan, 0);
        n_th := to_char(NEW.ngay_nhan, 'YYYY-MM');
        UPDATE public.soct_kho_hang SET ton_kho = ton_kho + n_q WHERE ma_hang = n_ma;
        IF n_q <> 0 THEN
            INSERT INTO public.soct_nhap_hang_thang (ma_hang, thang_nam, so_luong_nhap)
            VALUES (n_ma, n_th, GREATEST(0, n_q))
            ON CONFLICT (ma_hang, thang_nam)
            DO UPDATE SET so_luong_nhap = GREATEST(0, public.soct_nhap_hang_thang.so_luong_nhap + n_q);
        END IF;
    END IF;

    -- Cờ hoàn thành theo SỐ LƯỢNG của dòng (không phụ thuộc mã thực)
    v_ct_id := COALESCE(NEW.id_dat_hang_ct, OLD.id_dat_hang_ct);
    SELECT sl_dat, id_dat_hang INTO v_sl_dat, v_id_dat_hang FROM public.soct_dat_hang_ct WHERE id = v_ct_id;
    SELECT COALESCE(SUM(so_luong_nhan), 0) INTO v_tong_nhan FROM public.soct_hang_ve_dot WHERE id_dat_hang_ct = v_ct_id;
    UPDATE public.soct_dat_hang_ct SET hoan_thanh = (v_tong_nhan >= v_sl_dat) WHERE id = v_ct_id;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE hoan_thanh) INTO v_tong_dong, v_dong_du
    FROM public.soct_dat_hang_ct WHERE id_dat_hang = v_id_dat_hang;
    UPDATE public.soct_dat_hang SET hoan_thanh = (v_tong_dong > 0 AND v_dong_du = v_tong_dong)
    WHERE id = v_id_dat_hang;

    IF (TG_OP = 'DELETE') THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$ LANGUAGE plpgsql;
-- Trigger giữ nguyên (soct_tr_handle_hang_ve_dot) — chỉ thay thân hàm.


-- ============================================================================
-- MIGRATION 64: khach_restrict (chặn xóa khách/điểm máy còn phiếu)
-- ============================================================================
DO $$
DECLARE cname text;
BEGIN
  SELECT con.conname INTO cname
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  WHERE rel.relname = 'soct_cong_viec' AND con.contype = 'f'
    AND pg_get_constraintdef(con.oid) LIKE '%REFERENCES%soct_khach_hang%'
    AND pg_get_constraintdef(con.oid) LIKE '%id_khach_hang%';
  IF cname IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.soct_cong_viec DROP CONSTRAINT ' || quote_ident(cname);
  END IF;
END $$;

ALTER TABLE public.soct_cong_viec
  ADD CONSTRAINT soct_cong_viec_id_khach_hang_fkey
  FOREIGN KEY (id_khach_hang) REFERENCES public.soct_khach_hang(id) ON DELETE RESTRICT;

-- ============================================================================
-- MIGRATION 73: ngung_su_dung_kho (Mã vật tư ngưng sử dụng & mã thay thế)
-- ============================================================================
ALTER TABLE public.soct_kho_hang
ADD COLUMN IF NOT EXISTS ngung_su_dung BOOLEAN DEFAULT false,
ADD COLUMN IF NOT EXISTS ma_thay_the TEXT;

-- ============================================================================
-- MIGRATION 74: phieu_de_nghi (Phiếu đề nghị chuyển đổi - tháo vật tư - hoàn thiện máy BM38)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.soct_phieu_de_nghi (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    so_phieu TEXT NOT NULL UNIQUE,
    so_phieu_num INT NOT NULL,
    so_phieu_sub TEXT DEFAULT '',
    ngay_lap DATE NOT NULL DEFAULT CURRENT_DATE,
    ten_may TEXT,
    ma_may TEXT,
    serial TEXT,
    kho_may TEXT,
    so_px TEXT,
    ma_kho TEXT,
    so_report TEXT,
    the_kho TEXT,
    ly_do TEXT,
    ky_bgd TEXT DEFAULT 'Nguyễn Nhân',
    ky_ktt TEXT DEFAULT 'Phạm Thị Phương',
    ky_pkt TEXT DEFAULT 'Trần Kiên',
    nguoi_lap TEXT,
    created_by UUID REFERENCES public.soct_users(id),
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_phieu_de_nghi_ngay ON public.soct_phieu_de_nghi(ngay_lap DESC);
CREATE INDEX IF NOT EXISTS idx_phieu_de_nghi_so_num ON public.soct_phieu_de_nghi(so_phieu_num DESC, so_phieu_sub DESC);

CREATE TABLE IF NOT EXISTS public.soct_phieu_de_nghi_ct (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phieu_id UUID NOT NULL REFERENCES public.soct_phieu_de_nghi(id) ON DELETE CASCADE,
    loai_hang TEXT NOT NULL CHECK (loai_hang IN ('xuat_ra', 'nhap_lai')),
    stt INT NOT NULL,
    ten_hang TEXT,
    ma_hang TEXT,
    dvt TEXT DEFAULT 'Cái',
    so_luong INT,
    ghi_chu TEXT,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_phieu_de_nghi_ct_phieu ON public.soct_phieu_de_nghi_ct(phieu_id, loai_hang, stt);

ALTER TABLE public.soct_phieu_de_nghi    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_phieu_de_nghi_ct ENABLE ROW LEVEL SECURITY;


-- ===== MIGRATION 82: soct_thu_tien (thu tiền xác thực, Pha 2 lệnh xuất) =====
-- MIGRATION 82: Thu tiền + XÁC THỰC (chống biển thủ) — Pha 2 Lệnh xuất hàng.
-- Bảng ghi TỪNG KHOẢN thu (khác soct_hd_thu cộng dồn). NV kinh doanh khai khoản thu/đặt cọc
-- -> kthc DUYỆT (đã cầm cash nộp quỹ) -> mới tính vào "đã thu"/công nợ.
-- An toàn/additive: CHỈ phục vụ luồng KINH DOANH (soct_lenh_xuat). Luồng KỸ THUẬT (soct_cong_viec)
-- GIỮ NGUYÊN soct_hd_thu — KHÔNG đụng cách tính công nợ kỹ thuật đang chạy.
--
-- QUAN TRỌNG: đặt cọc xác nhận từ CỘT 2 (Đang xử lý HĐ) — lúc đó CHƯA có số HĐ (số HĐ chỉ cấp
-- khi sang cột 3). Nên bảng NEO theo lenh_id (không thể chỉ neo so_hoa_don như soct_hd_thu).
-- so_hoa_don để trống lúc đặt cọc, điền sau khi lên HĐ (đối chiếu/gom báo cáo).

CREATE TABLE IF NOT EXISTS public.soct_thu_tien (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Neo theo lệnh (nguồn kinh doanh). Xóa lệnh -> xóa khoản thu kèm.
  lenh_id       UUID REFERENCES public.soct_lenh_xuat(id) ON DELETE CASCADE,
  nguon         TEXT NOT NULL DEFAULT 'lenh_xuat',        -- 'lenh_xuat' (Pha 2); để mở cho 'cong_viec' sau
  so_hoa_don    TEXT,                                     -- điền khi đã lên HĐ (đối chiếu), NULL lúc đặt cọc
  so_tien       NUMERIC(15,2) NOT NULL DEFAULT 0,
  loai          TEXT NOT NULL DEFAULT 'thanh_toan',       -- 'dat_coc' | 'thanh_toan'
  trang_thai    TEXT NOT NULL DEFAULT 'cho_duyet',        -- 'cho_duyet' | 'da_duyet'
  nguoi_ghi     UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,   -- NV kinh doanh khai
  nguoi_duyet   UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,   -- kthc duyệt
  duyet_luc     TIMESTAMPTZ,
  ghi_chu       TEXT,
  thoi_diem     TIMESTAMPTZ NOT NULL DEFAULT now(),       -- thời điểm khai/thu
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_thu_tien_lenh   ON public.soct_thu_tien(lenh_id);
CREATE INDEX IF NOT EXISTS idx_thu_tien_tthai  ON public.soct_thu_tien(trang_thai);
CREATE INDEX IF NOT EXISTS idx_thu_tien_sohd   ON public.soct_thu_tien(so_hoa_don);

ALTER TABLE public.soct_thu_tien ENABLE ROW LEVEL SECURITY;

-- ===== MIGRATION 83: soct_lenh_xuat.ly_do_tra (kế toán trả lại lệnh KD) =====
-- MIGRATION 83: Lý do kế toán TRẢ LẠI lệnh xuất (Kanban KD, cột 2 -> cột 1). Additive.
-- Đối xứng soct_cong_viec.ly_do_tra (mig 57). PUT ?kanban=1 ghi cột này mỗi lần bàn giao (xóa về NULL)
-- -> ⚠️ CHẠY SQL TRƯỚC/CÙNG DEPLOY lát 4b, thiếu cột là bàn giao KD lỗi 500.
ALTER TABLE public.soct_lenh_xuat
  ADD COLUMN IF NOT EXISTS ly_do_tra TEXT;

-- ===== MIGRATION 84: soct_lenh_xuat.tren_kanban + nguoi_ban_giao_id (giai đoạn Nháp) =====
-- MIGRATION 84: Giai đoạn NHÁP + người bàn giao cho Lệnh xuất hàng. Additive.
-- tren_kanban=false => lệnh còn NHÁP (chỉ ở Danh sách, sửa/xóa được, KHÔNG hiện trên Kanban).
-- Kinh doanh "Đẩy lên Kanban" -> true (khóa sửa/xóa, hiện trên Kanban KD + bàn /admin).
-- sale_admin "Thu hồi" -> false (mở khóa cho kinh doanh sửa). nguoi_ban_giao_id: đóng dấu ai bàn giao KT.
-- ⚠️ CHẠY SQL TRƯỚC/CÙNG DEPLOY: server sẽ lọc Kanban theo tren_kanban + khóa sửa theo cột này.
-- Lệnh CŨ (trước migration) mặc định false -> sẽ rơi về NHÁP; backfill = true để giữ nguyên hiện trạng
-- (đang nằm trên Kanban), tránh biến mất khỏi bàn kế toán.
ALTER TABLE public.soct_lenh_xuat
  ADD COLUMN IF NOT EXISTS tren_kanban BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS nguoi_ban_giao_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;

-- Backfill: mọi lệnh đã tồn tại coi như ĐÃ đẩy Kanban (giữ nguyên hiện trạng bàn kế toán).
UPDATE public.soct_lenh_xuat SET tren_kanban = true WHERE tren_kanban = false;

CREATE INDEX IF NOT EXISTS idx_lenh_xuat_tren_kanban ON public.soct_lenh_xuat(tren_kanban);

-- ===== MIGRATION 85: hd_lo (lô đẩy Kanban) =====
-- MIGRATION 85: "Lô đẩy Kanban" cho phiếu kỹ thuật (soct_cong_viec).
-- Mỗi lần Công nợ đẩy 1 nhóm phiếu lên Kanban -> đóng dấu CÙNG 1 hd_lo -> Kanban gom theo lô
-- (mỗi lô = 1 thẻ = 1 hóa đơn), không phụ thuộc ô "gom theo khách".
--  - Đẩy 1 phiếu  -> lô riêng -> 1 HĐ.
--  - Đẩy K phiếu 1 lần -> cùng lô -> 1 HĐ cho K.
--  - Đẩy N rồi đẩy M (cùng khách) -> 2 lô -> 2 HĐ.
-- Additive: phiếu cũ hd_lo = NULL -> Kanban giữ hành vi cũ (cột 1 lẻ, cột 2 theo cụm/tach_rieng),
-- KHÔNG cần backfill, KHÔNG bắt thu hồi phiếu đang dở.
ALTER TABLE public.soct_cong_viec
  ADD COLUMN IF NOT EXISTS hd_lo TEXT;
CREATE INDEX IF NOT EXISTS idx_cong_viec_hd_lo ON public.soct_cong_viec(hd_lo);

-- ===== MIGRATION 86: soct_bao_cao_khach (báo cáo gửi khách) =====
-- MIGRATION 86: "Báo cáo gửi khách" — KTV báo THÔ khi Hoàn thành việc Sửa máy, office gọt + copy gửi Zalo/Email.
-- KTV chỉ tạo bản thô (chips + ghi chú); office xem ở tab Sổ công tác › Báo cáo gửi khách, Copy rồi đánh dấu Đã gửi.
CREATE TABLE IF NOT EXISTS public.soct_bao_cao_khach (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  id_cong_viec  UUID NOT NULL REFERENCES public.soct_cong_viec(id) ON DELETE CASCADE,
  noi_dung      TEXT,                                  -- bản thô KTV: chips (câu đầy đủ) + ghi chú
  trang_thai    TEXT NOT NULL DEFAULT 'cho_gui',       -- 'cho_gui' | 'da_gui'
  nguoi_tao     UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,   -- KTV
  nguoi_gui     UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,   -- office đánh dấu đã gửi
  da_gui_luc    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- 1 phiếu = 1 báo cáo (KTV bấm lại thì cập nhật nội dung).
CREATE UNIQUE INDEX IF NOT EXISTS uq_bao_cao_khach_cv ON public.soct_bao_cao_khach(id_cong_viec);
CREATE INDEX IF NOT EXISTS idx_bao_cao_khach_tt ON public.soct_bao_cao_khach(trang_thai);

ALTER TABLE public.soct_bao_cao_khach ENABLE ROW LEVEL SECURITY;


-- ===== MIGRATION 87: Danh mục khách KD =====
-- MIGRATION 87: Danh mục KHÁCH HÀNG của phòng Kinh doanh (Lệnh xuất hàng).
-- Additive/an toàn. Tách RIÊNG khỏi khách kỹ thuật (soct_khach_hang) để không làm bẩn
-- luồng máy/cụm/bảo trì. Lệnh xuất vẫn lưu SNAPSHOT khách (tên/địa chỉ/MST/email) + link tùy chọn.
--
-- Chính sách phân quyền do ADMIN cấu hình (soct_cau_hinh):
--   kd_khach_pham_vi  = rieng (mặc định) | saleadmin_all | chung
--   kd_khach_quyen_sua = chu_so_huu (mặc định) | chi_sale_admin
-- MST là DUY NHẤT toàn hệ thống (1 khách = 1 chủ KD); trừ MST trống (khách lẻ) — kiểm ở tầng API.

-- 1. Bảng danh mục khách KD
CREATE TABLE IF NOT EXISTS public.soct_kh_kinh_doanh (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ten_khach_hang TEXT NOT NULL,
  dia_chi        TEXT,
  ma_so_thue     TEXT,                                   -- duy nhất toàn hệ thống (kiểm ở API, trừ trống)
  email_nhan_hd  TEXT,                                   -- email nhận hóa đơn điện tử (kế toán gửi)
  so_hop_dong    TEXT,
  ghi_chu        TEXT,
  nguoi_tao_id   UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,  -- chủ sở hữu (cho phạm vi "riêng")
  nguon_cum_ma   TEXT,                                   -- nếu copy từ khách CỤM kỹ thuật -> mã cụm nguồn (truy vết)
  an             BOOLEAN NOT NULL DEFAULT false,         -- soft-delete: true = ẩn khỏi ô chọn (lệnh cũ vẫn giữ snapshot)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_kh_kd_nguoi_tao ON public.soct_kh_kinh_doanh(nguoi_tao_id);
CREATE INDEX IF NOT EXISTS idx_kh_kd_mst       ON public.soct_kh_kinh_doanh(ma_so_thue);
CREATE INDEX IF NOT EXISTS idx_kh_kd_an        ON public.soct_kh_kinh_doanh(an);

-- 2. Liên kết lệnh xuất -> khách KD + email snapshot
ALTER TABLE public.soct_lenh_xuat
  ADD COLUMN IF NOT EXISTS id_kh_kinh_doanh UUID REFERENCES public.soct_kh_kinh_doanh(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS email_nhan_hd    TEXT;

-- 3. Cấu hình chính sách mặc định (không ghi đè nếu đã có)
INSERT INTO public.soct_cau_hinh (khoa, gia_tri) VALUES
  ('kd_khach_pham_vi', 'rieng'),
  ('kd_khach_quyen_sua', 'chu_so_huu')
ON CONFLICT (khoa) DO NOTHING;


-- ===== MIGRATION 88: Cảnh báo sắp hết mực =====
-- MIGRATION 88: Cảnh báo máy thuê SẮP HẾT MỰC (ước lượng theo counter / định lượng).
-- Additive/an toàn. Mô hình "chia dư": còn lại = định lượng - (counter MOD định lượng);
-- cảnh báo khi còn lại <= ngưỡng (config muc_canh_bao_con_trang, mặc định 2000 trang).

-- 1. Định lượng (số trang/hộp) + loại (BW/Màu) cho từng mã mực trong map model->mực.
--    loai: 'bw' -> tính theo counter so_bw; 'mau' -> theo so_mau.
ALTER TABLE public.soct_muc_may_thue
  ADD COLUMN IF NOT EXISTS dinh_luong INT,
  ADD COLUMN IF NOT EXISTS loai TEXT NOT NULL DEFAULT 'bw';

-- 2. Đánh dấu "đã gửi mực" (ack) theo chu kỳ hộp. so_hop = floor(counter/định lượng).
--    Tắt cảnh báo cho máy+mực ở chu kỳ đó tới khi sang hộp kế (so_hop tăng).
CREATE TABLE IF NOT EXISTS public.soct_muc_canh_bao_ack (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ma_may      TEXT NOT NULL,
  ma_muc      TEXT NOT NULL,
  so_hop      INT  NOT NULL,                              -- chu kỳ hộp đã xử lý
  nguoi_ack   UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
  acked_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ma_may, ma_muc, so_hop)
);
CREATE INDEX IF NOT EXISTS idx_muc_ack_may ON public.soct_muc_canh_bao_ack(ma_may);

-- 3. Ngưỡng cảnh báo (số trang còn lại của hộp hiện tại).
INSERT INTO public.soct_cau_hinh (khoa, gia_tri) VALUES
  ('muc_canh_bao_con_trang', '2000')
ON CONFLICT (khoa) DO NOTHING;


-- ===== MIGRATION 89: Nhóm vật tư (trống) =====
-- MIGRATION 89: Mở rộng cảnh báo vật tư tiêu hao máy thuê (thêm nhóm TRỐNG, ngoài MỰC).
-- Additive/an toàn. Tái dùng engine "sắp hết mực" (modulo counter ÷ định lượng).
-- `nhom`: muc | trong (có thể mở rộng sau). `loai` (counter theo) nay nhận thêm 'tong' (bw+mau)
-- cho trống đen máy màu — chỉ là giá trị chuỗi, KHÔNG cần đổi schema.

ALTER TABLE public.soct_muc_may_thue
  ADD COLUMN IF NOT EXISTS nhom TEXT NOT NULL DEFAULT 'muc';  -- muc | trong


-- MIGRATION 90: Dung lượng HỘP THEO MÁY (factory) cho mực/vật tư máy thuê.
-- Hộp factory (lắp lúc lắp máy) thường nhỏ hơn hộp thay (vd Fuji ~9.000 vs ~24.000).
-- NULL = dùng như dinh_luong (công thức rút gọn về cũ). Engine: hộp 1 = dinh_luong_dau, hộp sau = dinh_luong.
ALTER TABLE public.soct_muc_may_thue
  ADD COLUMN IF NOT EXISTS dinh_luong_dau NUMERIC;


-- MIGRATION 91: Nhật ký xuất chứng từ theo phiếu (BBBG/BBGĐ).
CREATE TABLE IF NOT EXISTS public.soct_chung_tu_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES public.soct_cong_viec(id) ON DELETE CASCADE,
  loai TEXT NOT NULL, mau TEXT, mau_label TEXT, nguoi_id UUID, nguoi_ten TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chung_tu_log_job ON public.soct_chung_tu_log (job_id, created_at DESC);


-- MIGRATION 92: Đăng ký Web Push (thông báo trình duyệt cho kthc).
CREATE TABLE IF NOT EXISTS public.soct_push_sub (
  endpoint TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.soct_users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_sub_user ON public.soct_push_sub (user_id);
-- MIGRATION 93: Chăm sóc khách hàng (CSKH) — Giai đoạn 1.
-- Nền là khách cụm (soct_khach_cum) + cho admin thêm KHÁCH TIỀM NĂNG (mới). Nhật ký chăm sóc dùng chung.
-- Office dùng chung (chưa gán người phụ trách). Tab: Sổ công tác › Chăm sóc KH (admin-only mặc định).

-- Khách tiềm năng (khách mới admin tự thêm). Khách cụm KHÔNG lưu ở đây (lấy trực tiếp từ soct_khach_cum).
CREATE TABLE IF NOT EXISTS public.soct_cskh_khach (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ten_khach_hang TEXT NOT NULL,
  nguoi_lien_he TEXT,
  dien_thoai    TEXT,
  email         TEXT,
  dia_chi       TEXT,
  nguon         TEXT,                         -- nguồn: giới thiệu / tự tìm / sự kiện / khác
  trang_thai    TEXT NOT NULL DEFAULT 'moi',  -- pipeline: moi | dang_tiep_can | thanh_khach | khong_thanh
  ghi_chu       TEXT,
  an            BOOLEAN NOT NULL DEFAULT false,
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Nhật ký chăm sóc — gắn với khách cụm (ma_khach_cum) HOẶC khách tiềm năng (tiem_nang_id), đúng 1 trong 2.
CREATE TABLE IF NOT EXISTS public.soct_cskh_log (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ma_khach_cum TEXT,                          -- khi chăm sóc khách CỤM
  tiem_nang_id BIGINT REFERENCES public.soct_cskh_khach(id) ON DELETE CASCADE, -- khi chăm sóc khách tiềm năng
  ngay         DATE NOT NULL DEFAULT current_date,
  kenh         TEXT,                          -- Điện thoại | Zalo | Email | Onsite | Khác
  noi_dung     TEXT,
  ket_qua      TEXT,
  viec_tiep    TEXT,
  ngay_hen     DATE,                          -- hẹn làm việc tiếp theo (để nhắc)
  nguoi_id     UUID,
  nguoi_ten    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cskh_log_cum ON public.soct_cskh_log (ma_khach_cum);
CREATE INDEX IF NOT EXISTS idx_cskh_log_tn  ON public.soct_cskh_log (tiem_nang_id);
CREATE INDEX IF NOT EXISTS idx_cskh_log_hen ON public.soct_cskh_log (ngay_hen);

-- Migration 114: Công tắc phân quyền Tra cứu hàng hóa & Lập BBGĐ máy thuê cho KTV trên /ktv
ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_tra_kho BOOLEAN NOT NULL DEFAULT false;

-- Migration 115: Tách độc lập 3 quyền /ktv (can_quet_bao_tri, can_bbgd_thue, can_tra_kho)
ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_bbgd_thue BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_quet_bao_tri BOOLEAN NOT NULL DEFAULT true;
UPDATE public.soct_users
  SET can_bbgd_thue = true
  WHERE role = 'ktv' AND can_tra_kho = true;

-- Migration 123: Phân công duyệt nghỉ phép đích danh theo từng nhân sự
ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS nguoi_duyet_phep_id UUID REFERENCES public.soct_users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_users_nguoi_duyet_phep
  ON public.soct_users(nguoi_duyet_phep_id)
  WHERE nguoi_duyet_phep_id IS NOT NULL;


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

ALTER TABLE public.soct_cr_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_install_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_printers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_cr_alerts ENABLE ROW LEVEL SECURITY;

INSERT INTO public.soct_cau_hinh (khoa, gia_tri)
VALUES
  ('cr_telegram_config', '{"enabled":true,"chatId":"","alertOfflineHours":48,"alertCounterDrop":true,"sendOnScheduleClose":true}'),
  ('cr_role_permissions', '{}')
ON CONFLICT (khoa) DO NOTHING;


-- Migration 125: Neo Trạm Agent (soct_cr_agents) trực tiếp vào Điểm máy Sổ công tác (soct_khach_hang)
ALTER TABLE public.soct_cr_agents
  ADD COLUMN IF NOT EXISTS khach_hang_id uuid REFERENCES public.soct_khach_hang(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_soct_cr_agents_kh
  ON public.soct_cr_agents (khach_hang_id)
  WHERE khach_hang_id IS NOT NULL;


-- Migration 126: Công tắc bật/tắt Counter Reader cho từng KTV trên /ktv
ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_counter_reader BOOLEAN NOT NULL DEFAULT false;

-- ============================================================================
-- Migration 127: Trạng thái từng dòng vật tư Biên bản giám định
-- ============================================================================
ALTER TABLE public.soct_giam_dinh_vat_tu
  ADD COLUMN IF NOT EXISTS trang_thai text NOT NULL DEFAULT 'cho_thay',
  ADD COLUMN IF NOT EXISTS ngay_thay date,
  ADD COLUMN IF NOT EXISTS so_report text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'soct_giam_dinh_vat_tu_trang_thai_check'
  ) THEN
    ALTER TABLE public.soct_giam_dinh_vat_tu
      ADD CONSTRAINT soct_giam_dinh_vat_tu_trang_thai_check
      CHECK (trang_thai IN ('cho_thay', 'da_thay', 'khong_thay'));
  END IF;
END $$;

UPDATE public.soct_giam_dinh_vat_tu vt
SET
  trang_thai = 'da_thay',
  ngay_thay = COALESCE(vt.ngay_thay, gd.ngay_thay),
  so_report = COALESCE(vt.so_report, gd.so_report)
FROM public.soct_giam_dinh gd
WHERE vt.id_giam_dinh = gd.id
  AND gd.da_thay = true
  AND vt.trang_thai = 'cho_thay';

-- =============================================================================
-- supabase_migration_128_price_3_decimals.sql
-- =============================================================================
ALTER TABLE public.soct_khach_hang
  ALTER COLUMN phi_thue_thang TYPE NUMERIC(18, 3),
  ALTER COLUMN don_gia_bw     TYPE NUMERIC(18, 3),
  ALTER COLUMN don_gia_mau    TYPE NUMERIC(18, 3);

ALTER TABLE public.soct_thue_cpc_hop_dong_khung
  ALTER COLUMN phi_co_ban  TYPE NUMERIC(18, 3),
  ALTER COLUMN don_gia_bw  TYPE NUMERIC(18, 3),
  ALTER COLUMN don_gia_mau TYPE NUMERIC(18, 3),
  ALTER COLUMN card_reader TYPE NUMERIC(18, 3);

ALTER TABLE public.soct_kho_hang
  ALTER COLUMN gia_niem_yet  TYPE NUMERIC(18, 3),
  ALTER COLUMN gia_nhan_vien TYPE NUMERIC(18, 3),
  ALTER COLUMN gia_quan_ly   TYPE NUMERIC(18, 3);

ALTER TABLE public.soct_hang_hoa
  ALTER COLUMN don_gia_niem_yet TYPE NUMERIC(18, 3);

ALTER TABLE public.soct_lenh_xuat_ct
  ALTER COLUMN don_gia    TYPE NUMERIC(18, 3),
  ALTER COLUMN thanh_tien TYPE NUMERIC(18, 3);

UPDATE public.soct_cong_viec
SET vat_tu_goc = NULL
WHERE trang_thai_hd IN ('Chưa hóa đơn', 'Đã báo giá')
  AND vat_tu_goc IS NOT NULL;


-- =====================================================================
-- Migration 129: Mở rộng loại cảnh báo soct_cr_alerts cho mực & vật tư
-- =====================================================================
ALTER TABLE public.soct_cr_alerts
  DROP CONSTRAINT IF EXISTS soct_cr_alerts_type_check;

ALTER TABLE public.soct_cr_alerts
  ADD CONSTRAINT soct_cr_alerts_type_check
  CHECK (type IN ('offline', 'counter_drop', 'new_site', 'low_toner', 'supply_alert'));


-- =====================================================================
-- Migration 130: Ephemeral Print & Scan SMB Deployment Sessions
-- =====================================================================
-- Migration 130: Ephemeral Print & Scan SMB Deployment Sessions (Zero-Retention)
-- Du lieu phien & danh sach PC chi ton tai tam thoi trong buoi cai dat,
-- XOA CUNG (DELETE + ON DELETE CASCADE) ngay sau khi xuat CSV hoac tu dong khi het han.

CREATE TABLE IF NOT EXISTS soct_pd_sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  short_code        TEXT NOT NULL,
  report_secret     TEXT NOT NULL,
  created_by        UUID NOT NULL REFERENCES soct_users(id) ON DELETE CASCADE,
  site_label        TEXT NOT NULL DEFAULT '',
  printers_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  scan_config_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  sealed_scan_pass  TEXT,
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_soct_pd_sessions_code
  ON soct_pd_sessions (short_code);

CREATE INDEX IF NOT EXISTS idx_soct_pd_sessions_expires
  ON soct_pd_sessions (expires_at);

CREATE TABLE IF NOT EXISTS soct_pd_machines (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id        UUID NOT NULL REFERENCES soct_pd_sessions(id) ON DELETE CASCADE,
  machine_key       TEXT NOT NULL,
  display_name      TEXT NOT NULL,
  hostname          TEXT NOT NULL,
  ip_address        TEXT NOT NULL DEFAULT '',
  mac_address       TEXT NOT NULL DEFAULT '',
  local_scan_path   TEXT NOT NULL DEFAULT '',
  share_name        TEXT NOT NULL DEFAULT '',
  print_ok          BOOLEAN NOT NULL DEFAULT false,
  scan_ok           BOOLEAN NOT NULL DEFAULT false,
  error_note        TEXT NOT NULL DEFAULT '',
  reported_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, machine_key)
);

CREATE INDEX IF NOT EXISTS idx_soct_pd_machines_session
  ON soct_pd_machines (session_id, reported_at DESC);

ALTER TABLE soct_pd_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE soct_pd_machines ENABLE ROW LEVEL SECURITY;

-- =====================================================================
-- Migration 131: Per-KTV toggle can_print_deploy
-- =====================================================================
-- Migration 131: Per-KTV toggle for Print & Scan SMB Deployment (/deploy)
-- Mirror soct_users.can_counter_reader (mig 126): Admin enables per KTV in Há»‡ thá»‘ng > TÃ i khoáº£n.

ALTER TABLE public.soct_users
  ADD COLUMN IF NOT EXISTS can_print_deploy BOOLEAN NOT NULL DEFAULT false;



-- ============================================================
-- MIGRATION 132: Cho phép vat_thue_cpc nhận NULL (= Theo thuế VAT mặc định hệ thống)
-- ============================================================
ALTER TABLE public.soct_khach_hang
    ALTER COLUMN vat_thue_cpc DROP DEFAULT;

ALTER TABLE public.soct_thue_cpc_hop_dong_khung
    ALTER COLUMN vat_thue_cpc DROP NOT NULL,
    ALTER COLUMN vat_thue_cpc DROP DEFAULT;


-- ============================================================
-- MIGRATION 133: Cổng tra cứu Counter cô lập cho Khách hàng
-- ============================================================
ALTER TABLE public.soct_cr_agents
    ADD COLUMN IF NOT EXISTS portal_token TEXT,
    ADD COLUMN IF NOT EXISTS portal_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS portal_show_toner BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS portal_show_logs BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS portal_updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_soct_cr_agents_portal_token
    ON public.soct_cr_agents (portal_token)
    WHERE portal_token IS NOT NULL;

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
