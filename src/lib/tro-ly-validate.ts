export const TROLY_TOOL_LABELS: Readonly<Record<string, string>> = {
  tonKho: 'Tồn kho',
  datHang: 'Đặt hàng',
  donHang: 'Đơn đặt hàng',
  congNo: 'Công nợ',
  giamDinh: 'Giám định',
  baoTri: 'Bảo trì',
  thueCpc: 'Thuê/CPC',
  counter: 'Lấy counter',
  counterMay: 'Counter máy',
  giaBan: 'Giá bán',
  phieu: 'Số phiếu',
  congViec: 'Công việc',
  vatTuMay: 'Vật tư máy',
  khachHang: 'Khách hàng',
  none: 'Không rõ',
}

export function isValidTroLyTool(v: unknown): v is string {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TROLY_TOOL_LABELS, v)
}

/** Chuẩn hóa không dấu, chữ thường, gom khoảng trắng — khớp luật nạp của src/lib/ai/tro-ly.ts. */
export function normAliasText(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function validateAliasInput(
  tuKhoaRaw: unknown,
  moRongRaw: unknown
): { ok: true; tu_khoa: string; mo_rong: string } | { ok: false; error: string } {
  const tu_khoa = normAliasText(tuKhoaRaw)
  const mo_rong = String(moRongRaw ?? '').replace(/\s+/g, ' ').trim()

  if (!tu_khoa || !mo_rong) {
    return { ok: false, error: 'Vui lòng nhập đầy đủ từ khóa và cụm từ mở rộng.' }
  }
  if (tu_khoa.length > 80) {
    return { ok: false, error: 'Từ khóa tối đa 80 ký tự.' }
  }
  if (mo_rong.length > 200) {
    return { ok: false, error: 'Cụm từ mở rộng tối đa 200 ký tự.' }
  }
  const moRongNorm = normAliasText(mo_rong)
  if (!moRongNorm || moRongNorm.length <= tu_khoa.length) {
    return {
      ok: false,
      error:
        'Cụm từ mở rộng (sau bỏ dấu) phải dài hơn từ khóa viết tắt (VD: "tccb" → "Tổ chức cán bộ"), nếu không Trợ lý AI sẽ bỏ qua.',
    }
  }
  return { ok: true, tu_khoa, mo_rong }
}

/** Gợi ý từ khóa ban đầu từ `tham_so` JSON của câu hỏi trượt khi bấm "+ Biệt danh". */
export function extractAliasHint(thamSo: string | null | undefined): string {
  if (!thamSo) return ''
  try {
    const obj = JSON.parse(thamSo) as Record<string, unknown>
    for (const k of ['khach', 'dia_chi', 'nha_cung_cap', 'ma_hang']) {
      const v = typeof obj[k] === 'string' ? obj[k].trim() : ''
      if (v && v.length <= 40) return normAliasText(v)
    }
  } catch {
    // bỏ qua JSON không hợp lệ
  }
  return ''
}
