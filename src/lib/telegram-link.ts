import crypto from 'crypto'

// Ký token liên kết Telegram (/start <token>) bằng HMAC-SHA256 từ SESSION_SECRET.
// Định dạng nhị phân cố định 36 byte -> base64url dài đúng 48 ký tự (dưới giới hạn 64 ký tự
// của Telegram deep-link và chỉ gồm A-Z a-z 0-9 _ -):
//   [0..15]  UUID 16 byte
//   [16..19] exp (Unix timestamp giây, UInt32BE)
//   [20..35] HMAC-SHA256("tg_link:" || payload[0..19]) cắt 16 byte (128-bit)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEFAULT_TTL_SECONDS = 60 * 60 * 2 // 2 giờ

function getSecret(): string {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('Thiếu biến môi trường SESSION_SECRET')
  return secret
}

function signPayload(payload: Buffer): Buffer {
  return crypto
    .createHmac('sha256', getSecret())
    .update('tg_link:')
    .update(payload)
    .digest()
    .subarray(0, 16)
}

export function createTelegramLinkToken(userId: string, ttlSeconds: number = DEFAULT_TTL_SECONDS): string {
  if (!UUID_RE.test(userId)) {
    throw new Error('userId không phải UUID hợp lệ')
  }
  const hex = userId.replace(/-/g, '')
  const payload = Buffer.alloc(20)
  Buffer.from(hex, 'hex').copy(payload, 0)
  const expSec = Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(ttlSeconds))
  payload.writeUInt32BE(expSec >>> 0, 16)
  const sig = signPayload(payload)
  return Buffer.concat([payload, sig]).toString('base64url')
}

export function verifyTelegramLinkToken(token: string | null | undefined, nowMs: number = Date.now()): string | null {
  if (!token || typeof token !== 'string') return null
  if (!/^[A-Za-z0-9_-]{48}$/.test(token)) return null
  let raw: Buffer
  try {
    raw = Buffer.from(token, 'base64url')
  } catch {
    return null
  }
  if (raw.length !== 36) return null

  const payload = raw.subarray(0, 20)
  const sig = raw.subarray(20, 36)
  let expected: Buffer
  try {
    expected = signPayload(payload)
  } catch {
    return null
  }
  if (!crypto.timingSafeEqual(sig, expected)) return null

  const expSec = payload.readUInt32BE(16)
  if (expSec * 1000 < nowMs) return null

  const hex = payload.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}
