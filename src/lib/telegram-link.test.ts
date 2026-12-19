import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createTelegramLinkToken, verifyTelegramLinkToken } from './telegram-link'

const SAMPLE_UUID = 'a1b2c3d4-e5f6-4789-abcd-0123456789ef'

describe('telegram-link token', () => {
  const prevSecret = process.env.SESSION_SECRET

  beforeAll(() => {
    process.env.SESSION_SECRET = 'test-secret-for-telegram-link-unit-test'
  })

  afterAll(() => {
    if (prevSecret === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = prevSecret
  })

  it('tạo token 48 ký tự hợp lệ với giới hạn deep-link Telegram và giải mã đúng UUID', () => {
    const token = createTelegramLinkToken(SAMPLE_UUID, 600)
    expect(token).toMatch(/^[A-Za-z0-9_-]{48}$/)
    expect(token.length).toBeLessThanOrEqual(64)
    expect(verifyTelegramLinkToken(token)).toBe(SAMPLE_UUID)
  })

  it('từ chối token đã hết hạn', () => {
    const token = createTelegramLinkToken(SAMPLE_UUID, 60)
    const futureMs = Date.now() + 120_000
    expect(verifyTelegramLinkToken(token, futureMs)).toBeNull()
  })

  it('từ chối token bị sửa đổi hoặc UUID trần', () => {
    const token = createTelegramLinkToken(SAMPLE_UUID, 600)
    const tampered = (token[0] === 'A' ? 'B' : 'A') + token.slice(1)
    expect(verifyTelegramLinkToken(tampered)).toBeNull()
    expect(verifyTelegramLinkToken(SAMPLE_UUID)).toBeNull()
    expect(verifyTelegramLinkToken('')).toBeNull()
    expect(verifyTelegramLinkToken(null)).toBeNull()
  })

  it('báo lỗi khi userId không phải UUID', () => {
    expect(() => createTelegramLinkToken('not-a-uuid')).toThrow()
  })
})
