import { describe, expect, it } from 'vitest'
import { addMonthsIso, hdbtStatus, hdExpiryBucket, loaiHdBadge } from '@/lib/hd-status'

describe('addMonthsIso', () => {
  it('cộng tháng bình thường và vắt qua năm', () => {
    expect(addMonthsIso('2026-04-15', 2)).toBe('2026-06-15')
    expect(addMonthsIso('2026-11-20', 3)).toBe('2027-02-20')
  })

  it('kẹp ngày cuối tháng (không bị tràn sang tháng kế)', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsIso('2024-01-31', 1)).toBe('2024-02-29') // năm nhuận
    expect(addMonthsIso('2026-03-31', 1)).toBe('2026-04-30')
  })
})

describe('hdbtStatus', () => {
  const today = '2026-06-01'

  it('trả null khi trống hoặc ngày không hợp lệ', () => {
    expect(hdbtStatus(null, today)).toBeNull()
    expect(hdbtStatus('', today)).toBeNull()
    expect(hdbtStatus('2026-02-30', today)).toBeNull()
    expect(hdbtStatus('invalid', today)).toBeNull()
  })

  it('phân loại đúng Đã hết hạn / Sắp hết hạn (<= 30 ngày) / Còn hạn', () => {
    expect(hdbtStatus('2026-05-31', today)).toMatchObject({ label: '31/05/2026', note: 'Đã hết hạn' })
    expect(hdbtStatus('2026-06-01', today)).toMatchObject({ label: '01/06/2026', note: 'Còn 0 ngày' })
    expect(hdbtStatus('2026-07-01', today)).toMatchObject({ label: '01/07/2026', note: 'Còn 30 ngày' })
    expect(hdbtStatus('2026-07-02', today)).toMatchObject({ label: '02/07/2026', note: 'Còn hạn' })
  })

  it('hỗ trợ chuỗi ISO có timestamp mà không lệch múi giờ', () => {
    expect(hdbtStatus('2026-06-01T00:00:00Z', today)).toMatchObject({ label: '01/06/2026', note: 'Còn 0 ngày' })
  })
})

describe('hdExpiryBucket', () => {
  const today = '2026-01-31'

  it('trả none nếu không có loại HĐ hoặc không có ngày hết hạn', () => {
    expect(hdExpiryBucket('', '2026-02-15', 2, today)).toBe('none')
    expect(hdExpiryBucket('HĐBT', null, 2, today)).toBe('none')
  })

  it('phân nhóm expired / expiring / active cho mọi loại HĐ (HĐBT, Máy thuê, Máy CPC)', () => {
    expect(hdExpiryBucket('Máy thuê', '2026-01-30', 2, today)).toBe('expired')
    expect(hdExpiryBucket('Máy thuê', '2026-01-31', 2, today)).toBe('expiring')
    expect(hdExpiryBucket('HĐBT', '2026-03-31', 2, today)).toBe('expiring')
    expect(hdExpiryBucket('Máy CPC', '2026-04-01', 2, today)).toBe('active')
  })
})

describe('loaiHdBadge', () => {
  const today = '2026-06-01'

  it('bám theo Loại HĐ thay vì chỉ ngày hết hạn', () => {
    expect(loaiHdBadge('', '2026-12-31', today).text).toBe('Không HĐ')
    expect(loaiHdBadge('Máy thuê', null, today).text).toBe('Máy thuê: chưa có hạn')
    expect(loaiHdBadge('HĐBT', '2026-12-31', today).text).toBe('HĐBT: Còn hạn (31/12/2026)')
    expect(loaiHdBadge('Máy CPC', '2026-05-01', today).text).toBe('Máy CPC: Đã hết hạn (01/05/2026)')
  })
})
