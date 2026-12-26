import crypto from 'crypto'
import { requireRole, type SessionUser } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { sendTelegramMessage } from '@/lib/telegram'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  evaluateConsumableAlerts,
  extractConsumableAlertKey,
  parseCrAgentRelease,
  parseCrTelegramConfig,
  resolveCrPermissions,
  type CrAgentReleaseConfig,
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
  return parseCrTelegramConfig(cfg.cr_telegram_config)
}

export async function getCrAgentReleaseConfig(): Promise<CrAgentReleaseConfig> {
  const cfg = await getCauHinh()
  return parseCrAgentRelease(cfg.cr_agent_release)
}

const RESOLVED_CONSUMABLE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Đồng bộ cảnh báo mực & vật tư cho 1 máy photo vào `soct_cr_alerts` (CHỈ tab Cảnh báo PC, KHÔNG bắn Telegram).
 * - Chỉ áp cho máy đã ghép điểm Sổ công tác (`khachHangId != null`).
 * - Chống trùng theo khóa mục (`Mực Đen (K)`, `Hộp mực thải`, ...).
 * - Nếu Office đã bấm "Đã xử lý" trong 7 ngày gần nhất: không mở lại trùng trừ khi tụt từ `amber` xuống `rose` (hết hẳn).
 * - Tự động đóng cảnh báo khi máy đã nạp mực / thay vật tư mới trở lại bình thường.
 */
export async function syncPrinterConsumableAlerts(params: {
  printerId: string
  agentId: string | null
  khachHangId: string | null
  details: unknown
  threshold: number
  hysteresis?: number
}): Promise<boolean> {
  const { printerId, agentId, khachHangId, details, threshold, hysteresis = 10 } = params
  if (!khachHangId) return false

  const { active, healthyKeys } = evaluateConsumableAlerts(details, threshold, hysteresis)
  if (active.length === 0 && healthyKeys.size === 0) return false

  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const recentResolvedCutoff = new Date(nowMs - RESOLVED_CONSUMABLE_COOLDOWN_MS).toISOString()

  const { data: existingRows } = await supabaseAdmin
    .from('soct_cr_alerts')
    .select('id, type, severity, message, resolved, resolved_at')
    .eq('printer_id', printerId)
    .in('type', ['low_toner', 'supply_alert'])
    .or(`resolved.eq.false,resolved_at.gte.${recentResolvedCutoff}`)

  const openByKey = new Map<
    string,
    { id: string; severity: string; message: string; type: string }
  >()
  const recentResolvedByKey = new Map<string, { severity: string; resolvedAt: string }>()

  for (const row of (existingRows || []) as Array<{
    id: string
    type: string
    severity: string
    message: string
    resolved: boolean
    resolved_at: string | null
  }>) {
    const key = extractConsumableAlertKey(row.message)
    if (!key) continue
    if (!row.resolved) {
      openByKey.set(key, {
        id: row.id,
        severity: row.severity,
        message: row.message,
        type: row.type,
      })
    } else if (row.resolved_at) {
      const prev = recentResolvedByKey.get(key)
      if (!prev || row.resolved_at > prev.resolvedAt) {
        recentResolvedByKey.set(key, { severity: row.severity, resolvedAt: row.resolved_at })
      }
    }
  }

  let changed = false

  // 1. Tự đóng cảnh báo cho các mục đã nạp mực / thay mới trở lại OK
  const idsToResolve: string[] = []
  for (const [key, openRow] of openByKey.entries()) {
    if (healthyKeys.has(key)) {
      idsToResolve.push(openRow.id)
    }
  }
  if (idsToResolve.length > 0) {
    await supabaseAdmin
      .from('soct_cr_alerts')
      .update({ resolved: true, resolved_at: nowIso })
      .in('id', idsToResolve)
    changed = true
  }

  // 2. Tạo mới hoặc cập nhật in-place các mục đang dưới ngưỡng / hết hẳn
  const toInsert: Array<{
    type: 'low_toner' | 'supply_alert'
    severity: 'amber' | 'rose'
    printer_id: string
    agent_id: string | null
    message: string
  }> = []

  for (const item of active) {
    const open = openByKey.get(item.key)
    if (open) {
      if (open.message !== item.message || open.severity !== item.severity) {
        await supabaseAdmin
          .from('soct_cr_alerts')
          .update({ message: item.message, severity: item.severity })
          .eq('id', open.id)
        changed = true
      }
      continue
    }

    const recent = recentResolvedByKey.get(item.key)
    if (recent) {
      // Đã xác nhận xử lý gần đây -> chỉ báo lại nếu leo thang từ sắp hết (amber) lên hết hẳn (rose)
      const escalatedToEmpty = recent.severity === 'amber' && item.severity === 'rose'
      if (!escalatedToEmpty) continue
    }

    toInsert.push({
      type: item.type,
      severity: item.severity,
      printer_id: printerId,
      agent_id: agentId,
      message: item.message,
    })
  }

  if (toInsert.length > 0) {
    await supabaseAdmin.from('soct_cr_alerts').insert(toInsert)
    changed = true
  }

  return changed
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
 * Optional `releaseTag`: pins resolution to a specific Release tag (e.g. PD_DRIVER_GH_TAG = "pd-drivers-v1");
 * when omitted or blank, falls back to `/releases/latest`.
 */
export async function resolveGithubPrivateReleaseUrl(
  requestedAsset?: string,
  releaseTag?: string
): Promise<string | null> {
  const repo = (process.env.CR_AGENT_GH_REPO || '').trim()
  const token = (process.env.CR_AGENT_GH_TOKEN || '').trim()
  const assetName = (requestedAsset || process.env.CR_AGENT_GH_ASSET || 'PhotocopyAgent.exe').trim()
  const tag = (releaseTag || '').trim()
  if (!repo || !token || !assetName) return null

  const releaseEndpoint = tag
    ? `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`
    : `https://api.github.com/repos/${repo}/releases/latest`

  try {
    const relRes = await fetch(releaseEndpoint, {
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
