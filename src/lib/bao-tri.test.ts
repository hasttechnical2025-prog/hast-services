import { describe, it, expect } from 'vitest'
import {
  parseThangBaoTri, formatThangBaoTri, dangTamDung, nghiBaoTri,
  canBaoTriThang, congThang, demThangHieuLuc, demThangHieuLucKy,
  doiChieuNam, doiChieuKy, monthsInRange, nextContractPeriod,
  periodFromSignDate, addDaysIso,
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

  it('monthsInRange & nextContractPeriod xử lý chuẩn kỳ vắt ngang 2 năm', () => {
    // 01/07/2026 -> 30/06/2027 = đúng 12 tháng 2026-07..2027-06
    const m1 = monthsInRange('2026-07-01', '2027-06-30')
    expect(m1).toHaveLength(12)
    expect(m1[0]).toBe('2026-07')
    expect(m1[11]).toBe('2027-06')

    // 01/07/2026 -> 01/07/2027 (tròn năm) = vẫn đúng 12 tháng 2026-07..2027-06
    const m2 = monthsInRange('2026-07-01', '2027-07-01')
    expect(m2).toEqual(m1)

    // Phụ lục 6 tháng 01/07/2026 -> 31/12/2026
    expect(monthsInRange('2026-07-01', '2026-12-31')).toHaveLength(6)

    expect(nextContractPeriod('2026-07-01', '2027-06-30')).toEqual({
      ngay_bat_dau: '2027-07-01',
      ngay_ket_thuc: '2028-06-30',
    })
  })

  it('periodFromSignDate: kỳ 1 năm kể từ ngày ký (xử lý năm nhuận)', () => {
    // Ký đầu năm dương lịch
    expect(periodFromSignDate('2026-01-01')).toEqual({ ngay_bat_dau: '2026-01-01', ngay_ket_thuc: '2026-12-31' })
    // Ký giữa năm -> vắt sang năm sau
    expect(periodFromSignDate('2027-03-01')).toEqual({ ngay_bat_dau: '2027-03-01', ngay_ket_thuc: '2028-02-29' }) // 2028 nhuận
    expect(periodFromSignDate('2026-03-01')).toEqual({ ngay_bat_dau: '2026-03-01', ngay_ket_thuc: '2027-02-28' })
    // Ngày hỏng/trống -> fallback cả năm hiện tại (không ném lỗi)
    expect(periodFromSignDate('').ngay_bat_dau.endsWith('-01-01')).toBe(true)
  })

  it('addDaysIso: cộng ngày qua mốc tháng/năm (nối tiếp kỳ cũ)', () => {
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysIso('2027-06-30', 1)).toBe('2027-07-01')
    expect(addDaysIso('2028-02-28', 1)).toBe('2028-02-29') // nhuận
  })

  it('doiChieuKy & demThangHieuLucKy: máy hỏng tháng 6/12 và máy lắp giữa kỳ vắt năm', () => {
    const months = monthsInRange('2026-07-01', '2027-06-30')

    // Máy hỏng & dừng từ 01/2027 (6 tháng đầu làm đủ, 6 tháng sau N)
    const mayDung = {
      ma_may: '35971',
      loai_hd: 'HĐBT',
      thang_bao_tri: '',
      tam_dung_tu_thang: '2027-01',
    }
    const rDung = doiChieuKy(
      mayDung,
      months,
      new Set(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']),
      '2026-12'
    )
    expect(rDung.theo_hd).toBe(6)
    expect(rDung.da_lam).toBe(6)
    expect(rDung.thieu).toBe(0)
    expect(rDung.thang_hieu_luc).toBe(6)
    expect(rDung.cells[6]).toBe(CELL_NGUNG) // 01/2027
    expect(demThangHieuLucKy(mayDung, '2026-07-01', '2027-06-30')).toBe(6)

    // Máy lắp giữa kỳ từ 10/2026, lịch 2 tháng chẵn (T2,4,6,8,10,12)
    const mayGiuaKy = {
      ma_may: '36402',
      loai_hd: 'HĐBT',
      thang_bao_tri: '2,4,6,8,10,12',
      bat_dau_tu_thang: '2026-10',
    }
    const rGk = doiChieuKy(mayGiuaKy, months, new Set(['2026-10', '2026-12']), '2026-12')
    expect(rGk.cells[0]).toBe(CELL_CHUA_CO) // 07/2026 -> –, không báo thiếu
    expect(rGk.cells[1]).toBe(CELL_CHUA_CO) // 08/2026 -> –
    expect(rGk.cells[2]).toBe(CELL_CHUA_CO) // 09/2026 -> –
    expect(rGk.cells[3]).toBe(CELL_DA_LAM)  // 10/2026 -> ✓
    expect(rGk.cells[4]).toBe('')           // 11/2026 -> ngoài lịch
    expect(rGk.cells[5]).toBe(CELL_DA_LAM)  // 12/2026 -> ✓
    expect(rGk.theo_hd).toBe(5)             // T10, T12/26 + T2, T4, T6/27 = 5 lần
    expect(rGk.thang_hieu_luc).toBe(9)      // T10/26..T6/27 = 9 tháng phí BT
    expect(rGk.thieu).toBe(0)
    expect(rGk.con_lai).toBe(3)             // T2, T4, T6/27
  })
})
