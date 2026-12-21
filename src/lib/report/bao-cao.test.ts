import { describe, expect, it } from 'vitest'
import {
  brandKey,
  buildMissingReportDatesVN,
  calcVatTuRowMoney,
  catOf,
  jobMoney,
  summarizeMonthlyInvoices,
} from '@/lib/report/bao-cao'

describe('catOf & brandKey', () => {
  it('phân loại đúng các nhóm công việc và tách riêng Khiếu nại / Bảo hành', () => {
    expect(catOf('Lắp máy mới')).toBe('LAP_MAY')
    expect(catOf('Sửa máy kẹt giấy')).toBe('SUA_MAY')
    expect(catOf('Giao mực đen')).toBe('GIAO_MUC')
    expect(catOf('Thay vật tư trống')).toBe('THAY_VAT_TU')
    expect(catOf('Bảo trì định kỳ')).toBe('BAO_TRI')
    expect(catOf('CSKH định kỳ')).toBe('CSKH')
    expect(catOf('Kiểm tra máy')).toBe('KHAC')
    expect(catOf('Khiếu nại khách hàng')).toBe('KHIEU_NAI')
    expect(catOf('Bảo hành vật tư')).toBe('BAO_HANH')
  })

  it('gom hãng không phân biệt dấu và hoa/thường', () => {
    expect(brandKey('Konica Minolta')).toBe('KONICA')
    expect(brandKey('Fujifilm')).toBe('FUJI')
    expect(brandKey('FujiXerox')).toBe('FUJI')
    expect(brandKey('Ricoh')).toBe('KHAC')
  })
})

describe('calcVatTuRowMoney & jobMoney', () => {
  it('bỏ qua vật tư đã trả kho (da_tra = true) và tính đúng VAT theo lineMath', () => {
    expect(calcVatTuRowMoney({ so_luong: 2, don_gia: 500000, vat: 10, hoa_don: true, da_tra: true })).toEqual({
      truocVat: 0,
      tienVat: 0,
      tong: 0,
    })
    expect(
      jobMoney([
        { so_luong: 2, don_gia: 500000, vat: 8, hoa_don: true, da_tra: false }, // 1.080.000
        { so_luong: 1, don_gia: 300000, vat: 8, hoa_don: true, da_tra: true },  // đã trả -> 0
        { so_luong: 1, don_gia: 200000, vat: 10, hoa_don: false, da_tra: false }, // không HĐ -> 200.000
      ])
    ).toBe(1280000)
  })
})

describe('summarizeMonthlyInvoices', () => {
  it('tính đủ mọi nguồn hóa đơn (thường, Đã thanh toán, thue_cpc, phi_bao_tri) và tách riêng gợi ý thue_cpc', () => {
    const res = summarizeMonthlyInvoices([
      {
        nguon: null,
        trang_thai_hd: 'Đã thanh toán',
        so_hoa_don: '0000101',
        soct_chi_tiet_vat_tu: [
          { so_luong: 2, don_gia: 1000000, vat: 8, hoa_don: true, da_tra: false }, // 2.000.000 + 160.000
          { so_luong: 1, don_gia: 500000, vat: 8, hoa_don: true, da_tra: true },   // trả kho -> bỏ
        ],
      },
      {
        nguon: 'thue_cpc',
        trang_thai_hd: 'Đã lên hóa đơn',
        so_hoa_don: '0000102',
        soct_chi_tiet_vat_tu: [
          { so_luong: 1, don_gia: 3000000, vat: 10, hoa_don: true, da_tra: false }, // 3.000.000 + 300.000 = 3.300.000
        ],
      },
      {
        nguon: 'phi_bao_tri',
        trang_thai_hd: 'Đã thanh toán',
        so_hoa_don: '0000103',
        soct_chi_tiet_vat_tu: [
          { so_luong: 1, don_gia: 1500000, vat: 8, hoa_don: true, da_tra: false }, // 1.500.000 + 120.000
        ],
      },
      // Gộp cùng số HĐ 0000101 -> không đếm trùng số tờ hóa đơn
      {
        nguon: null,
        trang_thai_hd: 'Đã thanh toán',
        so_hoa_don: '0000101',
        soct_chi_tiet_vat_tu: [
          { so_luong: 1, don_gia: 500000, vat: 8, hoa_don: true, da_tra: false }, // 500.000 + 40.000
        ],
      },
    ])

    expect(res.soLuongHd).toBe(3)
    expect(res.truocVat).toBe(7000000)
    expect(res.tienVat).toBe(620000)
    expect(res.sauVat).toBe(7620000)
    expect(res.thueCpcSauVat).toBe(3300000)
  })
})

describe('buildMissingReportDatesVN', () => {
  it('quét 7 ngày gần nhất theo giờ VN và bỏ Thứ 7 / Chủ Nhật', () => {
    // 2026-06-01 là Thứ Hai -> 7 ngày trước gồm CN 31/05, T7 30/05 (bỏ) và T6..T2 (29..25/05) = 5 ngày làm việc
    const list = buildMissingReportDatesVN(undefined, '2026-06-01')
    expect(list.map(d => d.ymd)).toEqual([
      '2026-05-29',
      '2026-05-28',
      '2026-05-27',
      '2026-05-26',
      '2026-05-25',
    ])
    expect(list[0].label).toBe('29/05')
  })
})
