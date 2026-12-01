import { describe, it, expect } from 'vitest'
import { tinhSoNgay, expandNgayCaNgay, expandNgayNghi, moTaKhoang } from './nghi-phep'

// ─────────────────────────────────────────────────────────────────────────────
// LÕI ĐỒNG BỘ NGHỈ PHÉP → CHẤM CÔNG (app 2027).
// Vỡ đây = chấm sai ngày P/Ô, nửa buổi thành cả ngày. Chưa có lưới nào khác che.
// ─────────────────────────────────────────────────────────────────────────────

describe('tinhSoNgay — đếm ngày (gồm cuối tuần)', () => {
  it('1 ngày cả ngày = 1', () => {
    expect(tinhSoNgay('2027-01-05', '2027-01-05', 'ca_ngay')).toBe(1)
  })
  it('1 ngày nửa buổi = 0.5', () => {
    expect(tinhSoNgay('2027-01-05', '2027-01-05', 'sang')).toBe(0.5)
    expect(tinhSoNgay('2027-01-05', '2027-01-05', 'chieu')).toBe(0.5)
  })
  it('nhiều ngày = số ngày theo lịch', () => {
    expect(tinhSoNgay('2027-01-05', '2027-01-07', 'ca_ngay')).toBe(3)
  })
  it('đến trước từ hoặc ngày sai -> 0', () => {
    expect(tinhSoNgay('2027-01-07', '2027-01-05', 'ca_ngay')).toBe(0)
    expect(tinhSoNgay('không', 'phải', 'ca_ngay')).toBe(0)
  })
})

describe('expandNgayCaNgay — danh sách ngày ĐƠN CẢ NGÀY bao phủ', () => {
  it('liệt kê đủ từng ngày trong khoảng', () => {
    expect(expandNgayCaNgay('2027-01-05', '2027-01-07', 'ca_ngay'))
      .toEqual(['2027-01-05', '2027-01-06', '2027-01-07'])
  })
  it('nửa buổi -> [] (nửa buổi vẫn là ngày làm việc)', () => {
    expect(expandNgayCaNgay('2027-01-05', '2027-01-05', 'sang')).toEqual([])
  })
  it('bắc qua ranh giới tháng', () => {
    expect(expandNgayCaNgay('2027-01-30', '2027-02-01', 'ca_ngay'))
      .toEqual(['2027-01-30', '2027-01-31', '2027-02-01'])
  })
})

describe('expandNgayNghi — bung đơn thành {ngay, buoi}[] để đẩy sang Chấm công', () => {
  it('cả ngày nhiều ngày -> mỗi ngày 1 dòng, buoi=ca_ngay', () => {
    expect(expandNgayNghi('2027-01-05', '2027-01-07', 'ca_ngay')).toEqual([
      { ngay: '2027-01-05', buoi: 'ca_ngay' },
      { ngay: '2027-01-06', buoi: 'ca_ngay' },
      { ngay: '2027-01-07', buoi: 'ca_ngay' },
    ])
  })
  it('nửa buổi -> ĐÚNG 1 ngày (tu_ngay), giữ nguyên buoi', () => {
    expect(expandNgayNghi('2027-01-05', '2027-01-05', 'sang'))
      .toEqual([{ ngay: '2027-01-05', buoi: 'sang' }])
    expect(expandNgayNghi('2027-01-05', '2027-01-05', 'chieu'))
      .toEqual([{ ngay: '2027-01-05', buoi: 'chieu' }])
  })
  it('1 ngày cả ngày -> đúng 1 dòng', () => {
    expect(expandNgayNghi('2027-01-05', '2027-01-05', 'ca_ngay'))
      .toEqual([{ ngay: '2027-01-05', buoi: 'ca_ngay' }])
  })
  it('nửa buổi mà thiếu tu_ngay -> [] (không đẩy rác)', () => {
    expect(expandNgayNghi('', '', 'sang')).toEqual([])
  })
})

describe('moTaKhoang — mô tả khoảng nghỉ cho tin nhắn/hiển thị', () => {
  it('1 ngày cả ngày', () => {
    expect(moTaKhoang('2027-01-05', '2027-01-05', 'ca_ngay')).toBe('05/01/2027 (cả ngày)')
  })
  it('1 ngày nửa buổi', () => {
    expect(moTaKhoang('2027-01-05', '2027-01-05', 'sang')).toBe('05/01/2027 (sáng)')
    expect(moTaKhoang('2027-01-05', '2027-01-05', 'chieu')).toBe('05/01/2027 (chiều)')
  })
  it('khoảng nhiều ngày', () => {
    expect(moTaKhoang('2027-01-05', '2027-01-07', 'ca_ngay')).toBe('05/01/2027 → 07/01/2027 (3 ngày)')
  })
})
