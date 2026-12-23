import { describe, expect, it } from 'vitest'
import { addMonthsIso, hdbtStatus, hdExpiryBucket, loaiHdBadge, splitAndGroupExpiringContracts } from '@/lib/hd-status'

describe('addMonthsIso', () => {
  it('cộng tháng bình thường và vắt qua năm', () => {
    expect(addMonthsIso('2026-04-15', 2)).toBe('2026-06-15')
    expect(addMonthsIso('2026-11-20', 3)).toBe('2027-02-20')
  })

  it('kẹp ngày cuối tháng (không bị tràn sang tháng kế)', () => {
    expect(addMonthsIso('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsIso('2024-01-31', 1)).toBe('2024-02-29') // năm nhuận
    expect(addMonthsIso('2026-03-31', 1)).toBe('2026-04-30')
  })
})

describe('hdbtStatus', () => {
  const today = '2026-06-01'

  it('trả null khi trống hoặc ngày không hợp lệ', () => {
    expect(hdbtStatus(null, today)).toBeNull()
    expect(hdbtStatus('', today)).toBeNull()
    expect(hdbtStatus('2026-02-30', today)).toBeNull()
    expect(hdbtStatus('invalid', today)).toBeNull()
  })

  it('phân loại đúng Đã hết hạn / Sắp hết hạn (<= 30 ngày) / Còn hạn', () => {
    expect(hdbtStatus('2026-05-31', today)).toMatchObject({ label: '31/05/2026', note: 'Đã hết hạn' })
    expect(hdbtStatus('2026-06-01', today)).toMatchObject({ label: '01/06/2026', note: 'Còn 0 ngày' })
    expect(hdbtStatus('2026-07-01', today)).toMatchObject({ label: '01/07/2026', note: 'Còn 30 ngày' })
    expect(hdbtStatus('2026-07-02', today)).toMatchObject({ label: '02/07/2026', note: 'Còn hạn' })
  })

  it('hỗ trợ chuỗi ISO có timestamp mà không lệch múi giờ', () => {
    expect(hdbtStatus('2026-06-01T00:00:00Z', today)).toMatchObject({ label: '01/06/2026', note: 'Còn 0 ngày' })
  })
})

describe('hdExpiryBucket', () => {
  const today = '2026-01-31'

  it('trả none nếu không có loại HĐ hoặc không có ngày hết hạn', () => {
    expect(hdExpiryBucket('', '2026-02-15', 2, today)).toBe('none')
    expect(hdExpiryBucket('HĐBT', null, 2, today)).toBe('none')
  })

  it('phân nhóm expired / expiring / active cho mọi loại HĐ (HĐBT, Máy thuê, Máy CPC)', () => {
    expect(hdExpiryBucket('Máy thuê', '2026-01-30', 2, today)).toBe('expired')
    expect(hdExpiryBucket('Máy thuê', '2026-01-31', 2, today)).toBe('expiring')
    expect(hdExpiryBucket('HĐBT', '2026-03-31', 2, today)).toBe('expiring')
    expect(hdExpiryBucket('Máy CPC', '2026-04-01', 2, today)).toBe('active')
  })
})

describe('loaiHdBadge', () => {
  const today = '2026-06-01'

  it('bám theo Loại HĐ thay vì chỉ ngày hết hạn', () => {
    expect(loaiHdBadge('', '2026-12-31', today).text).toBe('Không HĐ')
    expect(loaiHdBadge('Máy thuê', null, today).text).toBe('Máy thuê: chưa có hạn')
    expect(loaiHdBadge('HĐBT', '2026-12-31', today).text).toBe('HĐBT: Còn hạn (31/12/2026)')
    expect(loaiHdBadge('Máy CPC', '2026-05-01', today).text).toBe('Máy CPC: Đã hết hạn (01/05/2026)')
  })
})

describe('splitAndGroupExpiringContracts', () => {
  const today = '2026-12-23'

  it('tách riêng HĐBT/MF (gom theo Cụm + Loại HĐ + Ngày hết hạn) và Máy thuê/CPC (giữ từng máy)', () => {
    const res = splitAndGroupExpiringContracts([
      // 2 máy cùng cụm BCA, cùng HĐBT, cùng hạn 31/12/2026 -> gom 1 nhóm
      { id: '1', ma_may: '36126', ten_khach_hang: 'Cục HS (P.301)', ma_khach_cum: 'C01', soct_khach_cum: { ten_khach_hang: 'Cục Hồ sơ - BCA' }, loai_hd: 'HĐBT', ngay_het_han_hdbt: '2026-12-31' },
      { id: '2', ma_may: '36125', ten_khach_hang: 'Cục HS (P.201)', ma_khach_cum: 'C01', soct_khach_cum: { ten_khach_hang: 'Cục Hồ sơ - BCA' }, loai_hd: 'HĐBT', ngay_het_han_hdbt: '2026-12-31' },
      // 1 máy cùng cụm BCA nhưng lệch hạn sang 15/01/2027 -> tách riêng 1 nhóm
      { id: '3', ma_may: '36199', ten_khach_hang: 'Cục HS (P.401)', ma_khach_cum: 'C01', soct_khach_cum: { ten_khach_hang: 'Cục Hồ sơ - BCA' }, loai_hd: 'HĐBT', ngay_het_han_hdbt: '2027-01-15' },
      // 1 máy cùng cụm BCA, cùng 31/12/2026 nhưng là MF -> tách riêng nhóm MF
      { id: '4', ma_may: '36200', ten_khach_hang: 'Cục HS (MF)', ma_khach_cum: 'C01', soct_khach_cum: { ten_khach_hang: 'Cục Hồ sơ - BCA' }, loai_hd: 'MF', ngay_het_han_hdbt: '2026-12-31' },
      // 1 máy cùng cụm BCA nhưng quá hạn 30/11/2026 -> nổi lên đầu bảng (expired)
      { id: '5', ma_may: '36100', ten_khach_hang: 'Cục HS (cũ)', ma_khach_cum: 'C01', soct_khach_cum: { ten_khach_hang: 'Cục Hồ sơ - BCA' }, loai_hd: 'HĐBT', ngay_het_han_hdbt: '2026-11-30' },
      // 1 máy HĐBT còn hạn xa (2027-06-30) -> không vào cảnh báo (1 tháng)
      { id: '6', ma_may: '36999', ten_khach_hang: 'Còn xa', ma_khach_cum: 'C01', loai_hd: 'HĐBT', ngay_het_han_hdbt: '2027-06-30' },
      // 2 máy thuê (1 quá hạn, 1 sắp hết hạn) -> vào thueItems riêng từng máy
      { id: '7', ma_may: '36252', ten_khach_hang: 'KD Quốc Tế', loai_hd: 'Máy thuê', ngay_het_han_hdbt: '2026-11-27' },
      { id: '8', ma_may: '36050', ten_khach_hang: 'Ánh Sao', loai_hd: 'Máy CPC', ngay_het_han_hdbt: '2027-01-10' },
    ], 1, today)

    expect(res.hdbtTotalMachines).toBe(5)
    expect(res.hdbtGroups).toHaveLength(4)
    expect(res.hdbtExpiredCount).toBe(1)
    // Quá hạn lên đầu
    expect(res.hdbtGroups[0]).toMatchObject({ ten_hien_thi: 'Cục Hồ sơ - BCA', loai_hd: 'HĐBT', ngay_het_han: '2026-11-30', bucket: 'expired', so_may: 1, ma_mays: ['36100'] })
    // 2 máy cùng ngày gom 1 nhóm, mã máy sort tăng dần
    const gDecHdbt = res.hdbtGroups.find(g => g.ngay_het_han === '2026-12-31' && g.loai_hd === 'HĐBT')
    expect(gDecHdbt).toMatchObject({ so_may: 2, ma_mays: ['36125', '36126'], bucket: 'expiring' })
    // MF tách riêng dù cùng cụm & ngày
    const gDecMf = res.hdbtGroups.find(g => g.ngay_het_han === '2026-12-31' && g.loai_hd === 'MF')
    expect(gDecMf).toMatchObject({ so_may: 1, ma_mays: ['36200'] })
    // Lệch ngày sang 15/01/2027 tách riêng
    const gJan = res.hdbtGroups.find(g => g.ngay_het_han === '2027-01-15')
    expect(gJan).toMatchObject({ so_may: 1, ma_mays: ['36199'] })

    // Máy thuê / CPC tách riêng từng máy, quá hạn lên đầu
    expect(res.thueItems).toHaveLength(2)
    expect(res.thueExpiredCount).toBe(1)
    expect(res.thueItems[0]).toMatchObject({ ma_may: '36252', loai_hd: 'Máy thuê', bucket: 'expired' })
    expect(res.thueItems[1]).toMatchObject({ ma_may: '36050', loai_hd: 'Máy CPC', bucket: 'expiring' })
  })

  it('máy HĐBT chưa gắn cụm giữ riêng từng máy, không gộp nhầm', () => {
    const res = splitAndGroupExpiringContracts([
      { id: 'a', ma_may: '10001', ten_khach_hang: 'Khách A', loai_hd: 'HĐBT', ngay_het_han_hdbt: '2026-12-31' },
      { id: 'b', ma_may: '10002', ten_khach_hang: 'Khách A', loai_hd: 'HĐBT', ngay_het_han_hdbt: '2026-12-31' },
    ], 1, today)
    expect(res.hdbtGroups).toHaveLength(2)
    expect(res.hdbtTotalMachines).toBe(2)
  })
})
