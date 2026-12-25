-- Migration 128: Chuẩn hóa độ chính xác đơn giá về 3 chữ số thập phân toàn app (nới các cột NUMERIC(15,2) -> NUMERIC(18,3))
-- và dọn bản chụp vat_tu_goc tồn đọng trên các phiếu đã quay về Công nợ (Chưa hóa đơn / Đã báo giá).
-- An toàn & idempotent: NUMERIC(18,3) có 15 chữ số nguyên (>= 13 cũ) và 3 chữ số thập phân, không mất dữ liệu cũ.
-- Giữ nguyên NUMERIC(20,6) của soct_chi_tiet_vat_tu / soct_ten_hang_rieng và NUMERIC(15,5) của soct_hdbt_may
-- để bảo toàn nguyên vẹn hóa đơn lịch sử đã xuất; app/API chuẩn hóa làm tròn tối đa 3 chữ số thập phân.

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

-- Dọn bản chụp vat_tu_goc tồn đọng trên các phiếu đang ở Công nợ (chưa lên Kanban)
-- để lần đẩy Kanban tiếp theo luôn chụp lại đúng đơn giá hiện tại.
UPDATE public.soct_cong_viec
SET vat_tu_goc = NULL
WHERE trang_thai_hd IN ('Chưa hóa đơn', 'Đã báo giá')
  AND vat_tu_goc IS NOT NULL;
