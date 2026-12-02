import { describe, it, expect } from 'vitest'
import { buildKhoBH, onAirFromFob, isExpired } from './bao-hanh'

// Kho hàng BH: tồn động tính từ Sổ bảo hành, gộp theo nhóm mã tương đương.
describe('buildKhoBH', () => {
  const cat = (ma: string, extra: any = {}) => ({ ma_hang: ma, ten_hang: `Tên ${ma}`, ...extra })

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
    // Mượn con A lắp máy khách trước (trả khách −1 A), hàng về đúng mã A (+1 A),
    // rồi lắp trả lap_tra_ma=A: hoàn mượn +1 A, lắp vào máy −1 A.
    const { data } = buildKhoBH([cat('A')], [
      { product_code: 'A', goods_received: true, back_to_customer: true, lap_tra: true, lap_tra_ma: 'A', lap_tra_sl: 1 },
    ])
    // A: +1 (về) −1 (trả khách) +1 (hoàn mượn) −1 (lắp) = 0
    expect(data.find(r => r.ma_hang === 'A')!.ton).toBe(0)
  })

  it('gộp nhóm tương đương: ton riêng từng mã, ton_nhom = tổng nhóm, nhom_other 2 chiều', () => {
    const { data } = buildKhoBH(
      [cat('A', { ma_thay_the: 'A1' }), cat('A1')],  // khai 1 chiều A→A1
      [
        { product_code: 'A', goods_received: true },   // +1 A
        { product_code: 'A1', goods_received: true },  // +1 A1
      ],
    )
    const rA = data.find(r => r.ma_hang === 'A')!
    const rA1 = data.find(r => r.ma_hang === 'A1')!
    expect(rA.ton).toBe(1)
    expect(rA1.ton).toBe(1)
    expect(rA.ton_nhom).toBe(2)
    expect(rA1.ton_nhom).toBe(2)
    // ≡ 2 chiều: A thấy A1 và A1 cũng thấy A (dù chỉ khai 1 chiều)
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

// On-air = cuối tháng, FOB + 12 tháng (giữ lại vài mốc để chốt).
describe('onAirFromFob / isExpired', () => {
  it('FOB + 12 tháng, cuối tháng', () => {
    expect(onAirFromFob('2025-09-27')).toBe('2026-09-30')
    expect(onAirFromFob('2025-12-15')).toBe('2026-12-31')
    expect(onAirFromFob('2025-02-10')).toBe('2026-02-28')
  })
  it('isExpired so theo ngày tham chiếu', () => {
    expect(isExpired('2026-09-30', '2026-10-01')).toBe(true)
    expect(isExpired('2026-09-30', '2026-09-30')).toBe(false)
    expect(isExpired('', '2030-01-01')).toBe(false)
  })
})
