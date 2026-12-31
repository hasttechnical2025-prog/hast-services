// Dùng chung cho API + giao diện nghỉ phép/ốm.

export type LoaiNghi = 'phep' | 'om' | 'viec_rieng'
export type Buoi = 'ca_ngay' | 'sang' | 'chieu'
export type TrangThaiNghi = 'cho_duyet' | 'da_duyet' | 'tu_choi'

export const LOAI_LABEL: Record<LoaiNghi, string> = {
  phep: 'Nghỉ phép',
  om: 'Nghỉ ốm',
  viec_rieng: 'Việc riêng',
}
export const BUOI_LABEL: Record<Buoi, string> = {
  ca_ngay: 'Cả ngày',
  sang: 'Buổi sáng',
  chieu: 'Buổi chiều',
}
export const TRANG_THAI_LABEL: Record<TrangThaiNghi, string> = {
  cho_duyet: 'Chờ duyệt',
  da_duyet: 'Đã duyệt',
  tu_choi: 'Từ chối',
}

export const isLoai = (v: unknown): v is LoaiNghi => v === 'phep' || v === 'om' || v === 'viec_rieng'
export const isBuoi = (v: unknown): v is Buoi => v === 'ca_ngay' || v === 'sang' || v === 'chieu'

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function parseUtcDateMs(ymd: string): number | null {
  const m = YMD_RE.exec(ymd)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const ms = Date.UTC(y, mo - 1, d)
  const dt = new Date(ms)
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null
  return ms
}

function fmtUtcIso(ms: number): string {
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

// Đếm số ngày (theo lịch, gồm cả cuối tuần). Nghỉ 1 ngày + nửa buổi = 0.5.
export function tinhSoNgay(tu_ngay: string, den_ngay: string, buoi: Buoi): number {
  const a = parseUtcDateMs(tu_ngay)
  const b = parseUtcDateMs(den_ngay)
  if (a === null || b === null || b < a) return 0
  const diff = Math.round((b - a) / 86_400_000) + 1
  if (diff === 1 && buoi !== 'ca_ngay') return 0.5
  return diff
}

// Danh sách ngày (YYYY-MM-DD) mà đơn CẢ NGÀY bao phủ — dùng để loại nhắc báo cáo & đánh dấu ngày nghỉ.
// Đơn nửa buổi vẫn là ngày làm việc -> không tính.
export function expandNgayCaNgay(tu_ngay: string, den_ngay: string, buoi: Buoi): string[] {
  if (buoi !== 'ca_ngay') return []
  const out: string[] = []
  const a = parseUtcDateMs(tu_ngay)
  const b = parseUtcDateMs(den_ngay)
  if (a === null || b === null || b < a) return out
  for (let ms = a; ms <= b; ms += 86_400_000) {
    out.push(fmtUtcIso(ms))
  }
  return out
}

// Bung đơn nghỉ thành danh sách { ngay, buoi } — GỒM CẢ nửa buổi (khác expandNgayCaNgay chỉ ca_ngay).
// Dùng để đẩy đồng bộ sang app Chấm công: mỗi ngày nghỉ = 1 dòng. Nửa buổi luôn 1 ngày (tu=den).
export function expandNgayNghi(tu_ngay: string, den_ngay: string, buoi: Buoi): { ngay: string; buoi: Buoi }[] {
  if (buoi !== 'ca_ngay') return parseUtcDateMs(tu_ngay) !== null ? [{ ngay: tu_ngay, buoi }] : []
  return expandNgayCaNgay(tu_ngay, den_ngay, 'ca_ngay').map(ngay => ({ ngay, buoi: 'ca_ngay' as Buoi }))
}

export interface LeaveRange {
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
}

// Kiểm tra 2 khoảng nghỉ có chồng lấn nhau không.
// Cho phép Sáng + Chiều trong cùng 1 ngày (2 buổi khác nhau), chặn mọi trùng lặp khác.
export function isLeaveOverlapping(a: LeaveRange, b: LeaveRange): boolean {
  if (!a.tu_ngay || !a.den_ngay || !b.tu_ngay || !b.den_ngay) return false
  if (a.tu_ngay > b.den_ngay || b.tu_ngay > a.den_ngay) return false
  const aSingle = a.tu_ngay === a.den_ngay
  const bSingle = b.tu_ngay === b.den_ngay
  if (aSingle && bSingle && a.buoi !== 'ca_ngay' && b.buoi !== 'ca_ngay') {
    return a.buoi === b.buoi
  }
  return true
}

// Tính mốc ngày bắt đầu đồng bộ sang Chấm công: lấy mốc sớm hơn giữa đầu năm hiện tại và lùi `lookbackDays` ngày
// (VD: tháng 12 lấy 01/01 năm nay; đầu tháng 1 lấy lùi 90 ngày để không bỏ sót đơn cuối năm cũ).
export function computeChamcongSyncSinceDate(todayIso: string, lookbackDays = 90): string {
  const todayMs = parseUtcDateMs(todayIso)
  if (todayMs === null) return todayIso
  const yearStart = `${todayIso.slice(0, 4)}-01-01`
  const lookback = fmtUtcIso(todayMs - Math.max(0, lookbackDays) * 86_400_000)
  return lookback < yearStart ? lookback : yearStart
}

// Mô tả khoảng nghỉ cho tin nhắn / hiển thị: "16/07/2027 → 17/07/2027 (2 ngày)" hoặc "16/07/2027 (sáng)".
export function moTaKhoang(tu_ngay: string, den_ngay: string, buoi: Buoi): string {
  const dmy = (s: string) => {
    const [y, m, d] = s.split('-')
    return `${d}/${m}/${y}`
  }
  const soNgay = tinhSoNgay(tu_ngay, den_ngay, buoi)
  if (tu_ngay === den_ngay) {
    return buoi === 'ca_ngay' ? `${dmy(tu_ngay)} (cả ngày)` : `${dmy(tu_ngay)} (${buoi === 'sang' ? 'sáng' : 'chiều'})`
  }
  return `${dmy(tu_ngay)} → ${dmy(den_ngay)} (${soNgay} ngày)`
}

/**
 * Kiểm tra người đang đăng nhập có quyền duyệt / từ chối đơn nghỉ phép hay không.
 * - `admin`: luôn được duyệt mọi đơn (kể cả đơn chưa phân công hoặc dự phòng khi tech_admin nghỉ).
 * - Các role khác (`tech_admin`…): chỉ duyệt được khi `assignedApproverId === sessionId`.
 */
export function canApproveLeave(
  sessionRole: string | null | undefined,
  sessionId: string | null | undefined,
  assignedApproverId: string | null | undefined,
): boolean {
  if (sessionRole === 'admin') return true
  if (!sessionId || !assignedApproverId) return false
  return sessionId === assignedApproverId
}

export interface KtvLeaveLite {
  user_id?: string | null
  tu_ngay: string
  den_ngay: string
  buoi: Buoi | string
  trang_thai: TrangThaiNghi | string
}

export type KtvLeaveStatus = 'none' | 'pending' | 'approved_half' | 'approved_full'

export interface KtvLeaveEval {
  status: KtvLeaveStatus
  /** true khi nghỉ CẢ NGÀY đã duyệt (hoặc duyệt cả sáng + chiều cùng ngày) -> loại khỏi dropdown & khóa nhận việc */
  blocked: boolean
  buoi?: Buoi
  label: string
}

/**
 * Đánh giá trạng thái nghỉ phép của KTV vào đúng ngày `ngay` (YYYY-MM-DD):
 * - Đã duyệt cả ngày (hoặc duyệt cả sáng + chiều cùng ngày) -> `approved_full` (blocked = true)
 * - Đã duyệt nửa ngày (sáng / chiều) -> `approved_half` (blocked = false, gắn nhãn cảnh báo)
 * - Chờ duyệt -> `pending` (blocked = false, gắn chú thích)
 * - Từ chối / không có -> `none`
 */
export function evaluateKtvLeaveOnDate(
  leaves: KtvLeaveLite[],
  ngay: string,
  userId?: string,
): KtvLeaveEval {
  if (!ngay || !YMD_RE.test(ngay) || !Array.isArray(leaves) || leaves.length === 0) {
    return { status: 'none', blocked: false, label: '' }
  }
  const matched = leaves.filter(
    (l) =>
      (!userId || l.user_id === userId) &&
      (l.trang_thai === 'da_duyet' || l.trang_thai === 'cho_duyet') &&
      l.tu_ngay <= ngay &&
      l.den_ngay >= ngay
  )
  if (matched.length === 0) return { status: 'none', blocked: false, label: '' }

  const approved = matched.filter((l) => l.trang_thai === 'da_duyet')
  const hasApprovedFull =
    approved.some((l) => l.buoi === 'ca_ngay') ||
    (approved.some((l) => l.buoi === 'sang') && approved.some((l) => l.buoi === 'chieu'))
  if (hasApprovedFull) {
    return { status: 'approved_full', blocked: true, buoi: 'ca_ngay', label: 'Nghỉ cả ngày' }
  }

  const approvedHalf = approved.find((l) => l.buoi === 'sang' || l.buoi === 'chieu')
  if (approvedHalf) {
    const b: Buoi = approvedHalf.buoi === 'sang' ? 'sang' : 'chieu'
    return {
      status: 'approved_half',
      blocked: false,
      buoi: b,
      label: b === 'sang' ? 'Nghỉ sáng' : 'Nghỉ chiều',
    }
  }

  const pending = matched.find((l) => l.trang_thai === 'cho_duyet')
  if (pending) {
    const b: Buoi = pending.buoi === 'sang' ? 'sang' : pending.buoi === 'chieu' ? 'chieu' : 'ca_ngay'
    return {
      status: 'pending',
      blocked: false,
      buoi: b,
      label: b === 'sang' ? 'Chờ duyệt nghỉ sáng' : b === 'chieu' ? 'Chờ duyệt nghỉ chiều' : 'Chờ duyệt nghỉ',
    }
  }

  return { status: 'none', blocked: false, label: '' }
}

export function isKtvBlockedOnDate(
  leaves: KtvLeaveLite[],
  ngay: string,
  userId?: string,
): boolean {
  return evaluateKtvLeaveOnDate(leaves, ngay, userId).blocked
}
