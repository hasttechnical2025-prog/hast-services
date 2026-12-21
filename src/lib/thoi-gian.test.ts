import { describe, expect, it } from 'vitest'
import { clampPhut, fmtThoiLuong, phutGiua, subtractWorkdaysIso } from '@/lib/thoi-gian'

describe('fmtThoiLuong', () => {
  it('hiển thị thô theo bước 5 phút', () => {
    expect(fmtThoiLuong(null)).toBe('—')
    expect(fmtThoiLuong(0)).toBe('—')
    expect(fmtThoiLuong(2)).toBe('<5p')
    expect(fmtThoiLuong(47)).toBe('45p')
    expect(fmtThoiLuong(83)).toBe('1g25p')
    expect(fmtThoiLuong(120)).toBe('2g')
  })
})

describe('phutGiua & clampPhut', () => {
  it('tính phút giữa 2 mốc ISO và kẹp trong [0, 1440]', () => {
    expect(phutGiua('2026-06-01T08:00:00Z', '2026-06-01T09:35:40Z')).toBe(95)
    expect(phutGiua(null, '2026-06-01T09:00:00Z')).toBeNull()
    expect(clampPhut(-5)).toBe(0)
    expect(clampPhut(2000)).toBe(1440)
  })
})

describe('subtractWorkdaysIso', () => {
  it('lùi ngày làm việc bỏ qua Thứ 7 & Chủ Nhật không lệch múi giờ', () => {
    // 2026-06-01 là Thứ Hai -> lùi 1 ngày làm việc ra Thứ Sáu 2026-05-29; lùi 2 ra Thứ Năm 2026-05-28
    expect(subtractWorkdaysIso('2026-06-01', 1)).toBe('2026-05-29')
    expect(subtractWorkdaysIso('2026-06-01', 2)).toBe('2026-05-28')
    // 2026-06-03 là Thứ Tư -> lùi 2 ngày làm việc ra Thứ Hai 2026-06-01
    expect(subtractWorkdaysIso('2026-06-03', 2)).toBe('2026-06-01')
    // Chủ Nhật 2026-05-31 -> lùi 1 ngày làm việc ra Thứ Sáu 2026-05-29
    expect(subtractWorkdaysIso('2026-05-31', 1)).toBe('2026-05-29')
  })
})
