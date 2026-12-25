// Đọc số tiền (VND) ra chữ tiếng Việt, kết thúc "đồng./."
export function docSoTien(amount: number): string {
  const number = Math.round(amount || 0)
  if (number <= 0) return 'Không đồng./.'
  const dg = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín']
  const readTriple = (num: number, pad: boolean): string => {
    const tram = Math.floor(num / 100), chuc = Math.floor((num % 100) / 10), donvi = num % 10
    const w: string[] = []
    if (pad || tram > 0) w.push(dg[tram], 'trăm')
    if (chuc === 0) {
      if (donvi > 0) { if (pad || tram > 0) w.push('lẻ'); w.push(dg[donvi]) }
    } else if (chuc === 1) {
      w.push('mười'); if (donvi === 5) w.push('lăm'); else if (donvi > 0) w.push(dg[donvi])
    } else {
      w.push(dg[chuc], 'mươi'); if (donvi === 1) w.push('mốt'); else if (donvi === 5) w.push('lăm'); else if (donvi > 0) w.push(dg[donvi])
    }
    return w.join(' ')
  }
  const scale = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ']
  const groups: number[] = []
  let n = number
  while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000) } // groups[0] = hàng đơn vị
  const parts: string[] = []
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i] === 0) continue
    const pad = i < groups.length - 1
    parts.push(readTriple(groups[i], pad) + (scale[i] ? ' ' + scale[i] : ''))
  }
  let s = parts.join(' ').replace(/\s+/g, ' ').trim()
  s = s.charAt(0).toUpperCase() + s.slice(1)
  return s + ' đồng./.'
}

import { INVOICE_MAX_DECIMALS } from '@/lib/invoice-math'
import { fmtMoneyDec } from '@/ui/format'

const fmt = (x: number) => Math.round(x || 0).toLocaleString('vi-VN')

export type QuoteRow = { ten: string; dvt: string; sl: number; gia: number; vat: number; gc: string }
export type QuoteInput = {
  khach_hang: string
  dia_chi: string
  nam: string
  rows: QuoteRow[]
  markups: [number, number, number] // % tăng cho 3 báo giá cạnh tranh, VD [3,5,6]
}

// Tính 1 bảng theo % markup (0 = giá gốc). Giá cạnh tranh làm tròn đến nghìn.
// Làm tròn tiền thuế từng dòng khớp chuẩn M-Invoice (lineMath).
function buildTable(rows: QuoteRow[], markupPct: number) {
  const f = 1 + markupPct / 100
  let cong = 0
  let thue = 0
  const items = rows.map((r, i) => {
    const sl = Number(r.sl) || 0
    const rawGia = Number(r.gia) || 0
    const gia = markupPct === 0 ? rawGia : Math.round(rawGia * f / 1000) * 1000
    const tt = Math.round(gia * sl)
    const vat = Number(r.vat) || 0
    const thueDong = Math.round((gia * sl * vat) / 100)
    cong += tt
    thue += thueDong
    return { stt: i + 1, ten: r.ten, dvt: r.dvt || 'Cái', sl, gia: fmtMoneyDec(gia, INVOICE_MAX_DECIMALS) || '0', tt: fmt(tt), gc: r.gc || '' }
  })
  const tong = cong + thue
  return { items, cong, thue, tong }
}

// Dựng dữ liệu điền template báo giá (4 bảng: gốc + 3 cạnh tranh)
export function buildQuoteData(input: QuoteInput) {
  const rows = (input.rows || []).filter(r => r.ten && (Number(r.sl) || 0) > 0)
  const p = buildTable(rows, 0)
  const a = buildTable(rows, input.markups[0])
  const b = buildTable(rows, input.markups[1])
  const c = buildTable(rows, input.markups[2])
  const vatPct = p.cong > 0 ? Math.round(p.thue / p.cong * 100) : 0

  return {
    YYYY: input.nam,
    KHACH_HANG: input.khach_hang || '',
    DIA_CHI: input.dia_chi || '',
    VAT_PCT: String(vatPct),
    BANG_CHU: docSoTien(p.tong),
    items: p.items, CONG: fmt(p.cong), THUE: fmt(p.thue), TONG: fmt(p.tong),
    items_a: a.items, CONG_A: fmt(a.cong), THUE_A: fmt(a.thue), TONG_A: fmt(a.tong),
    items_b: b.items, CONG_B: fmt(b.cong), THUE_B: fmt(b.thue), TONG_B: fmt(b.tong),
    items_c: c.items, CONG_C: fmt(c.cong), THUE_C: fmt(c.thue), TONG_C: fmt(c.tong),
  }
}
