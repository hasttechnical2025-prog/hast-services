// Làm thêm giờ (OT) — helper DÙNG CHUNG client + server (không import gì phía server).

export type OtRow = {
  id: string
  nhan_vien_id: string
  ngay: string                 // 'YYYY-MM-DD'
  tu_gio: string | null        // 'HH:MM'
  den_gio: string | null
  dia_diem: string | null
  dau_viec: string | null
  ket_qua: string | null
  ghi_chu: string | null
  soct_users?: { full_name?: string } | null
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const YM_RE = /^(\d{4})-(\d{2})$/

// Kiểm tra chuỗi 'YYYY-MM-DD' có phải ngày lịch hợp lệ thực tế không (chặn 2026-02-31).
export function isValidIsoDate(ymd: string): boolean {
  const m = YMD_RE.exec(String(ymd || '').trim())
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === mo && dt.getUTCDate() === d
}

// Chuẩn hóa giờ 'HH:MM' (chấp nhận '8:00', '08:00', '08:00:00'). Rỗng -> null, sai định dạng -> undefined.
export function normalizeTimeHHMM(raw: unknown): string | null | undefined {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s)
  if (!m) return undefined
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return undefined
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`
}

// Parse ngày dán từ Excel: DD/MM/YYYY | D/M/YYYY | YYYY-MM-DD -> 'YYYY-MM-DD'; sai hoặc không tồn tại -> ''.
export function parseNgayExcel(raw: string): string {
  const t = String(raw || '').trim()
  let ymd = ''
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  if (m) {
    ymd = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  } else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t)
    if (m) ymd = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  return ymd && isValidIsoDate(ymd) ? ymd : ''
}

// Parse giờ dán từ Excel: '8:00' | '08:00:00' -> '08:00'; rỗng hoặc sai -> ''.
export function parseGioExcel(raw: string): string {
  const n = normalizeTimeHHMM(raw)
  return typeof n === 'string' ? n : ''
}

// Mốc đầu tháng sau (để lọc < nextMonth): 'YYYY-MM' -> 'YYYY-MM-01' tháng kế.
export function nextMonthStart(thang: string): string {
  const m = YM_RE.exec(String(thang || '').trim())
  if (!m) return ''
  const y = Number(m[1])
  const mo = Number(m[2])
  const ny = mo === 12 ? y + 1 : y
  const nm = mo === 12 ? 1 : mo + 1
  return `${ny}-${String(nm).padStart(2, '0')}-01`
}

// Dịch chuyển 'YYYY-MM' theo số tháng delta (thuần UTC, không lệch múi giờ).
export function shiftMonthYM(ym: string, delta: number): string {
  const m = YM_RE.exec(String(ym || '').trim())
  if (!m) return ym
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

// Thứ kiểu VN từ 'YYYY-MM-DD': CN / 2..7. Dùng UTC để không lệch theo múi giờ server.
export function thuVN(ngay: string): string {
  if (!isValidIsoDate(ngay)) return ''
  const d = new Date(ngay + 'T00:00:00Z')
  const g = d.getUTCDay() // 0=CN
  return g === 0 ? 'CN' : String(g + 1)
}

// Nhãn thứ đầy đủ cho giao diện: "Chủ nhật" | "Thứ 2" .. "Thứ 7" (tránh lỗi "Thứ CN").
export function thuLabelVN(ngay: string): string {
  const t = thuVN(ngay)
  if (!t) return ''
  return t === 'CN' ? 'Chủ nhật' : `Thứ ${t}`
}

// 'YYYY-MM-DD' -> 'DD/MM/YYYY' (theo format-rules). Không phụ thuộc locale.
export function fmtNgayVN(ngay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ngay || '')
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (ngay || '')
}

// 'YYYY-MM' của 1 ngày.
export function thangCuaNgay(ngay: string): string {
  return (ngay || '').slice(0, 7)
}

// Gộp giờ hiển thị: "08:00 - 21:00" (bỏ phần trống).
export function khoangGio(tu: string | null | undefined, den: string | null | undefined): string {
  return [tu, den].map(s => (s || '').trim()).filter(Boolean).join(' - ')
}

// Số giờ 1 ca từ "HH:MM" → "HH:MM" (làm tròn 0.5h). Qua đêm (đến < từ) +24h. Dùng ở màn KTV.
export function gioCa(tu: string | null | undefined, den: string | null | undefined): number {
  const t1 = normalizeTimeHHMM(tu)
  const t2 = normalizeTimeHHMM(den)
  if (!t1 || !t2) return 0
  const [h1, m1] = t1.split(':').map(Number)
  const [h2, m2] = t2.split(':').map(Number)
  let mins = h2 * 60 + m2 - (h1 * 60 + m1)
  if (mins < 0) mins += 24 * 60
  return Math.round((mins / 60) * 2) / 2
}
