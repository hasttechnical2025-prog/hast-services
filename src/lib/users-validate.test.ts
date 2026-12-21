import { describe, it, expect } from 'vitest'
import {
  isValidRole,
  isValidUuid,
  validateUsername,
  validatePassword,
  normalizeMaChamCong,
  escapeHtml,
  formatUserAuditDiff,
} from './users-validate'

describe('users-validate', () => {
  it('validates roles against whitelist', () => {
    expect(isValidRole('admin')).toBe(true)
    expect(isValidRole('ktv')).toBe(true)
    expect(isValidRole('kinh_doanh')).toBe(true)
    expect(isValidRole('superadmin')).toBe(false)
    expect(isValidRole('')).toBe(false)
    expect(isValidRole(null)).toBe(false)
  })

  it('validates UUIDs strictly', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true)
    expect(isValidUuid('not-a-uuid')).toBe(false)
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000,ktv_id.eq.1')).toBe(false)
  })

  it('validates and trims usernames, rejecting internal spaces', () => {
    expect(validateUsername('  nguyenva  ')).toEqual({ ok: true, value: 'nguyenva' })
    expect(validateUsername('a')).toEqual({ ok: false, error: 'Tên đăng nhập phải từ 2 đến 64 ký tự.' })
    expect(validateUsername('nguyen va')).toEqual({ ok: false, error: 'Tên đăng nhập không được chứa khoảng trắng.' })
    expect(validateUsername('   ')).toEqual({ ok: false, error: 'Vui lòng nhập tên đăng nhập.' })
  })

  it('validates passwords for create and update, blocking whitespace-only', () => {
    expect(validatePassword('      ', true).ok).toBe(false)
    expect(validatePassword('      ', false).ok).toBe(false)
    expect(validatePassword('12345', true).ok).toBe(false)
    expect(validatePassword('a'.repeat(129), true).ok).toBe(false)
    expect(validatePassword('  123456  ', true)).toEqual({ ok: true, value: '123456' })
    expect(validatePassword('', false)).toEqual({ ok: true, value: null })
    expect(validatePassword(undefined, false)).toEqual({ ok: true, value: null })
  })

  it('normalizes ma_cham_cong to uppercase or null', () => {
    expect(normalizeMaChamCong(' st001 ')).toBe('ST001')
    expect(normalizeMaChamCong('   ')).toBeNull()
    expect(normalizeMaChamCong(null)).toBeNull()
  })

  it('escapes HTML special characters for QR printing', () => {
    expect(escapeHtml('<script>alert("x")</script> & \'test\'')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
    )
  })

  it('formats detailed audit diff without leaking passwords', () => {
    const before = {
      full_name: 'Nguyễn Văn A',
      username: 'nguyenva',
      role: 'ktv',
      is_active: true,
      telegram_id: '123456789',
      kd_quan_ly: false,
      ma_cham_cong: 'ST001',
      can_tra_kho: false,
      can_bbgd_thue: false,
      can_quet_bao_tri: true,
    }
    const after = {
      ...before,
      role: 'staff',
      is_active: false,
      telegram_id: null,
      ma_cham_cong: null,
      can_quet_bao_tri: false,
    }
    const summary = formatUserAuditDiff(before, after, true)
    expect(summary).toContain('quyền: ktv → staff')
    expect(summary).toContain('ngừng hoạt động')
    expect(summary).toContain('đổi mật khẩu')
    expect(summary).toContain('gỡ liên kết Telegram')
    expect(summary).toContain('mã CC: ST001 → —')
  })
})
