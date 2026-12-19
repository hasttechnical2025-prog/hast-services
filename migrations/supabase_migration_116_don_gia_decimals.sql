-- Migration 116: Nới rộng độ chính xác thập phân cho đơn giá hóa đơn (từ 2 -> tối đa 6 chữ số thập phân)
-- Lý do: Khi chia ngược từ giá sau VAT (đặc biệt với số lượng lớn như CPC / hàng số lượng nhiều),
-- đơn giá trước VAT cần 3-5 chữ số thập phân để M-Invoice tính ra tổng khớp từng đồng, không lệch 1đ.
-- An toàn & idempotent: NUMERIC(20, 6) có 14 chữ số nguyên (>= 13 cũ) và 6 chữ số thập phân, không mất dữ liệu cũ.

ALTER TABLE public.soct_chi_tiet_vat_tu
  ALTER COLUMN don_gia TYPE NUMERIC(20, 6),
  ALTER COLUMN thanh_tien TYPE NUMERIC(20, 6);

ALTER TABLE public.soct_ten_hang_rieng
  ALTER COLUMN don_gia TYPE NUMERIC(20, 6);
