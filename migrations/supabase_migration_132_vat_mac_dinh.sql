-- MIGRATION 132: Cho phép vat_thue_cpc nhận NULL (= Theo thuế VAT mặc định hệ thống — Cách A)
-- Idempotent, không làm thay đổi dữ liệu các bảng kê hay đơn giá hiện có.

ALTER TABLE public.soct_khach_hang
    ALTER COLUMN vat_thue_cpc DROP DEFAULT;

ALTER TABLE public.soct_thue_cpc_hop_dong_khung
    ALTER COLUMN vat_thue_cpc DROP NOT NULL,
    ALTER COLUMN vat_thue_cpc DROP DEFAULT;
