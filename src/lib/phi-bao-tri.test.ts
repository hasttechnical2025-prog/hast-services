import { describe, it, expect } from 'vitest'
import {
  buildPhiBtInvoiceLines,
  isTheoMayEligible,
  parsePhiBtVat,
  phiBtCandidateReports,
} from './phi-bao-tri'

describe('phi-bao-tri helpers', () => {
  it('parsePhiBtVat accepts 0/5/8/10, defaults empty to 8, rejects invalid', () => {
    expect(parsePhiBtVat(undefined)).toBe(8)
    expect(parsePhiBtVat(null)).toBe(8)
    expect(parsePhiBtVat('')).toBe(8)
    expect(parsePhiBtVat(0)).toBe(0)
    expect(parsePhiBtVat(5)).toBe(5)
    expect(parsePhiBtVat(8)).toBe(8)
    expect(parsePhiBtVat(10)).toBe(10)
    expect(parsePhiBtVat('10')).toBe(10)
    expect(parsePhiBtVat(7)).toBeNull()
    expect(parsePhiBtVat(-1)).toBeNull()
    expect(parsePhiBtVat('abc')).toBeNull()
  })

  it('isTheoMayEligible distinguishes decimal unit prices accurately', () => {
    // 1_000_000.2 và 1_000_000.4 không được gộp thành đồng giá
    expect(
      isTheoMayEligible([
        { ma_may: 'M1', don_gia_bt: 1000000.2, so_thang: 12 },
        { ma_may: 'M2', don_gia_bt: 1000000.4, so_thang: 12 },
      ])
    ).toBe(false)

    // Cùng giá lẻ thập phân và cùng 12 tháng -> hợp lệ
    expect(
      isTheoMayEligible([
        { ma_may: 'M1', don_gia_bt: 925925.92593, so_thang: 12 },
        { ma_may: 'M2', don_gia_bt: 925925.92593, so_thang: 12 },
      ])
    ).toBe(true)

    // Có máy lẻ tháng (<12) -> không hợp lệ
    expect(
      isTheoMayEligible([
        { ma_may: 'M1', don_gia_bt: 1000000, so_thang: 12 },
        { ma_may: 'M2', don_gia_bt: 1000000, so_thang: 6 },
      ])
    ).toBe(false)
  })

  it('buildPhiBtInvoiceLines computes VAT & per-line rounding consistently across all 4 modes', () => {
    const mays = [
      { ma_may: 'M1', model: 'MP 5055', don_gia_bt: 1000000, so_thang: 7 },
      { ma_may: 'M2', model: 'IM 4000', don_gia_bt: 1000000, so_thang: 7 },
    ]

    // moi_may: mỗi máy Math.round(1_000_000 * 7 / 12) = 583_333 -> tổng 2 dòng = 1_166_666
    const moiMay = buildPhiBtInvoiceLines({
      kieu: 'moi_may',
      pricedMays: mays,
      vat: 10,
      ten_dong: '',
      tien_to: 'Phí BT máy',
      dvt: 'Bộ',
    })
    expect(moiMay.lines).toHaveLength(2)
    expect(moiMay.lines[0].ten_hang_hd).toBe('Phí BT máy MP 5055')
    expect(moiMay.lines[0].don_vi_tinh).toBe('Bộ')
    expect(moiMay.lines[0].thanh_tien).toBe(583333)
    expect(moiMay.truocVat).toBe(1166666)
    expect(moiMay.tienVat).toBe(116666)
    expect(moiMay.sauVat).toBe(1283332)

    // gop: Math.round(2 * 1_000_000 * 7 / 12) = 1_166_667
    const gop = buildPhiBtInvoiceLines({
      kieu: 'gop',
      pricedMays: mays,
      vat: 8,
      ten_dong: 'Phí BT gộp',
      tien_to: '',
    })
    expect(gop.lines).toHaveLength(1)
    expect(gop.lines[0].don_vi_tinh).toBe('Năm')
    expect(gop.truocVat).toBe(1166667)
    expect(gop.tienVat).toBe(Math.round(1166667 * 0.08))
    expect(gop.sauVat).toBe(gop.truocVat + gop.tienVat)

    // theo_may với đơn giá lẻ + VAT 0%
    const theoMay = buildPhiBtInvoiceLines({
      kieu: 'theo_may',
      pricedMays: [
        { ma_may: 'M1', don_gia_bt: 1111111.11, so_thang: 12 },
        { ma_may: 'M2', don_gia_bt: 1111111.11, so_thang: 12 },
      ],
      vat: 0,
      ten_dong: 'Phí BT theo máy',
      tien_to: '',
      dvt: 'Chiếc',
    })
    expect(theoMay.lines[0].so_luong).toBe(2)
    expect(theoMay.lines[0].don_gia).toBe(1111111.11)
    expect(theoMay.lines[0].don_vi_tinh).toBe('Chiếc')
    expect(theoMay.truocVat).toBe(2222222)
    expect(theoMay.tienVat).toBe(0)
    expect(theoMay.sauVat).toBe(2222222)

    // tuy_chinh
    const tc = buildPhiBtInvoiceLines({
      kieu: 'tuy_chinh',
      pricedMays: [],
      vat: 5,
      ten_dong: 'Phí tùy chỉnh',
      tien_to: '',
      dvt: 'Gói',
      tcSl: 3,
      tcDonGia: 500000,
    })
    expect(tc.truocVat).toBe(1500000)
    expect(tc.tienVat).toBe(75000)
    expect(tc.sauVat).toBe(1575000)
  })

  it('phiBtCandidateReports generates unique current & legacy keys', () => {
    expect(
      phiBtCandidateReports('abcdef12-3456-7890', '125/2026/HĐBT', '2025-07-01', '2026-06-30')
    ).toEqual(['PBT-HD-ABCDEF12', 'PBT-2026-1252026HBT', 'PBT-2025-1252026HBT'])

    expect(
      phiBtCandidateReports('abcdef12-3456-7890', '125/2026', '2026-01-01', '2026-12-31')
    ).toEqual(['PBT-HD-ABCDEF12', 'PBT-2026-1252026'])
  })
})
