import { isValidUuid } from './users-validate'

export type DanhMucNhomDef = {
  key: string
  label: string
  desc: string
}

export const DANH_MUC_NHOMS: readonly DanhMucNhomDef[] = [
  {
    key: 'loai_cong_viec',
    label: 'Loại công việc',
    desc: 'Dùng trong dropdown Loại công việc khi tạo/sửa phiếu ở Sổ công tác.',
  },
  {
    key: 'loai_hd',
    label: 'Loại hợp đồng',
    desc: 'Dùng ở Khách hàng (Điểm máy) để phân loại HĐBT, MF, Máy thuê, Máy CPC…',
  },
  {
    key: 'ktv_giam_dinh',
    label: 'KTV giám định',
    desc: 'Dùng trong dropdown chọn KTV lập biên bản ở mục Theo dõi máy › Giám định.',
  },
  {
    key: 'tinh_trang_may',
    label: 'Tình trạng máy',
    desc: 'Dùng trong dropdown Tình trạng máy ở mục Theo dõi máy › Giám định.',
  },
  {
    key: 'tinh_trang_bao_cao',
    label: 'Tình trạng báo cáo KTV',
    desc: 'Dùng để gắn nhãn tình trạng báo cáo cuối ngày của KTV.',
  },
  {
    key: 'nv_kinh_doanh',
    label: 'NV Kinh doanh',
    desc: 'Dùng ở Khách hàng & Đơn giá khung để gắn nhân viên kinh doanh phụ trách.',
  },
  {
    key: 'nha_cung_cap',
    label: 'Nhà cung cấp',
    desc: 'Dùng trong dropdown Nhà cung cấp ở Kho hàng › Đặt hàng và Tồn kho.',
  },
  {
    key: 'hang',
    label: 'Hãng máy',
    desc: 'Dùng để phân loại hãng máy/vật tư ở Kho hàng, Giá niêm yết và Khách hàng.',
  },
  {
    key: 'kho_may',
    label: 'Kho máy',
    desc: 'Dùng cho danh sách vị trí kho ở Kho hàng › Kho máy thuê.',
  },
] as const

const VALID_NHOM_SET = new Set<string>(DANH_MUC_NHOMS.map((n) => n.key))
const NHOM_LABEL_MAP = new Map<string, string>(DANH_MUC_NHOMS.map((n) => [n.key, n.label]))

/**
 * Các giá trị "hệ thống" gắn cứng với logic tự động trong app:
 * - loai_hd: HĐBT/MF (quét sổ bảo trì, mirror HĐBT), Máy thuê/Máy CPC (Kho máy thuê, Thuê/CPC, tự bật MF)
 * - loai_cong_viec: Hỗ trợ online (luật KM = 0 trong km-rule.ts)
 */
export const SYSTEM_VALUES_BY_NHOM: Readonly<Record<string, readonly string[]>> = {
  loai_hd: ['HĐBT', 'MF', 'Máy thuê', 'Máy CPC'],
  loai_cong_viec: ['Hỗ trợ online'],
}

export function isValidNhom(nhom: unknown): nhom is string {
  return typeof nhom === 'string' && VALID_NHOM_SET.has(nhom)
}

export function nhomLabel(nhom: string): string {
  return NHOM_LABEL_MAP.get(nhom) || nhom
}

export function isSystemDanhMucValue(nhom: string, giaTri: string): boolean {
  const list = SYSTEM_VALUES_BY_NHOM[nhom]
  if (!list) return false
  const norm = giaTri.trim().toLowerCase()
  return list.some((v) => v.toLowerCase() === norm)
}

export function validateGiaTri(
  v: unknown
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string') return { ok: false, error: 'Giá trị không hợp lệ.' }
  const clean = v.trim()
  if (!clean) return { ok: false, error: 'Giá trị không được để trống.' }
  if (clean.length > 120) return { ok: false, error: 'Giá trị tối đa 120 ký tự.' }
  return { ok: true, value: clean }
}

export function validateReorderIds(
  ids: unknown
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(ids) || ids.length === 0) {
    return { ok: false, error: 'Thiếu danh sách thứ tự.' }
  }
  if (ids.length > 500) {
    return { ok: false, error: 'Danh sách sắp xếp quá lớn.' }
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of ids) {
    if (!isValidUuid(raw)) {
      return { ok: false, error: 'Danh sách thứ tự chứa ID không hợp lệ.' }
    }
    const id = raw.trim()
    if (seen.has(id)) {
      return { ok: false, error: 'Danh sách thứ tự chứa ID bị trùng.' }
    }
    seen.add(id)
    out.push(id)
  }
  return { ok: true, value: out }
}
