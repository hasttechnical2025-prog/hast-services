import { describe, it, expect } from 'vitest'
import {
  buildMinvoiceRows,
  cardTotals,
  checkSelectedCardsForGop,
  daysSince,
  parseExcelIsoDate,
  planGopHetTheoKhach,
  type GroupedCard,
  type Ticket,
  type VatTu,
} from './kanban-helpers'

function mkVt(partial: Partial<VatTu> = {}): VatTu {
  return {
    id: partial.id || 'vt-1',
    ma_hang: partial.ma_hang || 'TN514',
    so_luong: partial.so_luong ?? 1,
    don_gia: partial.don_gia ?? 1000000,
    vat: partial.vat ?? 8,
    thanh_tien: partial.thanh_tien ?? (partial.so_luong ?? 1) * (partial.don_gia ?? 1000000),
    hoa_don: false,
    da_tra: partial.da_tra ?? false,
    ten_hang_hd: partial.ten_hang_hd ?? null,
    ten_hd: partial.ten_hd ?? 'Mực TN514',
    thu_tu: partial.thu_tu ?? 0,
    don_vi_tinh: partial.don_vi_tinh ?? 'Hộp',
    soct_kho_hang: partial.soct_kho_hang ?? { ten_hang: 'Mực TN514' },
  }
}

function mkTicket(partial: Partial<Ticket> = {}): Ticket {
  return {
    id: partial.id || 't-1',
    ngay: partial.ngay || '2026-12-10',
    ma_may: partial.ma_may || 'M001',
    id_khach_hang: partial.id_khach_hang || 'kh-1',
    loai_cong_viec: 'Sửa chữa',
    km: 0,
    ket_qua: 'Hoàn thành',
    report: partial.report ?? '958001',
    ghi_chu: '',
    ktv_id: null,
    ktv2_id: null,
    so_luong: 1,
    created_by: 'u-1',
    da_nop_phieu: true,
    trang_thai_hd: partial.trang_thai_hd || 'Chờ xuất HĐ',
    so_hoa_don: partial.so_hoa_don ?? null,
    lam_tron: partial.lam_tron ?? 0,
    nguon: partial.nguon ?? null,
    khoa_boi: partial.khoa_boi ?? null,
    soct_khach_hang: partial.soct_khach_hang ?? {
      id: partial.id_khach_hang || 'kh-1',
      ten_khach_hang: 'Công ty ABC',
      dia_chi: 'Hà Nội',
      ma_so_thue: '0101234567',
      email_ke_toan: 'kt@abc.vn',
      ma_khach_cum: null,
      soct_khach_cum: null,
    },
    soct_users: null,
    soct_chi_tiet_vat_tu: partial.soct_chi_tiet_vat_tu ?? [mkVt()],
  }
}

function mkCard(id: string, tickets: Ticket[]): GroupedCard {
  return {
    id,
    customer: tickets[0]?.soct_khach_hang || null,
    tickets,
    trang_thai_hd: tickets[0]?.trang_thai_hd || 'Chờ xuất HĐ',
  }
}

describe('parseExcelIsoDate', () => {
  it('parses ExcelJS UTC Date without timezone shift', () => {
    expect(parseExcelIsoDate(new Date(Date.UTC(2026, 3, 5, 0, 0, 0)))).toBe('2026-04-05')
    expect(parseExcelIsoDate(new Date(Date.UTC(2026, 11, 31, 23, 59, 0)))).toBe('2026-12-31')
  })

  it('parses DD/MM/YYYY and DD/MM/YYYY HH:mm:ss strings', () => {
    expect(parseExcelIsoDate('05/04/2026')).toBe('2026-04-05')
    expect(parseExcelIsoDate('5/4/2026 09:30:00')).toBe('2026-04-05')
    expect(parseExcelIsoDate('21-12-2026')).toBe('2026-12-21')
  })

  it('parses YYYY-MM-DD and ISO timestamps', () => {
    expect(parseExcelIsoDate('2026-12-21')).toBe('2026-12-21')
    expect(parseExcelIsoDate('2026-12-21T10:15:00+07:00')).toBe('2026-12-21')
    expect(parseExcelIsoDate('2026/01/09')).toBe('2026-01-09')
  })

  it('returns empty string for invalid inputs', () => {
    expect(parseExcelIsoDate('')).toBe('')
    expect(parseExcelIsoDate(null)).toBe('')
    expect(parseExcelIsoDate('32/13/2026')).toBe('')
    expect(parseExcelIsoDate('không phải ngày')).toBe('')
  })
})

describe('daysSince', () => {
  it('computes calendar day difference accurately against VN today', () => {
    expect(daysSince('2026-12-01', '2026-12-21')).toBe(20)
    expect(daysSince('2026-12-21', '2026-12-21')).toBe(0)
    expect(daysSince('2026-12-25', '2026-12-21')).toBe(0)
    expect(daysSince(null, '2026-12-21')).toBeNull()
  })
})

describe('cardTotals and buildMinvoiceRows consistency', () => {
  it('matches M-Invoice per-line math to the exact dong', () => {
    const t = mkTicket({
      soct_chi_tiet_vat_tu: [
        mkVt({ id: 'v1', ma_hang: 'A', so_luong: 3, don_gia: 123456.789, vat: 8 }),
        mkVt({ id: 'v2', ma_hang: 'B', so_luong: 2, don_gia: 98765.432, vat: 8 }),
        mkVt({ id: 'v3', ma_hang: 'C', so_luong: 1, don_gia: 500000, vat: 8, da_tra: true }),
      ],
    })
    const totals = cardTotals([t], false)
    const rows = buildMinvoiceRows([t], '1C26TST', new Date(Date.UTC(2026, 11, 21)), '958001')

    expect(rows).toHaveLength(2)
    const sumTruoc = rows.reduce((s, r) => s + Number(r[21]), 0)
    const sumThue = rows.reduce((s, r) => s + Number(r[25]), 0)
    const sumTong = rows.reduce((s, r) => s + Number(r[26]), 0)

    expect(totals.truocVat).toBe(sumTruoc)
    expect(totals.tienVat).toBe(sumThue)
    expect(totals.tong).toBe(sumTong)
  })
})

describe('checkSelectedCardsForGop & planGopHetTheoKhach', () => {
  it('blocks manual grouping when selected cards have different VAT rates', () => {
    const c8 = mkCard('c1', [mkTicket({ id: 't1', soct_chi_tiet_vat_tu: [mkVt({ vat: 8 })] })])
    const c10 = mkCard('c2', [mkTicket({ id: 't2', soct_chi_tiet_vat_tu: [mkVt({ vat: 10 })] })])

    const res = checkSelectedCardsForGop([c8, c10])
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain('8%, 10%')
  })

  it('allows manual grouping when same customer and same VAT (ignoring 0d and da_tra lines)', () => {
    const c1 = mkCard('c1', [
      mkTicket({
        id: 't1',
        soct_chi_tiet_vat_tu: [
          mkVt({ vat: 8, don_gia: 100000 }),
          mkVt({ id: 'v0', vat: 10, don_gia: 0 }),
          mkVt({ id: 'vr', vat: 10, don_gia: 50000, da_tra: true }),
        ],
      }),
    ])
    const c2 = mkCard('c2', [mkTicket({ id: 't2', soct_chi_tiet_vat_tu: [mkVt({ vat: 8, don_gia: 200000 })] })])

    const res = checkSelectedCardsForGop([c1, c2])
    expect(res).toEqual({ ok: true, ids: ['t1', 't2'] })
  })

  it('splits same-customer cards into separate batches by VAT rate in planGopHetTheoKhach', () => {
    const c8a = mkCard('c8a', [mkTicket({ id: 't1', soct_chi_tiet_vat_tu: [mkVt({ vat: 8 })] })])
    const c8b = mkCard('c8b', [mkTicket({ id: 't2', soct_chi_tiet_vat_tu: [mkVt({ vat: 8 })] })])
    const c10a = mkCard('c10a', [mkTicket({ id: 't3', soct_chi_tiet_vat_tu: [mkVt({ vat: 10 })] })])
    const c10b = mkCard('c10b', [mkTicket({ id: 't4', soct_chi_tiet_vat_tu: [mkVt({ vat: 10 })] })])
    const cLocked = mkCard('cL', [mkTicket({ id: 't5', khoa_boi: 'u-2', soct_chi_tiet_vat_tu: [mkVt({ vat: 8 })] })])
    const cMixed = mkCard('cM', [
      mkTicket({
        id: 't6',
        soct_chi_tiet_vat_tu: [mkVt({ id: 'm1', vat: 8 }), mkVt({ id: 'm2', vat: 10 })],
      }),
    ])
    const cThue = mkCard('cT', [mkTicket({ id: 't7', nguon: 'thue_cpc', soct_chi_tiet_vat_tu: [mkVt({ vat: 8 })] })])

    const plan = planGopHetTheoKhach([c8a, c8b, c10a, c10b, cLocked, cMixed, cThue])
    expect(plan.lockedCount).toBe(1)
    expect(plan.mixedVatCount).toBe(1)
    expect(plan.batches).toHaveLength(2)
    expect(plan.batches.map((b) => b.map((c) => c.id).sort()).sort()).toEqual([
      ['c10a', 'c10b'],
      ['c8a', 'c8b'],
    ])
  })
})
