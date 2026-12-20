// Hàm thuần dùng chung cho CSKH (client + server + unit test).

const PHONE_RE = /0\d[\d.\s]{7,13}\d/

// Số tháng kể từ tháng 'YYYY-MM' tới nay (theo giờ VN UTC+7). Rỗng = rất lâu.
export function monthsSince(ym: string | null | undefined, nowMs = Date.now()): number {
  if (!ym) return 9999
  const [y, m] = String(ym).slice(0, 7).split('-').map(Number)
  if (!y || !m) return 9999
  const now = new Date(nowMs + 7 * 3600 * 1000)
  return (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m)
}

export function autoPhanLoai(ym: string | null | undefined, nguyco: number, mat: number, nowMs = Date.now()): 'dang_dung' | 'nguy_co' | 'da_mat' {
  const d = monthsSince(ym, nowMs)
  if (d >= mat) return 'da_mat'
  if (d >= nguyco) return 'nguy_co'
  return 'dang_dung'
}

// Loại việc tính là "lần phục vụ" đưa vào CSKH: Sửa chữa, Thay vật tư, Giao mực, Lắp đặt.
export function laLoaiPhucVuCSKH(loai: string | null | undefined): boolean {
  const s = (loai || '').toLowerCase()
  return s.includes('sửa') || s.includes('vật tư') || s.includes('mực') || s.includes('lắp')
}

// Tách cột "Vật tư + Người liên hệ" khi import Excel -> { dien_thoai, nguoi, vat_tu(ngắn) }.
export function parseLienHe(raw: string): { dien_thoai: string; nguoi: string; vat_tu: string } {
  const s = String(raw || '').replace(/\s+/g, ' ').trim()
  const pm = s.match(PHONE_RE)
  const dien_thoai = pm ? pm[0].replace(/[^\d]/g, '') : ''
  const segs = s.split(/\s*[-–—]\s*/).map(x => x.trim()).filter(Boolean)
  const vat_tu = (segs[0] || s).slice(0, 120)
  const nameSeg = segs.find(x => PHONE_RE.test(x)) || (segs.length > 1 ? segs[segs.length - 1] : '')
  let nguoi = nameSeg
    .replace(new RegExp(PHONE_RE, 'g'), '')
    .replace(/b[áa]o gi[áa][^-]*/i, '')
    .replace(/[.\-\s]+$/, '')
    .replace(/^[.\-\s]+/, '')
    .trim()
  if (nguoi.length > 60) nguoi = nguoi.slice(0, 60)
  return { dien_thoai, nguoi, vat_tu }
}

// Chuẩn hóa "thời điểm" về 'YYYY-MM'.
export function normThang(v: unknown): string {
  const s = String(v ?? '').trim()
  if (!s) return ''
  let m = s.match(/(\d{4})[-/.](\d{1,2})/)
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}`
  m = s.match(/(\d{1,2})[-/.](\d{4})/)
  if (m) return `${m[2]}-${String(m[1]).padStart(2, '0')}`
  const d = new Date(s)
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 7)
  return ''
}

export interface CskhLogSlim {
  id?: number | string | null
  ma_may: string
  ngay?: string | null
  ngay_hen?: string | null
  created_at?: string | null
}

// Kiểm tra 1 lượt hẹn (logA) đã được xử lý bởi 1 lượt chăm sóc khác (logB) hay chưa.
// Quy tắc: có lượt chăm sóc KHÁC với ngày >= ngày hẹn; nếu trùng đúng ngày hẹn thì lượt đó phải
// được ghi SAU lượt tạo hẹn (dựa theo created_at hoặc id tăng dần).
function isHenResolved(target: CskhLogSlim, allLogs: CskhLogSlim[]): boolean {
  const hen = target.ngay_hen ? String(target.ngay_hen).slice(0, 10) : ''
  if (!hen) return true
  const tCreated = target.created_at ? String(target.created_at) : ''
  const tId = Number(target.id || 0)

  for (const other of allLogs) {
    if (other === target) continue
    if (target.id !== undefined && target.id !== null && other.id === target.id) continue
    const oNgay = other.ngay ? String(other.ngay).slice(0, 10) : ''
    if (!oNgay) continue
    if (oNgay > hen) return true
    if (oNgay === hen) {
      const oCreated = other.created_at ? String(other.created_at) : ''
      const oId = Number(other.id || 0)
      if (tCreated && oCreated && oCreated > tCreated) return true
      if (tId && oId && oId > tId) return true
    }
  }
  return false
}

// Tính tổng hợp nhật ký theo máy: lần chăm gần nhất + lịch hẹn CHƯA xử lý sớm nhất (kể cả quá hạn!).
// Dùng chung giữa bảng CSKH (/api/admin/cskh) và Chuông header (/api/admin/cskh/hen) để khớp 100%.
export function computeLogSummaryByMachine(
  logs: CskhLogSlim[]
): Map<string, { lan_cham: string | null; hen: string | null }> {
  const grouped = new Map<string, CskhLogSlim[]>()
  for (const l of logs || []) {
    const ma = String(l.ma_may || '').trim()
    if (!ma) continue
    const arr = grouped.get(ma) || []
    arr.push(l)
    grouped.set(ma, arr)
  }

  const result = new Map<string, { lan_cham: string | null; hen: string | null }>()
  for (const [ma, items] of grouped.entries()) {
    let lan_cham: string | null = null
    let hen: string | null = null
    for (const l of items) {
      const ngay = l.ngay ? String(l.ngay).slice(0, 10) : ''
      if (ngay && (!lan_cham || ngay > lan_cham)) lan_cham = ngay

      const nh = l.ngay_hen ? String(l.ngay_hen).slice(0, 10) : ''
      if (nh && !isHenResolved(l, items)) {
        // Ưu tiên hẹn sớm nhất chưa xử lý (quá hạn / hôm nay sẽ nổi lên trước hẹn tương lai).
        if (!hen || nh < hen) hen = nh
      }
    }
    result.set(ma, { lan_cham, hen })
  }
  return result
}

// Bỏ tiền tố "[DD/MM] " hoặc "[DD/MM · #123] " khi hiển thị ngắn ở cột "Vật tư gần nhất".
export function stripPhieuPrefix(vt: string | null | undefined): string {
  return String(vt || '').replace(/^\[\d{2}\/\d{2}(?:\s*·\s*#[^\]]+)?\]\s*/, '').trim()
}
