import { describe, it, expect } from 'vitest'
import {
  isValidIsoDate,
  normalizeTimeHHMM,
  parseNgayExcel,
  parseGioExcel,
  nextMonthStart,
  shiftMonthYM,
  thuVN,
  thuLabelVN,
  fmtNgayVN,
  khoangGio,
  gioCa,
} from './ot'

describe('ot helpers — ngày/giờ & thứ VN', () => {
  it('isValidIsoDate chặn ngày không có thật (2026-02-31)', () => {
    expect(isValidIsoDate('2026-12-21')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false)
    expect(isValidIsoDate('2026-02-31')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('')).toBe(false)
  })

  it('normalizeTimeHHMM chuẩn hóa HH:MM và chặn giờ sai', () => {
    expect(normalizeTimeHHMM('8:00')).toBe('08:00')
    expect(normalizeTimeHHMM('08:30:00')).toBe('08:30')
    expect(normalizeTimeHHMM('  ')).toBeNull()
    expect(normalizeTimeHHMM('25:00')).toBeUndefined()
    expect(normalizeTimeHHMM('12:60')).toBeUndefined()
    expect(normalizeTimeHHMM('abc')).toBeUndefined()
  })

  it('parseNgayExcel & parseGioExcel parse đúng định dạng VN và loại ngày sai', () => {
    expect(parseNgayExcel('3/10/2026')).toBe('2026-10-03')
    expect(parseNgayExcel('21-12-2026')).toBe('2026-12-21')
    expect(parseNgayExcel('2026-12-21')).toBe('2026-12-21')
    expect(parseNgayExcel('31/02/2026')).toBe('')
    expect(parseGioExcel('8:30')).toBe('08:30')
    expect(parseGioExcel('99:99')).toBe('')
  })

  it('nextMonthStart & shiftMonthYM chuyển năm chính xác', () => {
    expect(nextMonthStart('2026-12')).toBe('2027-01-01')
    expect(nextMonthStart('2026-03')).toBe('2026-04-01')
    expect(shiftMonthYM('2026-12', 1)).toBe('2027-01')
    expect(shiftMonthYM('2027-01', -1)).toBe('2026-12')
  })

  it('thuVN & thuLabelVN hiển thị Chủ nhật thay vì Thứ CN', () => {
    expect(thuVN('2026-12-20')).toBe('CN')
    expect(thuLabelVN('2026-12-20')).toBe('Chủ nhật')
    expect(thuVN('2026-12-21')).toBe('2')
    expect(thuLabelVN('2026-12-21')).toBe('Thứ 2')
    expect(fmtNgayVN('2026-12-21')).toBe('21/12/2026')
    expect(khoangGio('08:00', '17:30')).toBe('08:00 - 17:30')
  })

  it('gioCa tính đúng số giờ trong ngày và qua đêm', () => {
    expect(gioCa('08:00', '12:00')).toBe(4)
    expect(gioCa('18:00', '20:30')).toBe(2.5)
    expect(gioCa('22:00', '02:00')).toBe(4)
    expect(gioCa('', '12:00')).toBe(0)
  })
})
