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

export const LOAI_HD_BAO_TRI_LIST = ['HĐBT', 'MF'] as const
export const LOAI_HD_THUE_LIST = ['Máy thuê', 'Máy CPC'] as const

export interface ExpiringCustomerLike {
  id: string
  ma_may?: string | null
  ten_khach_hang?: string | null
  ma_khach_cum?: string | null
  ten_cum?: string | null
  soct_khach_cum?: { ten_khach_hang?: string | null } | { ten_khach_hang?: string | null }[] | null
  loai_hd?: string | null
  ngay_het_han_hdbt?: string | null
}

export interface ExpiringHdbtGroup {
  key: string
  ten_hien_thi: string
  ma_khach_cum: string | null
  loai_hd: string
  ngay_het_han: string
  bucket: 'expired' | 'expiring'
  so_may: number
  ma_mays: string[]
}

export interface ExpiringThueItem {
  id: string
  ma_may: string
  ten_khach_hang: string
  loai_hd: string
  ngay_het_han: string
  bucket: 'expired' | 'expiring'
}

export interface ExpiringContractsSplit {
  hdbtGroups: ExpiringHdbtGroup[]
  hdbtTotalMachines: number
  hdbtExpiredCount: number
  thueItems: ExpiringThueItem[]
  thueExpiredCount: number
}

function resolveClusterName(c: ExpiringCustomerLike): string {
  if (c.ten_cum && c.ten_cum.trim()) return c.ten_cum.trim()
  const ref = Array.isArray(c.soct_khach_cum) ? c.soct_khach_cum[0] : c.soct_khach_cum
  if (ref?.ten_khach_hang && ref.ten_khach_hang.trim()) return ref.ten_khach_hang.trim()
  return ''
}

// Tách danh sách khách hàng có HĐ quá hạn / sắp hết hạn thành 2 nhóm độc lập:
//  - HĐBT / MF: gom theo (Khách cụm + Loại HĐ + Ngày hết hạn) để tránh 1 cơ quan có hàng chục
//    máy làm lạm phát chuông; máy lệch hạn trong cùng cụm tự tách thành dòng riêng đúng ngày.
//  - Máy thuê / Máy CPC (và loại HĐ khác nếu có): giữ từng máy riêng vì mỗi máy có hạn riêng.
export function splitAndGroupExpiringContracts(
  customers: readonly ExpiringCustomerLike[],
  warnMonths: number,
  todayIso: string = todayIsoVN(),
): ExpiringContractsSplit {
  const groupMap = new Map<string, ExpiringHdbtGroup>()
  const thueItems: ExpiringThueItem[] = []
  let hdbtTotalMachines = 0

  for (const c of customers) {
    const bucket = hdExpiryBucket(c.loai_hd, c.ngay_het_han_hdbt, warnMonths, todayIso)
    if (bucket !== 'expired' && bucket !== 'expiring') continue
    const parts = parseIsoDateParts(c.ngay_het_han_hdbt)
    if (!parts) continue
    const ngayHetHan = `${parts[0]}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`
    const loai = String(c.loai_hd || '').trim()
    const maMay = String(c.ma_may || '').trim()

    if ((LOAI_HD_BAO_TRI_LIST as readonly string[]).includes(loai)) {
      hdbtTotalMachines += 1
      const cumCode = String(c.ma_khach_cum || '').trim()
      const key = cumCode
        ? `cum:${cumCode.toLowerCase()}|${loai}|${ngayHetHan}`
        : `single:${c.id}`
      const existing = groupMap.get(key)
      if (existing) {
        existing.so_may += 1
        if (maMay) existing.ma_mays.push(maMay)
      } else {
        const cumName = cumCode ? resolveClusterName(c) : ''
        groupMap.set(key, {
          key,
          ten_hien_thi: cumName || String(c.ten_khach_hang || '').trim() || cumCode || '—',
          ma_khach_cum: cumCode || null,
          loai_hd: loai,
          ngay_het_han: ngayHetHan,
          bucket,
          so_may: 1,
          ma_mays: maMay ? [maMay] : [],
        })
      }
    } else {
      thueItems.push({
        id: c.id,
        ma_may: maMay,
        ten_khach_hang: String(c.ten_khach_hang || '').trim() || '—',
        loai_hd: loai,
        ngay_het_han: ngayHetHan,
        bucket,
      })
    }
  }

  const hdbtGroups = Array.from(groupMap.values())
  for (const g of hdbtGroups) {
    g.ma_mays.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }))
  }
  hdbtGroups.sort((a, b) =>
    a.ngay_het_han.localeCompare(b.ngay_het_han) ||
    a.ten_hien_thi.localeCompare(b.ten_hien_thi, 'vi', { numeric: true, sensitivity: 'base' }) ||
    a.loai_hd.localeCompare(b.loai_hd, 'vi'),
  )

  thueItems.sort((a, b) =>
    a.ngay_het_han.localeCompare(b.ngay_het_han) ||
    a.ten_khach_hang.localeCompare(b.ten_khach_hang, 'vi', { numeric: true, sensitivity: 'base' }) ||
    a.ma_may.localeCompare(b.ma_may, 'vi', { numeric: true, sensitivity: 'base' }),
  )

  return {
    hdbtGroups,
    hdbtTotalMachines,
    hdbtExpiredCount: hdbtGroups.filter(g => g.bucket === 'expired').length,
    thueItems,
    thueExpiredCount: thueItems.filter(x => x.bucket === 'expired').length,
  }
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
