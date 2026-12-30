// Shared pure types, permissions, validators & formatting for Print & Scan SMB Deployment (/deploy).
// Safe to import in BOTH client and server (and Vitest unit tests).

import {
  ALLOWED_DRIVER_PACKAGE_IDS,
  BUILTIN_DRIVER_PACKAGES,
  KONICA_PRESETS,
  findFujifilmModel,
} from '@/lib/print-deploy-catalog'
import type { ScanAddressMode } from '@/lib/print-deploy-csv'
import { buildShortPsCommand } from '@/lib/print-deploy-script'

export type PdPermKey =
  | 'createSession'
  | 'viewAllSessions'
  | 'editMachineName'
  | 'exportCsv'
  | 'closeSession'
  | 'managePermissions'

export type PdPermMap = Record<PdPermKey, boolean>

export const PD_PERM_KEYS: readonly PdPermKey[] = [
  'createSession',
  'viewAllSessions',
  'editMachineName',
  'exportCsv',
  'closeSession',
  'managePermissions',
] as const

export const PD_PERM_META: Array<{ key: PdPermKey; label: string; desc: string; adminOnly?: boolean }> = [
  { key: 'createSession', label: 'Tạo phiên triển khai mới', desc: 'Sinh mã 4 số, cấu hình máy in & Scan SMB' },
  { key: 'viewAllSessions', label: 'Xem tất cả phiên đang chạy', desc: 'KTV luôn giới hạn chỉ thấy phiên do mình tạo' },
  { key: 'editMachineName', label: 'Sửa tên hiển thị từng PC', desc: 'Đặt tên dễ đọc trước khi xuất Address Book' },
  { key: 'exportCsv', label: 'Tải CSV (Konica / Fujifilm / IP–MAC)', desc: 'Xuất dữ liệu phiên đang chạy (UTF-8 BOM)' },
  { key: 'closeSession', label: 'Đóng phiên & Xóa sạch dữ liệu', desc: 'Xóa cứng DELETE + ON DELETE CASCADE ngay lập tức' },
  { key: 'managePermissions', label: 'Quản trị phân quyền', desc: 'Chỉ Admin sửa ma trận quyền này', adminOnly: true },
]

export const ALL_TRUE_PD_PERMS: PdPermMap = {
  createSession: true,
  viewAllSessions: true,
  editMachineName: true,
  exportCsv: true,
  closeSession: true,
  managePermissions: true,
}

export const ALL_FALSE_PD_PERMS: PdPermMap = {
  createSession: false,
  viewAllSessions: false,
  editMachineName: false,
  exportCsv: false,
  closeSession: false,
  managePermissions: false,
}

/** Chỉ 4 quyền này áp dụng cho KTV trên phiên do chính KTV đó tạo (viewAllSessions & managePermissions luôn false). */
export const KTV_OWN_ALLOWED_PD_PERMS: readonly PdPermKey[] = [
  'createSession',
  'editMachineName',
  'exportCsv',
  'closeSession',
] as const

/** Quyền mặc định cho KTV ĐÃ ĐƯỢC Admin bật công tắc can_print_deploy (Hệ thống › Tài khoản). */
export const KTV_ENABLED_PD_DEFAULTS: PdPermMap = {
  createSession: true,
  viewAllSessions: false,
  editMachineName: true,
  exportCsv: true,
  closeSession: true,
  managePermissions: false,
}

/** Quyền mặc định lưu trong soct_cau_hinh.pd_role_permissions (chỉ quản lý tech_admin & ktv; staff luôn khóa/ẩn!). */
export const DEFAULT_PD_ROLE_PERMISSIONS: { tech_admin: PdPermMap; ktv: PdPermMap } = {
  tech_admin: { ...ALL_FALSE_PD_PERMS },
  ktv: { ...KTV_ENABLED_PD_DEFAULTS },
}

export type PdRolePermissionConfig = {
  tech_admin: PdPermMap
  ktv: PdPermMap
}

function coercePermMap(raw: unknown, fallback: PdPermMap): PdPermMap {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    createSession: typeof obj.createSession === 'boolean' ? obj.createSession : fallback.createSession,
    viewAllSessions: typeof obj.viewAllSessions === 'boolean' ? obj.viewAllSessions : fallback.viewAllSessions,
    editMachineName: typeof obj.editMachineName === 'boolean' ? obj.editMachineName : fallback.editMachineName,
    exportCsv: typeof obj.exportCsv === 'boolean' ? obj.exportCsv : fallback.exportCsv,
    closeSession: typeof obj.closeSession === 'boolean' ? obj.closeSession : fallback.closeSession,
    managePermissions: false,
  }
}

export function parsePdRolePermissions(rawJson?: string | null): PdRolePermissionConfig {
  try {
    const parsed = rawJson ? (JSON.parse(rawJson) as Record<string, unknown>) : {}
    const ktvRaw = coercePermMap(parsed.ktv, DEFAULT_PD_ROLE_PERMISSIONS.ktv)
    return {
      tech_admin: coercePermMap(parsed.tech_admin, DEFAULT_PD_ROLE_PERMISSIONS.tech_admin),
      ktv: {
        ...ktvRaw,
        viewAllSessions: false,
        managePermissions: false,
      },
    }
  } catch {
    return {
      tech_admin: { ...DEFAULT_PD_ROLE_PERMISSIONS.tech_admin },
      ktv: { ...DEFAULT_PD_ROLE_PERMISSIONS.ktv },
    }
  }
}

export function resolvePdPermissions(
  role: string,
  savedJson?: string | null,
  ktvEnabled = false
): PdPermMap {
  if (role === 'admin') return { ...ALL_TRUE_PD_PERMS }
  const cfg = parsePdRolePermissions(savedJson)
  if (role === 'tech_admin') return { ...cfg.tech_admin, managePermissions: false }
  if (role === 'ktv') {
    if (!ktvEnabled) return { ...ALL_FALSE_PD_PERMS }
    return { ...cfg.ktv, viewAllSessions: false, managePermissions: false }
  }
  // staff, kthc, kinh_doanh & mọi role khác: ẩn hoàn toàn theo chốt #2
  return { ...ALL_FALSE_PD_PERMS }
}

export function hasAnyPdAccess(perms: PdPermMap): boolean {
  return (
    perms.createSession ||
    perms.viewAllSessions ||
    perms.editMachineName ||
    perms.exportCsv ||
    perms.closeSession ||
    perms.managePermissions
  )
}

export const PD_TTL_OPTIONS = [
  { hours: 2, label: '2 giờ (giao máy nhanh)' },
  { hours: 8, label: '8 giờ (triển khai trong ngày)' },
  { hours: 24, label: '24 giờ (tòa nhà nhiều phòng)' },
] as const

export const ALLOWED_PD_TTL_HOURS = new Set<number>([2, 8, 24])

export interface StoredPdPrinter {
  brand: 'konica' | 'fujifilm'
  driverPkg: 'km_x64' | 'ff_x64'
  modelId: string
  label: string
  infFile: string
  driverName: string
  ip: string
  printerName: string
  isColor: boolean
  defaultA4: boolean
  defaultDuplex: boolean
  defaultMonoOnColor: boolean
  setAsDefault: boolean
}

export interface StoredPdScanConfig {
  enabled: boolean
  locationMode: 'auto_data' | 'desktop' | 'custom'
  customPath: string
  shareName: string
  scanUser: string
  hideUserFromLogin: boolean
  addressMode: ScanAddressMode
}

export interface PdMachineView {
  id: string
  sessionId: string
  machineKey: string
  displayName: string
  hostname: string
  ipAddress: string
  macAddress: string
  localScanPath: string
  shareName: string
  printOk: boolean
  scanOk: boolean
  errorNote: string
  reportedAt: string
}

export interface PdSessionView {
  id: string
  shortCode: string
  createdBy: string
  createdByName: string
  siteLabel: string
  printers: StoredPdPrinter[]
  scanConfig: StoredPdScanConfig
  hasScanPass: boolean
  expiresAt: string
  createdAt: string
  machines: PdMachineView[]
}

export interface PdMeData {
  user: { id: string; full_name: string; role: string }
  permissions: PdPermMap
  rolePermissions?: PdRolePermissionConfig
  installHost: string
  activeSessionCount?: number
}

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

export function isValidIpv4(raw: string): boolean {
  const s = raw.trim()
  const m = IPV4_RE.exec(s)
  if (!m) return false
  for (let i = 1; i <= 4; i++) {
    const n = Number(m[i])
    if (!Number.isInteger(n) || n < 0 || n > 255) return false
  }
  return s !== '0.0.0.0'
}

export function normalizeShortCode(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '')
  return digits.length >= 4 && digits.length <= 6 ? digits : ''
}

export function validatePrintersInput(
  rawList: unknown
): { ok: true; printers: StoredPdPrinter[] } | { ok: false; error: string } {
  if (!Array.isArray(rawList)) return { ok: true, printers: [] }
  if (rawList.length > 20) {
    return { ok: false, error: 'Tối đa 20 máy photocopy trong 1 phiên.' }
  }

  const out: StoredPdPrinter[] = []
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i] as Record<string, unknown>
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Cấu hình máy in #${i + 1} không hợp lệ.` }
    }
    const brand = String(item.brand || '').trim()
    const ip = String(item.ip || '').trim()
    if (!isValidIpv4(ip)) {
      return { ok: false, error: `Địa chỉ IPv4 của máy #${i + 1} không hợp lệ (${ip || 'trống'}).` }
    }

    let driverPkg: 'km_x64' | 'ff_x64'
    let modelId = ''
    let label = ''
    let infFile = ''
    let driverName = ''
    let isColor = false

    if (brand === 'konica') {
      driverPkg = 'km_x64'
      const presetId = String(item.modelId || 'km-upd-color')
      const preset = KONICA_PRESETS.find((p) => p.id === presetId) || KONICA_PRESETS[0]
      modelId = preset.id
      label = preset.label
      infFile = preset.infFile
      driverName = preset.driverName
      isColor = preset.isColor
    } else if (brand === 'fujifilm') {
      driverPkg = 'ff_x64'
      const modelRef = String(item.modelId || item.label || '').trim()
      const spec = findFujifilmModel(modelRef)
      if (!spec) {
        return { ok: false, error: `Không tìm thấy model Fujifilm "${modelRef || '?'}" trong catalog.` }
      }
      modelId = spec.id
      label = spec.label
      infFile = spec.infFile
      driverName = spec.driverName
      isColor = spec.isColor
    } else {
      return { ok: false, error: `Hãng máy in "${brand}" không được hỗ trợ.` }
    }

    if (!ALLOWED_DRIVER_PACKAGE_IDS.has(driverPkg) || !BUILTIN_DRIVER_PACKAGES[driverPkg]) {
      return { ok: false, error: 'Gói driver không hợp lệ.' }
    }

    const rawName = String(item.printerName || '').trim().slice(0, 80)
    const printerName = rawName || label

    out.push({
      brand: brand as 'konica' | 'fujifilm',
      driverPkg,
      modelId,
      label,
      infFile,
      driverName,
      ip,
      printerName,
      isColor,
      defaultA4: item.defaultA4 !== false,
      defaultDuplex: item.defaultDuplex !== false,
      defaultMonoOnColor: isColor ? Boolean(item.defaultMonoOnColor) : false,
      setAsDefault: Boolean(item.setAsDefault),
    })
  }

  // Đảm bảo chỉ có tối đa 1 máy in mặc định
  let foundDefault = false
  for (const p of out) {
    if (p.setAsDefault) {
      if (foundDefault) p.setAsDefault = false
      else foundDefault = true
    }
  }

  return { ok: true, printers: out }
}

const CUSTOM_PATH_RE = /^[A-Za-z]:\\[^<>:"|?*\x00-\x1f]{1,180}$/
const SHARE_NAME_RE = /^[A-Za-z0-9._-]{1,40}$/
const SCAN_USER_RE = /^[A-Za-z0-9._-]{1,20}$/

export function validateScanConfigInput(
  raw: unknown
): { ok: true; config: StoredPdScanConfig; scanPass: string } | { ok: false; error: string } {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const enabled = Boolean(obj.enabled)
  const addressMode: ScanAddressMode = obj.addressMode === 'ip' ? 'ip' : 'hostname'
  const rawLoc = String(obj.locationMode || 'auto_data')
  const locationMode: 'auto_data' | 'desktop' | 'custom' =
    rawLoc === 'desktop' || rawLoc === 'custom' ? rawLoc : 'auto_data'
  const customPath = String(obj.customPath || '').trim()
  const shareName = String(obj.shareName || 'Scan').trim() || 'Scan'
  const scanUser = String(obj.scanUser || 'scanuser').trim() || 'scanuser'
  const hideUserFromLogin = obj.hideUserFromLogin !== false
  const scanPass = String(obj.scanPass || '').trim()

  if (!enabled) {
    return {
      ok: true,
      config: {
        enabled: false,
        locationMode,
        customPath: '',
        shareName,
        scanUser,
        hideUserFromLogin,
        addressMode,
      },
      scanPass: '',
    }
  }

  if (locationMode === 'custom' && !CUSTOM_PATH_RE.test(customPath)) {
    return { ok: false, error: 'Đường dẫn Scan tùy chọn không hợp lệ (VD: D:\\Data\\Scan).' }
  }
  if (!SHARE_NAME_RE.test(shareName)) {
    return { ok: false, error: 'Tên SMB Share chỉ gồm chữ không dấu, số, dấu chấm/gạch (tối đa 40 ký tự).' }
  }
  if (!SCAN_USER_RE.test(scanUser)) {
    return { ok: false, error: 'Tài khoản Scan chỉ gồm chữ không dấu, số, dấu chấm/gạch (tối đa 20 ký tự).' }
  }
  if (scanPass.length < 4 || scanPass.length > 64) {
    return { ok: false, error: 'Mật khẩu Scan phải từ 4 đến 64 ký tự.' }
  }

  return {
    ok: true,
    config: {
      enabled: true,
      locationMode,
      customPath: locationMode === 'custom' ? customPath : '',
      shareName,
      scanUser,
      hideUserFromLogin,
      addressMode,
    },
    scanPass,
  }
}

export function formatVnDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const vn = new Date(d.getTime() + 7 * 3600_000)
  const dd = String(vn.getUTCDate()).padStart(2, '0')
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = vn.getUTCFullYear()
  const hh = String(vn.getUTCHours()).padStart(2, '0')
  const mi = String(vn.getUTCMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`
}

export function formatScanLocationLabel(mode: StoredPdScanConfig['locationMode'], customPath?: string): string {
  if (mode === 'desktop') return 'Desktop (nhận cả OneDrive)'
  if (mode === 'custom') return customPath ? `Tùy chọn (${customPath})` : 'Đường dẫn tùy chọn'
  return 'Tự chọn ổ D → E → C + Shortcut Desktop'
}

export function formatCountdown(expiresAt: string, nowMs = Date.now()): string {
  const diff = new Date(expiresAt).getTime() - nowMs
  if (diff <= 0) return 'Đã hết hạn'
  const totalSec = Math.floor(diff / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Ngưỡng 30 phút im ắng để đánh dấu phiên có thể KTV đã triển khai xong nhưng quên đóng. */
export const PD_IDLE_THRESHOLD_MS = 30 * 60 * 1000

/** Mốc hoạt động cuối của phiên: thời điểm PC gần nhất báo cáo (hoặc thời điểm tạo nếu chưa có PC). */
export function getSessionLastActivityIso(session: Pick<PdSessionView, 'createdAt' | 'machines'>): string {
  let latestMs = new Date(session.createdAt).getTime()
  let latestIso = session.createdAt
  for (const m of session.machines) {
    const ms = new Date(m.reportedAt).getTime()
    if (!Number.isNaN(ms) && (Number.isNaN(latestMs) || ms > latestMs)) {
      latestMs = ms
      latestIso = m.reportedAt
    }
  }
  return latestIso
}

export function getSessionIdleMs(
  session: Pick<PdSessionView, 'createdAt' | 'machines'>,
  nowMs = Date.now()
): number {
  const lastMs = new Date(getSessionLastActivityIso(session)).getTime()
  if (Number.isNaN(lastMs)) return 0
  return Math.max(0, nowMs - lastMs)
}

export function isSessionLikelyStale(
  session: Pick<PdSessionView, 'createdAt' | 'machines'>,
  nowMs = Date.now(),
  thresholdMs = PD_IDLE_THRESHOLD_MS
): boolean {
  return getSessionIdleMs(session, nowMs) >= thresholdMs
}

export function formatRelativeMinutes(iso: string, nowMs = Date.now()): string {
  const ms = new Date(iso).getTime()
  if (Number.isNaN(ms)) return '—'
  const diffMin = Math.max(0, Math.floor((nowMs - ms) / 60_000))
  if (diffMin < 1) return 'Vừa xong'
  if (diffMin < 60) return `${diffMin} phút trước`
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  if (h < 24) return m > 0 ? `${h}g ${m}p trước` : `${h} giờ trước`
  const d = Math.floor(h / 24)
  return `${d} ngày trước`
}

/** Zalo message deliberately omits scanPass to keep credentials off chat history. */
export function buildZaloDeployMessage(params: {
  installHost: string
  shortCode: string
  siteLabel?: string
  expiresAt: string
}): string {
  const host = params.installHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  const cmd = buildShortPsCommand(host, params.shortCode)
  const title = params.siteLabel?.trim() ? ` (${params.siteLabel.trim()})` : ''
  return [
    `HAST gửi bộ cài In & Scan SMB${title}`,
    '',
    `• Link cài đặt: https://${host}/${params.shortCode}`,
    `• Mã phiên: ${params.shortCode} (hết hạn lúc ${formatVnDateTime(params.expiresAt)})`,
    '• Hoặc mở PowerShell dán lệnh:',
    cmd,
    '',
    '(Không cài phần mềm chạy ngầm · Tự dọn file tạm sau khi xong)',
  ].join('\n')
}
