import { describe, it, expect } from 'vitest'
import { fmtMoney, fmtMoneyDec, parseDecMoney, fmtDate, normVi, compareVi } from './format'

// ─────────────────────────────────────────────────────────────────────────────
// NHÓM TIỀN TỆ — khóa luật hiển thị #.### (AGENTS.md). Vỡ đây = sai số trên MỌI
// chứng từ: báo giá, công nợ, HĐBT, phí bảo trì, xuất HĐ, báo cáo tháng.
// ─────────────────────────────────────────────────────────────────────────────

describe('fmtMoney — số tiền nguyên, phân tách nghìn bằng dấu chấm', () => {
  it('phân tách hàng nghìn bằng "."', () => {
    expect(fmtMoney(2000000)).toBe('2.000.000')
    expect(fmtMoney(150000)).toBe('150.000')
    expect(fmtMoney(0)).toBe('0')
  })
  it('làm tròn số thực trước khi format', () => {
    expect(fmtMoney(2166666.67)).toBe('2.166.667')
    expect(fmtMoney(2166666.4)).toBe('2.166.666')
  })
  it('nhận cả chuỗi số', () => {
    expect(fmtMoney('2000000')).toBe('2.000.000')
  })
  it('rỗng/không hợp lệ -> chuỗi rỗng (không ra "NaN")', () => {
    expect(fmtMoney(null)).toBe('')
    expect(fmtMoney(undefined)).toBe('')
    expect(fmtMoney('')).toBe('')
    expect(fmtMoney('abc')).toBe('')
    expect(fmtMoney(Infinity)).toBe('')
  })
})

describe('fmtMoneyDec — tiền có thể lẻ (đơn giá chưa VAT ÷ 1,08)', () => {
  it('thập phân dùng "," kiểu vi-VN, mặc định tối đa 3 chữ số', () => {
    expect(fmtMoneyDec(2166666.667)).toBe('2.166.666,667')
    expect(fmtMoneyDec(2166666.67)).toBe('2.166.666,67')
    expect(fmtMoneyDec(1.23456)).toBe('1,235')
  })
  it('số chẵn không thừa phần thập phân', () => {
    expect(fmtMoneyDec(2340000)).toBe('2.340.000')
  })
  it('cắt theo maxDecimals', () => {
    expect(fmtMoneyDec(1.239, 2)).toBe('1,24')
    expect(fmtMoneyDec(1.239, 0)).toBe('1')
  })
  it('rỗng/không hợp lệ -> chuỗi rỗng', () => {
    expect(fmtMoneyDec(null)).toBe('')
    expect(fmtMoneyDec('')).toBe('')
    expect(fmtMoneyDec('abc')).toBe('')
  })
})

describe('parseDecMoney — bóc chuỗi người dùng gõ về số', () => {
  it('kiểu vi-VN: "." nghìn, "," thập phân', () => {
    expect(parseDecMoney('2.166.666,67')).toBe(2166666.67)
    expect(parseDecMoney('2.340.000')).toBe(2340000) // nhiều "." không "," -> "." là nghìn
  })
  it('một dấu "." coi là thập phân, trừ dạng tiền chẵn nghìn xxx.000', () => {
    expect(parseDecMoney('1.5')).toBe(1.5)
    expect(parseDecMoney('925.926')).toBe(925.926)
    expect(parseDecMoney('400.000')).toBe(400000)
    expect(parseDecMoney('3.333.333.5')).toBe(3333333.5)
  })
  it('bỏ ký tự rác (đ, khoảng trắng, chữ)', () => {
    expect(parseDecMoney('2.000.000 đ')).toBe(2000000)
  })
  it('rỗng/không parse được -> null', () => {
    expect(parseDecMoney('')).toBeNull()
    expect(parseDecMoney('abc')).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// NGÀY — luôn DD/MM/YYYY, không theo locale trình duyệt.
// ─────────────────────────────────────────────────────────────────────────────

describe('fmtDate — luôn DD/MM/YYYY', () => {
  it('chuỗi ISO', () => {
    expect(fmtDate('2026-07-04')).toBe('04/07/2026')
  })
  it('đối tượng Date', () => {
    expect(fmtDate(new Date(2027, 0, 5))).toBe('05/01/2027') // tháng 0 = tháng 1
  })
  it('rỗng/không hợp lệ -> chuỗi rỗng', () => {
    expect(fmtDate(null)).toBe('')
    expect(fmtDate('')).toBe('')
    expect(fmtDate('không-phải-ngày')).toBe('')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// TÌM KIẾM / SORT tiếng Việt — dùng ở mọi bảng (ô lọc không dấu + sort cột).
// ─────────────────────────────────────────────────────────────────────────────

describe('normVi — chuẩn hóa tìm không dấu', () => {
  it('bỏ dấu + đ->d + lowercase', () => {
    expect(normVi('Nguyễn Đức')).toBe('nguyen duc')
    expect(normVi('ĐÀ NẴNG')).toBe('da nang')
  })
  it('null/undefined -> chuỗi rỗng', () => {
    expect(normVi(null)).toBe('')
    expect(normVi(undefined)).toBe('')
  })
})

describe('compareVi — sort cột, số trong chuỗi so theo giá trị', () => {
  it('số phiếu so theo giá trị (957075 < 958026)', () => {
    expect(compareVi('957075', '958026')).toBeLessThan(0)
    expect(compareVi('958026', '957075')).toBeGreaterThan(0)
  })
  it('chữ tiếng Việt theo thứ tự bảng chữ cái', () => {
    expect(compareVi('An', 'Bình')).toBeLessThan(0)
  })
  it('bằng nhau -> 0', () => {
    expect(compareVi('abc', 'abc')).toBe(0)
  })
})
