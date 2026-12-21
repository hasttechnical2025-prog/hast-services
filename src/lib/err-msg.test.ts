import { describe, it, expect } from 'vitest'
import { errMsg } from './err-msg'

describe('errMsg', () => {
  it('lấy message từ Error chuẩn', () => {
    expect(errMsg(new Error('Không tìm thấy'))).toBe('Không tìm thấy')
  })

  it('lấy message từ PostgrestError / plain object của Supabase (không trả [object Object])', () => {
    const pgErr = {
      code: '42703',
      message: 'column soct_khach_hang_1.id_cum does not exist',
      details: null,
      hint: null,
    }
    expect(errMsg(pgErr)).toBe('column soct_khach_hang_1.id_cum does not exist')
    expect(errMsg({ error: 'Thiếu dữ liệu' })).toBe('Thiếu dữ liệu')
    expect(errMsg({ details: 'Chi tiết lỗi' })).toBe('Chi tiết lỗi')
  })

  it('trả về fallback khi gặp object rỗng hoặc giá trị không rõ', () => {
    expect(errMsg({})).toBe('Lỗi máy chủ')
    expect(errMsg(null)).toBe('Lỗi máy chủ')
    expect(errMsg(undefined, 'Không xác định')).toBe('Không xác định')
    expect(errMsg('   ', 'Rỗng')).toBe('Rỗng')
    expect(errMsg('Lỗi chuỗi')).toBe('Lỗi chuỗi')
  })
})
