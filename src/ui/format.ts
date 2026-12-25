// Định dạng hiển thị — ĐÓNG KHUNG luật bắt buộc (xem AGENTS.md / memory format-rules).
// Dùng xuyên suốt ui/* để không thể làm sai ở từng màn.

// Tiền tệ: phân tách hàng nghìn bằng dấu chấm (#.###), làm tròn số thực trước khi format.
// KHÔNG áp cho số phiếu / mã (đó là chuỗi, hiển thị nguyên văn).
export function fmtMoney(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return ''
  const n = typeof v === 'string' ? Number(v) : v
  if (!Number.isFinite(n)) return ''
  return Math.round(n).toLocaleString('vi-VN')
}

// Tiền CÓ THỂ LẺ: phân tách nghìn '.', thập phân ',' (vi-VN). Dùng cho đơn giá chưa VAT (thường lẻ,
// vd 2.166.666,667 = 2.340.000 ÷ 1,08). `maxDecimals` mặc định 3 (chuẩn toàn app).
export function fmtMoneyDec(v: number | string | null | undefined, maxDecimals = 3): string {
  if (v === null || v === undefined || v === '') return ''
  const n = typeof v === 'string' ? Number(v) : v
  if (!Number.isFinite(n)) return ''
  return n.toLocaleString('vi-VN', { maximumFractionDigits: maxDecimals })
}

// Bóc chuỗi người dùng gõ (có thể '.' phân tách nghìn + ',' thập phân, HOẶC '.' thập phân) -> số | null.
// Quy tắc:
//  - Có ',' => kiểu vi-VN ('.' nghìn, ',' thập phân).
//  - Không ',', có >= 2 dấu '.' => kiểm tra nhóm cuối: nếu nhóm cuối 1-2 chữ số và các nhóm giữa đủ 3 chữ số
//    (vd người dùng gõ thêm ".5" sau "3.333.333") thì coi dấu '.' cuối là thập phân; ngược lại mọi '.' là nghìn.
//  - Không ',', đúng 1 dấu '.' => nếu dạng tiền chẵn nghìn "xxx.000" (vd "400.000") thì coi '.' là nghìn,
//    còn lại coi '.' là thập phân (vd "1.5", "925.926").
export function parseDecMoney(s: string): number | null {
  let t = String(s ?? '').replace(/[^\d.,]/g, '')
  if (!t) return null
  if (t.includes(',')) {
    const [intPart, ...decParts] = t.split(',')
    const cleanInt = intPart.replace(/\./g, '')
    const cleanDec = decParts.join('').replace(/\./g, '')
    t = cleanDec ? `${cleanInt}.${cleanDec}` : cleanInt
  } else {
    const p = t.split('.')
    if (p.length > 2) {
      const last = p[p.length - 1]
      const midOk = p.slice(1, -1).every(seg => seg.length === 3)
      if (midOk && last.length > 0 && last.length < 3) {
        t = `${p.slice(0, -1).join('')}.${last}`
      } else {
        t = p.join('')
      }
    } else if (p.length === 2) {
      if (p[0].length >= 1 && p[0].length <= 3 && p[0] !== '0' && p[1] === '000') {
        t = `${p[0]}${p[1]}`
      }
    }
  }
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

// Ngày: luôn DD/MM/YYYY (không theo locale trình duyệt). Nhận ISO/Date/chuỗi.
export function fmtDate(v: string | Date | null | undefined): string {
  if (!v) return ''
  const d = v instanceof Date ? v : new Date(v)
  if (isNaN(d.getTime())) return ''
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

// Chuẩn hoá tiếng Việt để tìm kiếm không dấu (bỏ dấu + đ→d, lowercase).
export function normVi(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().trim()
}

// So sánh để SORT cột: tiếng Việt, số trong chuỗi so theo giá trị (957075 < 958026).
export function compareVi(a: unknown, b: unknown): number {
  return String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })
}
