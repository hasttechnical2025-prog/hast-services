import { describe, it, expect } from 'vitest'
import {
  aggVatTu,
  tenHangKeToan,
  lineMath,
  calcInvoiceTotals,
  solveUnitPriceFromAfterVat,
  checkInvoicePreflight,
} from './invoice-math'

describe('aggVatTu', () => {
  it('gộp theo mã + đơn giá, giữ line_ids, bỏ da_tra, sắp theo thu_tu', () => {
    const rows = aggVatTu([
      { id: 'l1', ma_hang: 'TN514K', so_luong: 1, don_gia: 1500000, vat: 8, thu_tu: 2, don_vi_tinh: null, soct_kho_hang: { ten_hang: 'Mực đen' } },
      { id: 'l2', ma_hang: 'TN514K', so_luong: 2, don_gia: 1500000, vat: 8, thu_tu: 1, don_vi_tinh: 'Hộp', soct_kho_hang: { ten_hang: 'Mực đen' } },
      { id: 'l3', ma_hang: 'TN514K', so_luong: 1, don_gia: 1600000, vat: 8, thu_tu: 0, don_vi_tinh: 'Hộp', soct_kho_hang: { ten_hang: 'Mực đen' } },
      { id: 'l4', ma_hang: 'DR512K', so_luong: 1, don_gia: 2000000, vat: 8, da_tra: true, soct_kho_hang: { ten_hang: 'Trống' } },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0].line_ids).toEqual(['l3'])
    expect(rows[0].don_gia).toBe(1600000)
    expect(rows[1].line_ids).toEqual(['l1', 'l2'])
    expect(rows[1].so_luong).toBe(3)
    expect(rows[1].dvt).toBe('Hộp')
    expect(rows[1].ghepMa).toBe(true)
  })

  it('không gộp các dòng PHIBT dù cùng đơn giá', () => {
    const rows = aggVatTu([
      { id: 'p1', ma_hang: 'PHIBT', so_luong: 1, don_gia: 500000, vat: 8, ten_hang_hd: 'Phí BT máy A', don_vi_tinh: 'Máy', thu_tu: 0 },
      { id: 'p2', ma_hang: 'PHIBT', so_luong: 1, don_gia: 500000, vat: 8, ten_hang_hd: 'Phí BT máy B', don_vi_tinh: 'Máy', thu_tu: 1 },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0].line_ids).toEqual(['p1'])
    expect(rows[1].line_ids).toEqual(['p2'])
  })
})

describe('tenHangKeToan', () => {
  it('ghép mã cho tên kho gốc, không nhân đôi nếu tên đã có mã', () => {
    expect(tenHangKeToan('Hộp mực đen', 'TN514K', true)).toBe('Hộp mực đen - TN514K')
    expect(tenHangKeToan('Hộp mực đen (TN514K)', 'TN514K', true)).toBe('Hộp mực đen (TN514K)')
    expect(tenHangKeToan('Hộp mực đen', 'TN514K', false)).toBe('Hộp mực đen')
  })
})

describe('lineMath & calcInvoiceTotals', () => {
  it('tính chuẩn từng dòng M-Invoice và giữ VAT tách bạch khỏi lamTron lịch sử', () => {
    const m = lineMath(1, 5731481.48, 8)
    expect(m.thanhTien).toBe(5731481)
    expect(m.tienThue).toBe(458519)
    expect(m.tong).toBe(6190000)

    const totals = calcInvoiceTotals([{ so_luong: 1, don_gia: 5731481.48, vat: 8 }], -2)
    expect(totals.truocVat).toBe(5731481)
    expect(totals.tienVat).toBe(458519)
    expect(totals.sauVatChuaLamTron).toBe(6190000)
    expect(totals.lamTron).toBe(-2)
    expect(totals.tong).toBe(6189998)
  })
})

describe('solveUnitPriceFromAfterVat (hỗ trợ tối đa 5 chữ số thập phân)', () => {
  it('giữ nguyên số nguyên khi chia hết', () => {
    const r = solveUnitPriceFromAfterVat(1080000, 1, 8)
    expect(r.donGia).toBe(1000000)
    expect(r.diff).toBe(0)
    expect(r.decimals).toBe(0)
  })

  it('tìm chính xác 0đ với 2 chữ số thập phân cho SL nhỏ', () => {
    const cases = [
      { target: 1500000, sl: 1, vat: 8 },
      { target: 6000000, sl: 2, vat: 8 },
      { target: 6190000, sl: 1, vat: 8 },
      { target: 2340000, sl: 1, vat: 8 },
      { target: 1000000, sl: 3, vat: 10 },
    ]
    for (const c of cases) {
      const r = solveUnitPriceFromAfterVat(c.target, c.sl, c.vat)
      expect(r.diff).toBe(0)
      expect(lineMath(c.sl, r.donGia, c.vat).tong).toBe(c.target)
    }
  })

  it('nới rộng 3-5 chữ số thập phân để khớp 0đ với SL lớn (CPC / số lượng nhiều)', () => {
    const cases = [
      { target: 1200000, sl: 1200, vat: 8 },      // không thể khớp bằng 2 thập phân!
      { target: 5000000, sl: 3333, vat: 8 },
      { target: 12345678, sl: 15000, vat: 8 },
      { target: 25000000, sl: 50000, vat: 8 },    // 50.000 bản chụp CPC
      { target: 9876543, sl: 7777, vat: 10 },
    ]
    for (const c of cases) {
      const r = solveUnitPriceFromAfterVat(c.target, c.sl, c.vat)
      expect(r.diff).toBe(0)
      expect(r.decimals).toBeLessThanOrEqual(5)
      expect(lineMath(c.sl, r.donGia, c.vat).tong).toBe(c.target)
    }
  })

  it('xử lý VAT 0% và đầu vào <= 0 an toàn', () => {
    const r0 = solveUnitPriceFromAfterVat(1000000, 3, 0)
    expect(r0.diff).toBe(0)
    expect(lineMath(3, r0.donGia, 0).tong).toBe(1000000)

    expect(solveUnitPriceFromAfterVat(0, 1, 8).donGia).toBe(0)
    expect(solveUnitPriceFromAfterVat(-100, 1, 8).donGia).toBe(0)
  })
})

describe('checkInvoicePreflight', () => {
  it('chặn khi thiếu tên đơn vị, địa chỉ hoặc nhiều thuế suất; không chặn thiếu MST', () => {
    const r = checkInvoicePreflight({
      buyer: { ten: '', mst: '', dia_chi: '' },
      items: [
        { ten_hang: 'A', so_luong: 1, don_gia: 100000, vat: 8 },
        { ten_hang: 'B', so_luong: 1, don_gia: 200000, vat: 10 },
      ],
    })
    expect(r.blocked).toBe(true)
    expect(r.errors.map(e => e.code)).toEqual(
      expect.arrayContaining(['missing_name', 'missing_address', 'multi_vat'])
    )

    // Đơn vị không có MST (cơ quan nhà nước / công an) vẫn cho bàn giao bình thường
    const noMst = checkInvoicePreflight({
      buyer: { ten: 'Bộ Tư lệnh cảnh vệ - Bộ Công an', mst: '', dia_chi: 'Hà Nội' },
      items: [{ ten_hang: 'Mực in TN628', so_luong: 2, don_gia: 2314815, vat: 8 }],
    })
    expect(noMst.blocked).toBe(false)
    expect(noMst.issues).toHaveLength(0)
  })

  it('chỉ cảnh báo (không chặn) khi có dòng đơn giá 0đ trên phiếu thường', () => {
    const r = checkInvoicePreflight({
      buyer: { ten: 'Công ty ABC', mst: '0108234567', dia_chi: 'Hà Nội' },
      items: [
        { ten_hang: 'Hàng A', so_luong: 1, don_gia: 100000, vat: 8 },
        { ten_hang: 'Hàng KM', so_luong: 1, don_gia: 0, vat: 8 },
      ],
    })
    expect(r.blocked).toBe(false)
    expect(r.warnings.map(w => w.code)).toContain('zero_price')
  })

  it('cho qua sạch sẽ khi đầy đủ thông tin', () => {
    const r = checkInvoicePreflight({
      buyer: { ten: 'Công ty ABC', mst: '0108234567', dia_chi: 'Hà Nội' },
      items: [{ ten_hang: 'Mực TN514K', so_luong: 2, don_gia: 1388888.89, vat: 8 }],
    })
    expect(r.blocked).toBe(false)
    expect(r.issues).toHaveLength(0)
  })
})
