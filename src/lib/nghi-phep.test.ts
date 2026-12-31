import { describe, it, expect } from 'vitest'
import {
  tinhSoNgay,
  expandNgayCaNgay,
  expandNgayNghi,
  moTaKhoang,
  isLeaveOverlapping,
  computeChamcongSyncSinceDate,
  canApproveLeave,
  evaluateKtvLeaveOnDate,
  isKtvBlockedOnDate,
} from './nghi-phep'

// ─────────────────────────────────────────────────────────────────────────────
// LÕI ĐỒNG BỘ NGHỈ PHÉP → CHẤM CÔNG (app 2027) & CHẶN ĐĂNG KÝ TRÙNG.
// Vỡ đây = chấm sai ngày P/Ô, nửa buổi thành cả ngày, hoặc trùng đơn nghỉ.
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
    expect(tinhSoNgay('2027-02-30', '2027-02-30', 'ca_ngay')).toBe(0)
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

describe('isLeaveOverlapping — chặn đăng ký trùng ngày / trùng buổi', () => {
  it('cho phép Sáng và Chiều trong cùng 1 ngày', () => {
    expect(
      isLeaveOverlapping(
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'sang' },
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'chieu' }
      )
    ).toBe(false)
  })

  it('chặn cùng ngày trùng buổi hoặc trùng với cả ngày', () => {
    expect(
      isLeaveOverlapping(
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'sang' },
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'sang' }
      )
    ).toBe(true)
    expect(
      isLeaveOverlapping(
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'ca_ngay' },
        { tu_ngay: '2026-12-22', den_ngay: '2026-12-22', buoi: 'chieu' }
      )
    ).toBe(true)
  })

  it('chặn khoảng nhiều ngày giao nhau và cho phép ngày kề nhau', () => {
    expect(
      isLeaveOverlapping(
        { tu_ngay: '2026-12-20', den_ngay: '2026-12-23', buoi: 'ca_ngay' },
        { tu_ngay: '2026-12-23', den_ngay: '2026-12-25', buoi: 'ca_ngay' }
      )
    ).toBe(true)
    expect(
      isLeaveOverlapping(
        { tu_ngay: '2026-12-20', den_ngay: '2026-12-22', buoi: 'ca_ngay' },
        { tu_ngay: '2026-12-23', den_ngay: '2026-12-25', buoi: 'ca_ngay' }
      )
    ).toBe(false)
  })
})

describe('computeChamcongSyncSinceDate — mốc đồng bộ từ đầu năm hoặc 90 ngày gần nhất', () => {
  it('giữa/cuối năm -> lấy từ đầu năm hiện tại', () => {
    expect(computeChamcongSyncSinceDate('2026-12-21')).toBe('2026-01-01')
    expect(computeChamcongSyncSinceDate('2027-04-10')).toBe('2027-01-01')
  })

  it('đầu năm (trong vòng 90 ngày đầu năm) -> lùi 90 ngày để phủ cuối năm trước', () => {
    expect(computeChamcongSyncSinceDate('2027-01-15')).toBe('2026-10-17')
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

describe('canApproveLeave — phân quyền duyệt nghỉ phép theo danh sách phân công', () => {
  it('admin luôn được duyệt mọi đơn (đã gán mình, gán người khác, hoặc chưa gán)', () => {
    expect(canApproveLeave('admin', 'u-admin', 'u-admin')).toBe(true)
    expect(canApproveLeave('admin', 'u-admin', 'u-ta-1')).toBe(true)
    expect(canApproveLeave('admin', 'u-admin', null)).toBe(true)
    expect(canApproveLeave('admin', 'u-admin', undefined)).toBe(true)
  })

  it('tech_admin chỉ duyệt được nhân sự được phân công cho chính mình', () => {
    expect(canApproveLeave('tech_admin', 'u-ta-1', 'u-ta-1')).toBe(true)
    expect(canApproveLeave('tech_admin', 'u-ta-1', 'u-ta-2')).toBe(false)
    expect(canApproveLeave('tech_admin', 'u-ta-1', 'u-admin')).toBe(false)
    expect(canApproveLeave('tech_admin', 'u-ta-1', null)).toBe(false)
  })

  it('thiếu sessionId hoặc role khác chưa được phân công -> từ chối', () => {
    expect(canApproveLeave('tech_admin', '', 'u-ta-1')).toBe(false)
    expect(canApproveLeave('staff', 'u-staff', 'u-ta-1')).toBe(false)
    expect(canApproveLeave('staff', 'u-staff', null)).toBe(false)
  })
})

describe('evaluateKtvLeaveOnDate — chặn giao/nhận việc đúng ngày nghỉ', () => {
  const sample = [
    { user_id: 'ktv-1', tu_ngay: '2026-12-30', den_ngay: '2026-12-31', buoi: 'ca_ngay', trang_thai: 'da_duyet' },
    { user_id: 'ktv-2', tu_ngay: '2026-12-31', den_ngay: '2026-12-31', buoi: 'sang', trang_thai: 'da_duyet' },
    { user_id: 'ktv-3', tu_ngay: '2026-12-31', den_ngay: '2026-12-31', buoi: 'ca_ngay', trang_thai: 'cho_duyet' },
    { user_id: 'ktv-4', tu_ngay: '2026-12-31', den_ngay: '2026-12-31', buoi: 'ca_ngay', trang_thai: 'tu_choi' },
    { user_id: 'ktv-5', tu_ngay: '2026-12-31', den_ngay: '2026-12-31', buoi: 'sang', trang_thai: 'da_duyet' },
    { user_id: 'ktv-5', tu_ngay: '2026-12-31', den_ngay: '2026-12-31', buoi: 'chieu', trang_thai: 'da_duyet' },
  ]

  it('đã duyệt cả ngày -> blocked = true đúng ngày nằm trong khoảng, ngày khác không bị chặn', () => {
    expect(evaluateKtvLeaveOnDate(sample, '2026-12-31', 'ktv-1')).toEqual({
      status: 'approved_full',
      blocked: true,
      buoi: 'ca_ngay',
      label: 'Nghỉ cả ngày',
    })
    expect(isKtvBlockedOnDate(sample, '2027-01-02', 'ktv-1')).toBe(false)
  })

  it('duyệt cả sáng + chiều trong cùng ngày -> coi là nghỉ cả ngày (blocked = true)', () => {
    expect(isKtvBlockedOnDate(sample, '2026-12-31', 'ktv-5')).toBe(true)
  })

  it('đã duyệt nửa buổi -> không chặn, gắn nhãn Nghỉ sáng / Nghỉ chiều', () => {
    expect(evaluateKtvLeaveOnDate(sample, '2026-12-31', 'ktv-2')).toEqual({
      status: 'approved_half',
      blocked: false,
      buoi: 'sang',
      label: 'Nghỉ sáng',
    })
  })

  it('đơn chờ duyệt -> không chặn, gắn chú thích Chờ duyệt nghỉ', () => {
    expect(evaluateKtvLeaveOnDate(sample, '2026-12-31', 'ktv-3')).toEqual({
      status: 'pending',
      blocked: false,
      buoi: 'ca_ngay',
      label: 'Chờ duyệt nghỉ',
    })
  })

  it('đơn đã từ chối -> none', () => {
    expect(evaluateKtvLeaveOnDate(sample, '2026-12-31', 'ktv-4')).toEqual({
      status: 'none',
      blocked: false,
      label: '',
    })
  })
})
