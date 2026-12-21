// Tình trạng hợp đồng của máy (dùng cho phù hiệu ở form giao việc & danh sách khách hàng).
// Mọi tính toán ngày đều bám theo lịch VN (UTC+7) dạng YYYY-MM-DD, không lệ thuộc múi giờ trình duyệt/server.
import { todayIsoVN } from '@/lib/bao-tri'

function parseIsoDateParts(dateStr: string | null | undefined): [number, number, number] | null {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1) return null
  const maxD = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  if (d > maxD) return null
  return [y, mo, d]
}

// Cộng `months` tháng vào ngày ISO 'YYYY-MM-DD', kẹp ngày cuối tháng (VD: 31/01 + 1 tháng -> 28/02 hoặc 29/02).
export function addMonthsIso(isoDate: string, months: number): string {
  const parts = parseIsoDateParts(isoDate)
  if (!parts) return isoDate
  const [y, mo, d] = parts
  const total = y * 12 + (mo - 1) + months
  const ny = Math.floor(total / 12)
  const nm = ((total % 12) + 12) % 12 + 1
  const maxD = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, maxD)).padStart(2, '0')}`
}

// Trạng thái hạn theo ngày hết hạn (so với ngày VN hiện tại). Trả null nếu chưa có ngày hoặc ngày không hợp lệ.
export function hdbtStatus(dateStr: string | null | undefined, todayIso: string = todayIsoVN()) {
  const expParts = parseIsoDateParts(dateStr)
  const todayParts = parseIsoDateParts(todayIso)
  if (!expParts || !todayParts) return null
  const [ey, em, ed] = expParts
  const [ty, tm, td] = todayParts
  const days = Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(ty, tm - 1, td)) / 86400000)
  const label = `${String(ed).padStart(2, '0')}/${String(em).padStart(2, '0')}/${ey}`
  if (days < 0) return { label, cls: 'bg-red-50 text-red-700 border-red-200', note: 'Đã hết hạn' }
  if (days <= 30) return { label, cls: 'bg-amber-50 text-amber-700 border-amber-200', note: `Còn ${days} ngày` }
  return { label, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', note: 'Còn hạn' }
}

// Phân nhóm hạn hợp đồng dùng cho bộ lọc "Sắp hết hạn" / "Đã hết hạn" ở Điểm máy.
export function hdExpiryBucket(
  loaiHd: string | null | undefined,
  ngayHetHan: string | null | undefined,
  warnMonths: number,
  todayIso: string = todayIsoVN(),
): 'expired' | 'expiring' | 'active' | 'none' {
  if (!String(loaiHd || '').trim()) return 'none'
  const expParts = parseIsoDateParts(ngayHetHan)
  const todayParts = parseIsoDateParts(todayIso)
  if (!expParts || !todayParts) return 'none'
  const [ey, em, ed] = expParts
  const [ty, tm, td] = todayParts
  const expIso = `${ey}-${String(em).padStart(2, '0')}-${String(ed).padStart(2, '0')}`
  const normToday = `${ty}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')}`
  if (expIso < normToday) return 'expired'
  const limitIso = addMonthsIso(normToday, Math.max(0, warnMonths))
  if (expIso <= limitIso) return 'expiring'
  return 'active'
}

// Phù hiệu tình trạng hợp đồng — BÁM THEO "Loại HĐ" trong danh sách khách hàng,
// KHÔNG suy ra từ ngày hết hạn. Loại HĐ trống -> "Không HĐ".
// VD: "HĐBT: Còn hạn (31/12/2026)", "Máy thuê: Còn hạn (31/10/2026)", "Máy CPC: Đã hết hạn (…)".
const NEUTRAL_PILL = 'bg-slate-100 text-slate-600 border-slate-200'
export function loaiHdBadge(
  loai_hd: string | null | undefined,
  ngay_het_han: string | null | undefined,
  todayIso?: string,
) {
  const loai = (loai_hd || '').trim()
  if (!loai) return { text: 'Không HĐ', cls: NEUTRAL_PILL }
  const st = hdbtStatus(ngay_het_han, todayIso)
  if (!st) return { text: `${loai}: chưa có hạn`, cls: NEUTRAL_PILL }
  return { text: `${loai}: ${st.note} (${st.label})`, cls: st.cls }
}
