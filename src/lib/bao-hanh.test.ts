import { describe, it, expect } from 'vitest'
import {
  buildKhoBH,
  onAirFromFob,
  isExpired,
  parseBhDateISO,
  parseSpreadsheetPaste,
  isCaseDangMuon,
  type KhoBHCatalogItem,
} from './bao-hanh'

// Kho hàng BH: tồn động tính từ Sổ bảo hành, gộp theo nhóm mã tương đương.
describe('buildKhoBH', () => {
  const cat = (ma: string, extra: Partial<KhoBHCatalogItem> = {}): KhoBHCatalogItem => ({
    ma_hang: ma,
    ten_hang: `Tên ${ma}`,
    ...extra,
  })

  it('hàng về +1, trả khách −1 theo mã gửi (không có mã trả về)', () => {
    const { data } = buildKhoBH([cat('A')], [
      { product_code: 'A', goods_received: true },
      { product_code: 'A', goods_received: true },
      { product_code: 'A', back_to_customer: true },
    ])
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(1)
  })

  it('mã trả về KHÁC mã gửi: cộng/trừ vào mã THỰC NHẬN', () => {
    const { data } = buildKhoBH([cat('A'), cat('A1')], [
      { product_code: 'A', ma_tra_ve: 'A1', goods_received: true },
    ])
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(0)
    expect(data.find(r => r.ma_hang === 'A1')!.ton).toBe(1)
  })

  it('đang mượn: trả khách trước khi hàng về → mã gửi âm', () => {
    const { data } = buildKhoBH([cat('A')], [
      { product_code: 'A', back_to_customer: true, goods_received: false },
    ])
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(-1)
  })

  it('lắp trả (luồng đang mượn, mã lắp = mã gửi) → mã gửi về 0', () => {
    const { data } = buildKhoBH([cat('A')], [
      { product_code: 'A', goods_received: true, back_to_customer: true, lap_tra: true, lap_tra_ma: 'A', lap_tra_sl: 1 },
    ])
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(0)
  })

  it('gộp nhóm tương đương: ton riêng từng mã, ton_nhom = tổng nhóm, nhom_other 2 chiều', () => {
    const { data } = buildKhoBH(
      [cat('A', { ma_thay_the: 'A1' }), cat('A1')],
      [
        { product_code: 'A', goods_received: true },
        { product_code: 'A1', goods_received: true },
      ],
    )
    const rA = data.find(r => r.ma_hang === 'A')!
    const rA1 = data.find(r => r.ma_hang === 'A1')!
    expect(rA.ton).toBe(1)
    expect(rA1.ton).toBe(1)
    expect(rA.ton_nhom).toBe(2)
    expect(rA1.ton_nhom).toBe(2)
    expect(rA.nhom_other).toEqual(['A1'])
    expect(rA1.nhom_other).toEqual(['A'])
  })

  it('mã ngoài danh mục (hãng trả mã lạ) → orphan, không lọt vào data', () => {
    const { data, orphan } = buildKhoBH([cat('A')], [
      { product_code: 'A', ma_tra_ve: 'ZZZ', goods_received: true },
    ])
    expect(data.find(r => r.ma_hang === 'ZZZ')).toBeUndefined()
    expect(orphan).toEqual([{ ma_hang: 'ZZZ', ton_nhom: 1 }])
  })

  it('giữ nguyên field danh mục (ngung_su_dung…) khi làm giàu dòng', () => {
    const { data } = buildKhoBH([cat('A', { ngung_su_dung: true, model: 'X' })], [])
    const rA = data.find(r => r.ma_hang === 'A')!
    expect(rA.ngung_su_dung).toBe(true)
    expect(rA.model).toBe('X')
    expect(rA.ton).toBe(0)
  })

  it('chuẩn hóa mã: chữ thường/khoảng trắng gộp cùng một mã', () => {
    const { data } = buildKhoBH([cat('A')], [
      { product_code: ' a ', goods_received: true },
      { product_code: 'A', goods_received: true },
    ])
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(2)
  })
})

describe('isCaseDangMuon', () => {
  it('chỉ gắn cờ cho ca đã trả khách mà hàng CHƯA về, không báo nhầm ca cũ đã hoàn tất', () => {
    const khoTon = { A: -1 }
    expect(isCaseDangMuon({ product_code: 'A', goods_received: false, back_to_customer: true, lap_tra: false }, khoTon)).toBe(true)
    expect(isCaseDangMuon({ product_code: 'A', goods_received: true, back_to_customer: true, lap_tra: false }, khoTon)).toBe(false)
    expect(isCaseDangMuon({ product_code: 'A', goods_received: false, back_to_customer: true, lap_tra: true }, khoTon)).toBe(false)
    expect(isCaseDangMuon({ product_code: 'A', goods_received: false, back_to_customer: true, lap_tra: false }, { A: 0 })).toBe(false)
  })
})

describe('parseBhDateISO / onAirFromFob / isExpired', () => {
  it('parse đúng các định dạng ngày hợp lệ và chặn ngày lịch ảo', () => {
    expect(parseBhDateISO('24/09/2026')).toBe('2026-09-24')
    expect(parseBhDateISO('24-09-2026')).toBe('2026-09-24')
    expect(parseBhDateISO('24.09.2026')).toBe('2026-09-24')
    expect(parseBhDateISO('2026-09-24')).toBe('2026-09-24')
    expect(parseBhDateISO('2026-09-24T10:00:00Z')).toBe('2026-09-24')
    expect(parseBhDateISO('31/02/2026')).toBeNull()
    expect(parseBhDateISO('2026-13-01')).toBeNull()
    expect(parseBhDateISO('29/02/2025')).toBeNull()
    expect(parseBhDateISO('29/02/2024')).toBe('2024-02-29')
  })

  it('FOB + 12 tháng, cuối tháng (trả rỗng nếu ngày không hợp lệ)', () => {
    expect(onAirFromFob('2025-09-27')).toBe('2026-09-30')
    expect(onAirFromFob('2025-12-15')).toBe('2026-12-31')
    expect(onAirFromFob('2025-02-10')).toBe('2026-02-28')
    expect(onAirFromFob('2025-02-31')).toBe('')
    expect(onAirFromFob('2025-13-10')).toBe('')
  })

  it('isExpired so theo ngày tham chiếu', () => {
    expect(isExpired('2026-09-30', '2026-10-01')).toBe(true)
    expect(isExpired('2026-09-30', '2026-09-30')).toBe(false)
    expect(isExpired('', '2030-01-01')).toBe(false)
  })
})

describe('parseSpreadsheetPaste', () => {
  it('tách TSV và CSV có dấu phẩy trong ngoặc kép không vỡ cột', () => {
    expect(parseSpreadsheetPaste('A\tB\tC\n1\t"2, 3"\t4')).toEqual([['A', 'B', 'C'], ['1', '2, 3', '4']])
    expect(parseSpreadsheetPaste('60004721,TM100216,250020,"Apeos 7580, D-B610",24/09/2026,INV-1')).toEqual([
      ['60004721', 'TM100216', '250020', 'Apeos 7580, D-B610', '24/09/2026', 'INV-1'],
    ])
  })
})
