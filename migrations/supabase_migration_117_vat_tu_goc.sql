-- Migration 117: Lưu bản chụp vật tư gốc (vat_tu_goc) khi đẩy phiếu Công nợ sang Kanban
-- Mục đích:
--   1. Cho phép bấm "Về giá gốc" ở Kanban Cột 1 nếu lỡ sửa / áp mẫu / nhập Excel nhầm.
--   2. Khi Thu hồi thẻ về Công nợ, cho phép khôi phục nguyên trạng giá/tên/ĐVT/thứ tự gốc trước khi đẩy.
-- Cấu trúc JSONB: [{ id, don_gia, thanh_tien, ten_hang_hd, don_vi_tinh, thu_tu }]
-- NULL = chưa chụp (tự chụp 1 lần duy nhất khi đẩy từ Công nợ hoặc trước lần sửa đầu tiên trên Cột 1).

ALTER TABLE public.soct_cong_viec
  ADD COLUMN IF NOT EXISTS vat_tu_goc JSONB;
