import type { CrOnDemandLimits, CrPermMap, CrSchedule } from '@/lib/counter-reader'

export interface CrSessionUser {
  id: string
  full_name: string
  role: 'admin' | 'tech_admin' | 'staff' | 'ktv' | 'kthc' | 'kinh_doanh'
}

export interface CrMeData {
  user: CrSessionUser
  permissions: CrPermMap
  unresolvedAlerts: number
  onDemandLimits?: CrOnDemandLimits
}

export type CrSupplyStatus = 'ok' | 'low' | 'empty' | 'unknown'
export type CrSupplyColor = 'k' | 'c' | 'm' | 'y'
export type CrSupplyCategory = 'toner' | 'drum' | 'developer' | 'fuser' | 'waste' | 'other'

export interface CrTonerChannel {
  percent: number | null
  status: CrSupplyStatus
  name?: string
}

export interface CrTonerMap {
  k?: CrTonerChannel
  c?: CrTonerChannel
  m?: CrTonerChannel
  y?: CrTonerChannel
}

export interface CrSupplyItem {
  category: CrSupplyCategory
  color: CrSupplyColor | null
  name: string
  percent: number | null
  status: CrSupplyStatus
}

export interface CrPrinterDetails {
  copyBw?: number
  printBw?: number
  copyColor?: number
  printColor?: number
  largeTotal?: number
  largeColor?: number
  largeBw?: number
  toner?: CrTonerMap
  supplies?: CrSupplyItem[]
}

export interface CrPrinterRow {
  id: string
  serial: string
  agentId: string | null
  khachHangId: string | null
  customerCode: string
  customerName: string
  customerGroupName?: string
  machineCode: string
  brand: string
  model: string
  fullModel: string
  ip: string
  location: string
  chotSoNgay: number | null
  chotSoCuoiThang: boolean
  isColor: boolean
  online: boolean
  connectionState: 'online' | 'agent_offline' | 'missing_in_lan' | 'offline'
  lastSeenAt: string
  total: number
  bw: number
  color: number
  details: CrPrinterDetails
  anomalyNote: string | null
  monthUsage: {
    monthKey: string
    hasData: boolean
    hasBaseline?: boolean
    usedTotal: number
    usedBw: number
    usedColor: number
    syncedToSct: boolean
  }
  closingStatus: 'pending' | 'synced_sct'
}

export interface CrAgentRow {
  id: string
  khachHangId: string | null
  customerCode: string
  machineCode: string
  name: string
  model: string
  viTriDatMay: string
  address: string
  notes: string
  schedule: CrSchedule
  scheduleLabel: string
  status: string
  agentStatus: 'online' | 'offline' | 'not_installed'
  agentKeyPrefix: string
  onDemandRequestedAt: string | null
  lastHeartbeatAt: string | null
  lastSyncAt: string | null
  lastHost: string | null
  agentVersion: string | null
  consentSigned: boolean
  consentDepartment: string | null
  consentAt: string | null
  consentKtv: string | null
  portalEnabled?: boolean
  portalToken?: string | null
  portalShowToner?: boolean
  portalShowLogs?: boolean
  printerCount: number
  createdAt: string
}

export interface CrAlertRow {
  id: string
  type: string
  severity: 'amber' | 'rose'
  printerSerial: string
  machineCode: string
  model: string
  customerCode: string
  customerName: string
  message: string
  detectedAt: string
  resolved: boolean
}

export interface CrSctMachine {
  id: string
  customerCode: string
  customerName: string
  diaChi: string
  viTriDatMay: string
  machineCode: string
  serial: string
  model: string
  loaiHd: string
  chotSoNgay: number | null
  chotSoCuoiThang: boolean
  counterOnline: boolean
  hasAgent: boolean
  hasPrinter: boolean
  excluded: boolean
  excludeReason: string
  excludedAt: string
  excludedBy: string
}

export interface CrDashboardData {
  summary: {
    month: string
    allMachines: boolean
    totalPrinters: number
    onlinePrinters: number
    issuePrinters: number
    monthUsedBw: number
    monthUsedColor: number
    monthUsedTotal: number
    unresolvedAlerts: number
    tonerAlertThreshold?: number
  }
  printers: CrPrinterRow[]
  agents: CrAgentRow[]
  alerts: CrAlertRow[]
  sctMachines: CrSctMachine[]
}

export function fmtCrNum(n: number | null | undefined): string {
  const v = Number(n ?? 0)
  return Number.isFinite(v) ? Math.trunc(v).toLocaleString('vi-VN') : '0'
}

export function fmtCrDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`
}

export function fmtCrDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split('-')
    return `${d}/${m}/${y}`
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

/** True when an on-demand read command is queued and waiting for the Agent to report back. */
export function hasPendingOnDemand(a: Pick<CrAgentRow, 'onDemandRequestedAt' | 'lastSyncAt'>): boolean {
  if (!a.onDemandRequestedAt) return false
  const reqMs = new Date(a.onDemandRequestedAt).getTime()
  if (!Number.isFinite(reqMs)) return false
  if (!a.lastSyncAt) return true
  const syncMs = new Date(a.lastSyncAt).getTime()
  return !Number.isFinite(syncMs) || reqMs > syncMs
}

/** Estimate the next 15-min Agent heartbeat time (HH:mm in VN timezone) while Online. */
export function fmtNextHeartbeatHHmm(
  a: Pick<CrAgentRow, 'agentStatus' | 'lastHeartbeatAt' | 'lastSyncAt'>,
  intervalMinutes = 15
): string | null {
  if (a.agentStatus !== 'online') return null
  const baseIso = a.lastHeartbeatAt || a.lastSyncAt
  if (!baseIso) return null
  const baseMs = new Date(baseIso).getTime()
  if (!Number.isFinite(baseMs)) return null
  const stepMs = Math.max(5, intervalMinutes) * 60 * 1000
  const nowMs = Date.now()
  let nextMs = baseMs + stepMs
  while (nextMs <= nowMs) nextMs += stepMs
  const vn = new Date(nextMs + 7 * 3600 * 1000)
  const hh = String(vn.getUTCHours()).padStart(2, '0')
  const mi = String(vn.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${mi}`
}

export function formatPendingReadLabel(
  a: Pick<CrAgentRow, 'agentStatus' | 'lastHeartbeatAt' | 'lastSyncAt'>
): string {
  if (a.agentStatus === 'offline') return 'Chờ máy bật'
  const next = fmtNextHeartbeatHHmm(a, 15)
  return next ? `Chờ đọc ~${next}` : 'Chờ đọc (≤15p)'
}
