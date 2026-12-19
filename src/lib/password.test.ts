import crypto from 'crypto'
import { describe, it, expect } from 'vitest'
import { hashPassword, verifyPassword } from './password'

describe('password hashing & legacy upgrade', () => {
  it('băm bằng scrypt có salt ngẫu nhiên và xác thực đúng', () => {
    const h1 = hashPassword('MatKhau@123')
    const h2 = hashPassword('MatKhau@123')
    expect(h1.startsWith('scrypt:')).toBe(true)
    expect(h1).not.toBe(h2)
    expect(verifyPassword('MatKhau@123', h1)).toEqual({ valid: true, needsUpgrade: false })
    expect(verifyPassword('SaiMatKhau', h1)).toEqual({ valid: false, needsUpgrade: false })
  })

  it('xác thực hash SHA-256 cũ và đánh dấu needsUpgrade=true', () => {
    const legacy = crypto.createHash('sha256').update('oldpass').digest('hex')
    expect(verifyPassword('oldpass', legacy)).toEqual({ valid: true, needsUpgrade: true })
    expect(verifyPassword('wrong', legacy)).toEqual({ valid: false, needsUpgrade: false })
  })

  it('từ chối dữ liệu lưu rỗng hoặc hỏng định dạng', () => {
    expect(verifyPassword('abc', null)).toEqual({ valid: false, needsUpgrade: false })
    expect(verifyPassword('abc', '')).toEqual({ valid: false, needsUpgrade: false })
    expect(verifyPassword('abc', 'scrypt:onlysalt')).toEqual({ valid: false, needsUpgrade: false })
  })
})
