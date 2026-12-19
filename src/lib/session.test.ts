import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createSessionToken, verifySessionToken } from './session'

describe('session token signing & verification', () => {
  const prevSecret = process.env.SESSION_SECRET

  beforeAll(() => {
    process.env.SESSION_SECRET = 'unit-test-session-secret-key'
  })

  afterAll(() => {
    if (prevSecret === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = prevSecret
  })

  it('tạo và xác thực token phiên hợp lệ', () => {
    const user = { id: 'u-1', full_name: 'Nguyễn Văn A', role: 'admin' as const }
    const token = createSessionToken(user, 3600)
    const verified = verifySessionToken(token)
    expect(verified).not.toBeNull()
    expect(verified?.id).toBe('u-1')
    expect(verified?.role).toBe('admin')
  })

  it('từ chối token bị giả mạo role hoặc chữ ký', () => {
    const token = createSessionToken({ id: 'u-2', full_name: 'KTV', role: 'ktv' }, 3600)
    const [data, sig] = token.split('.')
    const forgedPayload = Buffer.from(JSON.stringify({ id: 'u-2', full_name: 'KTV', role: 'admin', exp: Date.now() + 3600_000 })).toString('base64url')
    expect(verifySessionToken(`${forgedPayload}.${sig}`)).toBeNull()
    expect(verifySessionToken(`${data}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`)).toBeNull()
    expect(verifySessionToken('invalid-token')).toBeNull()
  })

  it('từ chối token đã hết hạn', () => {
    const token = createSessionToken({ id: 'u-3', full_name: 'Staff', role: 'staff' }, -10)
    expect(verifySessionToken(token)).toBeNull()
  })
})
