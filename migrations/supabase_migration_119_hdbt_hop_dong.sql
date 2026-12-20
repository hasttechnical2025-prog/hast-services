-- Migration 119: Kiến trúc Bảo trì 2 lớp — Hợp đồng bảo trì (soct_hdbt) & Máy trong HĐ (soct_hdbt_may)
-- Mục đích:
--   1. Tách thông tin vận hành Hợp đồng Bảo trì (kỳ vắt ngang 2 năm, tái ký lưu lịch sử, tạm hoãn cả HĐ,
--      lịch bảo trì/tạm dừng lẻ từng máy, đơn giá & số tháng phí BT) khỏi bảng Danh mục gốc `soct_khach_hang`.
--   2. Tự động backfill toàn bộ máy HĐBT / MF hiện có từ `soct_khach_hang` sang 2 bảng mới (chạy lại an toàn).
--   3. KHÔNG xóa bất kỳ cột cũ nào trên `soct_khach_hang` (giữ dự phòng đối chiếu & rollback 1 lệnh).

CREATE TABLE IF NOT EXISTS public.soct_hdbt (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ma_khach_cum        TEXT REFERENCES public.soct_khach_cum(ma_khach_hang) ON DELETE SET NULL,
  ten_khach_hien_thi  TEXT,                                   -- dự phòng nếu máy cũ chưa gán cụm
  loai_hd             TEXT NOT NULL DEFAULT 'HĐBT' CHECK (loai_hd IN ('HĐBT', 'MF')),
  so_hddv             TEXT,                                   -- có thể trống (trạng thái "Chờ số HĐ")
  ngay_ky_hddv        DATE,                                   -- ngày ký HĐ (in dòng hóa đơn; trống = lấy ngay_bat_dau)
  ngay_bat_dau        DATE NOT NULL,                          -- ngày bắt đầu kỳ HĐ (vd 2026-07-01)
  ngay_ket_thuc       DATE NOT NULL,                          -- ngày kết thúc kỳ HĐ (vd 2027-06-30)
  tam_hoan_tu_thang   TEXT,                                   -- 'YYYY-MM' tạm hoãn cả HĐ (chỉ Admin)
  tam_hoan_den_thang  TEXT,                                   -- 'YYYY-MM' (NULL = tạm hoãn vô hạn tới hết kỳ)
  ghi_chu             TEXT,
  trang_thai          TEXT NOT NULL DEFAULT 'hieu_luc' CHECK (trang_thai IN ('hieu_luc', 'ket_thuc')),
  ky_truoc_id         UUID REFERENCES public.soct_hdbt(id) ON DELETE SET NULL,
  created_by          UUID REFERENCES public.soct_users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hdbt_cum ON public.soct_hdbt(ma_khach_cum);
CREATE INDEX IF NOT EXISTS idx_hdbt_tt  ON public.soct_hdbt(trang_thai);
CREATE INDEX IF NOT EXISTS idx_hdbt_end ON public.soct_hdbt(ngay_ket_thuc);

CREATE TABLE IF NOT EXISTS public.soct_hdbt_may (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hdbt_id             UUID NOT NULL REFERENCES public.soct_hdbt(id) ON DELETE CASCADE,
  id_khach_hang       UUID NOT NULL REFERENCES public.soct_khach_hang(id) ON DELETE CASCADE,
  ma_may              TEXT NOT NULL,
  thang_bao_tri       TEXT,                                   -- NULL/rỗng = hằng tháng; vd '2,4,6,8,10,12'
  bat_dau_tu_thang    TEXT,                                   -- 'YYYY-MM' máy lắp bổ sung giữa kỳ
  tam_dung_tu_thang   TEXT,                                   -- 'YYYY-MM' máy hỏng/bỏ giữa kỳ
  tam_dung_den_thang  TEXT,                                   -- 'YYYY-MM' (NULL = dừng tới hết kỳ)
  ghi_chu_bao_tri     TEXT,                                   -- lý do tạm dừng / ghi chú máy
  don_gia_bt          NUMERIC(15, 5),                         -- đơn giá/máy/năm chưa VAT (Office nhập)
  so_thang_bt         INTEGER CHECK (so_thang_bt IS NULL OR (so_thang_bt >= 0 AND so_thang_bt <= 24)),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_hdbt_may UNIQUE (hdbt_id, id_khach_hang)
);

CREATE INDEX IF NOT EXISTS idx_hdbt_may_hdbt ON public.soct_hdbt_may(hdbt_id);
CREATE INDEX IF NOT EXISTS idx_hdbt_may_ma   ON public.soct_hdbt_may(ma_may);
CREATE INDEX IF NOT EXISTS idx_hdbt_may_kh   ON public.soct_hdbt_may(id_khach_hang);

ALTER TABLE public.soct_hdbt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soct_hdbt_may ENABLE ROW LEVEL SECURITY;

-- Backfill tự động 1 lần duy nhất từ soct_khach_hang (chỉ chạy khi soct_hdbt đang rỗng)
DO $$
DECLARE
  rec RECORD;
  v_hdbt_id UUID;
  v_end DATE;
  v_start DATE;
  v_cum TEXT;
  v_default_end DATE := (date_trunc('year', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date + interval '1 year - 1 day')::date;
BEGIN
  IF EXISTS (SELECT 1 FROM public.soct_hdbt LIMIT 1) THEN
    RETURN;
  END IF;

  FOR rec IN
    WITH base AS (
      SELECT
        kh.*,
        trim(kh.loai_hd) AS loai_clean,
        CASE
          WHEN coalesce(trim(kh.so_hddv), '') <> ''
            THEN trim(kh.loai_hd) || '|HD:' || trim(kh.so_hddv)
          WHEN coalesce(trim(kh.ma_khach_cum), '') <> ''
            THEN trim(kh.loai_hd) || '|CUM:' || trim(kh.ma_khach_cum) || '|' || coalesce(kh.ngay_het_han_hdbt::text, 'NONE')
          ELSE trim(kh.loai_hd) || '|LE:' || lower(trim(coalesce(kh.ten_khach_hang, kh.ma_may))) || '|' || coalesce(kh.ngay_het_han_hdbt::text, 'NONE')
        END AS grp_key
      FROM public.soct_khach_hang kh
      WHERE trim(coalesce(kh.loai_hd, '')) IN ('HĐBT', 'MF')
        AND coalesce(trim(kh.ma_may), '') <> ''
    )
    SELECT
      grp_key,
      min(loai_clean) AS loai_hd,
      max(nullif(trim(ma_khach_cum), '')) AS ma_khach_cum,
      min(ten_khach_hang) AS ten_khach_hang,
      max(nullif(trim(so_hddv), '')) AS so_hddv,
      min(ngay_ky_hddv) AS ngay_ky_hddv,
      max(ngay_het_han_hdbt) AS ngay_het_han_hdbt,
      min(nullif(trim(tam_hoan_cum_tu_thang), '')) AS tam_hoan_tu,
      max(nullif(trim(tam_hoan_cum_den_thang), '')) AS tam_hoan_den
    FROM base
    GROUP BY grp_key
  LOOP
    v_end := coalesce(rec.ngay_het_han_hdbt, v_default_end);
    v_start := coalesce(rec.ngay_ky_hddv, (v_end - interval '1 year' + interval '1 day')::date);
    IF v_start > v_end THEN
      v_start := (v_end - interval '1 year' + interval '1 day')::date;
    END IF;

    -- Đảm bảo ma_khach_cum tồn tại trong soct_khach_cum trước khi gán FK
    v_cum := NULL;
    IF rec.ma_khach_cum IS NOT NULL THEN
      SELECT ma_khach_hang INTO v_cum
      FROM public.soct_khach_cum
      WHERE ma_khach_hang = rec.ma_khach_cum
      LIMIT 1;
    END IF;

    INSERT INTO public.soct_hdbt (
      ma_khach_cum, ten_khach_hien_thi, loai_hd, so_hddv, ngay_ky_hddv,
      ngay_bat_dau, ngay_ket_thuc, tam_hoan_tu_thang, tam_hoan_den_thang, trang_thai
    ) VALUES (
      v_cum,
      rec.ten_khach_hang,
      rec.loai_hd,
      rec.so_hddv,
      rec.ngay_ky_hddv,
      v_start,
      v_end,
      rec.tam_hoan_tu,
      rec.tam_hoan_den,
      'hieu_luc'
    )
    RETURNING id INTO v_hdbt_id;

    INSERT INTO public.soct_hdbt_may (
      hdbt_id, id_khach_hang, ma_may, thang_bao_tri, bat_dau_tu_thang,
      tam_dung_tu_thang, tam_dung_den_thang, ghi_chu_bao_tri, don_gia_bt, so_thang_bt
    )
    SELECT
      v_hdbt_id,
      kh.id,
      trim(kh.ma_may),
      nullif(trim(kh.thang_bao_tri), ''),
      nullif(trim(kh.bat_dau_tu_thang), ''),
      nullif(trim(kh.tam_dung_tu_thang), ''),
      nullif(trim(kh.tam_dung_den_thang), ''),
      nullif(trim(kh.ghi_chu_bao_tri), ''),
      kh.don_gia_bt,
      kh.so_thang_bt
    FROM public.soct_khach_hang kh
    WHERE trim(coalesce(kh.loai_hd, '')) IN ('HĐBT', 'MF')
      AND coalesce(trim(kh.ma_may), '') <> ''
      AND (
        CASE
          WHEN coalesce(trim(kh.so_hddv), '') <> ''
            THEN trim(kh.loai_hd) || '|HD:' || trim(kh.so_hddv)
          WHEN coalesce(trim(kh.ma_khach_cum), '') <> ''
            THEN trim(kh.loai_hd) || '|CUM:' || trim(kh.ma_khach_cum) || '|' || coalesce(kh.ngay_het_han_hdbt::text, 'NONE')
          ELSE trim(kh.loai_hd) || '|LE:' || lower(trim(coalesce(kh.ten_khach_hang, kh.ma_may))) || '|' || coalesce(kh.ngay_het_han_hdbt::text, 'NONE')
        END
      ) = rec.grp_key
    ON CONFLICT (hdbt_id, id_khach_hang) DO NOTHING;
  END LOOP;
END $$;
