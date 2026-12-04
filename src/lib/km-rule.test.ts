import { describe, it, expect } from 'vitest'
import {
  parsePhuongTienList, ptMacDinh, splitGhiChu, composeGhiChu, phuongTienLabel, kmZero, PT_DEFAULT,
} from './km-rule'

const L = PT_DEFAULT // Xe máy(mặc định,tính km), Xe công ty(km0), CPN(km0), Gửi ship(km0)

describe('parsePhuongTienList', () => {
  it('JSON hợp lệ -> dùng', () => {
    const l = parsePhuongTienList('[{"ten":"Taxi","km0":false,"mac_dinh":true}]')
    expect(l).toEqual([{ ten: 'Taxi', km0: false, mac_dinh: true }])
  })
  it('rỗng/lỗi -> mặc định', () => {
    expect(parsePhuongTienList('')).toBe(PT_DEFAULT)
    expect(parsePhuongTienList('không-phải-json')).toBe(PT_DEFAULT)
    expect(parsePhuongTienList('[]')).toBe(PT_DEFAULT)
  })
  it('bỏ ngoặc vuông + dòng trống', () => {
    const l = parsePhuongTienList('[{"ten":"[Xe máy]"},{"ten":"  "}]')
    expect(l).toEqual([{ ten: 'Xe máy', km0: false, mac_dinh: false }])
  })
})

describe('ptMacDinh', () => {
  it('lấy mục mac_dinh', () => expect(ptMacDinh(L)).toBe('Xe máy'))
  it('không có mac_dinh -> mục đầu', () => expect(ptMacDinh([{ ten: 'A', km0: false }])).toBe('A'))
})

describe('splitGhiChu', () => {
  it('bóc nhãn khớp danh sách', () => {
    expect(splitGhiChu('[Xe công ty] mang trống', L)).toEqual({ pt: 'Xe công ty', note: 'mang trống' })
  })
  it('nhãn KHÔNG khớp danh sách -> coi là note', () => {
    expect(splitGhiChu('[gấp] xong trước trưa', L)).toEqual({ pt: null, note: '[gấp] xong trước trưa' })
  })
  it('không có nhãn', () => {
    expect(splitGhiChu('ghi chú thường', L)).toEqual({ pt: null, note: 'ghi chú thường' })
  })
  it('chỉ có nhãn, không note', () => {
    expect(splitGhiChu('[CPN]', L)).toEqual({ pt: 'CPN', note: '' })
  })
})

describe('composeGhiChu', () => {
  it('mặc định (Xe máy) -> không nhãn', () => {
    expect(composeGhiChu('Xe máy', 'abc', L)).toBe('abc')
  })
  it('phương tiện khác -> gắn nhãn đầu', () => {
    expect(composeGhiChu('Xe công ty', 'mang trống', L)).toBe('[Xe công ty] mang trống')
  })
  it('note rỗng -> chỉ nhãn', () => {
    expect(composeGhiChu('CPN', '', L)).toBe('[CPN]')
  })
  it('round-trip split(compose())', () => {
    const g = composeGhiChu('Gửi ship', 'giao gấp', L)
    expect(splitGhiChu(g, L)).toEqual({ pt: 'Gửi ship', note: 'giao gấp' })
  })
})

describe('kmZero', () => {
  it('Hỗ trợ online -> true (bất kể phương tiện)', () => {
    expect(kmZero('Hỗ trợ online', 'abc', L)).toBe(true)
  })
  it('phương tiện có cờ km0 -> true', () => {
    expect(kmZero('Sửa máy', '[Xe công ty] x', L)).toBe(true)
  })
  it('phương tiện tính km -> false', () => {
    expect(kmZero('Sửa máy', 'ghi chú thường', L)).toBe(false)
  })
  it('fallback CPN gõ tay (không nhãn) -> true', () => {
    expect(kmZero('Sửa máy', 'gửi CPN cho khách', L)).toBe(true)
  })
  it('nhãn không-km0 (giả sử Taxi tính km) -> false', () => {
    const l2 = [{ ten: 'Xe máy', km0: false, mac_dinh: true }, { ten: 'Taxi', km0: false }]
    expect(kmZero('Sửa máy', '[Taxi] đi xa', l2)).toBe(false)
  })
})

describe('phuongTienLabel', () => {
  it('bóc nhãn', () => expect(phuongTienLabel('[Xe công ty] x', L)).toBe('Xe công ty'))
  it('CPN gõ tay', () => expect(phuongTienLabel('gửi CPN', L)).toBe('CPN'))
  it('không gì -> mặc định', () => expect(phuongTienLabel('ghi chú thường', L)).toBe('Xe máy'))
})
