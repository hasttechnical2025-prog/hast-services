import { describe, it, expect } from 'vitest'
import {
  soBanTinhPhi, tinhDongMay, tinhTongBangKe, kyTruoc,
  chotSoDate, kyNgayHoaDon, kyLabel, counterStatus,
} from './thue-cpc'

describe('thue-cpc billing calculations', () => {
  it('soBanTinhPhi: ưu tiên cam kết tối thiểu, nếu không thì trừ định mức miễn phí', () => {
    expect(soBanTinhPhi(1000, 0, 3000)).toBe(3000)
    expect(soBanTinhPhi(4500, 0, 3000)).toBe(4500)
    expect(soBanTinhPhi(1000, 2000, 0)).toBe(0)
    expect(soBanTinhPhi(2500, 2000, 0)).toBe(500)
    // Khi có cả hai -> ưu tiên cam kết
    expect(soBanTinhPhi(1000, 500, 2000)).toBe(2000)
  })

  it('tinhDongMay: tính đúng bản in đen trắng, màu, phí cố định và kẹp >= 0 khi counter lùi', () => {
    const may = {
      id: 'm1',
      don_gia_bw: 120,
      don_gia_mau: 800,
      dinh_muc_mien_phi_bw: 1000,
      dinh_muc_mien_phi_mau: 100,
      phi_thue_thang: 1_500_000,
    }
    const row = tinhDongMay(may, { so_bw: 13500, so_mau: 1250 }, { so_bw: 10000, so_mau: 1000 })
    expect(row.so_bw_su_dung).toBe(3500)
    expect(row.so_mau_su_dung).toBe(250)
    expect(row.so_bw_tinh_phi).toBe(2500)
    expect(row.so_mau_tinh_phi).toBe(150)
    expect(row.tien_ban_in).toBe(2500 * 120 + 150 * 800) // 300_000 + 120_000 = 420_000
    expect(row.thanh_tien).toBe(1_920_000)

    const backward = tinhDongMay(may, { so_bw: 9000, so_mau: 500 }, { so_bw: 10000, so_mau: 1000 })
    expect(backward.so_bw_su_dung).toBe(0)
    expect(backward.so_mau_su_dung).toBe(0)
    expect(backward.thanh_tien).toBe(1_500_000)
  })

  it('tinhTongBangKe: cộng phí cơ bản và làm tròn VAT', () => {
    const d1 = tinhDongMay({ id: 'm1', don_gia_bw: 100, phi_thue_thang: 1_000_000 }, { so_bw: 2000, so_mau: 0 }, { so_bw: 1000, so_mau: 0 })
    const res = tinhTongBangKe([d1], 8, 500_000)
    expect(res.tong_truoc_vat).toBe(1_600_000)
    expect(res.tong_sau_vat).toBe(1_728_000)
  })

  it('kyTruoc: lùi đúng qua mốc đầu năm', () => {
    expect(kyTruoc('2026-01')).toBe('2025-12')
    expect(kyTruoc('2026-07')).toBe('2026-06')
  })

  it('chotSoDate: áp đúng ngưỡng chuyển kỳ và kẹp ngày cuối tháng', () => {
    // Cuối tháng -> ngày cuối chính tháng M
    expect(chotSoDate('2026-02', null, true)?.toISOString().slice(0, 10)).toBe('2026-02-28')
    expect(chotSoDate('2024-02', null, true)?.toISOString().slice(0, 10)).toBe('2024-02-29')
    // Ngày chốt > ngưỡng 20 -> chính tháng M
    expect(chotSoDate('2026-09', 25, false, 20)?.toISOString().slice(0, 10)).toBe('2026-09-25')
    expect(chotSoDate('2026-02', 31, false, 20)?.toISOString().slice(0, 10)).toBe('2026-02-28')
    // Ngày chốt <= ngưỡng 20 -> tháng M+1
    expect(chotSoDate('2026-08', 18, false, 20)?.toISOString().slice(0, 10)).toBe('2026-09-18')
    expect(chotSoDate('2026-12', 10, false, 20)?.toISOString().slice(0, 10)).toBe('2027-01-10')
    expect(chotSoDate('2026-09', null, false)).toBeNull()
  })

  it('kyNgayHoaDon & kyLabel: định dạng đúng kỳ hóa đơn', () => {
    expect(kyNgayHoaDon('2026-02', null, true)).toEqual({ dau: '01/02/2026', cuoi: '28/02/2026' })
    expect(kyNgayHoaDon('2026-01', 15, false)).toEqual({ dau: '15/12/2025', cuoi: '15/01/2026' })
    expect(kyNgayHoaDon('2026-03', 31, false)).toEqual({ dau: '28/02/2026', cuoi: '31/03/2026' })
    expect(kyLabel('2026-02', 'tu_den', null, true)).toBe('từ ngày 01/02/2026 đến 28/02/2026')
    expect(kyLabel('2026-02', 'thang', null, true)).toBe('tháng 2/2026')
  })

  it('counterStatus: phân loại đúng done / no_date / overdue / due_soon / not_yet', () => {
    const chot = new Date(Date.UTC(2026, 8, 25)) // 2026-09-25
    expect(counterStatus(chot, true, '2026-09-28')).toEqual({ status: 'done', days: 0 })
    expect(counterStatus(null, false, '2026-09-25')).toEqual({ status: 'no_date', days: 0 })
    expect(counterStatus(chot, false, '2026-09-28', 3)).toEqual({ status: 'overdue', days: 3 })
    expect(counterStatus(chot, false, '2026-09-23', 3)).toEqual({ status: 'due_soon', days: 2 })
    expect(counterStatus(chot, false, '2026-09-20', 3)).toEqual({ status: 'not_yet', days: 5 })
  })
})
