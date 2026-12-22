// Lịch bảo trì theo tháng của từng máy + tạm dừng theo dõi + đối chiếu kỳ vắt ngang 2 năm.
// Quy ước: thang_bao_tri rỗng/NULL = bảo trì HẰNG THÁNG (mặc định, giữ hành vi cũ).

export const LOAI_HD_BAO_TRI = ['HĐBT', 'MF'] // chỉ 2 loại này mới theo dõi bảo trì

// '2,4,6,8,10,12' -> [2,4,6,8,10,12]. Chuỗi rỗng -> [] (nghĩa là hằng tháng).
export function parseThangBaoTri(s: string | null | undefined): number[] {
  if (!s) return []
  const out = new Set<number>()
  for (const p of String(s).split(',')) {
    const n = parseInt(p.trim(), 10)
    if (n >= 1 && n <= 12) out.add(n)
  }
  return Array.from(out).sort((a, b) => a - b)
}

// [4,2,2,13] -> '2,4' (dedupe, sắp xếp, bỏ giá trị ngoài 1..12). Chọn đủ 12 tháng -> '' (hằng tháng).
export function formatThangBaoTri(months: number[]): string {
  const list = parseThangBaoTri(months.join(','))
  if (list.length === 0 || list.length === 12) return ''
  return list.join(',')
}

// Tháng `month` (1..12) có nằm trong lịch bảo trì của máy không.
export function coBaoTriThang(thang_bao_tri: string | null | undefined, month: number): boolean {
  const list = parseThangBaoTri(thang_bao_tri)
  return list.length === 0 ? true : list.includes(month)
}

// Máy đã tạm dừng theo dõi trong tháng `thang_nam` ('YYYY-MM') chưa.
// So sánh chuỗi 'YYYY-MM' là đúng thứ tự thời gian nên không cần parse ngày.
// `tam_dung_den_thang` (tuỳ chọn) = tháng CUỐI còn tạm dừng; để trống = dừng vô hạn (hành vi cũ).
// Hết tháng `den` -> tự theo dõi lại (tháng den+1 trở đi không còn tạm dừng).
export function dangTamDung(
  tam_dung_tu_thang: string | null | undefined,
  thang_nam: string,
  tam_dung_den_thang?: string | null,
): boolean {
  const t = (tam_dung_tu_thang || '').trim()
  if (!/^\d{4}-\d{2}$/.test(t)) return false
  if (thang_nam < t) return false
  const d = (tam_dung_den_thang || '').trim()
  if (/^\d{4}-\d{2}$/.test(d)) return thang_nam <= d // có mốc kết thúc -> chỉ dừng trong khoảng [tu, den]
  return true // không có mốc kết thúc -> dừng vô hạn
}

// Tháng `thang_nam` có TRƯỚC lúc máy được lắp không (máy chưa tồn tại -> không đòi bảo trì).
// Trống = coi như máy đã có từ trước.
export function chuaBatDau(bat_dau_tu_thang: string | null | undefined, thang_nam: string): boolean {
  const t = (bat_dau_tu_thang || '').trim()
  if (!/^\d{4}-\d{2}$/.test(t)) return false
  return thang_nam < t
}

export type MayBaoTri = {
  ma_may?: string | null
  loai_hd?: string | null
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  // Lớp 1 — tạm hoãn LẺ (máy hỏng/bỏ giữa kỳ)
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  // Lớp 2 — tạm hoãn CẢ HĐ / CỤM
  tam_hoan_cum_tu_thang?: string | null
  tam_hoan_cum_den_thang?: string | null
}

// Máy có NGHỈ bảo trì trong tháng không = HỢP (OR) 2 lớp độc lập: tạm hoãn lẻ HOẶC tạm hoãn cụm.
// Gỡ 1 lớp không ảnh hưởng lớp kia (xóa cột tương ứng).
export function nghiBaoTri(may: MayBaoTri, thang_nam: string): boolean {
  return dangTamDung(may.tam_dung_tu_thang, thang_nam, may.tam_dung_den_thang)
    || dangTamDung(may.tam_hoan_cum_tu_thang, thang_nam, may.tam_hoan_cum_den_thang)
}

// Máy có bị đòi bảo trì trong tháng `thang_nam` ('YYYY-MM') không:
// đúng loại HĐ + tháng nằm trong lịch + chưa tạm dừng.
export function canBaoTriThang(may: MayBaoTri, thang_nam: string): boolean {
  if (!may.ma_may) return false
  if (!LOAI_HD_BAO_TRI.includes((may.loai_hd || '').trim())) return false
  if (chuaBatDau(may.bat_dau_tu_thang, thang_nam)) return false
  if (nghiBaoTri(may, thang_nam)) return false
  const month = parseInt(thang_nam.split('-')[1] || '0', 10)
  return coBaoTriThang(may.thang_bao_tri, month)
}

// Cộng `n` tháng vào 'YYYY-MM' (n có thể âm). '2025-11' +3 -> '2026-02'.
export function congThang(thang_nam: string, n: number): string {
  const [y, m] = String(thang_nam).split('-').map(s => parseInt(s, 10))
  const total = y * 12 + (m - 1) + n
  const ny = Math.floor(total / 12)
  const nm = (total % 12 + 12) % 12 + 1
  return `${ny}-${String(nm).padStart(2, '0')}`
}

// Tháng hiện tại theo giờ Việt Nam (UTC+7): 'YYYY-MM'.
export function currentYmVN(nowMs = Date.now()): string {
  return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 7)
}

// Ngày hiện tại theo giờ Việt Nam (UTC+7): 'YYYY-MM-DD'.
export function todayIsoVN(nowMs = Date.now()): string {
  return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10)
}

// Sinh danh sách tháng ('YYYY-MM') trong một kỳ Hợp đồng (hỗ trợ vắt ngang 2 năm, vd 01/07/2026 -> 30/06/2027
// HOẶC 01/07/2026 -> 01/07/2027 đều ra ĐÚNG 12 tháng: 2026-07 .. 2027-06). Tối đa 24 tháng.
export function monthsInRange(ngayBatDau: string | null | undefined, ngayKetThuc: string | null | undefined): string[] {
  const s = String(ngayBatDau || '').slice(0, 10)
  const e = String(ngayKetThuc || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e) || e < s) return []
  const [sy, sm, sd] = s.split('-').map(Number)
  const [ey, em, ed] = e.split('-').map(Number)

  const startYm = `${sy}-${String(sm).padStart(2, '0')}`
  let totalMonths: number
  // Mốc tròn năm (vd 01/07/2026 -> 01/07/2027 hoặc 15/07/2026 -> 15/07/2027) -> đúng 12*(ey-sy) tháng, không đếm thừa tháng đầu năm sau.
  if (ey > sy && em === sm && ed === sd) {
    totalMonths = (ey - sy) * 12
  } else if (ed === 1 && (ey * 12 + em) > (sy * 12 + sm)) {
    // Kết thúc đúng ngày mùng 1 tháng sau (vd 01/07/2026 -> 01/01/2027 = 6 tháng 07..12)
    totalMonths = (ey - sy) * 12 + (em - sm)
  } else {
    totalMonths = (ey - sy) * 12 + (em - sm) + 1
  }
  const capped = Math.min(24, Math.max(1, totalMonths))
  const out: string[] = []
  for (let i = 0; i < capped; i++) out.push(congThang(startYm, i))
  return out
}

// Đếm số tháng máy CÒN HIỆU LỰC trong kỳ 12 tháng bắt đầu từ `thangDau` ('YYYY-MM' = tháng ký HĐ).
// Hiệu lực = đã lắp (>= bat_dau_tu_thang) VÀ chưa tạm dừng (lẻ HOẶC cụm) trong tháng đó.
// KHÔNG xét tần suất thang_bao_tri — phí tính theo THÁNG HỢP ĐỒNG, không theo số lần đi bảo trì.
export function demThangHieuLuc(may: MayBaoTri, thangDau: string): number {
  if (!/^\d{4}-\d{2}$/.test((thangDau || '').trim())) return 12
  let n = 0
  for (let i = 0; i < 12; i++) {
    const ym = congThang(thangDau, i)
    if (chuaBatDau(may.bat_dau_tu_thang, ym)) continue
    if (nghiBaoTri(may, ym)) continue
    n++
  }
  return n
}

// Đếm số tháng hiệu lực của 1 máy trong ĐÚNG KỲ hợp đồng (ngayBatDau -> ngayKetThuc, vắt ngang 2 năm tự nhiên).
export function demThangHieuLucKy(may: MayBaoTri, ngayBatDau: string, ngayKetThuc: string): number {
  const months = monthsInRange(ngayBatDau, ngayKetThuc)
  if (months.length === 0) return 12
  let n = 0
  for (const ym of months) {
    if (chuaBatDau(may.bat_dau_tu_thang, ym)) continue
    if (nghiBaoTri(may, ym)) continue
    n++
  }
  return n
}

// Mô tả lịch cho cột hiển thị: '' -> 'Hằng tháng'; '2,4,6' -> 'T2, T4, T6'
export function moTaLichBaoTri(thang_bao_tri: string | null | undefined): string {
  const list = parseThangBaoTri(thang_bao_tri)
  return list.length === 0 ? 'Hằng tháng' : list.map(m => `T${m}`).join(', ')
}

// ===== Đối chiếu kỳ / năm =====
export const CELL_DA_LAM = '✓'    // đã bảo trì tháng đó
export const CELL_THIEU = 'x'     // theo lịch, tháng ĐÃ QUA mà chưa làm -> quá hạn
export const CELL_CHUA_TOI = '·'  // theo lịch nhưng chưa tới tháng -> không tính là thiếu
export const CELL_CHUA_CO = '–'   // máy chưa lắp (trước mốc bắt đầu) -> không tính
export const CELL_NGUNG = 'N'     // đã tạm dừng theo dõi
// '' = tháng không nằm trong lịch -> không phải làm

// Tháng cuối cùng được coi là "đã tới" của năm `year` (1..12; 0 = năm tương lai).
export function thangDaToi(year: number, now: Date = new Date()): number {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000)
  const y = vn.getUTCFullYear()
  if (year < y) return 12
  if (year > y) return 0
  return vn.getUTCMonth() + 1
}

// Đối chiếu tổng quát cho MỌI danh sách tháng `months` ('YYYY-MM'[], vd 12 tháng vắt ngang 2 năm).
export function doiChieuKy(
  may: MayBaoTri,
  months: string[],
  doneYms: Set<string>,
  nowYm: string = currentYmVN(),
) {
  const cells: string[] = []
  let theo_hd = 0
  let da_lam = 0
  let thieu = 0
  let con_lai = 0
  let thang_hieu_luc = 0

  for (const ym of months) {
    const m = parseInt(ym.split('-')[1] || '0', 10)
    const done = doneYms.has(ym)
    const chuaCo = chuaBatDau(may.bat_dau_tu_thang, ym)
    const paused = nghiBaoTri(may, ym)
    if (!chuaCo && !paused) thang_hieu_luc++
    const scheduled = !chuaCo && !paused && coBaoTriThang(may.thang_bao_tri, m)
    const daToi = ym <= nowYm
    if (done) da_lam++
    if (scheduled) {
      theo_hd++
      if (!done) {
        if (daToi) thieu++
        else con_lai++
      }
    }
    cells.push(
      done ? CELL_DA_LAM
        : chuaCo ? CELL_CHUA_CO
          : paused ? CELL_NGUNG
            : scheduled ? (daToi ? CELL_THIEU : CELL_CHUA_TOI)
              : ''
    )
  }
  return { cells, theo_hd, da_lam, thieu, con_lai, thang_hieu_luc }
}

// Dựng 1 dòng đối chiếu của 1 máy trong năm dương lịch `year` (giữ tương thích cũ).
export function doiChieuNam(may: MayBaoTri, year: number, doneMonths: Set<number>, denThang = 12) {
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const doneYms = new Set<string>([...doneMonths].map(m => `${year}-${String(m).padStart(2, '0')}`))
  const nowYm = denThang <= 0 ? `${year - 1}-12` : `${year}-${String(Math.min(12, denThang)).padStart(2, '0')}`
  const { cells, theo_hd, da_lam, thieu, con_lai } = doiChieuKy(may, months, doneYms, nowYm)
  return { cells, theo_hd, da_lam, thieu, con_lai }
}

// 'YYYY-MM' -> 'MM/YYYY' để hiển thị
export function fmtThang(thang_nam: string | null | undefined): string {
  const t = (thang_nam || '').trim()
  if (!/^\d{4}-\d{2}$/.test(t)) return ''
  const [y, m] = t.split('-')
  return `${m}/${y}`
}

// 'YYYY-MM' -> 'MM/YY' (nhãn cột gọn cho bảng đối chiếu vắt năm)
export function fmtThangShort(thang_nam: string | null | undefined): string {
  const t = (thang_nam || '').trim()
  if (!/^\d{4}-\d{2}$/.test(t)) return ''
  const [y, m] = t.split('-')
  return `${m}/${y.slice(2)}`
}

// Tính kỳ tái ký tiếp theo từ kỳ cũ:
// - 01/07/2026 -> 30/06/2027  =>  01/07/2027 -> 30/06/2028
// - 01/07/2026 -> 01/07/2027  =>  01/07/2027 -> 01/07/2028
export function nextContractPeriod(ngayBatDau: string, ngayKetThuc: string): { ngay_bat_dau: string; ngay_ket_thuc: string } {
  const s = String(ngayBatDau || '').slice(0, 10)
  const e = String(ngayKetThuc || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
    const y = Number(todayIsoVN().slice(0, 4))
    return { ngay_bat_dau: `${y}-01-01`, ngay_ket_thuc: `${y}-12-31` }
  }
  const addYear = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    // Xử lý ngày 29/02 năm nhuận -> 28/02 năm không nhuận
    const ny = y + 1
    const maxD = new Date(Date.UTC(ny, m, 0)).getUTCDate()
    return `${ny}-${String(m).padStart(2, '0')}-${String(Math.min(d, maxD)).padStart(2, '0')}`
  }
  return { ngay_bat_dau: addYear(s), ngay_ket_thuc: addYear(e) }
}

// Kỳ 1 năm tính từ NGÀY KÝ (dùng khi tái ký "theo ngày ký mới"):
// - 01/03/2027  =>  01/03/2027 → 29/02/2028 (1 năm trừ 1 ngày; xử lý năm nhuận)
// - 01/01/2026  =>  01/01/2026 → 31/12/2026
export function periodFromSignDate(ngayKy: string): { ngay_bat_dau: string; ngay_ket_thuc: string } {
  const s = String(ngayKy || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const y = Number(todayIsoVN().slice(0, 4))
    return { ngay_bat_dau: `${y}-01-01`, ngay_ket_thuc: `${y}-12-31` }
  }
  const [y, m, d] = s.split('-').map(Number)
  const end = new Date(Date.UTC(y + 1, m - 1, d)) // +1 năm
  end.setUTCDate(end.getUTCDate() - 1)            // lùi 1 ngày -> hết ngày trước mốc năm sau
  const ey = end.getUTCFullYear()
  const em = String(end.getUTCMonth() + 1).padStart(2, '0')
  const ed = String(end.getUTCDate()).padStart(2, '0')
  return { ngay_bat_dau: s, ngay_ket_thuc: `${ey}-${em}-${ed}` }
}

// Cộng N ngày vào mốc ISO 'YYYY-MM-DD' (UTC, tránh lệch timezone). Dùng cho "nối tiếp kỳ cũ".
export function addDaysIso(iso: string, days: number): string {
  const s = String(iso || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + days)
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}
