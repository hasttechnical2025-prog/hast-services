import crypto from 'crypto'

export type CrBrand = 'Konica Minolta' | 'Fujifilm' | 'Epson' | 'Other'

/** Ngưỡng coi Trạm Agent đang Online theo Heartbeat 15 phút (40 phút = ~2.5 chu kỳ, chịu 1 lần rớt mạng thoáng qua) */
export const CR_AGENT_ONLINE_MS = 40 * 60 * 1000
/** Nếu Agent vừa quét SNMP thành công mới hơn last_seen_at của máy photo > 2 phút -> máy không còn thấy trong LAN */
export const CR_PRINTER_SCAN_MISS_GRACE_MS = 2 * 60 * 1000

export interface CrRecurringSlot {
  day: number | 'last' // 1..31 or 'last'
  time: string // "HH:mm" (24h, giờ VN)
}

export interface CrSpecificDateSlot {
  date: string // "YYYY-MM-DD"
  time: string // "HH:mm" (24h, giờ VN)
}

export interface CrSchedule {
  recurring: CrRecurringSlot[]
  specificDates: CrSpecificDateSlot[]
  catchUpMissed: boolean
  shiftWeekendToFriday: boolean
  /** IPv4 / dải mạng đích tùy chọn (VD: ["192.168.20.50", "192.168.20.0/24", "192.168.20.0/23"]) */
  targets?: string[]
  /** SNMP Read Community Name tùy chỉnh (mặc định "public") */
  community?: string
  /** Nếu true và có targets -> Agent chỉ quét các IP/dải khai báo, không tự quét subnet LAN */
  onlyCustomTargets?: boolean
}

function isValidOctet(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= 255
}

/**
 * Validate 1 địa chỉ/dải mạng đích khớp với `expandTargetSpec` của Agent v2.4.0+:
 * - IPv4 đơn: `192.168.20.50`
 * - CIDR /24, /23, /22: `192.168.20.0/24`, `192.168.20.0/23`, `192.168.20.0/22`
 * - Dải IP cùng /24: `192.168.20.10-254`
 */
export function isValidCrTarget(raw: string): boolean {
  const s = String(raw || '').trim()
  if (!s || s.length > 40) return false

  const cidr = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(22|23|24)$/)
  if (cidr) {
    return [1, 2, 3, 4].every((i) => isValidOctet(Number(cidr[i])))
  }

  const range = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})-(\d{1,3})$/)
  if (range) {
    const start = Number(range[4])
    const end = Number(range[5])
    return (
      [1, 2, 3].every((i) => isValidOctet(Number(range[i]))) &&
      start >= 1 &&
      start <= 254 &&
      end >= start &&
      end <= 254
    )
  }

  const ip = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ip) {
    return [1, 2, 3, 4].every((i) => isValidOctet(Number(ip[i])))
  }

  return false
}

export function normalizeSnmpCommunity(raw: unknown): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/[\r\n\t\0]/g, '')
    .slice(0, 64)
  return clean || 'public'
}

export function parseCrTargets(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,;]+/)
      : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const clean = String(item || '').trim()
    if (!clean || seen.has(clean) || !isValidCrTarget(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= 30) break
  }
  return out
}

export const DEFAULT_CR_SCHEDULE: CrSchedule = {
  recurring: [{ day: 25, time: '16:30' }],
  specificDates: [],
  catchUpMissed: true,
  shiftWeekendToFriday: true,
}

/** Auto-suggest default Counter Reader schedule from soct_khach_hang.chot_so_ngay / chot_so_cuoi_thang */
export function scheduleFromChotSo(
  chotSoNgay?: number | null,
  chotSoCuoiThang?: boolean | null
): CrSchedule {
  if (chotSoCuoiThang) {
    return {
      recurring: [{ day: 'last', time: '16:30' }],
      specificDates: [],
      catchUpMissed: true,
      shiftWeekendToFriday: true,
    }
  }
  const n = Number(chotSoNgay)
  if (Number.isFinite(n) && n >= 1 && n <= 31) {
    return {
      recurring: [{ day: Math.trunc(n), time: '16:30' }],
      specificDates: [],
      catchUpMissed: true,
      shiftWeekendToFriday: true,
    }
  }
  return {
    recurring: DEFAULT_CR_SCHEDULE.recurring.map((r) => ({ ...r })),
    specificDates: [],
    catchUpMissed: true,
    shiftWeekendToFriday: true,
  }
}

export type CrPermKey =
  | 'viewCounters'
  | 'closePeriod'
  | 'exportCsv'
  | 'sendTelegram'
  | 'editMachineMeta'
  | 'manageCustomers'
  | 'deleteRecords'
  | 'downloadAgentConfig'
  | 'resolveAlerts'
  | 'configSystem'

export type CrPermMap = Record<CrPermKey, boolean>
export type CrConfigurableRole = 'tech_admin' | 'staff' | 'ktv'

export const CR_CONFIGURABLE_ROLES: Array<{ key: CrConfigurableRole; label: string; tone: 'blue' | 'indigo' | 'teal' }> = [
  { key: 'tech_admin', label: 'Tech Admin', tone: 'blue' },
  { key: 'staff', label: 'Staff', tone: 'indigo' },
  { key: 'ktv', label: 'KTV', tone: 'teal' },
]

export const CR_PERMISSION_ROWS: Array<{ key: CrPermKey; label: string; group: string; adminOnly?: boolean }> = [
  { key: 'viewCounters', label: 'Xem danh sách máy, counter & lịch sử', group: 'Counter' },
  { key: 'closePeriod', label: 'Chốt counter & đẩy trực tiếp sang Sổ công tác', group: 'Counter' },
  { key: 'exportCsv', label: 'Xuất bảng kê Excel (.csv)', group: 'Counter' },
  { key: 'sendTelegram', label: 'Gửi báo cáo tổng hợp qua Telegram', group: 'Counter' },
  { key: 'editMachineMeta', label: 'Cập nhật vị trí đặt máy, liên kết mã máy Sổ công tác', group: 'Dữ liệu' },
  { key: 'manageCustomers', label: 'Thêm / sửa điểm khách hàng & lịch đọc counter', group: 'Dữ liệu' },
  { key: 'deleteRecords', label: 'Xóa máy / thu hồi Agent Key', group: 'Dữ liệu' },
  { key: 'downloadAgentConfig', label: 'Tạo mã 6 số cài đặt / tải bộ cài & đọc đột xuất', group: 'Kỹ thuật' },
  { key: 'resolveAlerts', label: 'Xác nhận đã xử lý cảnh báo (Offline / Tụt counter / Sắp hết mực)', group: 'Kỹ thuật' },
  { key: 'configSystem', label: 'Cấu hình Telegram, Cập nhật Agent & Phân quyền Counter Reader', group: 'Hệ thống', adminOnly: true },
]

export const DEFAULT_CR_PERMISSIONS: Record<'admin' | CrConfigurableRole, CrPermMap> = {
  admin: {
    viewCounters: true,
    closePeriod: true,
    exportCsv: true,
    sendTelegram: true,
    editMachineMeta: true,
    manageCustomers: true,
    deleteRecords: true,
    downloadAgentConfig: true,
    resolveAlerts: true,
    configSystem: true,
  },
  tech_admin: {
    viewCounters: false,
    closePeriod: false,
    exportCsv: false,
    sendTelegram: false,
    editMachineMeta: false,
    manageCustomers: false,
    deleteRecords: false,
    downloadAgentConfig: false,
    resolveAlerts: false,
    configSystem: false,
  },
  staff: {
    viewCounters: false,
    closePeriod: false,
    exportCsv: false,
    sendTelegram: false,
    editMachineMeta: false,
    manageCustomers: false,
    deleteRecords: false,
    downloadAgentConfig: false,
    resolveAlerts: false,
    configSystem: false,
  },
  ktv: {
    viewCounters: false,
    closePeriod: false,
    exportCsv: false,
    sendTelegram: false,
    editMachineMeta: false,
    manageCustomers: false,
    deleteRecords: false,
    downloadAgentConfig: false,
    resolveAlerts: false,
    configSystem: false,
  },
}

/** Quyền mặc định cho KTV ĐÃ ĐƯỢC BẬT công tắc `can_counter_reader` ở Hệ thống › Tài khoản */
export const KTV_ENABLED_CR_DEFAULTS: CrPermMap = {
  viewCounters: true,
  closePeriod: false,
  exportCsv: false,
  sendTelegram: false,
  editMachineMeta: false,
  manageCustomers: false,
  deleteRecords: false,
  downloadAgentConfig: true,
  resolveAlerts: false,
  configSystem: false,
}

/** Chỉ 2 quyền này tồn tại trên giao diện Mobile KTV (/counter/m); Cảnh báo & các quyền khác chỉ áp cho PC Office */
export const KTV_MOBILE_ALLOWED_PERMS: ReadonlySet<CrPermKey> = new Set<CrPermKey>([
  'viewCounters',
  'downloadAgentConfig',
])

/**
 * Hiển thị Serial khớp với Sổ công tác:
 * - Fujifilm / Fuji Xerox đọc SNMP ra dạng 14 ký tự (8 ký tự mã máy + 6 chữ số cuối là serial) -> hiển thị 6 số cuối (VD TC101619941677 -> 941677).
 * - Các hãng khác giữ nguyên serial đầy đủ.
 */
export function formatDisplaySerial(serial: string | null | undefined, brand?: string | null): string {
  const raw = String(serial || '').trim()
  if (!raw) return '—'
  const isFuji = /fuji/i.test(String(brand || ''))
  if (isFuji && /^[A-Z0-9]{8}\d{6}$/i.test(raw)) {
    return raw.slice(-6)
  }
  return raw
}

export interface CrOnDemandLimits {
  cooldownMinutes: number // 0 = tắt chờ, mặc định 30 (tối đa 1440 = 24h)
  ktvDailyLimit: number // 0 = không giới hạn, mặc định 10 (tối đa 500)
}

export const DEFAULT_CR_ON_DEMAND_LIMITS: CrOnDemandLimits = {
  cooldownMinutes: 30,
  ktvDailyLimit: 10,
}

export function parseCrOnDemandLimits(raw: string | undefined | null): CrOnDemandLimits {
  if (!raw) return { ...DEFAULT_CR_ON_DEMAND_LIMITS }
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>
    const cRaw = Number(obj.cooldownMinutes)
    const dRaw = Number(obj.ktvDailyLimit)
    return {
      cooldownMinutes: Number.isFinite(cRaw)
        ? Math.max(0, Math.min(1440, Math.trunc(cRaw)))
        : DEFAULT_CR_ON_DEMAND_LIMITS.cooldownMinutes,
      ktvDailyLimit: Number.isFinite(dRaw)
        ? Math.max(0, Math.min(500, Math.trunc(dRaw)))
        : DEFAULT_CR_ON_DEMAND_LIMITS.ktvDailyLimit,
    }
  } catch {
    return { ...DEFAULT_CR_ON_DEMAND_LIMITS }
  }
}

export const DEFAULT_TONER_ALERT_THRESHOLD = 15

export function clampTonerAlertThreshold(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return DEFAULT_TONER_ALERT_THRESHOLD
  return Math.max(5, Math.min(50, Math.trunc(n)))
}

export interface CrTelegramConfig {
  enabled: boolean
  chatId: string
  alertOfflineHours: number
  alertCounterDrop: boolean
  sendOnScheduleClose: boolean
  /** Ngưỡng % cảnh báo sắp hết mực trên tab Cảnh báo PC (mặc định 15%, 5..50%). Không gửi Telegram. */
  tonerAlertThreshold: number
}

export const DEFAULT_CR_TELEGRAM: CrTelegramConfig = {
  enabled: true,
  chatId: '',
  alertOfflineHours: 48,
  alertCounterDrop: true,
  sendOnScheduleClose: true,
  tonerAlertThreshold: DEFAULT_TONER_ALERT_THRESHOLD,
}

export function parseCrTelegramConfig(raw?: string | null): CrTelegramConfig {
  if (!raw) return { ...DEFAULT_CR_TELEGRAM }
  try {
    const parsed = JSON.parse(raw) as Partial<CrTelegramConfig>
    return {
      ...DEFAULT_CR_TELEGRAM,
      ...parsed,
      alertOfflineHours: Math.max(6, Math.min(168, Number(parsed.alertOfflineHours) || DEFAULT_CR_TELEGRAM.alertOfflineHours)),
      tonerAlertThreshold: clampTonerAlertThreshold(parsed.tonerAlertThreshold),
    }
  } catch {
    return { ...DEFAULT_CR_TELEGRAM }
  }
}

// ---------------------------------------------------------------------------
// Consumable alert evaluation (tab Cảnh báo PC — không bắn Telegram)
// ---------------------------------------------------------------------------

export interface CrConsumableAlertCandidate {
  key: string
  type: 'low_toner' | 'supply_alert'
  severity: 'amber' | 'rose'
  message: string
}

const TONER_CHANNEL_LABELS: Record<'k' | 'c' | 'm' | 'y', string> = {
  k: 'Mực Đen (K)',
  c: 'Mực Xanh (C)',
  m: 'Mực Đỏ (M)',
  y: 'Mực Vàng (Y)',
}

const SUPPLY_CATEGORY_LABELS: Record<string, string> = {
  drum: 'Trống (Drum)',
  developer: 'Cụm từ',
  fuser: 'Cụm sấy',
  waste: 'Hộp mực thải',
  other: 'Vật tư khác',
}

export function extractConsumableAlertKey(message: string): string {
  const idx = message.indexOf(':')
  return (idx > 0 ? message.slice(0, idx) : message).trim()
}

/**
 * Đánh giá mực & vật tư từ `details_json` để tạo/tự đóng cảnh báo trong `soct_cr_alerts`.
 * Quy tắc đã chốt:
 * - Mực (toner): báo khi `status === 'empty'` (rose), `percent <= 0` (rose),
 *   `status === 'low'` (amber) hoặc `percent <= tonerThreshold` (amber).
 * - Vật tư khác (supplies): CHỈ báo `waste` (hộp mực thải đầy / gần đầy) và vật tư báo `empty` (0%).
 * - Tự đóng cảnh báo khi hồi về `ok` và vượt qua vùng đệm `tonerThreshold + hysteresis` (tránh nhấp nháy).
 */
export function evaluateConsumableAlerts(
  details: unknown,
  tonerThreshold = DEFAULT_TONER_ALERT_THRESHOLD,
  hysteresis = 10
): {
  active: CrConsumableAlertCandidate[]
  healthyKeys: Set<string>
} {
  const active: CrConsumableAlertCandidate[] = []
  const healthyKeys = new Set<string>()
  if (!details || typeof details !== 'object') return { active, healthyKeys }

  const threshold = clampTonerAlertThreshold(tonerThreshold)
  const recoveryPct = Math.min(95, threshold + Math.max(0, hysteresis))
  const obj = details as {
    toner?: Record<string, { percent?: number | null; status?: string; name?: string } | undefined>
    supplies?: Array<{
      category?: string
      color?: string | null
      name?: string
      percent?: number | null
      status?: string
    }>
  }

  // 1. Mực in (K/C/M/Y)
  if (obj.toner && typeof obj.toner === 'object') {
    for (const color of ['k', 'c', 'm', 'y'] as const) {
      const ch = obj.toner[color]
      if (!ch || typeof ch !== 'object') continue
      const key = TONER_CHANNEL_LABELS[color]
      const pct = typeof ch.percent === 'number' && Number.isFinite(ch.percent) ? Math.round(ch.percent) : null
      const status = String(ch.status || 'unknown')
      const isEmpty = status === 'empty' || (pct !== null && pct <= 0)
      const isLow = !isEmpty && (status === 'low' || (pct !== null && pct <= threshold))

      if (isEmpty) {
        active.push({
          key,
          type: 'low_toner',
          severity: 'rose',
          message: `${key}: đã hết mực${pct !== null ? ` (${pct}%)` : ''} — cần thay ngay`,
        })
      } else if (isLow) {
        active.push({
          key,
          type: 'low_toner',
          severity: 'amber',
          message:
            pct !== null
              ? `${key}: còn ${pct}% (≤ ngưỡng ${threshold}%)`
              : `${key}: máy báo sắp hết mực`,
        })
      } else if (status === 'ok' && (pct === null || pct > recoveryPct)) {
        healthyKeys.add(key)
      }
    }
  }

  // 2. Vật tư tiêu hao khác (chỉ báo hộp mực thải + vật tư hết hẳn 0%/empty)
  if (Array.isArray(obj.supplies)) {
    const seenKeys = new Set<string>()
    for (const s of obj.supplies) {
      if (!s || typeof s !== 'object' || s.category === 'toner') continue
      const category = String(s.category || 'other')
      const status = String(s.status || 'unknown')
      const pct = typeof s.percent === 'number' && Number.isFinite(s.percent) ? Math.round(s.percent) : null
      const cleanName = String(s.name || '').replace(/:/g, ' ').trim().slice(0, 48)
      const catLabel = SUPPLY_CATEGORY_LABELS[category] || 'Vật tư khác'
      const key = category === 'waste' ? 'Hộp mực thải' : cleanName ? `${catLabel} — ${cleanName}` : catLabel

      if (seenKeys.has(key)) continue
      seenKeys.add(key)

      const isEmpty = status === 'empty' || (pct !== null && pct <= 0)
      const isWasteLow = category === 'waste' && !isEmpty && (status === 'low' || (pct !== null && pct <= 15))

      if (isEmpty) {
        active.push({
          key,
          type: 'supply_alert',
          severity: 'rose',
          message:
            category === 'waste'
              ? `${key}: đã đầy — cần thay/đổ mực thải`
              : `${key}: đã hết${pct !== null ? ` (${pct}%)` : ''} — cần kiểm tra thay thế`,
        })
      } else if (isWasteLow) {
        active.push({
          key,
          type: 'supply_alert',
          severity: 'amber',
          message:
            pct !== null ? `${key}: gần đầy (còn ${pct}%)` : `${key}: máy báo gần đầy`,
        })
      } else if (status === 'ok' && (pct === null || pct > 20)) {
        healthyKeys.add(key)
      }
    }
  }

  return { active, healthyKeys }
}

// ---------------------------------------------------------------------------
// Remote Agent Auto-Update release config (0 migration, stored in soct_cau_hinh)
// ---------------------------------------------------------------------------

export type CrAgentReleaseScope = 'off' | 'canary' | 'all'

export interface CrAgentReleaseConfig {
  scope: CrAgentReleaseScope
  version: string
  sha256: string
  canaryCodes: string[]
  notes: string
  updatedAt: string
  updatedBy: string
}

export const DEFAULT_CR_AGENT_RELEASE: CrAgentReleaseConfig = {
  scope: 'off',
  version: '2.5.0',
  sha256: 'fc9c2e8dcf5322518d08f348ceefe80b74b3aa516b3dde0ccb10f42a3a7eb228',
  canaryCodes: ['99999'],
  notes:
    'Thêm --use-system-ca + dự phòng Windows Native HTTPS vượt SSL Inspection/Proxy, tự động gỡ sạch khi IT khách chặn sâu (exit code 2)',
  updatedAt: '',
  updatedBy: '',
}

export function normalizeSemver(v: string | null | undefined): string {
  return String(v || '').trim().replace(/^v/i, '')
}

export function isValidSemver(v: string | null | undefined): boolean {
  return /^\d+\.\d+\.\d+$/.test(normalizeSemver(v))
}

export function isValidSha256(s: string | null | undefined): boolean {
  return /^[a-f0-9]{64}$/i.test(String(s || '').trim())
}

/** Returns >0 if a > b, <0 if a < b, 0 if equal (or invalid). */
export function compareSemver(a: string | null | undefined, b: string | null | undefined): number {
  const na = normalizeSemver(a)
  const nb = normalizeSemver(b)
  if (!isValidSemver(na) || !isValidSemver(nb)) return 0
  const pa = na.split('.').map(Number)
  const pb = nb.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1
  }
  return 0
}

export function parseCrAgentRelease(raw?: string | null): CrAgentReleaseConfig {
  if (!raw) return { ...DEFAULT_CR_AGENT_RELEASE, canaryCodes: [...DEFAULT_CR_AGENT_RELEASE.canaryCodes] }
  try {
    const obj = JSON.parse(raw) as Partial<CrAgentReleaseConfig>
    const scope: CrAgentReleaseScope =
      obj.scope === 'canary' || obj.scope === 'all' ? obj.scope : 'off'
    const canaryCodes = Array.isArray(obj.canaryCodes)
      ? Array.from(
          new Set(
            obj.canaryCodes
              .map((c) => String(c || '').trim())
              .filter((c) => c.length > 0 && c.length <= 32)
          )
        )
      : [...DEFAULT_CR_AGENT_RELEASE.canaryCodes]
    return {
      scope,
      version: normalizeSemver(obj.version || DEFAULT_CR_AGENT_RELEASE.version),
      sha256: String(obj.sha256 || '').trim().toLowerCase(),
      canaryCodes: canaryCodes.length > 0 ? canaryCodes : ['99999'],
      notes: String(obj.notes || '').trim().slice(0, 300),
      updatedAt: String(obj.updatedAt || ''),
      updatedBy: String(obj.updatedBy || ''),
    }
  } catch {
    return { ...DEFAULT_CR_AGENT_RELEASE, canaryCodes: [...DEFAULT_CR_AGENT_RELEASE.canaryCodes] }
  }
}

/**
 * Quyết định có trả trường `update: { version, sha256 }` cho Agent gọi /api/counter/agent/schedule hay không.
 * - Tuyệt đối chỉ nâng cấp (target > current), không bao giờ hạ bản (downgrade).
 * - Khi scope = 'canary', chỉ mở cho các trạm có mã nằm trong canaryCodes (VD: 99999).
 */
export function resolveAgentUpdatePayload(
  release: CrAgentReleaseConfig,
  agentCode: string | null | undefined,
  currentVersion: string | null | undefined
): { version: string; sha256: string } | null {
  if (release.scope === 'off') return null
  const targetVersion = normalizeSemver(release.version)
  const sha = String(release.sha256 || '').trim().toLowerCase()
  if (!isValidSemver(targetVersion) || !isValidSha256(sha)) return null
  if (!isValidSemver(currentVersion)) return null
  if (compareSemver(targetVersion, currentVersion) <= 0) return null

  if (release.scope === 'canary') {
    const code = String(agentCode || '').trim().toLowerCase()
    if (!code) return null
    const matched = release.canaryCodes.some((c) => c.trim().toLowerCase() === code)
    if (!matched) return null
  }

  return { version: targetVersion, sha256: sha }
}

const ALL_FALSE_CR_PERMS: CrPermMap = {
  viewCounters: false,
  closePeriod: false,
  exportCsv: false,
  sendTelegram: false,
  editMachineMeta: false,
  manageCustomers: false,
  deleteRecords: false,
  downloadAgentConfig: false,
  resolveAlerts: false,
  configSystem: false,
}

export function resolveCrPermissions(
  role: string,
  savedJson?: string | null,
  ktvEnabled: boolean = false
): CrPermMap {
  if (role === 'admin') return { ...DEFAULT_CR_PERMISSIONS.admin }
  // Riêng KTV: bắt buộc bật công tắc per-user `soct_users.can_counter_reader = true`
  if (role === 'ktv' && !ktvEnabled) {
    return { ...ALL_FALSE_CR_PERMS }
  }
  const base =
    role === 'ktv'
      ? KTV_ENABLED_CR_DEFAULTS
      : role === 'tech_admin' || role === 'staff'
        ? DEFAULT_CR_PERMISSIONS[role]
        : ALL_FALSE_CR_PERMS
  let saved: Partial<Record<CrConfigurableRole, Partial<CrPermMap>>> = {}
  try {
    saved = JSON.parse(savedJson || '{}')
  } catch {
    saved = {}
  }
  const overrides = role === 'tech_admin' || role === 'staff' || role === 'ktv' ? saved[role] || {} : {}
  return {
    ...base,
    ...overrides,
    configSystem: false, // Hệ thống chỉ dành cho Admin
  }
}

export function resolveAllCrPermissions(savedJson?: string | null): Record<'admin' | CrConfigurableRole, CrPermMap> {
  return {
    admin: resolveCrPermissions('admin', savedJson),
    tech_admin: resolveCrPermissions('tech_admin', savedJson),
    staff: resolveCrPermissions('staff', savedJson),
    // Hiển thị bộ quyền dành cho nhóm KTV đã bật `can_counter_reader`
    ktv: resolveCrPermissions('ktv', savedJson, true),
  }
}

export function parseCrSchedule(raw: unknown): CrSchedule {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CR_SCHEDULE }
  const obj = raw as Partial<CrSchedule>
  const recurring = Array.isArray(obj.recurring)
    ? obj.recurring
        .filter((r) => r && (r.day === 'last' || (Number(r.day) >= 1 && Number(r.day) <= 31)) && /^\d{2}:\d{2}$/.test(String(r.time || '')))
        .map((r) => ({ day: r.day === 'last' ? ('last' as const) : Math.trunc(Number(r.day)), time: String(r.time) }))
    : DEFAULT_CR_SCHEDULE.recurring
  const specificDates = Array.isArray(obj.specificDates)
    ? obj.specificDates
        .filter((s) => s && /^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) && /^\d{2}:\d{2}$/.test(String(s.time || '')))
        .map((s) => ({ date: String(s.date), time: String(s.time) }))
    : []
  const targets = parseCrTargets(obj.targets)
  const community = normalizeSnmpCommunity(obj.community)
  const onlyCustomTargets = Boolean(obj.onlyCustomTargets) && targets.length > 0
  return {
    recurring,
    specificDates,
    catchUpMissed: obj.catchUpMissed !== false,
    shiftWeekendToFriday: obj.shiftWeekendToFriday !== false,
    ...(targets.length > 0 ? { targets } : {}),
    ...(community !== 'public' ? { community } : {}),
    ...(onlyCustomTargets ? { onlyCustomTargets: true } : {}),
  }
}

export function formatScheduleSummary(s: CrSchedule): string {
  const parts: string[] = []
  if (s.recurring.length > 0) {
    const first = s.recurring[0]
    const dayText = first.day === 'last' ? 'Cuối tháng' : `Ngày ${first.day}`
    parts.push(`${dayText} · ${first.time}`)
    if (s.recurring.length > 1) parts.push(`+${s.recurring.length - 1} mốc`)
  }
  if (s.specificDates.length > 0) {
    parts.push(`${s.specificDates.length} lịch hẹn riêng`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'Chưa đặt lịch'
}

export function hashAgentKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey.trim()).digest('hex')
}

export function generateAgentKey(): { raw: string; hash: string; prefix: string } {
  const raw = `ak_${crypto.randomBytes(20).toString('hex')}`
  return { raw, hash: hashAgentKey(raw), prefix: raw.slice(0, 10) }
}

export function generatePairingCode(): string {
  return String(crypto.randomInt(100000, 1000000))
}

export function generateDownloadToken(): string {
  return crypto.randomBytes(18).toString('base64url')
}

export const CR_SKIP_REASONS = [
  'IT khách không cho cài',
  'Đã lấy qua Email / Zalo',
  'Máy không nối mạng LAN',
  'Đọc tay tại chỗ',
  'Khác',
] as const

export interface CrExcludedEntry {
  reason: string
  at: string
  by: string
}

export function parseCrExcludedMachines(raw?: string | null): Record<string, CrExcludedEntry> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, CrExcludedEntry> = {}
    for (const [id, val] of Object.entries(parsed)) {
      if (!id) continue
      if (typeof val === 'string') {
        out[id] = { reason: val, at: '', by: '' }
      } else if (val && typeof val === 'object') {
        const obj = val as Record<string, unknown>
        out[id] = {
          reason: String(obj.reason || 'Không dùng Agent').slice(0, 160),
          at: String(obj.at || ''),
          by: String(obj.by || ''),
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

export function isValidPrinterSerial(serial: string): boolean {
  return /^[A-Za-z0-9._-]{3,64}$/.test(serial)
}

export function getNextMonthFirstDate(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  if (!y || !m || m < 1 || m > 12) return `${monthKey}-32`
  const nextY = m === 12 ? y + 1 : y
  const nextM = m === 12 ? 1 : m + 1
  return `${nextY}-${String(nextM).padStart(2, '0')}-01`
}

export function shortenModelName(fullModel: string | null | undefined): string {
  const s = String(fullModel || '').trim()
  if (!s) return 'Unknown'
  return s
    .replace(/^KONICA\s+MINOLTA\s+/i, '')
    .replace(/^FUJI\s+XEROX\s+/i, '')
    .replace(/^FUJIFILM\s+/i, '')
    .replace(/^EPSON\s+/i, '')
    .replace(/\s+Multifunction\s+Printer$/i, '')
    .trim() || s
}

export function getVietnamDateKey(dateInput?: Date | string): string {
  const d = dateInput ? new Date(dateInput) : new Date()
  const vn = new Date(d.getTime() + 7 * 3600 * 1000)
  return vn.toISOString().slice(0, 10)
}

export function getVietnamMonthKey(dateInput?: Date | string): string {
  return getVietnamDateKey(dateInput).slice(0, 7)
}

export function getPrevMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number)
  if (!y || !m) return monthKey
  const d = new Date(Date.UTC(y, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export interface ReadingLite {
  reading_date: string // YYYY-MM-DD
  total: number
  bw: number
  color: number
  synced_sct_month?: string | null
}

/**
 * Compute monthly usage (delta from last reading before month start, or first reading inside month).
 */
export function computeMonthUsage(readings: ReadingLite[], monthKey: string) {
  const sorted = [...readings].sort((a, b) => a.reading_date.localeCompare(b.reading_date))
  const inMonth = sorted.filter((r) => r.reading_date.startsWith(monthKey))
  if (inMonth.length === 0) {
    return {
      monthKey,
      hasData: false,
      usedTotal: 0,
      usedBw: 0,
      usedColor: 0,
      syncedToSct: false,
    }
  }
  const end = inMonth[inMonth.length - 1]
  const before = sorted.filter((r) => r.reading_date < `${monthKey}-01`)
  const base = before.length > 0 ? before[before.length - 1] : inMonth[0]
  return {
    monthKey,
    hasData: true,
    startDate: base.reading_date,
    endDate: end.reading_date,
    usedTotal: Math.max(0, end.total - base.total),
    usedBw: Math.max(0, end.bw - base.bw),
    usedColor: Math.max(0, end.color - base.color),
    syncedToSct: inMonth.some((r) => r.synced_sct_month === monthKey),
  }
}

export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Determine whether a scheduled scan is due right now (VN timezone UTC+7),
 * supporting recurring monthly days (1..31 / 'last'), specific dates,
 * weekend-to-Friday shifting, and missed catch-up window.
 */
export function isScheduleDueNow(
  schedule: CrSchedule,
  lastSyncIso: string | null | undefined,
  nowUtc: Date = new Date()
): { due: boolean; reason?: string } {
  const vnNowMs = nowUtc.getTime() + 7 * 3600 * 1000
  const vnNow = new Date(vnNowMs)
  const y = vnNow.getUTCFullYear()
  const m = vnNow.getUTCMonth() // 0..11
  const lastSyncMs = lastSyncIso ? new Date(lastSyncIso).getTime() : 0

  const candidateTimestamps: Array<{ utcMs: number; label: string }> = []

  // Check recurring slots for current month (and previous month if catchUpMissed)
  const monthsToCheck = schedule.catchUpMissed ? [{ y: m === 0 ? y - 1 : y, m: m === 0 ? 11 : m - 1 }, { y, m }] : [{ y, m }]
  for (const { y: cy, m: cm } of monthsToCheck) {
    const lastDayNum = new Date(Date.UTC(cy, cm + 1, 0)).getUTCDate()
    for (const slot of schedule.recurring) {
      let targetDay = slot.day === 'last' ? lastDayNum : Math.min(slot.day, lastDayNum)
      if (schedule.shiftWeekendToFriday) {
        const dow = new Date(Date.UTC(cy, cm, targetDay)).getUTCDay()
        if (dow === 6) targetDay = Math.max(1, targetDay - 1)
        else if (dow === 0) targetDay = Math.max(1, targetDay - 2)
      }
      const [hh, mm] = slot.time.split(':').map(Number)
      const slotUtcMs = Date.UTC(cy, cm, targetDay, hh, mm) - 7 * 3600 * 1000
      candidateTimestamps.push({ utcMs: slotUtcMs, label: `Lịch định kỳ ${targetDay}/${cm + 1} ${slot.time}` })
    }
  }

  // Check specific one-off date slots
  for (const spec of schedule.specificDates) {
    const [sy, sm, sd] = spec.date.split('-').map(Number)
    const [hh, mm] = spec.time.split(':').map(Number)
    if (!sy || !sm || !sd) continue
    const slotUtcMs = Date.UTC(sy, sm - 1, sd, hh, mm) - 7 * 3600 * 1000
    candidateTimestamps.push({ utcMs: slotUtcMs, label: `Lịch hẹn ${sd}/${sm}/${sy} ${spec.time}` })
  }

  const nowMs = nowUtc.getTime()
  const maxAgeMs = schedule.catchUpMissed ? 14 * 24 * 3600 * 1000 : 2 * 3600 * 1000

  for (const c of candidateTimestamps) {
    if (c.utcMs <= nowMs && nowMs - c.utcMs <= maxAgeMs && lastSyncMs < c.utcMs) {
      return { due: true, reason: c.label }
    }
  }
  return { due: false }
}
