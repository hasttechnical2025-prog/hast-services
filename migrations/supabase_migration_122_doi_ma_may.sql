-- Migration 122: Đổi mã điểm máy có CASCADE (chuẩn hóa mã tạm → mã chuẩn)
-- Bối cảnh: tech_admin đi hiện trường tạo mã tạm; sau phát sinh công nợ cần chuẩn hóa.
-- Mã máy được tham chiếu 2 kiểu: (a) theo id_khach_hang (phiếu/HĐBT/Thuê-CPC — tự đúng),
-- (b) theo CHUỖI ma_may ở nhiều bảng (soct_bao_tri, soct_cskh_*, soct_giam_dinh,
--     soct_hdbt_may snapshot, soct_cong_viec snapshot, soct_muc_canh_bao_ack,
--     soct_phieu_de_nghi, soct_cong_viec_luot...). Đổi mã phải đồng bộ (b) nếu không
--     lịch sử theo mã cũ sẽ "mồ côi".
-- Cách làm: GIỮ NGUYÊN id của điểm máy, chỉ UPDATE ma_may cũ -> mới trên MỌI bảng
-- public.soct_* có cột ma_may (quét động qua information_schema -> tự phủ cả bảng tương lai).
-- Idempotent: CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.doi_ma_may(p_old text, p_new text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r        record;
  v_rows   bigint;
  v_total  bigint := 0;
  v_tables jsonb  := '[]'::jsonb;
  v_old    text   := p_old;              -- khớp đúng giá trị đang lưu (không trim để tránh lệch)
  v_new    text   := btrim(coalesce(p_new, ''));
BEGIN
  IF v_old IS NULL OR btrim(v_old) = '' THEN
    RAISE EXCEPTION 'Mã cũ không được trống';
  END IF;
  IF v_new = '' THEN
    RAISE EXCEPTION 'Mã mới không được trống';
  END IF;
  IF v_new = v_old THEN
    RAISE EXCEPTION 'Mã mới trùng mã cũ, không có gì để đổi';
  END IF;

  -- Điểm máy mã cũ phải tồn tại
  IF NOT EXISTS (SELECT 1 FROM public.soct_khach_hang WHERE ma_may = v_old) THEN
    RAISE EXCEPTION 'Không tìm thấy điểm máy có mã "%"', v_old;
  END IF;

  -- Mã mới chưa được dùng bởi điểm máy KHÁC (soct_khach_hang.ma_may là UNIQUE)
  IF EXISTS (SELECT 1 FROM public.soct_khach_hang WHERE ma_may = v_new) THEN
    RAISE EXCEPTION 'Mã mới "%" đã tồn tại ở một điểm máy khác', v_new;
  END IF;

  -- Cascade: cập nhật mọi bảng soct_* có cột ma_may
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name  = 'ma_may'
      AND c.table_name LIKE 'soct\_%'
      AND t.table_type   = 'BASE TABLE'     -- chỉ bảng thực, bỏ qua view (nếu có)
    ORDER BY c.table_name
  LOOP
    EXECUTE format('UPDATE public.%I SET ma_may = %L WHERE ma_may = %L', r.table_name, v_new, v_old);
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows > 0 THEN
      v_total  := v_total + v_rows;
      v_tables := v_tables || jsonb_build_object('bang', r.table_name, 'so_dong', v_rows);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ma_cu',     v_old,
    'ma_moi',    v_new,
    'tong_dong', v_total,
    'chi_tiet',  v_tables
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.doi_ma_may(text, text) TO service_role;
