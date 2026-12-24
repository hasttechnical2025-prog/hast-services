-- Migration 127: Theo dõi trạng thái thay từng dòng vật tư trong Biên bản giám định (soct_giam_dinh_vat_tu)
-- Hỗ trợ thay nhiều đợt (một phần), thay mã tương đương và đánh dấu "Khách không thay" cho phần còn lại.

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

-- Backfill dữ liệu cũ: các biên bản đã đóng (da_thay = true) đồng bộ trạng thái xuống toàn bộ dòng vật tư
UPDATE public.soct_giam_dinh_vat_tu vt
SET
  trang_thai = 'da_thay',
  ngay_thay = COALESCE(vt.ngay_thay, gd.ngay_thay),
  so_report = COALESCE(vt.so_report, gd.so_report)
FROM public.soct_giam_dinh gd
WHERE vt.id_giam_dinh = gd.id
  AND gd.da_thay = true
  AND vt.trang_thai = 'cho_thay';
