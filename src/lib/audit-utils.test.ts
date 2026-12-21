import { describe, it, expect } from 'vitest'
import {
  classifyAuditAction,
  auditGroupOrFilter,
  sanitizePostgrestSearch,
  vnDateRangeToUtcIso,
  formatVnTimestamp,
  todayVnIso,
  buildAuditCsv,
} from './audit-utils'

describe('audit-utils', () => {
  it('classifies Vietnamese audit actions accurately', () => {
    expect(classifyAuditAction('Xóa tài khoản')).toBe('delete')
    expect(classifyAuditAction('Thu hồi QR KTV')).toBe('auth')
    expect(classifyAuditAction('Chặn sửa phiếu đã khóa HĐ')).toBe('delete')
    expect(classifyAuditAction('Đăng nhập')).toBe('auth')
    expect(classifyAuditAction('Tạo công việc')).toBe('create')
    expect(classifyAuditAction('Nhập sổ bảo trì')).toBe('create')
    expect(classifyAuditAction('Sửa công việc')).toBe('update')
    expect(classifyAuditAction('Cập nhật cài đặt hệ thống')).toBe('update')
    expect(classifyAuditAction('Khác lạ')).toBe('other')
  })

  it('builds SQL OR filter for action groups', () => {
    expect(auditGroupOrFilter('all')).toBeNull()
    expect(auditGroupOrFilter('delete')).toContain('action.ilike.xóa%')
    expect(auditGroupOrFilter('auth')).toContain('action.ilike.đăng nhập%')
  })

  it('sanitizes PostgREST search terms', () => {
    expect(sanitizePostgrestSearch('  phiếu,958370(test)%  ')).toBe('phiếu 958370 test')
  })

  it('converts VN date range to exact UTC ISO boundaries', () => {
    const r = vnDateRangeToUtcIso('2026-12-21', '2026-12-21')
    expect(r.fromIso).toBe('2026-12-20T17:00:00.000Z')
    expect(r.toIso).toBe('2026-12-21T16:59:59.999Z')
    expect(vnDateRangeToUtcIso('2026-02-30', 'bad')).toEqual({ fromIso: null, toIso: null })
  })

  it('formats timestamps and today date in Asia/Ho_Chi_Minh timezone', () => {
    expect(formatVnTimestamp('2026-12-20T17:30:05.000Z')).toBe('21/12/2026 00:30:05')
    // 2026-12-20T18:00:00Z is already 2026-12-21 01:00 in VN
    expect(todayVnIso(0, new Date('2026-12-20T18:00:00.000Z'))).toBe('2026-12-21')
    expect(todayVnIso(-6, new Date('2026-12-20T18:00:00.000Z'))).toBe('2026-12-15')
  })

  it('builds RFC-4180 UTF-8 BOM CSV and neutralizes formula injection', () => {
    const csv = buildAuditCsv([
      {
        id: '1',
        user_name: 'Admin',
        user_role: 'admin',
        action: 'Sửa, "phiếu"',
        detail: '=SUM(A1:A2)\ndòng 2',
        created_at: '2026-12-20T17:00:00.000Z',
      },
    ])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('21/12/2026 00:00:00,Admin,Admin,"Sửa, ""phiếu""","\'=SUM(A1:A2)\ndòng 2"')
  })
})
