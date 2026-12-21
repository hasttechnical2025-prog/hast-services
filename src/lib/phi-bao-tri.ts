import { calcInvoiceTotals, lineMath, roundDec } from '@/lib/invoice-math'

export const VALID_PHI_BT_VATS = [0, 5, 8, 10] as const
export type PhiBtVatRate = (typeof VALID_PHI_BT_VATS)[number]
export type PhiBtKieu = 'theo_may' | 'gop' | 'moi_may' | 'tuy_chinh'

export interface PhiBtMayMathInput {
  ma_may: string
  model?: string | null
  don_gia_bt: number | null
  so_thang: number
}

export interface PhiBtInvoiceLine {
  ten_hang_hd: string
  don_vi_tinh: string
  so_luong: number
  don_gia: number
  vat: number
  thanh_tien: number
  tien_thue: number
  tong_sau_vat: number
}

export interface PhiBtInvoiceBuildResult {
  lines: PhiBtInvoiceLine[]
  truocVat: number
  tienVat: number
  sauVat: number
}

export function sanitizeHddv(s: string): string {
  return String(s || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)
}

export function parsePhiBtVat(raw: unknown): PhiBtVatRate | null {
  if (raw === undefined || raw === null || raw === '') return 8
  const n = Number(raw)
  if (!Number.isFinite(n)) return null
  return (VALID_PHI_BT_VATS as readonly number[]).includes(n) ? (n as PhiBtVatRate) : null
}

// Danh sách mã report có thể khớp cho 1 kỳ HĐBT:
// - Mã chuẩn mới theo ID kỳ HĐ: `PBT-HD-<id8>`
// - Mã cũ trước migration 119 theo năm bắt đầu / kết thúc + số HĐDV: `PBT-<năm>-<so_hddv>`
export function phiBtCandidateReports(
  hdbtId: string,
  soHddv?: string | null,
  ngayBatDau?: string | null,
  ngayKetThuc?: string | null
): string[] {
  const keys: string[] = []
  const id8 = String(hdbtId || '').trim().slice(0, 8).toUpperCase()
  if (id8) keys.push(`PBT-HD-${id8}`)
  const sHd = sanitizeHddv(soHddv || '')
  if (sHd) {
    const yEnd = String(ngayKetThuc || '').slice(0, 4)
    const yStart = String(ngayBatDau || '').slice(0, 4)
    if (/^\d{4}$/.test(yEnd)) keys.push(`PBT-${yEnd}-${sHd}`)
    if (/^\d{4}$/.test(yStart)) keys.push(`PBT-${yStart}-${sHd}`)
  }
  return [...new Set(keys)]
}

export function defaultDvtForKieu(kieu: PhiBtKieu): string {
  if (kieu === 'theo_may' || kieu === 'moi_may') return 'Máy'
  if (kieu === 'tuy_chinh') return 'Lần'
  return 'Năm'
}

export function ttExactMay(donGiaBt: number | null, soThang: number): number {
  const dg = Number(donGiaBt) || 0
  const t = Number.isFinite(soThang) ? Math.min(24, Math.max(0, soThang)) : 0
  return (dg * t) / 12
}

// Chỉ đủ điều kiện lập kiểu "Theo máy" (SL = số máy, đơn giá = giá/máy/năm) khi:
// - Có ít nhất 1 máy có đơn giá > 0
// - Tất cả các máy đều có số tháng = 12
// - Đơn giá của tất cả các máy khớp nhau chính xác tới 5 chữ số thập phân (roundDec)
export function isTheoMayEligible(pricedMays: PhiBtMayMathInput[]): boolean {
  if (pricedMays.length === 0) return false
  if (!pricedMays.every(m => m.so_thang === 12)) return false
  const giaSet = new Set(pricedMays.map(m => roundDec(Number(m.don_gia_bt) || 0)))
  return giaSet.size === 1
}

export function buildPhiBtInvoiceLines(params: {
  kieu: PhiBtKieu
  pricedMays: PhiBtMayMathInput[]
  vat: number
  ten_dong: string
  tien_to: string
  dvt?: string
  tcSl?: number
  tcDonGia?: number
}): PhiBtInvoiceBuildResult {
  const { kieu, pricedMays, vat, ten_dong, tien_to } = params
  const dvt = String(params.dvt || '').trim() || defaultDvtForKieu(kieu)
  const lines: PhiBtInvoiceLine[] = []

  const pushLine = (ten: string, unit: string, sl: number, dg: number) => {
    const m = lineMath(sl, dg, vat)
    lines.push({
      ten_hang_hd: ten,
      don_vi_tinh: unit,
      so_luong: sl,
      don_gia: dg,
      vat,
      thanh_tien: m.thanhTien,
      tien_thue: m.tienThue,
      tong_sau_vat: m.tong,
    })
  }

  if (kieu === 'moi_may') {
    for (const m of pricedMays) {
      const dg = Math.round(ttExactMay(m.don_gia_bt, m.so_thang))
      const ten = `${String(tien_to || '').trim()} ${String(m.model || m.ma_may || '').trim()}`.trim()
      pushLine(ten, dvt, 1, dg)
    }
  } else if (kieu === 'tuy_chinh') {
    const sl = roundDec(Number(params.tcSl) || 0)
    const dg = roundDec(Number(params.tcDonGia) || 0)
    pushLine(String(ten_dong || '').trim(), dvt, sl, dg)
  } else if (kieu === 'theo_may') {
    const sl = pricedMays.length
    const dg = pricedMays[0] ? roundDec(Number(pricedMays[0].don_gia_bt) || 0) : 0
    pushLine(String(ten_dong || '').trim(), dvt, sl, dg)
  } else {
    const donGop = Math.round(pricedMays.reduce((s, m) => s + ttExactMay(m.don_gia_bt, m.so_thang), 0))
    pushLine(String(ten_dong || '').trim(), dvt, 1, donGop)
  }

  const totals = calcInvoiceTotals(lines)
  return {
    lines,
    truocVat: totals.truocVat,
    tienVat: totals.tienVat,
    sauVat: totals.tong,
  }
}
