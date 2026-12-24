import crypto from 'crypto'
import { requireRole, type SessionUser } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { sendTelegramMessage } from '@/lib/telegram'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  DEFAULT_CR_TELEGRAM,
  resolveCrPermissions,
  type CrPermKey,
  type CrPermMap,
  type CrTelegramConfig,
} from '@/lib/counter-reader'

export interface CrAuthContext {
  session: SessionUser
  permissions: CrPermMap
}

export async function requireCrAuth(requiredPerm?: CrPermKey): Promise<CrAuthContext | null> {
  const session = await requireRole('admin', 'tech_admin', 'staff', 'ktv')
  if (!session) return null

  const [cfg, ktvRow] = await Promise.all([
    getCauHinh(),
    session.role === 'ktv'
      ? supabaseAdmin
          .from('soct_users')
          .select('can_counter_reader, is_active')
          .eq('id', session.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const ktvEnabled =
    session.role === 'ktv'
      ? Boolean(ktvRow.data && ktvRow.data.is_active !== false && ktvRow.data.can_counter_reader)
      : false

  const permissions = resolveCrPermissions(session.role, cfg.cr_role_permissions, ktvEnabled)
  if (requiredPerm && !permissions[requiredPerm]) return null
  return { session, permissions }
}

export async function getCrTelegramConfig(): Promise<CrTelegramConfig> {
  const cfg = await getCauHinh()
  let parsed: Partial<CrTelegramConfig> = {}
  try {
    parsed = JSON.parse(cfg.cr_telegram_config || '{}')
  } catch {
    parsed = {}
  }
  return {
    ...DEFAULT_CR_TELEGRAM,
    ...parsed,
  }
}

export async function sendCrTelegram(
  html: string,
  overrideChatId?: string
): Promise<{ ok: boolean; chatId?: string; error?: string }> {
  const tcfg = await getCrTelegramConfig()
  if (!overrideChatId && !tcfg.enabled) return { ok: false, error: 'Thông báo Telegram đang tắt trong Cài đặt.' }
  const chatId = (
    (overrideChatId ?? '') ||
    tcfg.chatId ||
    process.env.TELEGRAM_GROUP_CHAT_ID ||
    process.env.TELEGRAM_GROUP_ID ||
    process.env.TELEGRAM_CHAT_ID ||
    ''
  ).trim()
  if (!chatId) return { ok: false, error: 'Chưa cấu hình Chat ID / Group ID Telegram.' }
  const res = await sendTelegramMessage(chatId, html)
  return res.success
    ? { ok: true, chatId }
    : { ok: false, error: 'Gửi Telegram thất bại (kiểm tra TELEGRAM_BOT_TOKEN & Chat ID).' }
}

/**
 * Derive AES-256 key from SESSION_SECRET to temporarily seal a freshly rotated Agent Key
 * between /install/consent and 1-time POST /install/download — never exposing raw key in URLs or DB.
 */
function getInstallSealKey(): Buffer {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('Thiếu biến môi trường SESSION_SECRET')
  return crypto.createHash('sha256').update(`${secret}:cr-install-seal-v1`).digest()
}

export function sealInstallSecret(rawKey: string): string {
  const key = getInstallSealKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([iv, tag, enc]).toString('base64url')
}

export function openInstallSecret(sealed: string): string | null {
  try {
    const buf = Buffer.from(sealed, 'base64url')
    if (buf.length < 12 + 16 + 1) return null
    const iv = buf.subarray(0, 12)
    const tag = buf.subarray(12, 28)
    const enc = buf.subarray(28)
    const decipher = crypto.createDecipheriv('aes-256-gcm', getInstallSealKey(), iv)
    decipher.setAuthTag(tag)
    const dec = Buffer.concat([decipher.update(enc), decipher.final()])
    return dec.toString('utf8')
  } catch {
    return null
  }
}

/** Canonical isolated server URL embedded in customer installer scripts & config.json.
 *  Always uses the isolated setup subdomain (never leaks internal services.hasttech.app). */
export function getCounterServerUrl(): string {
  const envUrl = (process.env.CR_AGENT_SERVER_URL || process.env.NEXT_PUBLIC_COUNTER_INSTALL_URL || '')
    .trim()
    .replace(/\/+$/, '')
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl
  return 'https://setup.hasttech.app'
}

/** Check if GitHub Private Release env vars are configured for Agent binary download. */
export function isGithubBinaryConfigured(): boolean {
  return Boolean((process.env.CR_AGENT_GH_REPO || '').trim() && (process.env.CR_AGENT_GH_TOKEN || '').trim())
}

/**
 * Resolve a fresh 60-second signed AWS S3 download URL from a GitHub Private Release (0đ, no Visa!).
 * Requires env: CR_AGENT_GH_REPO ("owner/repo"), CR_AGENT_GH_TOKEN, CR_AGENT_GH_ASSET (default "PhotocopyAgent.exe")
 */
export async function resolveGithubPrivateReleaseUrl(): Promise<string | null> {
  const repo = (process.env.CR_AGENT_GH_REPO || '').trim()
  const token = (process.env.CR_AGENT_GH_TOKEN || '').trim()
  const assetName = (process.env.CR_AGENT_GH_ASSET || 'PhotocopyAgent.exe').trim()
  if (!repo || !token) return null

  try {
    const relRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'HAST-CounterReader',
      },
      cache: 'no-store',
    })
    if (!relRes.ok) return null
    const rel = (await relRes.json()) as { assets?: Array<{ name: string; url: string }> }
    const asset = (rel.assets || []).find((a) => a.name === assetName)
    if (!asset) return null

    const dlRes = await fetch(asset.url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/octet-stream',
        'User-Agent': 'HAST-CounterReader',
      },
      redirect: 'manual',
    })
    const signedLocation = dlRes.headers.get('location')
    return signedLocation || null
  } catch {
    return null
  }
}

// Strict rate-limit for public 6-digit OTP verification on /counter/install
// Reuses existing soct_login_attempts table (mig 103) with dedicated bucket '__cr_otp__'.
const OTP_WINDOW_MIN = 15
const OTP_IP_LIMIT = 5
const OTP_GLOBAL_LIMIT = 25
const OTP_BUCKET = '__cr_otp__'

export async function isOtpVerifyBlocked(ip: string): Promise<boolean> {
  try {
    const since = new Date(Date.now() - OTP_WINDOW_MIN * 60_000).toISOString()
    const [ipRes, globalRes] = await Promise.all([
      supabaseAdmin
        .from('soct_login_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('username', OTP_BUCKET)
        .eq('thanh_cong', false)
        .eq('ip', ip)
        .gte('tao_luc', since),
      supabaseAdmin
        .from('soct_login_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('username', OTP_BUCKET)
        .eq('thanh_cong', false)
        .gte('tao_luc', since),
    ])
    if (ipRes.error || globalRes.error) return false
    return (ipRes.count || 0) >= OTP_IP_LIMIT || (globalRes.count || 0) >= OTP_GLOBAL_LIMIT
  } catch {
    return false
  }
}

export async function recordOtpVerifyAttempt(ip: string, ok: boolean): Promise<void> {
  try {
    await supabaseAdmin
      .from('soct_login_attempts')
      .insert({ ip, username: OTP_BUCKET, thanh_cong: ok })
    if (ok) {
      await supabaseAdmin
        .from('soct_login_attempts')
        .delete()
        .eq('username', OTP_BUCKET)
        .eq('ip', ip)
        .eq('thanh_cong', false)
    }
  } catch {
    /* best-effort */
  }
}
