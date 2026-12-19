import { describe, it, expect } from 'vitest'
import { filterKhoItems, tokenizeKhoQuery, type KhoSearchItem } from './ktv-tra-cuu'

const SAMPLE: KhoSearchItem[] = [
  { ma_hang: 'TN225K', ten_hang: 'Mực đen bizhub 227/287/367', model: '227, 287, 367', hang: 'Konica', ton_kho: 8, ngung_su_dung: false, ma_thay_the: 'TN227K' },
  { ma_hang: 'TN227K', ten_hang: 'Mực đen bizhub C227i (cũ)', model: '227i', hang: 'Konica', ton_kho: 0, ngung_su_dung: true, ma_thay_the: 'TN225K' },
  { ma_hang: 'MP2500-DR', ten_hang: 'Cụm trống IM 2500 / 3000', model: 'IM 2500', hang: 'Ricoh', ton_kho: 3, ngung_su_dung: false, ma_thay_the: null },
  { ma_hang: 'CT200647', ten_hang: 'Hộp mực đen Apeos', model: 'Apeos 3560', hang: 'Fujifilm', ton_kho: 5, ngung_su_dung: false, ma_thay_the: 'CT202330' },
]

describe('ktv-tra-cuu', () => {
  it('tách từ khóa bỏ dấu và lọc stopwords tiếng Việt', () => {
    expect(tokenizeKhoQuery('tra cứu mực cho máy C227i')).toEqual(['muc', 'c227i'])
  })

  it('ưu tiên mã khớp chính xác và hàng đang sử dụng trước hàng ngưng sử dụng', () => {
    const res = filterKhoItems(SAMPLE, 'tn225k')
    expect(res[0]?.ma_hang).toBe('TN225K')
    expect(res.map(r => r.ma_hang)).toContain('TN227K') // khớp qua ma_thay_the
  })

  it('khớp model gõ liền "im2500" với "IM 2500" và "c227i" với "227i"', () => {
    expect(filterKhoItems(SAMPLE, 'trong im2500').map(r => r.ma_hang)).toEqual(['MP2500-DR'])
    expect(filterKhoItems(SAMPLE, 'muc c227i').map(r => r.ma_hang)).toEqual(['TN227K'])
  })

  it('tìm theo mã tương đương (ma_thay_the)', () => {
    expect(filterKhoItems(SAMPLE, 'CT202330').map(r => r.ma_hang)).toEqual(['CT200647'])
  })

  it('trả mảng rỗng khi query rỗng hoặc không khớp', () => {
    expect(filterKhoItems(SAMPLE, '   ')).toEqual([])
    expect(filterKhoItems(SAMPLE, 'khongtontai999')).toEqual([])
  })
})
