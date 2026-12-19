import { describe, it, expect } from 'vitest'
import {
  parseThangBaoTri, formatThangBaoTri, dangTamDung, nghiBaoTri,
  canBaoTriThang, congThang, demThangHieuLuc, doiChieuNam,
  CELL_DA_LAM, CELL_THIEU, CELL_CHUA_TOI, CELL_CHUA_CO, CELL_NGUNG,
} from './bao-tri'

describe('bao-tri schedule & reconciliation', () => {
  it('parseThangBaoTri & formatThangBaoTri chuẩn hóa và bỏ giá trị ngoài 1..12', () => {
    expect(parseThangBaoTri('12, 2, 2, 0, 13, 6')).toEqual([2, 6, 12])
    expect(formatThangBaoTri([4, 2, 2, 13])).toBe('2,4')
    expect(formatThangBaoTri([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBe('')
  })

  it('dangTamDung: hỗ trợ tạm dừng vô hạn và theo khoảng [từ, đến]', () => {
    expect(dangTamDung('2026-06', '2026-05')).toBe(false)
    expect(dangTamDung('2026-06', '2026-06')).toBe(true)
    expect(dangTamDung('2026-06', '2026-12')).toBe(true)

    expect(dangTamDung('2026-06', '2026-05', '2026-08')).toBe(false)
    expect(dangTamDung('2026-06', '2026-07', '2026-08')).toBe(true)
    expect(dangTamDung('2026-06', '2026-09', '2026-08')).toBe(false)
  })

  it('nghiBaoTri & canBaoTriThang: hợp 2 lớp tạm hoãn lẻ / cụm và kiểm loại HĐ + lịch', () => {
    const may = {
      ma_may: 'M001',
      loai_hd: 'HĐBT',
      thang_bao_tri: '2,4,6,8,10,12',
      bat_dau_tu_thang: '2026-03',
      tam_hoan_cum_tu_thang: '2026-06',
      tam_hoan_cum_den_thang: '2026-06',
    }
    expect(canBaoTriThang(may, '2026-02')).toBe(false) // chưa bắt đầu
    expect(canBaoTriThang(may, '2026-03')).toBe(false) // không có trong lịch chẵn
    expect(canBaoTriThang(may, '2026-04')).toBe(true)
    expect(nghiBaoTri(may, '2026-06')).toBe(true)      // nghỉ theo cụm
    expect(canBaoTriThang(may, '2026-06')).toBe(false)
    expect(canBaoTriThang(may, '2026-08')).toBe(true)  // hết tạm hoãn cụm tự theo dõi lại
    expect(canBaoTriThang({ ...may, loai_hd: 'Máy thuê' }, '2026-04')).toBe(false)
  })

  it('congThang & demThangHieuLuc', () => {
    expect(congThang('2025-11', 3)).toBe('2026-02')
    expect(congThang('2026-01', -2)).toBe('2025-11')
    const may = {
      ma_may: 'M002',
      loai_hd: 'HĐBT',
      bat_dau_tu_thang: '2026-03',
      tam_dung_tu_thang: '2026-10',
      tam_dung_den_thang: '2026-11',
    }
    // Kỳ 12 tháng từ 2026-01..2026-12: bỏ T1, T2 (chưa lắp) và T10, T11 (tạm dừng) => 8 tháng
    expect(demThangHieuLuc(may, '2026-01')).toBe(8)
  })

  it('doiChieuNam: tính chính xác theo_hd, da_lam, thieu, con_lai giữa năm', () => {
    const may = {
      ma_may: 'M003',
      loai_hd: 'HĐBT',
      thang_bao_tri: '', // hằng tháng
      bat_dau_tu_thang: '2026-04',
      tam_dung_tu_thang: '2026-06',
      tam_dung_den_thang: '2026-06',
    }
    // Đã làm T4 và T6 (làm ngoài lịch tạm dừng vẫn ghi ✓), xem tới T7
    const r = doiChieuNam(may, 2026, new Set([4, 6]), 7)
    expect(r.cells[0]).toBe(CELL_CHUA_CO) // T1
    expect(r.cells[3]).toBe(CELL_DA_LAM)  // T4
    expect(r.cells[4]).toBe(CELL_THIEU)   // T5 quá hạn
    expect(r.cells[5]).toBe(CELL_DA_LAM)  // T6 đã làm thật
    expect(r.cells[6]).toBe(CELL_THIEU)   // T7 quá hạn
    expect(r.cells[7]).toBe(CELL_CHUA_TOI)// T8 chưa tới
    expect(r.theo_hd).toBe(8) // T4..T12 trừ T6 tạm dừng = 8
    expect(r.da_lam).toBe(2)
    expect(r.thieu).toBe(2)   // T5, T7
    expect(r.con_lai).toBe(5) // T8..T12

    // Nếu T6 không làm -> ô ghi N
    const r2 = doiChieuNam(may, 2026, new Set([4]), 7)
    expect(r2.cells[5]).toBe(CELL_NGUNG)
  })
})
