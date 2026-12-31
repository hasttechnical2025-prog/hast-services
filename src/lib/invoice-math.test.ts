import { describe, it, expect } from 'vitest'
import {
  aggVatTu,
  tenHangKeToan,
  lineMath,
  calcInvoiceTotals,
  solveUnitPriceFromAfterVat,
  checkInvoicePreflight,
  validateVietnamMst,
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

  it('vẫn bật ghepMa=true khi hàng kho có ten_hang_hd (áp mẫu / sửa tay), chỉ tắt với mã dịch vụ ảo', () => {
    const rows = aggVatTu([
      { id: 'k1', ma_hang: '842166', so_luong: 1, don_gia: 2092593, vat: 8, ten_hang_hd: 'Mực MP6554S', soct_kho_hang: { ten_hang: 'Mực đen MP6554S' } },
      { id: 's1', ma_hang: 'DVTM', so_luong: 1, don_gia: 1500000, vat: 8, ten_hang_hd: 'Dịch vụ thuê máy tháng 12/2026', soct_kho_hang: null },
    ])
    expect(rows[0].ghepMa).toBe(true)
    expect(tenHangKeToan(rows[0].ten_hang, rows[0].ma_hang, rows[0].ghepMa)).toBe('Mực MP6554S - 842166')
    expect(rows[1].ghepMa).toBe(false)
    expect(tenHangKeToan(rows[1].ten_hang, rows[1].ma_hang, rows[1].ghepMa)).toBe('Dịch vụ thuê máy tháng 12/2026')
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

describe('solveUnitPriceFromAfterVat (hỗ trợ tối đa 3 chữ số thập phân)', () => {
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

  it('nới rộng tối đa 3 chữ số thập phân để khớp 0đ với SL vừa và không vượt quá 3 số lẻ ở SL lớn', () => {
    const exactCases = [
      { target: 1200000, sl: 1200, vat: 8 },
      { target: 5000000, sl: 3333, vat: 8 },
    ]
    for (const c of exactCases) {
      const r = solveUnitPriceFromAfterVat(c.target, c.sl, c.vat)
      expect(r.diff).toBe(0)
      expect(r.decimals).toBeLessThanOrEqual(3)
      expect(lineMath(c.sl, r.donGia, c.vat).tong).toBe(c.target)
    }
    const huge = solveUnitPriceFromAfterVat(25000000, 50000, 8)
    expect(huge.decimals).toBeLessThanOrEqual(3)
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
      buyer: { ten: 'Công ty ABC', mst: '0100233103', dia_chi: 'Hà Nội' },
      items: [{ ten_hang: 'Mực TN514K', so_luong: 2, don_gia: 1388888.89, vat: 8 }],
    })
    expect(r.blocked).toBe(false)
    expect(r.issues).toHaveLength(0)
  })

  it('validateVietnamMst & preflight: chặn MST thiếu/thừa/sai định dạng, cảnh báo checksum, cho qua 10 số / 10-3 số / 12 số CCCD / trống', () => {
    // 10 chữ số chuẩn (CTCP Siêu Thanh Hà Nội)
    expect(validateVietnamMst('0100233103')).toEqual({ ok: true, kind: 'enterprise_10', checksumOk: true })
    // 13 chữ số chi nhánh có dấu -
    expect(validateVietnamMst('0100233103-001')).toEqual({ ok: true, kind: 'branch_13', checksumOk: true })
    // 12 chữ số CCCD cá nhân (TT 86/2024)
    expect(validateVietnamMst('001090012345')).toEqual({ ok: true, kind: 'personal_cccd_12', checksumOk: true })
    // Trống -> không chặn
    expect(validateVietnamMst('')).toEqual({ ok: true, kind: 'empty', checksumOk: true })

    // Thiếu số (9 số) -> CHẶN CỨNG
    const shortRes = checkInvoicePreflight({
      buyer: { ten: 'Công ty ABC', mst: '010023310', dia_chi: 'Hà Nội' },
      items: [{ ten_hang: 'Mực', so_luong: 1, don_gia: 100000, vat: 8 }],
    })
    expect(shortRes.blocked).toBe(true)
    expect(shortRes.errors.map(e => e.code)).toContain('invalid_mst')

    // 13 số liền thiếu dấu gạch ngang -> CHẶN CỨNG kèm gợi ý định dạng
    const noDash = validateVietnamMst('0100233103001')
    expect(noDash.ok).toBe(false)
    expect(noDash.error).toContain('0100233103-001')

    // Chứa chữ cái / khoảng trắng -> CHẶN CỨNG
    expect(validateVietnamMst('0100 233103').ok).toBe(false)
    expect(validateVietnamMst('010023310A').ok).toBe(false)

    // Đủ 10 số nhưng gõ nhầm 1 số (sai chữ số kiểm tra) -> cảnh báo warning, không chặn cứng
    const badChk = checkInvoicePreflight({
      buyer: { ten: 'Công ty ABC', mst: '0100233104', dia_chi: 'Hà Nội' },
      items: [{ ten_hang: 'Mực', so_luong: 1, don_gia: 100000, vat: 8 }],
    })
    expect(badChk.blocked).toBe(false)
    expect(badChk.warnings.map(w => w.code)).toContain('mst_checksum')
  })
})
