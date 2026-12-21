// Helper thuần cho Cài đặt hệ thống (validate số/tọa độ/phương tiện/ngày lễ + diff cấu hình + format audit).
import { type PhuongTien } from '@/lib/km-rule'

export type IntRule = {
  label: string
  min: number
  max: number
  def: number
}

export const INT_CFG_RULES: Record<string, IntRule> = {
  repeat_ngay: { label: 'Cửa sổ "đã sửa gần đây" (ngày)', min: 0, max: 3650, def: 30 },
  hdbt_canh_bao_thang: { label: 'Cảnh báo HĐBT trước (tháng)', min: 0, max: 60, def: 2 },
  nguong_ton_thap: { label: 'Ngưỡng tồn thấp', min: 0, max: 100000, def: 0 },
  phieu_cung_canh_bao_ngay: { label: 'Cảnh báo trễ nộp phiếu (ngày)', min: 0, max: 365, def: 3 },
  counter_bao_truoc_ngay: { label: 'Báo trước hạn lấy counter (ngày)', min: 0, max: 31, def: 3 },
  counter_chuyen_ky_ngay: { label: 'Ngày chuyển kỳ counter', min: 1, max: 31, def: 20 },
  muc_canh_bao_con_trang: { label: 'Cảnh báo sắp hết mực (trang)', min: 0, max: 1000000, def: 2000 },
  bao_cao_cho_phep_ngay: { label: 'KTV nộp báo cáo trễ tối đa (ngày)', min: 0, max: 365, def: 7 },
  cskh_nguong_nguyco: { label: 'CSKH — ngưỡng Nguy cơ (tháng)', min: 1, max: 120, def: 6 },
  cskh_nguong_mat: { label: 'CSKH — ngưỡng Đã mất (tháng)', min: 2, max: 240, def: 12 },
  phien_van_phong_ngay: { label: 'Phiên đăng nhập Văn phòng (ngày)', min: 1, max: 3650, def: 7 },
  phien_ktv_ngay: { label: 'Phiên đăng nhập KTV (ngày)', min: 1, max: 3650, def: 30 },
}

export function validateIntField(raw: string, rule: IntRule): { value?: string; error?: string } {
  const s = raw.trim()
  if (!s) return { value: String(rule.def) }
  if (!/^-?\d+$/.test(s)) return { error: `${rule.label} phải là số nguyên.` }
  const n = parseInt(s, 10)
  if (n < rule.min || n > rule.max) {
    return { error: `${rule.label} phải nằm trong khoảng ${rule.min}–${rule.max}.` }
  }
  return { value: String(n) }
}

export function validateCoordField(raw: string, kind: 'lat' | 'lng'): { value?: string; error?: string } {
  const s = raw.trim().replace(',', '.')
  if (!s) return { value: '' }
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) {
    return { error: `${kind === 'lat' ? 'Vĩ độ VP (lat)' : 'Kinh độ VP (lng)'} không đúng định dạng số.` }
  }
  const n = Number(s)
  const limit = kind === 'lat' ? 90 : 180
  if (!Number.isFinite(n) || n < -limit || n > limit) {
    return { error: `${kind === 'lat' ? 'Vĩ độ VP (lat)' : 'Kinh độ VP (lng)'} phải nằm trong [${-limit}, ${limit}].` }
  }
  return { value: s }
}

export function validatePhuongTienList(list: PhuongTien[]): { clean?: PhuongTien[]; error?: string } {
  const clean = list
    .map(p => ({ ten: p.ten.replace(/[\[\]]/g, '').trim(), km0: !!p.km0, mac_dinh: !!p.mac_dinh }))
    .filter(p => p.ten)
  if (clean.length === 0) return { error: 'Cần ít nhất 1 phương tiện.' }
  const names = clean.map(p => p.ten.toLowerCase())
  if (new Set(names).size !== names.length) return { error: 'Tên phương tiện bị trùng.' }
  if (!clean.some(p => p.mac_dinh)) clean[0].mac_dinh = true
  return { clean }
}

// So sánh bản chụp ban đầu với bản hiện tại → chỉ trả về các khóa thực sự thay đổi.
export function diffCauHinh(base: Record<string, string>, next: Record<string, string>): Record<string, string> {
  const changed: Record<string, string> = {}
  for (const [k, v] of Object.entries(next)) {
    if ((base[k] ?? '') !== v) changed[k] = v
  }
  return changed
}

const REDACTED_KEYS = new Set(['bao_tri_key'])
const LARGE_JSON_KEYS = new Set(['tab_visibility', 'phuong_tien_ds'])

// Tóm tắt các khóa cấu hình thay đổi cho Audit Log (tuyệt đối không lộ khóa bí mật như bao_tri_key).
export function formatCauHinhAudit(items: Record<string, string>): string {
  const parts = Object.entries(items).map(([k, v]) => {
    if (REDACTED_KEYS.has(k)) return `${k}=(đã ẩn)`
    if (LARGE_JSON_KEYS.has(k)) return `${k}=(cập nhật)`
    const short = v.length > 40 ? `${v.slice(0, 37)}…` : v
    return `${k}=${short || '(rỗng)'}`
  })
  return parts.join(', ')
}

// Kiểm tra ngày lịch thực dạng YYYY-MM-DD (chặn 2026-02-31, 2026-13-01...).
export function isValidIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim())
  if (!m) return false
  const y = parseInt(m[1], 10), mon = parseInt(m[2], 10), d = parseInt(m[3], 10)
  if (y < 1900 || y > 2100 || mon < 1 || mon > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, mon - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mon - 1 && dt.getUTCDate() === d
}
