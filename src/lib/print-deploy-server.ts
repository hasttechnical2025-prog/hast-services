import crypto from 'crypto'
import { requireRole, type SessionUser } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  getCounterServerUrl,
  openInstallSecret,
  sealInstallSecret,
} from '@/lib/counter-reader-server'
import {
  hasAnyPdAccess,
  parsePdRolePermissions,
  resolvePdPermissions,
  type PdMachineView,
  type PdPermKey,
  type PdPermMap,
  type PdRolePermissionConfig,
  type PdSessionView,
  type StoredPdPrinter,
  type StoredPdScanConfig,
} from '@/lib/print-deploy'

export { openInstallSecret, sealInstallSecret }

export interface PdAuthContext {
  session: SessionUser
  permissions: PdPermMap
  rolePermissions: PdRolePermissionConfig
}

/**
 * Auth guard for /deploy & /api/deploy/sessions*.
 * Strictly EXCLUDES staff, kthc, kinh_doanh (Chốt #2).
 * KTV must have soct_users.can_print_deploy = true.
 */
export async function requirePdAuth(
  requiredPerm?: PdPermKey,
  options?: { allowNoAccess?: boolean }
): Promise<PdAuthContext | null> {
  const session = await requireRole('admin', 'tech_admin', 'ktv')
  if (!session) return null

  const [cfg, ktvRow] = await Promise.all([
    getCauHinh(),
    session.role === 'ktv'
      ? supabaseAdmin
          .from('soct_users')
          .select('can_print_deploy, is_active')
          .eq('id', session.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  const ktvEnabled =
    session.role === 'ktv'
      ? Boolean(ktvRow.data && ktvRow.data.is_active !== false && ktvRow.data.can_print_deploy)
      : false

  const rolePermissions = parsePdRolePermissions(cfg.pd_role_permissions)
  const permissions = resolvePdPermissions(session.role, cfg.pd_role_permissions, ktvEnabled)

  if (requiredPerm && !permissions[requiredPerm]) return null
  if (!options?.allowNoAccess && !requiredPerm && !hasAnyPdAccess(permissions)) return null

  return { session, permissions, rolePermissions }
}

/** Always returns the isolated customer portal URL (https://setup.hasttech.app by default). */
export function getDeployServerUrl(): string {
  return getCounterServerUrl()
}

export function getDeployInstallHost(): string {
  return getDeployServerUrl().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

/** Optional GitHub Release tag pinned for PrintDeployKit driver ZIPs (Chốt 4B). */
export function getPdDriverReleaseTag(): string | undefined {
  const tag = (process.env.PD_DRIVER_GH_TAG || '').trim()
  return tag || undefined
}

/** Hard-delete all expired ephemeral sessions (ON DELETE CASCADE removes soct_pd_machines). */
export async function cleanupExpiredPdSessions(): Promise<number> {
  try {
    const nowIso = new Date().toISOString()
    const { data, error } = await supabaseAdmin
      .from('soct_pd_sessions')
      .delete()
      .lt('expires_at', nowIso)
      .select('id')
    if (error) return 0
    return (data || []).length
  } catch {
    return 0
  }
}

export function generateShortCode(): string {
  return String(crypto.randomInt(1000, 10000))
}

export function generateReportSecret(): string {
  return crypto.randomBytes(24).toString('hex')
}

export function safeEqualSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a || '', 'utf8')
  const bufB = Buffer.from(b || '', 'utf8')
  if (bufA.length === 0 || bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

// Strict rate-limit for public 4-digit code lookup/downloads on setup.hasttech.app
// Reuses soct_login_attempts table (mig 103) with dedicated bucket '__pd_code__'.
const PD_CODE_WINDOW_MIN = 15
const PD_CODE_IP_LIMIT = 8
const PD_CODE_GLOBAL_LIMIT = 40
const PD_CODE_BUCKET = '__pd_code__'

export async function isPdCodeBlocked(ip: string): Promise<boolean> {
  try {
    const since = new Date(Date.now() - PD_CODE_WINDOW_MIN * 60_000).toISOString()
    const [ipRes, globalRes] = await Promise.all([
      supabaseAdmin
        .from('soct_login_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('username', PD_CODE_BUCKET)
        .eq('thanh_cong', false)
        .eq('ip', ip)
        .gte('tao_luc', since),
      supabaseAdmin
        .from('soct_login_attempts')
        .select('*', { count: 'exact', head: true })
        .eq('username', PD_CODE_BUCKET)
        .eq('thanh_cong', false)
        .gte('tao_luc', since),
    ])
    if (ipRes.error || globalRes.error) return false
    return (ipRes.count || 0) >= PD_CODE_IP_LIMIT || (globalRes.count || 0) >= PD_CODE_GLOBAL_LIMIT
  } catch {
    return false
  }
}

export async function recordPdCodeAttempt(ip: string, ok: boolean): Promise<void> {
  try {
    await supabaseAdmin
      .from('soct_login_attempts')
      .insert({ ip, username: PD_CODE_BUCKET, thanh_cong: ok })
    if (ok) {
      await supabaseAdmin
        .from('soct_login_attempts')
        .delete()
        .eq('username', PD_CODE_BUCKET)
        .eq('ip', ip)
        .eq('thanh_cong', false)
    }
  } catch {
    /* best-effort */
  }
}

export function normalizeStoredScanConfig(raw: unknown): StoredPdScanConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const loc = String(obj.locationMode || 'auto_data')
  return {
    enabled: Boolean(obj.enabled),
    locationMode: loc === 'desktop' || loc === 'custom' ? loc : 'auto_data',
    customPath: String(obj.customPath || ''),
    shareName: String(obj.shareName || 'Scan'),
    scanUser: String(obj.scanUser || 'scanuser'),
    hideUserFromLogin: obj.hideUserFromLogin !== false,
    addressMode: obj.addressMode === 'ip' ? 'ip' : 'hostname',
  }
}

export function mapMachineRow(row: Record<string, unknown>): PdMachineView {
  return {
    id: String(row.id || ''),
    sessionId: String(row.session_id || ''),
    machineKey: String(row.machine_key || ''),
    displayName: String(row.display_name || ''),
    hostname: String(row.hostname || ''),
    ipAddress: String(row.ip_address || ''),
    macAddress: String(row.mac_address || ''),
    localScanPath: String(row.local_scan_path || ''),
    shareName: String(row.share_name || ''),
    printOk: Boolean(row.print_ok),
    scanOk: Boolean(row.scan_ok),
    errorNote: String(row.error_note || ''),
    reportedAt: String(row.reported_at || ''),
  }
}

/** Strips report_secret and sealed_scan_pass before sending to authenticated UI. */
export function mapSessionRow(
  row: Record<string, unknown>,
  userNameById: Map<string, string>,
  machines: PdMachineView[]
): PdSessionView {
  const createdBy = String(row.created_by || '')
  return {
    id: String(row.id || ''),
    shortCode: String(row.short_code || ''),
    createdBy,
    createdByName: userNameById.get(createdBy) || 'Nhân sự',
    siteLabel: String(row.site_label || ''),
    printers: Array.isArray(row.printers_json) ? (row.printers_json as StoredPdPrinter[]) : [],
    scanConfig: normalizeStoredScanConfig(row.scan_config_json),
    hasScanPass: Boolean(row.sealed_scan_pass),
    expiresAt: String(row.expires_at || ''),
    createdAt: String(row.created_at || ''),
    machines,
  }
}

/** Returns true if the caller may manage (read/edit/export/close) a specific session row. */
export function canAccessPdSession(
  ctx: PdAuthContext,
  sessionCreatedBy: string
): boolean {
  if (ctx.session.role === 'admin') return true
  if (ctx.session.role === 'ktv') return sessionCreatedBy === ctx.session.id
  if (ctx.session.role === 'tech_admin') {
    return ctx.permissions.viewAllSessions || sessionCreatedBy === ctx.session.id
  }
  return false
}
