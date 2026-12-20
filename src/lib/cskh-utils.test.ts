import { describe, it, expect } from 'vitest'
import {
  autoPhanLoai,
  computeLogSummaryByMachine,
  laLoaiPhucVuCSKH,
  normThang,
  parseLienHe,
  stripPhieuPrefix,
} from './cskh-utils'

describe('cskh-utils', () => {
  it('phân loại đúng theo ngưỡng tháng', () => {
    const nowMs = Date.parse('2026-12-20T02:00:00Z') // 2026-12-20 09:00 VN
    expect(autoPhanLoai('2026-10', 6, 12, nowMs)).toBe('dang_dung')
    expect(autoPhanLoai('2026-06', 6, 12, nowMs)).toBe('nguy_co')
    expect(autoPhanLoai('2025-12', 6, 12, nowMs)).toBe('da_mat')
    expect(autoPhanLoai(null, 6, 12, nowMs)).toBe('da_mat')
  })

  it('nhận diện đúng loại việc phục vụ CSKH', () => {
    expect(laLoaiPhucVuCSKH('Sửa máy')).toBe(true)
    expect(laLoaiPhucVuCSKH('Thay vật tư')).toBe(true)
    expect(laLoaiPhucVuCSKH('Giao mực')).toBe(true)
    expect(laLoaiPhucVuCSKH('Lắp đặt')).toBe(true)
    expect(laLoaiPhucVuCSKH('Bảo trì')).toBe(false)
    expect(laLoaiPhucVuCSKH('Kiểm tra')).toBe(false)
  })

  it('tách đúng SĐT, người liên hệ, vật tư và chuẩn hóa tháng', () => {
    const p = parseLienHe('01 hộp mực TN628 - Chị Hoa 0912.345.678')
    expect(p.dien_thoai).toBe('0912345678')
    expect(p.nguoi).toBe('Chị Hoa')
    expect(p.vat_tu).toBe('01 hộp mực TN628')
    expect(normThang('07/2025')).toBe('2025-07')
    expect(normThang('2026-3')).toBe('2026-03')
  })

  it('computeLogSummaryByMachine giữ hẹn quá hạn và tắt hẹn khi đã gọi trong đúng ngày hẹn', () => {
    // 1) Hẹn quá hạn chưa xử lý -> phải giữ nguyên (không bị lọc mất)
    const m1 = computeLogSummaryByMachine([
      { id: 1, ma_may: 'M01', ngay: '2026-12-10', ngay_hen: '2026-12-18', created_at: '2026-12-10T02:00:00Z' },
    ])
    expect(m1.get('M01')).toEqual({ lan_cham: '2026-12-10', hen: '2026-12-18' })

    // 2) Hẹn ngày 20/12, gọi xong đúng ngày 20/12 -> hẹn đã xử lý (hen = null)
    const m2 = computeLogSummaryByMachine([
      { id: 1, ma_may: 'M02', ngay: '2026-12-10', ngay_hen: '2026-12-20', created_at: '2026-12-10T02:00:00Z' },
      { id: 2, ma_may: 'M02', ngay: '2026-12-20', ngay_hen: null, created_at: '2026-12-20T03:00:00Z' },
    ])
    expect(m2.get('M02')).toEqual({ lan_cham: '2026-12-20', hen: null })

    // 3) Gọi sáng 20/12 rồi hẹn lại chiều 20/12 -> bản thân log đó KHÔNG tự giải quyết hẹn của mình
    const m3 = computeLogSummaryByMachine([
      { id: 5, ma_may: 'M03', ngay: '2026-12-20', ngay_hen: '2026-12-20', created_at: '2026-12-20T02:00:00Z' },
    ])
    expect(m3.get('M03')).toEqual({ lan_cham: '2026-12-20', hen: '2026-12-20' })

    // 4) Hẹn cũ 18/12 được gọi ngày 20/12 và hẹn tiếp 25/12 -> chỉ còn 25/12
    const m4 = computeLogSummaryByMachine([
      { id: 1, ma_may: 'M04', ngay: '2026-12-10', ngay_hen: '2026-12-18', created_at: '2026-12-10T02:00:00Z' },
      { id: 2, ma_may: 'M04', ngay: '2026-12-20', ngay_hen: '2026-12-25', created_at: '2026-12-20T02:00:00Z' },
    ])
    expect(m4.get('M04')).toEqual({ lan_cham: '2026-12-20', hen: '2026-12-25' })
  })

  it('stripPhieuPrefix tách sạch tiền tố ngày/phiếu', () => {
    expect(stripPhieuPrefix('[05/12] Mực TN628 x2, Trống DR316k')).toBe('Mực TN628 x2, Trống DR316k')
    expect(stripPhieuPrefix('[05/12 · #958370] Mực TN628')).toBe('Mực TN628')
    expect(stripPhieuPrefix('Hộp mực TN628')).toBe('Hộp mực TN628')
  })
})
