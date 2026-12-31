'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Printer,
  Radio,
  RefreshCw,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Unlock,
  Users,
  Wrench,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ConfirmDialog'
import { normVi, useDirtyState } from '@/ui'
import { normDirtyNumber } from '@/lib/dirty-state'
import AccountSettings from '@/components/AccountSettings'
import AccountSheet from '@/components/AccountSheet'
import NghiPhepDuyet from '@/components/NghiPhepDuyet'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { COUNTER_TOPIC, DATA_EVENT, DEPLOY_TOPIC, JOBS_TOPIC, LEAVE_EVENT, LEAVE_TOPIC } from '@/lib/realtime'
import {
  DEFAULT_PD_ROLE_PERMISSIONS,
  KTV_OWN_ALLOWED_PD_PERMS,
  PD_PERM_META,
  isSessionLikelyStale,
  type PdPermKey,
  type PdRolePermissionConfig,
  type PdSessionView,
} from '@/lib/print-deploy'
import { splitAndGroupExpiringContracts } from '@/lib/hd-status'
import { chotSoDate, counterStatus, defaultBillingMonthVN } from '@/lib/thue-cpc'
import {
  CR_PERMISSION_ROWS,
  DEFAULT_CR_AGENT_RELEASE,
  DEFAULT_CR_ON_DEMAND_LIMITS,
  DEFAULT_CR_TELEGRAM,
  KTV_MOBILE_ALLOWED_PERMS,
  compareSemver,
  isValidSemver,
  isValidSha256,
  normalizeSemver,
  type CrAgentReleaseConfig,
  type CrAgentReleaseScope,
  type CrConfigurableRole,
  type CrOnDemandLimits,
  type CrPermKey,
  type CrPermMap,
  type CrTelegramConfig,
} from '@/lib/counter-reader'
import { roleLabel } from '@/lib/users-validate'

type AdminUser = {
  id: string
  full_name: string
  role: string
  username?: string
  is_active?: boolean
  can_quet_bao_tri?: boolean
  can_bbgd_thue?: boolean
  can_tra_kho?: boolean
  can_counter_reader?: boolean
  can_print_deploy?: boolean
}

type AuditRow = {
  id: string
  user_name: string | null
  user_role: string | null
  action: string
  detail: string | null
  created_at: string
}

type RadarData = {
  maintLocked: boolean
  leavePending: Array<{ id: string; soct_users?: { full_name?: string } | null }>
  leaveToday: Array<{ id: string; buoi?: string; trang_thai?: string; soct_users?: { full_name?: string } | null }>
  unfinishedPast: Array<{ id: string; ngay: string; ma_may?: string; soct_khach_hang?: { ten_khach_hang?: string } | null }>
  mucSapHetCount: number
  tonThapItems: Array<{ ma_hang: string; ten_hang?: string; ton_kho?: number | string }>
  kanban: { col1: number; col2: number; col2_chua_minv: number }
  hdbtExpiringCount: number
  hdbtExpiringSample: string[]
  thueExpiringCount: number
  thueExpiringSample: string[]
  counterDueCount: number
  counterDueSample: string[]
  congNoChuaCumCount: number
  mayChuaViTriCount: number
  crAgentsTotal: number
  crAgentsOnline: number
  crAlertsOpen: Array<{ id: string; type: string; customerName: string; model: string; message: string }>
  pdSessions: PdSessionView[]
}

const EMPTY_RADAR: RadarData = {
  maintLocked: false,
  leavePending: [],
  leaveToday: [],
  unfinishedPast: [],
  mucSapHetCount: 0,
  tonThapItems: [],
  kanban: { col1: 0, col2: 0, col2_chua_minv: 0 },
  hdbtExpiringCount: 0,
  hdbtExpiringSample: [],
  thueExpiringCount: 0,
  thueExpiringSample: [],
  counterDueCount: 0,
  counterDueSample: [],
  congNoChuaCumCount: 0,
  mayChuaViTriCount: 0,
  crAgentsTotal: 0,
  crAgentsOnline: 0,
  crAlertsOpen: [],
  pdSessions: [],
}

const getJson = async <T,>(url: string, fallback: T): Promise<T> => {
  try {
    const r = await fetch(url, { cache: 'no-store' })
    return r.ok ? ((await r.json()) as T) : fallback
  } catch {
    return fallback
  }
}

function fmtAuditTimeVN(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const vn = new Date(d.getTime() + 7 * 3600 * 1000)
  const dd = String(vn.getUTCDate()).padStart(2, '0')
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0')
  const hh = String(vn.getUTCHours()).padStart(2, '0')
  const mi = String(vn.getUTCMinutes()).padStart(2, '0')
  return `${dd}/${mm} ${hh}:${mi}`
}

function normalizeCrPermsForDirty(perms: Record<'admin' | CrConfigurableRole, CrPermMap> | null) {
  if (!perms) return null
  const normRole = (m: CrPermMap, ktvOnly = false) => {
    const out: Record<string, boolean> = {}
    for (const row of CR_PERMISSION_ROWS) {
      if (row.adminOnly) continue
      out[row.key] = ktvOnly && !KTV_MOBILE_ALLOWED_PERMS.has(row.key) ? false : Boolean(m?.[row.key])
    }
    return out
  }
  return {
    tech_admin: normRole(perms.tech_admin),
    staff: normRole(perms.staff),
    ktv: normRole(perms.ktv, true),
  }
}

type CrConfigMobileDraft = {
  limits: CrOnDemandLimits
  tele: CrTelegramConfig
}

function normalizeCrConfigMobile(d: CrConfigMobileDraft) {
  return {
    cooldownMinutes: normDirtyNumber(d.limits.cooldownMinutes, 30, { min: 0, max: 1440, integer: true }),
    ktvDailyLimit: normDirtyNumber(d.limits.ktvDailyLimit, 10, { min: 0, max: 500, integer: true }),
    tonerAlertThreshold: normDirtyNumber(d.tele.tonerAlertThreshold, 15, { min: 5, max: 50, integer: true }),
    telegramEnabled: Boolean(d.tele.enabled),
  }
}

export default function AdminMobileConsole({
  user,
  notify,
  onLogout,
}: {
  user: { id: string; full_name: string; role: string }
  notify: (type: 'success' | 'error', msg: string) => void
  onLogout: () => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const [tab, setTab] = useState<'giamsat' | 'pheduyet' | 'hethong'>('giamsat')
  const [sysView, setSysView] = useState<'menu' | 'nhansu' | 'techtools' | 'audit' | 'baotri'>('menu')
  const [techToolTab, setTechToolTab] = useState<'counter' | 'deploy'>('counter')
  const [showSettings, setShowSettings] = useState(false)
  const [showAccount, setShowAccount] = useState(false)

  const [radar, setRadar] = useState<RadarData>(EMPTY_RADAR)
  const [radarLoading, setRadarLoading] = useState(true)
  const [leaveCount, setLeaveCount] = useState(0)

  // Sub-screen: Nhân sự & Quyền KTV
  const [users, setUsers] = useState<AdminUser[]>([])
  const [usersLoading, setUsersLoading] = useState(false)
  const [userQuery, setUserQuery] = useState('')
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null)
  const [resetPwd, setResetPwd] = useState('')
  const [resetSaving, setResetSaving] = useState(false)
  const [permTarget, setPermTarget] = useState<AdminUser | null>(null)
  const [permDraft, setPermDraft] = useState<{
    can_quet_bao_tri: boolean
    can_bbgd_thue: boolean
    can_tra_kho: boolean
    can_counter_reader: boolean
    can_print_deploy: boolean
  }>({ can_quet_bao_tri: true, can_bbgd_thue: false, can_tra_kho: false, can_counter_reader: false, can_print_deploy: false })
  const permDirty = useDirtyState(permDraft)

  // Sub-screen: Quản trị Tech Tools — Counter Reader (3 khối có snapshot dirty-state lưu độc lập)
  const [crLoading, setCrLoading] = useState(false)
  const [crRole, setCrRole] = useState<CrConfigurableRole>('tech_admin')
  const [crPerms, setCrPerms] = useState<Record<'admin' | CrConfigurableRole, CrPermMap> | null>(null)
  const [crTele, setCrTele] = useState<CrTelegramConfig>(DEFAULT_CR_TELEGRAM)
  const [crLimits, setCrLimits] = useState<CrOnDemandLimits>(DEFAULT_CR_ON_DEMAND_LIMITS)
  const [crRelease, setCrRelease] = useState<CrAgentReleaseConfig>(DEFAULT_CR_AGENT_RELEASE)
  const [crAgents, setCrAgents] = useState<Array<{ id: string; status: string; agentStatus: string; agentVersion: string | null }>>([])

  const crPermsDirty = useDirtyState(crPerms, { normalize: normalizeCrPermsForDirty })
  const crConfigDraft = useMemo<CrConfigMobileDraft>(
    () => ({ limits: crLimits, tele: crTele }),
    [crLimits, crTele]
  )
  const crConfigDirty = useDirtyState(crConfigDraft, { normalize: normalizeCrConfigMobile })
  const crReleaseDirty = useDirtyState<CrAgentReleaseScope>(crRelease.scope)

  // Sub-screen: Quản trị Tech Tools — Triển khai In & Scan SMB (ma trận phân quyền)
  const [pdLoading, setPdLoading] = useState(false)
  const [pdRole, setPdRole] = useState<'tech_admin' | 'ktv'>('tech_admin')
  const [pdPerms, setPdPerms] = useState<PdRolePermissionConfig | null>(null)
  const pdPermsDirty = useDirtyState(pdPerms)

  // Sub-screen: Audit Logs
  const [audits, setAudits] = useState<AuditRow[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditQuery, setAuditQuery] = useState('')

  // Sub-screen: Chế độ Bảo trì
  const [maintWorking, setMaintWorking] = useState(false)

  const loadRadar = useCallback(async () => {
    setRadarLoading(true)
    try {
      const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
      const today = vnNow.toISOString().slice(0, 10)
      const yesterday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
      const kq = encodeURIComponent('Chờ nhận,Đã nhận,Đang làm,Chưa hoàn thành')

      const [cfgRes, leaveRes, pastRes, mucRes, tonRes, kanbanRes, khRes, chuaCumRes, crDashRes, pdRes] =
        await Promise.all([
          getJson<{ data?: Record<string, string> }>('/api/admin/cau-hinh', {}),
          getJson<{
            today?: RadarData['leaveToday']
            pending?: RadarData['leavePending']
          }>('/api/admin/nghi-phep?bell=1', {}),
          getJson<{ data?: RadarData['unfinishedPast'] }>(
            `/api/admin/cong-viec?denNgay=${yesterday}&ket_qua=${kq}&compact=1&light=1`,
            {}
          ),
          getJson<{ data?: Array<{ trang_thai?: string }> }>('/api/admin/muc-sap-het', {}),
          getJson<{ items?: RadarData['tonThapItems'] }>('/api/admin/canh-bao-ton', {}),
          getJson<{ col1?: number; col2?: number; col2_chua_minv?: number }>('/api/admin/kanban-hd?count=1', {}),
          getJson<{ data?: Array<Record<string, unknown>> }>('/api/admin/khach-hang', {}),
          getJson<{ data?: unknown[] }>('/api/admin/cong-no/chua-cum', {}),
          getJson<{
            data?: {
              agents?: Array<{ status: string; agentStatus: string }>
              alerts?: Array<{ id: string; type: string; customerName: string; model: string; message: string; resolved: boolean }>
            }
          }>('/api/counter/dashboard', {}),
          getJson<{ data?: PdSessionView[] }>('/api/deploy/sessions', {}),
        ])

      const cfg = cfgRes.data || {}
      const hdbtThang = parseInt(cfg.hdbt_canh_bao_thang || '2', 10) || 2
      const counterBaoTruoc = parseInt(cfg.counter_bao_truoc_ngay || '3', 10) || 3
      const counterChuyenKy = parseInt(cfg.counter_chuyen_ky_ngay || '20', 10) || 20
      const thang = defaultBillingMonthVN(counterChuyenKy)

      const counterRes = await getJson<{
        data?: { rows?: Array<Record<string, unknown>> }
      }>(`/api/admin/thue-cpc/counter?thang_nam=${thang}`, {})

      const customers = khRes.data || []
      const exp = splitAndGroupExpiringContracts(customers as never[], hdbtThang)
      const mayChuaViTri = customers.filter(
        (c) =>
          (c.loai_hd === 'Máy thuê' || c.loai_hd === 'Máy CPC') &&
          !String(c.vi_tri_dat_may || '').trim()
      ).length

      const counterDue = (counterRes.data?.rows || [])
        .map((m) => {
          const daNhap = m.so_bw != null || m.so_mau != null
          const st = counterStatus(
            chotSoDate(
              thang,
              m.chot_so_ngay as number | null | undefined,
              Boolean(m.chot_so_cuoi_thang),
              counterChuyenKy
            ),
            daNhap,
            today,
            counterBaoTruoc
          )
          return {
            ten: String(m.ten_khach_hang || m.ma_may || ''),
            st,
          }
        })
        .filter((x) => x.st.status === 'overdue' || x.st.status === 'due_soon')

      const activeCrAgents = (crDashRes.data?.agents || []).filter(
        (a) => a.status === 'active' && a.agentStatus !== 'not_installed'
      )
      const openCrAlerts = (crDashRes.data?.alerts || []).filter((a) => !a.resolved)
      const leavePending = leaveRes.pending || []
      const leaveToday = leaveRes.today || []

      setLeaveCount(leavePending.length)
      setRadar({
        maintLocked: cfg.bao_tri === '1',
        leavePending,
        leaveToday,
        unfinishedPast: pastRes.data || [],
        mucSapHetCount: (mucRes.data || []).filter((r) => !r.trang_thai || r.trang_thai === 'canh_bao').length,
        tonThapItems: tonRes.items || [],
        kanban: {
          col1: kanbanRes.col1 || 0,
          col2: kanbanRes.col2 || 0,
          col2_chua_minv: kanbanRes.col2_chua_minv ?? (kanbanRes.col2 || 0),
        },
        hdbtExpiringCount: exp.hdbtGroups.length,
        hdbtExpiringSample: exp.hdbtGroups.slice(0, 3).map((g) => g.ten_hien_thi),
        thueExpiringCount: exp.thueItems.length,
        thueExpiringSample: exp.thueItems
          .slice(0, 3)
          .map((m) => String(m.ten_khach_hang || m.ma_may || '')),
        counterDueCount: counterDue.length,
        counterDueSample: counterDue.slice(0, 3).map((x) => x.ten),
        congNoChuaCumCount: (chuaCumRes.data || []).length,
        mayChuaViTriCount: mayChuaViTri,
        crAgentsTotal: activeCrAgents.length,
        crAgentsOnline: activeCrAgents.filter((a) => a.agentStatus === 'online').length,
        crAlertsOpen: openCrAlerts,
        pdSessions: Array.isArray(pdRes.data) ? pdRes.data : [],
      })
    } finally {
      setRadarLoading(false)
    }
  }, [])

  const loadUsers = useCallback(async () => {
    setUsersLoading(true)
    try {
      const j = await getJson<{ data?: AdminUser[] }>('/api/admin/users', {})
      setUsers(j.data || [])
    } finally {
      setUsersLoading(false)
    }
  }, [])

  const loadCounterSettings = useCallback(async () => {
    setCrLoading(true)
    try {
      const [sRes, dRes] = await Promise.all([
        getJson<{
          data?: {
            permissions: Record<'admin' | CrConfigurableRole, CrPermMap>
            telegram: CrTelegramConfig
            onDemandLimits: CrOnDemandLimits
            agentRelease: CrAgentReleaseConfig
          }
        }>('/api/counter/settings', {}),
        getJson<{
          data?: {
            agents?: Array<{ id: string; status: string; agentStatus: string; agentVersion: string | null }>
          }
        }>('/api/counter/dashboard', {}),
      ])
      if (sRes.data) {
        crPermsDirty.syncFromServer(sRes.data.permissions, (next) => setCrPerms(next))
        crConfigDirty.syncFromServer(
          { limits: sRes.data.onDemandLimits, tele: sRes.data.telegram },
          (next) => {
            setCrLimits(next.limits)
            setCrTele(next.tele)
          }
        )
        crReleaseDirty.syncFromServer(sRes.data.agentRelease.scope, () =>
          setCrRelease(sRes.data!.agentRelease)
        )
      }
      setCrAgents(dRes.data?.agents || [])
    } finally {
      setCrLoading(false)
    }
  }, [crPermsDirty.syncFromServer, crConfigDirty.syncFromServer, crReleaseDirty.syncFromServer])

  const loadDeploySettings = useCallback(async () => {
    setPdLoading(true)
    try {
      const res = await getJson<{
        data?: { rolePermissions?: PdRolePermissionConfig }
      }>('/api/deploy/me', {})
      const rp = res.data?.rolePermissions || DEFAULT_PD_ROLE_PERMISSIONS
      pdPermsDirty.syncFromServer(rp, (next) => setPdPerms(next))
    } finally {
      setPdLoading(false)
    }
  }, [pdPermsDirty.syncFromServer])

  const loadAudits = useCallback(async (q = '') => {
    setAuditLoading(true)
    try {
      const qs = new URLSearchParams({ limit: '40' })
      if (q.trim()) qs.set('q', q.trim())
      const j = await getJson<{ data?: AuditRow[] }>(`/api/admin/audit-logs?${qs.toString()}`, {})
      setAudits(j.data || [])
    } finally {
      setAuditLoading(false)
    }
  }, [])

  useEffect(() => {
    loadRadar()
  }, [loadRadar])

  useEffect(() => {
    if (tab !== 'hethong') return
    if (sysView === 'nhansu') loadUsers()
    else if (sysView === 'techtools') {
      void loadCounterSettings()
      void loadDeploySettings()
    } else if (sysView === 'audit') loadAudits(auditQuery)
  }, [tab, sysView]) // eslint-disable-line react-hooks/exhaustive-deps

  useRealtimeRefetch(LEAVE_TOPIC, LEAVE_EVENT, () => loadRadar(), true)
  useRealtimeRefetch(COUNTER_TOPIC, DATA_EVENT, () => loadRadar(), true)
  useRealtimeRefetch(DEPLOY_TOPIC, DATA_EVENT, () => loadRadar(), true)
  useRealtimeRefetch(JOBS_TOPIC, 'changed', () => loadRadar(), tab === 'giamsat')

  const pdStaleCount = radar.pdSessions.filter((s) => isSessionLikelyStale(s)).length

  // Đếm theo SỐ LOẠI CẢNH BÁO đang bật (gọn rõ ràng thay vì cộng dồn từng dòng thành 99+)
  const urgentCount =
    (radar.leavePending.length > 0 ? 1 : 0) +
    (radar.crAlertsOpen.length > 0 ? 1 : 0) +
    (radar.pdSessions.length > 0 ? 1 : 0) +
    (radar.unfinishedPast.length > 0 ? 1 : 0) +
    (radar.mucSapHetCount > 0 || radar.tonThapItems.length > 0 ? 1 : 0) +
    (radar.kanban.col1 > 0 || radar.kanban.col2 > 0 ? 1 : 0)
  const scheduleCount =
    (radar.leaveToday.length > 0 ? 1 : 0) +
    (radar.hdbtExpiringCount > 0 ? 1 : 0) +
    (radar.thueExpiringCount > 0 ? 1 : 0) +
    (radar.counterDueCount > 0 ? 1 : 0)
  const dataCleanCount =
    (radar.congNoChuaCumCount > 0 ? 1 : 0) +
    (radar.mayChuaViTriCount > 0 ? 1 : 0)
  const totalBadge = urgentCount + scheduleCount + dataCleanCount

  // --- Handlers: Nhân sự & Quyền KTV (chỉ lưu khi bấm Lưu trong Bottom Sheet, chống chạm nhầm khi cuộn) ---
  const openPermSheet = (target: AdminUser) => {
    const initial = {
      can_quet_bao_tri: target.can_quet_bao_tri !== false,
      can_bbgd_thue: Boolean(target.can_bbgd_thue),
      can_tra_kho: Boolean(target.can_tra_kho),
      can_counter_reader: Boolean(target.can_counter_reader),
      can_print_deploy: Boolean(target.can_print_deploy),
    }
    setPermTarget(target)
    setPermDraft(initial)
    permDirty.setBaseline(initial)
  }

  const saveKtvPerms = async () => {
    if (!permTarget || !permDirty.canSave) return
    permDirty.setSaving(true)
    try {
      const r = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: permTarget.id,
          ...permDraft,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không cập nhật được quyền')
      setUsers((list) =>
        list.map((u) => (u.id === permTarget.id ? { ...u, ...permDraft } : u))
      )
      permDirty.markSaved({ ...permDraft }, { flash: false })
      notify('success', `Đã lưu phân quyền cho ${permTarget.full_name}.`)
      setPermTarget(null)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi cập nhật quyền')
    } finally {
      permDirty.setSaving(false)
    }
  }

  const toggleUserActive = async (target: AdminUser) => {
    const curActive = target.is_active !== false
    const nextActive = !curActive
    const ok = await confirm(
      nextActive
        ? `Mở khóa tài khoản "${target.full_name}"?`
        : `KHÓA tài khoản "${target.full_name}"?\n\nNgười này sẽ không thể đăng nhập app ngay lập tức.`,
      { confirmLabel: nextActive ? 'Mở khóa' : 'Khóa tài khoản', danger: !nextActive }
    )
    if (!ok) return
    setUsers((list) => list.map((u) => (u.id === target.id ? { ...u, is_active: nextActive } : u)))
    try {
      const r = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: target.id, is_active: nextActive }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không cập nhật được')
      notify('success', `${nextActive ? 'Đã mở khóa' : 'Đã khóa'} tài khoản ${target.full_name}.`)
    } catch (e: unknown) {
      setUsers((list) => list.map((u) => (u.id === target.id ? { ...u, is_active: curActive } : u)))
      notify('error', e instanceof Error ? e.message : 'Lỗi khóa tài khoản')
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!resetTarget || resetPwd.trim().length < 6) {
      notify('error', 'Mật khẩu mới cần tối thiểu 6 ký tự.')
      return
    }
    setResetSaving(true)
    try {
      const r = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: resetTarget.id, password: resetPwd.trim() }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không đổi được mật khẩu')
      notify('success', `Đã cấp mật khẩu mới cho ${resetTarget.full_name}.`)
      setResetTarget(null)
      setResetPwd('')
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Lỗi đổi mật khẩu')
    } finally {
      setResetSaving(false)
    }
  }

  // --- Handlers: Quản trị Tech Tools — In & Scan SMB ---
  const togglePdPermDraft = (permKey: PdPermKey) => {
    if (!pdPerms) return
    setPdPerms({
      ...pdPerms,
      [pdRole]: {
        ...pdPerms[pdRole],
        [permKey]: !pdPerms[pdRole][permKey],
      },
    })
  }

  const savePdPerms = async () => {
    if (!pdPerms || !pdPermsDirty.canSave) return
    pdPermsDirty.setSaving(true)
    try {
      const r = await fetch('/api/deploy/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rolePermissions: pdPerms }),
      })
      const j = (await r.json().catch(() => ({}))) as {
        data?: { rolePermissions?: PdRolePermissionConfig }
        error?: string
      }
      if (!r.ok || !j.data?.rolePermissions) throw new Error(j.error || 'Không lưu được phân quyền In & Scan')
      const saved = j.data.rolePermissions
      setPdPerms(saved)
      pdPermsDirty.markSaved(saved)
      notify('success', 'Đã lưu phân quyền Triển khai In & Scan SMB.')
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu phân quyền In & Scan')
    } finally {
      pdPermsDirty.setSaving(false)
    }
  }

  // --- Handlers: Quản trị Tech Tools — Counter Reader (3 khối có snapshot lưu độc lập, chống chạm nhầm) ---
  const toggleCrPermDraft = (permKey: CrPermKey) => {
    if (!crPerms) return
    const nextRoleMap: CrPermMap = { ...crPerms[crRole], [permKey]: !crPerms[crRole][permKey] }
    setCrPerms({ ...crPerms, [crRole]: nextRoleMap })
  }

  const saveCrPerms = async () => {
    if (!crPerms || !crPermsDirty.canSave) return
    crPermsDirty.setSaving(true)
    try {
      const sanitizedKtv = { ...crPerms.ktv }
      for (const row of CR_PERMISSION_ROWS) {
        if (!KTV_MOBILE_ALLOWED_PERMS.has(row.key)) sanitizedKtv[row.key] = false
      }
      const payload = {
        tech_admin: crPerms.tech_admin,
        staff: crPerms.staff,
        ktv: sanitizedKtv,
      }
      const r = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permissions: payload }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không lưu được phân quyền')
      const savedPerms: Record<'admin' | CrConfigurableRole, CrPermMap> = {
        ...crPerms,
        ktv: sanitizedKtv,
      }
      setCrPerms(savedPerms)
      crPermsDirty.markSaved(savedPerms)
      notify('success', 'Đã lưu phân quyền Counter Reader.')
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu phân quyền')
    } finally {
      crPermsDirty.setSaving(false)
    }
  }

  const saveCrLimitsAndTele = async () => {
    if (!crConfigDirty.canSave) return
    crConfigDirty.setSaving(true)
    try {
      const cleanLimits: CrOnDemandLimits = {
        cooldownMinutes: normDirtyNumber(crLimits.cooldownMinutes, 0, { min: 0, max: 1440, integer: true }),
        ktvDailyLimit: normDirtyNumber(crLimits.ktvDailyLimit, 0, { min: 0, max: 500, integer: true }),
      }
      const cleanTele: CrTelegramConfig = {
        ...crTele,
        enabled: Boolean(crTele.enabled),
        tonerAlertThreshold: normDirtyNumber(crTele.tonerAlertThreshold, 15, { min: 5, max: 50, integer: true }),
      }
      const r = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          onDemandLimits: cleanLimits,
          telegram: cleanTele,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không lưu được cấu hình')
      setCrLimits(cleanLimits)
      setCrTele(cleanTele)
      crConfigDirty.markSaved({ limits: cleanLimits, tele: cleanTele })
      notify('success', 'Đã lưu giới hạn lệnh đọc, ngưỡng mực & Telegram.')
      void loadRadar()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu cấu hình')
    } finally {
      crConfigDirty.setSaving(false)
    }
  }

  const saveCrReleaseScope = async () => {
    if (!crReleaseDirty.canSave) return
    const scope = crRelease.scope
    if (scope !== 'off') {
      if (!isValidSemver(crRelease.version) || !isValidSha256(crRelease.sha256)) {
        notify('error', 'Cần nhập phiên bản + SHA-256 trên PC trước khi bật Auto-Update.')
        return
      }
    }
    if (scope === 'all') {
      const ok = await confirm(
        `Đẩy Auto-Update bản v${normalizeSemver(crRelease.version)} cho TOÀN BỘ trạm Agent?\n\nHãy chắc chắn bản mới đã test ổn trên trạm thử nghiệm 99999.`,
        { confirmLabel: 'Mở toàn bộ trạm', danger: false }
      )
      if (!ok) return
    }
    crReleaseDirty.setSaving(true)
    try {
      const r = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentRelease: {
            scope,
            version: crRelease.version,
            sha256: crRelease.sha256,
            canaryCodes: crRelease.canaryCodes,
            notes: crRelease.notes,
          },
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không đổi được chế độ phát hành')
      crReleaseDirty.markSaved(scope)
      notify(
        'success',
        scope === 'all'
          ? `Đã bật Auto-Update v${crRelease.version} cho toàn bộ trạm.`
          : scope === 'canary'
            ? `Đã bật Auto-Update thử nghiệm (${crRelease.canaryCodes.join(', ')}).`
            : 'Đã tắt đẩy Auto-Update tự động.'
      )
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi cập nhật Auto-Update')
    } finally {
      crReleaseDirty.setSaving(false)
    }
  }

  // --- Handler: Chế độ Bảo trì ---
  const toggleMaintenance = async () => {
    const locking = !radar.maintLocked
    const ok = await confirm(
      locking
        ? 'KHÓA app bảo trì?\n\nOffice · KTV · Kinh doanh sẽ thấy màn sự cố máy chủ và dừng Telegram. Chỉ riêng Admin truy cập bình thường.'
        : 'MỞ KHÓA app?\n\nToàn bộ nhân sự sẽ dùng lại bình thường ngay lập tức.',
      { confirmLabel: locking ? 'Khóa bảo trì' : 'Mở khóa ngay', danger: locking }
    )
    if (!ok) return
    setMaintWorking(true)
    try {
      const r = await fetch('/api/admin/cau-hinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: { bao_tri: locking ? '1' : '0' } }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Không cập nhật được trạng thái bảo trì')
      setRadar((prev) => ({ ...prev, maintLocked: locking }))
      notify('success', locking ? 'Đã BẬT khóa bảo trì hệ thống.' : 'Đã MỞ KHÓA hệ thống.')
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi kết nối')
    } finally {
      setMaintWorking(false)
    }
  }

  const filteredUsers = useMemo(() => {
    const q = normVi(userQuery)
    const sorted = [...users].sort((a, b) => {
      if (a.role === 'ktv' && b.role !== 'ktv') return -1
      if (a.role !== 'ktv' && b.role === 'ktv') return 1
      return (a.full_name || '').localeCompare(b.full_name || '', 'vi')
    })
    return q ? sorted.filter((u) => normVi(`${u.full_name} ${u.username || ''} ${u.role}`).includes(q)) : sorted
  }, [users, userQuery])

  const installedCrAgents = useMemo(
    () => crAgents.filter((a) => a.status === 'active' && a.agentStatus !== 'not_installed'),
    [crAgents]
  )
  const upToDateCrAgents = useMemo(() => {
    const target = normalizeSemver(crRelease.version)
    if (!isValidSemver(target)) return 0
    return installedCrAgents.filter((a) => a.agentVersion && compareSemver(a.agentVersion, target) >= 0).length
  }, [installedCrAgents, crRelease.version])

  const initials =
    (user.full_name || '?')
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || '?'

  const handleGlobalRefresh = () => {
    void loadRadar()
    if (tab === 'hethong') {
      if (sysView === 'nhansu') void loadUsers()
      else if (sysView === 'techtools') {
        void loadCounterSettings()
        void loadDeploySettings()
      } else if (sysView === 'audit') void loadAudits(auditQuery)
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans">
      {confirmNode}

      {/* Executive Slate-900 Header */}
      <header className="bg-slate-900 text-white px-4 py-3 sticky top-0 shadow-md flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4 text-amber-300" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <h1 className="font-semibold text-sm truncate">Trung tâm Điều hành</h1>
              <span className="px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30 text-[10px] font-medium shrink-0">
                ADMIN
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">{user.full_name}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleGlobalRefresh}
            title="Làm mới"
            className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${radarLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowAccount(true)}
            title="Chuyển vai trò / Tài khoản"
            className="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center font-semibold text-xs cursor-pointer"
          >
            {initials}
          </button>
        </div>
      </header>

      {showSettings && (
        <AccountSettings
          notify={(m, ok) => notify(ok ? 'success' : 'error', m)}
          onClose={() => setShowSettings(false)}
        />
      )}
      {showAccount && (
        <AccountSheet
          accent="slate"
          notify={(m, ok) => notify(ok ? 'success' : 'error', m)}
          onSettings={() => {
            setShowAccount(false)
            setShowSettings(true)
          }}
          onLock={() => {
            setShowAccount(false)
            setTab('hethong')
            setSysView('baotri')
          }}
          onLogout={onLogout}
          onClose={() => setShowAccount(false)}
        />
      )}

      <main className="flex-1 px-4 pt-4 pb-24 max-w-md mx-auto w-full space-y-3">
        {/* ══ TAB 1: GIÁM SÁT ══════════════════════════════════════════════════ */}
        {tab === 'giamsat' && (
          <div className="space-y-3">
            {/* 2 thẻ trạng thái nhanh */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setTab('hethong')
                  setSysView('baotri')
                }}
                className="bg-white rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50 transition cursor-pointer"
              >
                <div className="text-[11px] text-slate-400 font-medium">Trạng thái hệ thống</div>
                <div
                  className={`mt-1 flex items-center gap-1.5 text-xs font-semibold ${
                    radar.maintLocked ? 'text-rose-600' : 'text-emerald-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      radar.maintLocked ? 'bg-rose-500' : 'bg-emerald-500'
                    }`}
                  />
                  <span className="truncate">{radar.maintLocked ? 'Đang khóa bảo trì' : 'Đang hoạt động'}</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTab('hethong')
                  setSysView('techtools')
                  setTechToolTab('counter')
                }}
                className="bg-white rounded-xl border border-slate-200 p-3 text-left hover:bg-slate-50 transition cursor-pointer"
              >
                <div className="text-[11px] text-slate-400 font-medium">Counter Reader</div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      radar.crAgentsTotal > 0 && radar.crAgentsOnline === radar.crAgentsTotal
                        ? 'bg-emerald-500'
                        : radar.crAlertsOpen.length > 0
                          ? 'bg-amber-500'
                          : 'bg-slate-300'
                    }`}
                  />
                  <span className="truncate">
                    {radar.crAgentsOnline}/{radar.crAgentsTotal} Online
                    {radar.crAlertsOpen.length > 0 ? ` · ${radar.crAlertsOpen.length} báo` : ''}
                  </span>
                </div>
              </button>
            </div>

            {radarLoading && totalBadge === 0 ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                Đang quét Radar cảnh báo toàn hệ thống…
              </div>
            ) : (
              <>
                {/* Nhóm 1: Cần xử lý ngay */}
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="px-3.5 py-2.5 bg-rose-50/70 border-b border-rose-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-rose-800 inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                      <span>Cần xử lý ngay</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-medium">
                      {urgentCount}
                    </span>
                  </div>

                  {urgentCount === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-slate-400">
                      Không có cảnh báo khẩn cấp nào cần xử lý.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {radar.leavePending.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setTab('pheduyet')}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">Đơn nghỉ phép chờ duyệt</div>
                            <div className="text-slate-500 truncate">
                              {radar.leavePending
                                .slice(0, 3)
                                .map((l) => l.soct_users?.full_name || 'Nhân sự')
                                .join(', ')}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[11px] font-medium shrink-0">
                            {radar.leavePending.length} ›
                          </span>
                        </button>
                      )}

                      {radar.crAlertsOpen.length > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">Cảnh báo Counter / Mực &amp; Vật tư</div>
                            <div className="text-slate-500 truncate">
                              {radar.crAlertsOpen
                                .slice(0, 2)
                                .map((a) => `${a.model}: ${a.message}`)
                                .join(' · ')}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                            {radar.crAlertsOpen.length}
                          </span>
                        </div>
                      )}

                      {radar.pdSessions.length > 0 && (
                        <Link
                          href="/deploy"
                          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">
                              Phiên Triển khai In &amp; Scan đang mở
                            </div>
                            <div className="text-slate-500 truncate">
                              {pdStaleCount > 0 ? `${pdStaleCount} phiên im ắng > 30p · ` : ''}
                              {radar.pdSessions
                                .slice(0, 2)
                                .map((s) => `${s.createdByName} (#${s.shortCode}, ${s.machines.length} PC)`)
                                .join(' · ')}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
                              pdStaleCount > 0
                                ? 'bg-amber-500 text-white'
                                : 'bg-blue-100 text-blue-700'
                            }`}
                          >
                            {radar.pdSessions.length} ›
                          </span>
                        </Link>
                      )}

                      {radar.unfinishedPast.length > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">Phiếu ngày trước chưa hoàn thành</div>
                            <div className="text-slate-500 truncate">
                              {radar.unfinishedPast
                                .slice(0, 2)
                                .map((j) => j.soct_khach_hang?.ten_khach_hang || j.ma_may || '')
                                .join(', ')}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-medium shrink-0">
                            {radar.unfinishedPast.length}
                          </span>
                        </div>
                      )}

                      {(radar.mucSapHetCount > 0 || radar.tonThapItems.length > 0) && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">Kho hàng &amp; Mực máy thuê</div>
                            <div className="text-slate-500 truncate">
                              {radar.tonThapItems.length > 0
                                ? `${radar.tonThapItems.length} mã dưới ngưỡng (${radar.tonThapItems
                                    .slice(0, 2)
                                    .map((t) => t.ma_hang)
                                    .join(', ')})`
                                : ''}
                              {radar.tonThapItems.length > 0 && radar.mucSapHetCount > 0 ? ' · ' : ''}
                              {radar.mucSapHetCount > 0 ? `${radar.mucSapHetCount} máy sắp hết mực` : ''}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                            {radar.mucSapHetCount + radar.tonThapItems.length}
                          </span>
                        </div>
                      )}

                      {(radar.kanban.col1 > 0 || radar.kanban.col2 > 0) && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800">Kanban Hóa đơn chờ xử lý</div>
                            <div className="text-slate-500">
                              Chờ lên HĐ: {radar.kanban.col1} · Đang xử lý KT: {radar.kanban.col2}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                            {radar.kanban.col1 + radar.kanban.col2}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Nhóm 2: Hợp đồng & Lịch */}
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="px-3.5 py-2.5 bg-amber-50/70 border-b border-amber-100 flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-amber-600" />
                      <span>Hợp đồng &amp; Lịch</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                      {scheduleCount}
                    </span>
                  </div>

                  {scheduleCount === 0 ? (
                    <div className="px-3.5 py-3 text-xs text-slate-400">
                      Hôm nay chưa có ai nghỉ phép, chưa có hợp đồng sắp hết hạn hoặc máy đến kỳ chốt số.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {radar.leaveToday.length > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800">Nghỉ hôm nay</div>
                            <div className="text-slate-500 truncate">
                              {radar.leaveToday
                                .map((d) => {
                                  const name = d.soct_users?.full_name || '—'
                                  const b = d.buoi === 'sang' ? ' (Sáng)' : d.buoi === 'chieu' ? ' (Chiều)' : ''
                                  return `${name}${b}`
                                })
                                .join(', ')}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-medium shrink-0">
                            {`${radar.leaveToday.length} người`}
                          </span>
                        </div>
                      )}
                      {radar.hdbtExpiringCount > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800">HĐBT / MF sắp hết hạn</div>
                            <div className="text-slate-500 truncate">{radar.hdbtExpiringSample.join(', ')}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                            {radar.hdbtExpiringCount} nhóm
                          </span>
                        </div>
                      )}
                      {radar.thueExpiringCount > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800">Máy thuê / CPC sắp hết hạn</div>
                            <div className="text-slate-500 truncate">{radar.thueExpiringSample.join(', ')}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                            {radar.thueExpiringCount} máy
                          </span>
                        </div>
                      )}
                      {radar.counterDueCount > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800">Máy thuê đến hạn chốt counter</div>
                            <div className="text-slate-500 truncate">{radar.counterDueSample.join(', ')}</div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-medium shrink-0">
                            {radar.counterDueCount} máy
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Nhóm 3: Chuẩn hóa dữ liệu (Admin-only) */}
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                  <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Chuẩn hóa dữ liệu (Admin)</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        dataCleanCount === 0
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {dataCleanCount === 0 ? 'Sạch' : dataCleanCount}
                    </span>
                  </div>
                  {dataCleanCount === 0 ? (
                    <div className="px-3.5 py-2.5 text-xs text-slate-400">
                      Dữ liệu khách cụm và nơi đặt máy thuê đã chuẩn hóa đầy đủ.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {radar.congNoChuaCumCount > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between">
                          <span className="text-slate-700">Công nợ chưa gán khách cụm</span>
                          <span className="font-semibold text-slate-900">{radar.congNoChuaCumCount}</span>
                        </div>
                      )}
                      {radar.mayChuaViTriCount > 0 && (
                        <div className="px-3.5 py-2.5 flex items-center justify-between">
                          <span className="text-slate-700">Máy thuê chưa có Nơi đặt máy</span>
                          <span className="font-semibold text-slate-900">{radar.mayChuaViTriCount}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ══ TAB 2: PHÊ DUYỆT ═════════════════════════════════════════════════ */}
        {tab === 'pheduyet' && (
          <div className="space-y-3">
            <NghiPhepDuyet
              notify={notify}
              onPending={(n) => {
                setLeaveCount(n)
                void loadRadar()
              }}
              isAdmin={true}
            />
          </div>
        )}

        {/* ══ TAB 3: HỆ THỐNG (Độc quyền Admin) ═══════════════════════════════ */}
        {tab === 'hethong' && sysView === 'menu' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setSysView('nhansu')}
              className="w-full bg-white rounded-xl border border-slate-200 p-3.5 flex items-center gap-3 hover:bg-slate-50 transition text-left cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-slate-900">Nhân sự &amp; Quyền KTV</div>
                <div className="text-xs text-slate-500">Gạt 5 quyền KTV · Khóa tài khoản · Cấp lại mật khẩu</div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-300 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSysView('techtools')}
              className="w-full bg-white rounded-xl border border-slate-200 p-3.5 flex items-center gap-3 hover:bg-slate-50 transition text-left cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Wrench className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">Tech Tools</span>
                  {radar.pdSessions.length > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-medium">
                      {radar.pdSessions.length} phiên
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">Đọc Counter tự động · Triển khai In &amp; Scan · Phân quyền</div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-300 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSysView('audit')}
              className="w-full bg-white rounded-xl border border-slate-200 p-3.5 flex items-center gap-3 hover:bg-slate-50 transition text-left cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-slate-900">Nhật ký hệ thống (Audit Logs)</div>
                <div className="text-xs text-slate-500">40 thao tác mới nhất toàn app (Ai · Làm gì · Lúc nào)</div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-300 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setSysView('baotri')}
              className={`w-full rounded-xl border p-3.5 flex items-center gap-3 hover:bg-slate-50 transition text-left cursor-pointer ${
                radar.maintLocked ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200 bg-white'
              }`}
            >
              <div
                className={`w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0 ${
                  radar.maintLocked ? 'bg-rose-600' : 'bg-slate-700'
                }`}
              >
                {radar.maintLocked ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">Chế độ Bảo trì</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      radar.maintLocked
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {radar.maintLocked ? 'Đang khóa' : 'Đang mở'}
                  </span>
                </div>
                <div className="text-xs text-slate-500">Khóa / mở khẩn cấp toàn hệ thống</div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-300 shrink-0" />
            </button>
          </div>
        )}

        {/* ── Sub 1: Nhân sự & Quyền KTV ───────────────────────────────────── */}
        {tab === 'hethong' && sysView === 'nhansu' && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSysView('menu')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> Hệ thống
            </button>

            <Input
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              placeholder="Tìm theo tên, tài khoản hoặc vai trò…"
              className="h-9 bg-white text-xs"
            />

            {usersLoading ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                Đang tải danh sách nhân sự…
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredUsers.map((u) => {
                  const active = u.is_active !== false
                  const isSelf = u.id === user.id
                  return (
                    <div
                      key={u.id}
                      className={`rounded-xl border p-3 space-y-2.5 ${
                        active ? 'bg-white border-slate-200' : 'bg-rose-50/40 border-rose-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-xs font-semibold truncate ${
                                active ? 'text-slate-900' : 'text-slate-400 line-through'
                              }`}
                            >
                              {u.full_name}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                              {roleLabel(u.role)}
                            </span>
                          </div>
                          {u.username && <div className="text-[11px] text-slate-400">@{u.username}</div>}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {u.role === 'ktv' && (
                            <button
                              type="button"
                              onClick={() => openPermSheet(u)}
                              className="px-2 py-1 rounded-md border border-slate-300 bg-slate-900 hover:bg-slate-800 text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" /> Quyền
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u)
                              setResetPwd('')
                            }}
                            className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" /> Đổi MK
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => toggleUserActive(u)}
                              className={`px-2 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
                                active
                                  ? 'border-rose-200 text-rose-600 bg-white hover:bg-rose-50'
                                  : 'border-emerald-200 text-emerald-700 bg-emerald-50'
                              }`}
                            >
                              {active ? 'Khóa' : 'Mở khóa'}
                            </button>
                          )}
                        </div>
                      </div>

                      {u.role === 'ktv' && (
                        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 select-none">
                          {(
                            [
                              ['can_quet_bao_tri', 'Quét BT', u.can_quet_bao_tri !== false],
                              ['can_bbgd_thue', 'BBGĐ thuê', Boolean(u.can_bbgd_thue)],
                              ['can_tra_kho', 'Tra kho', Boolean(u.can_tra_kho)],
                              ['can_counter_reader', 'Counter', Boolean(u.can_counter_reader)],
                              ['can_print_deploy', 'In & Scan', Boolean(u.can_print_deploy)],
                            ] as const
                          ).map(([field, label, on]) => (
                            <span
                              key={field}
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                                on
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-50 text-slate-400 border-slate-200'
                              }`}
                            >
                              {on ? '✓ ' : ''}
                              {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Sub 2: Quản trị Tech Tools (Đọc Counter + Triển khai In & Scan) ─ */}
        {tab === 'hethong' && sysView === 'techtools' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setSysView('menu')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" /> Hệ thống
              </button>
              <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1">
                <Wrench className="w-3.5 h-3.5 text-indigo-600" /> Tech Tools
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-200/80">
              <button
                type="button"
                onClick={() => setTechToolTab('counter')}
                className={`py-2 px-2 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  techToolTab === 'counter'
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-600 font-medium'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-indigo-600" />
                <span>Đọc Counter</span>
              </button>
              <button
                type="button"
                onClick={() => setTechToolTab('deploy')}
                className={`py-2 px-2 rounded-lg text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  techToolTab === 'deploy'
                    ? 'bg-white text-slate-900 font-semibold shadow-xs'
                    : 'text-slate-600 font-medium'
                }`}
              >
                <Printer className="w-3.5 h-3.5 text-blue-600" />
                <span>In &amp; Scan SMB</span>
                {radar.pdSessions.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none">
                    {radar.pdSessions.length}
                  </span>
                )}
              </button>
            </div>

            {techToolTab === 'counter' && (crLoading || !crPerms ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                Đang tải cấu hình Counter Reader…
              </div>
            ) : (
              <>
                {/* 1. Phân quyền Counter theo vai trò */}
                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">1. Phân quyền Counter theo vai trò</div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100">
                    {(
                      [
                        ['tech_admin', 'Tech Admin'],
                        ['staff', 'Staff'],
                        ['ktv', 'KTV'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setCrRole(k)}
                        className={`py-1.5 rounded-md text-xs transition cursor-pointer ${
                          crRole === k
                            ? 'bg-white text-slate-900 font-semibold shadow-xs'
                            : 'text-slate-500 font-medium'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="divide-y divide-slate-100">
                    {CR_PERMISSION_ROWS.filter(
                      (row) => !row.adminOnly && (crRole !== 'ktv' || KTV_MOBILE_ALLOWED_PERMS.has(row.key))
                    ).map((row) => {
                      const on = Boolean(crPerms[crRole][row.key])
                      return (
                        <div key={row.key} className="py-2 flex items-center justify-between gap-3">
                          <span className="text-xs text-slate-700 leading-snug">{row.label}</span>
                          <button
                            type="button"
                            onClick={() => toggleCrPermDraft(row.key)}
                            aria-label={row.label}
                            className={`relative inline-flex h-5 w-9 items-center rounded-full transition cursor-pointer shrink-0 ${
                              on ? 'bg-slate-900' : 'bg-slate-300'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                                on ? 'translate-x-4' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                        </div>
                      )
                    })}
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                    {crPermsDirty.isDirty && crPermsDirty.baseline && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={crPermsDirty.saving}
                        onClick={() => setCrPerms(crPermsDirty.baseline)}
                      >
                        Hủy
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={!crPermsDirty.canSave}
                      onClick={saveCrPerms}
                      className={`gap-1.5 text-white ${
                        crPermsDirty.saveState === 'saved'
                          ? 'bg-emerald-600 hover:bg-emerald-600 disabled:opacity-95'
                          : 'bg-slate-900 hover:bg-slate-800'
                      }`}
                    >
                      {crPermsDirty.saveState === 'saving' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : crPermsDirty.saveState === 'saved' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {crPermsDirty.saveState === 'saving'
                          ? 'Đang lưu…'
                          : crPermsDirty.saveState === 'saved'
                            ? 'Đã lưu'
                            : 'Lưu phân quyền'}
                      </span>
                    </Button>
                  </div>
                </div>

                {/* 2. Giới hạn lệnh đọc & Ngưỡng mực & Telegram */}
                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">2. Giới hạn đọc &amp; Ngưỡng mực</span>
                    <button
                      type="button"
                      onClick={() => setCrTele((t) => ({ ...t, enabled: !t.enabled }))}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer ${
                        crTele.enabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}
                    >
                      Telegram: {crTele.enabled ? 'BẬT' : 'TẮT'}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500 block">Chờ (phút)</span>
                      <input
                        type="number"
                        min={0}
                        max={1440}
                        value={crLimits.cooldownMinutes}
                        onChange={(e) =>
                          setCrLimits((l) => ({ ...l, cooldownMinutes: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full h-9 px-2 rounded-md border border-slate-300 text-xs outline-none focus:border-slate-900"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500 block">Lượt/ngày</span>
                      <input
                        type="number"
                        min={0}
                        max={500}
                        value={crLimits.ktvDailyLimit}
                        onChange={(e) =>
                          setCrLimits((l) => ({ ...l, ktvDailyLimit: Math.max(0, Number(e.target.value) || 0) }))
                        }
                        className="w-full h-9 px-2 rounded-md border border-slate-300 text-xs outline-none focus:border-slate-900"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-500 block">Mực (%)</span>
                      <input
                        type="number"
                        min={5}
                        max={50}
                        value={crTele.tonerAlertThreshold}
                        onChange={(e) =>
                          setCrTele((t) => ({
                            ...t,
                            tonerAlertThreshold: Math.max(5, Math.min(50, Number(e.target.value) || 15)),
                          }))
                        }
                        className="w-full h-9 px-2 rounded-md border border-slate-300 text-xs outline-none focus:border-slate-900"
                      />
                    </label>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    disabled={!crConfigDirty.canSave}
                    onClick={saveCrLimitsAndTele}
                    className={`w-full h-9 text-white gap-1.5 ${
                      crConfigDirty.saveState === 'saved'
                        ? 'bg-emerald-600 hover:bg-emerald-600 disabled:opacity-95'
                        : 'bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    {crConfigDirty.saveState === 'saving' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : crConfigDirty.saveState === 'saved' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {crConfigDirty.saveState === 'saving'
                        ? 'Đang lưu…'
                        : crConfigDirty.saveState === 'saved'
                          ? 'Đã lưu'
                          : 'Lưu cấu hình'}
                    </span>
                  </Button>
                </div>

                {/* 3. Auto-Update Agent từ xa */}
                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      3. Auto-Update (v{normalizeSemver(crRelease.version) || '—'})
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium">
                      {upToDateCrAgents}/{installedCrAgents.length} trạm đạt bản
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100">
                    {(
                      [
                        ['off', 'Tắt'],
                        ['canary', `Canary (${crRelease.canaryCodes[0] || '99999'})`],
                        ['all', 'Toàn bộ'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        disabled={crReleaseDirty.saving}
                        onClick={() => setCrRelease((r) => ({ ...r, scope: k }))}
                        className={`py-1.5 px-1 rounded-md text-[11px] truncate transition cursor-pointer ${
                          crRelease.scope === k
                            ? 'bg-slate-900 text-white font-semibold'
                            : 'text-slate-600 font-medium'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    {crReleaseDirty.isDirty && crReleaseDirty.baseline && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={crReleaseDirty.saving}
                        onClick={() => setCrRelease((r) => ({ ...r, scope: crReleaseDirty.baseline! }))}
                      >
                        Hủy
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={!crReleaseDirty.canSave}
                      onClick={saveCrReleaseScope}
                      className={`gap-1.5 text-white ${
                        crReleaseDirty.saveState === 'saved'
                          ? 'bg-emerald-600 hover:bg-emerald-600 disabled:opacity-95'
                          : crRelease.scope === 'all' && crReleaseDirty.isDirty
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-slate-900 hover:bg-slate-800'
                      }`}
                    >
                      {crReleaseDirty.saveState === 'saving' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : crReleaseDirty.saveState === 'saved' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {crReleaseDirty.saveState === 'saving'
                          ? 'Đang lưu…'
                          : crReleaseDirty.saveState === 'saved'
                            ? 'Đã lưu'
                            : crRelease.scope === 'off'
                              ? 'Lưu tắt Auto-Update'
                              : crRelease.scope === 'all'
                                ? 'Đẩy toàn bộ trạm'
                                : 'Đẩy thử nghiệm'}
                      </span>
                    </Button>
                  </div>
                  <Link
                    href="/counter/m"
                    className="w-full py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <span>Mở Counter Mobile (/counter/m)</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </>
            ))}

            {techToolTab === 'deploy' && (
              <>
                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">Triển khai In &amp; Scan SMB</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {radar.pdSessions.length > 0
                          ? `Đang có ${radar.pdSessions.length} phiên hoạt động`
                          : 'Hiện không có phiên nào đang mở'}
                      </div>
                    </div>
                    {radar.pdSessions.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium shrink-0">
                        {radar.pdSessions.length} phiên
                      </span>
                    )}
                  </div>
                  <Link
                    href="/deploy"
                    className="w-full py-2 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-blue-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <span>Mở Triển khai In &amp; Scan (/deploy)</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>

                {pdLoading || !pdPerms ? (
                  <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                    Đang tải phân quyền In &amp; Scan SMB…
                  </div>
                ) : (
                  <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">Phân quyền In &amp; Scan theo vai trò</div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        KTV cần bật thêm công tắc <em>In &amp; Scan</em> trong Nhân sự &amp; Quyền KTV. Vai trò Staff luôn ẩn.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100">
                      {(
                        [
                          ['tech_admin', 'Tech Admin'],
                          ['ktv', 'KTV (đã bật)'],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setPdRole(k)}
                          className={`py-1.5 rounded-md text-xs transition cursor-pointer ${
                            pdRole === k
                              ? 'bg-white text-slate-900 font-semibold shadow-xs'
                              : 'text-slate-500 font-medium'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <div className="divide-y divide-slate-100">
                      {PD_PERM_META.filter(
                        (row) => !row.adminOnly && (pdRole !== 'ktv' || KTV_OWN_ALLOWED_PD_PERMS.includes(row.key))
                      ).map((row) => {
                        const on = Boolean(pdPerms[pdRole][row.key])
                        return (
                          <div key={row.key} className="py-2 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-xs text-slate-700 leading-snug">{row.label}</div>
                              <div className="text-[10.5px] text-slate-400 leading-snug">{row.desc}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => togglePdPermDraft(row.key)}
                              aria-label={row.label}
                              className={`relative inline-flex h-5 w-9 items-center rounded-full transition cursor-pointer shrink-0 ${
                                on ? 'bg-slate-900' : 'bg-slate-300'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                                  on ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                      {pdPermsDirty.isDirty && pdPermsDirty.baseline && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={pdPermsDirty.saving}
                          onClick={() => setPdPerms(pdPermsDirty.baseline)}
                        >
                          Hủy
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        disabled={!pdPermsDirty.canSave}
                        onClick={savePdPerms}
                        className={`gap-1.5 text-white ${
                          pdPermsDirty.saveState === 'saved'
                            ? 'bg-emerald-600 hover:bg-emerald-600 disabled:opacity-95'
                            : 'bg-slate-900 hover:bg-slate-800'
                        }`}
                      >
                        {pdPermsDirty.saveState === 'saving' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : pdPermsDirty.saveState === 'saved' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {pdPermsDirty.saveState === 'saving'
                            ? 'Đang lưu…'
                            : pdPermsDirty.saveState === 'saved'
                              ? 'Đã lưu'
                              : 'Lưu phân quyền'}
                        </span>
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── Sub 3: Nhật ký hệ thống (Audit Logs) ─────────────────────────── */}
        {tab === 'hethong' && sysView === 'audit' && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSysView('menu')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> Hệ thống
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                loadAudits(auditQuery)
              }}
              data-allow-enter
              className="flex gap-2"
            >
              <Input
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Tìm người thao tác hoặc nội dung…"
                className="h-9 bg-white text-xs flex-1"
              />
              <Button type="submit" size="sm" className="h-9 bg-slate-900 hover:bg-slate-800 text-white">
                Tìm
              </Button>
            </form>

            {auditLoading ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                Đang tải nhật ký hệ thống…
              </div>
            ) : audits.length === 0 ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
                Không có bản ghi nhật ký phù hợp.
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                {audits.map((a) => (
                  <div key={a.id} className="p-3 space-y-0.5">
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">{a.action}</span>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {fmtAuditTimeVN(a.created_at)}
                      </span>
                    </div>
                    {a.detail && <div className="text-xs text-slate-600 break-words">{a.detail}</div>}
                    <div className="text-[11px] text-slate-400">
                      {a.user_name || 'Hệ thống'}
                      {a.user_role ? ` · ${roleLabel(a.user_role)}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── Sub 4: Chế độ Bảo trì ────────────────────────────────────────── */}
        {tab === 'hethong' && sysView === 'baotri' && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSysView('menu')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> Hệ thống
            </button>

            <div className="bg-white rounded-xl border border-slate-200 p-5 text-center space-y-4">
              <div
                className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${
                  radar.maintLocked ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600'
                }`}
              >
                {radar.maintLocked ? <Lock className="w-7 h-7" /> : <Unlock className="w-7 h-7" />}
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {radar.maintLocked ? 'HỆ THỐNG ĐANG KHÓA BẢO TRÌ' : 'HỆ THỐNG ĐANG HOẠT ĐỘNG'}
                </div>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Khi bật khóa bảo trì, toàn bộ tài khoản khác sẽ thấy màn hình sự cố máy chủ và dừng Telegram; chỉ riêng Admin truy cập bình thường.
                </p>
              </div>
              <Button
                type="button"
                disabled={maintWorking}
                onClick={toggleMaintenance}
                className={`w-full h-11 text-white font-semibold ${
                  radar.maintLocked ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {maintWorking
                  ? 'Đang xử lý…'
                  : radar.maintLocked
                    ? 'Mở khóa hệ thống ngay'
                    : 'Bật Khóa bảo trì khẩn cấp'}
              </Button>
            </div>
          </div>
        )}
      </main>

      {/* Tấm trượt chỉnh quyền KTV (chống bấm nhầm khi cuộn danh sách) */}
      {permTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end justify-center"
          onClick={() => !permDirty.saving && setPermTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-t-2xl p-4 pb-6 space-y-3 shadow-2xl"
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-200 mx-auto" />
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Phân quyền KTV</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {permTarget.full_name}
                  {permTarget.username ? ` (@${permTarget.username})` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={permDirty.saving}
                onClick={() => setPermTarget(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 border-y border-slate-100">
              {(
                [
                  ['can_quet_bao_tri', 'Quét sổ bảo trì', 'Quét QR trên sổ tại điểm khách hàng'],
                  ['can_bbgd_thue', 'Lập BBGĐ máy thuê', 'Tạo biên bản giám định máy thuê/CPC về kho'],
                  ['can_tra_kho', 'Tra cứu hàng hóa', 'Tra mã hàng, mã tương đương & tồn kho'],
                  ['can_counter_reader', 'Cài Agent & Đọc Counter', 'Tạo mã OTP cài Agent & kiểm tra máy LAN (/counter/m)'],
                  ['can_print_deploy', 'Triển khai In & Scan SMB', 'Sinh mã 4 số, cài in UPD & Scan SMB, xuất CSV (/deploy)'],
                ] as const
              ).map(([field, title, desc]) => {
                const on = permDraft[field]
                return (
                  <div key={field} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">{title}</div>
                      <div className="text-[11px] text-slate-400">{desc}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPermDraft((d) => ({ ...d, [field]: !d[field] }))}
                      aria-label={title}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition cursor-pointer shrink-0 ${
                        on ? 'bg-emerald-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                          on ? 'translate-x-5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                )
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={permDirty.saving}
                onClick={() => setPermTarget(null)}
                className="h-10"
              >
                Hủy
              </Button>
              <Button
                type="button"
                disabled={!permDirty.canSave}
                onClick={saveKtvPerms}
                className="h-10 bg-slate-900 hover:bg-slate-800 text-white gap-1.5"
              >
                {permDirty.saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{permDirty.saving ? 'Đang lưu…' : 'Lưu thay đổi'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal đặt lại mật khẩu nhanh */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setResetTarget(null)}
        >
          <form
            onSubmit={handleResetPassword}
            data-allow-enter
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Đặt lại mật khẩu</h3>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Cấp mật khẩu mới cho <strong className="text-slate-800">{resetTarget.full_name}</strong>:
            </p>
            <Input
              type="password"
              value={resetPwd}
              onChange={(e) => setResetPwd(e.target.value)}
              placeholder="Nhập mật khẩu mới (≥ 6 ký tự)"
              className="h-10 text-sm"
              autoFocus
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setResetTarget(null)}>
                Hủy
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={resetSaving || resetPwd.trim().length < 6}
                className="bg-slate-900 hover:bg-slate-800 text-white"
              >
                {resetSaving ? 'Đang lưu…' : 'Cập nhật mật khẩu'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* 3-Tab Executive Bottom Navigation */}
      <nav className="bg-white border-t border-slate-200 grid grid-cols-3 sticky bottom-0 z-30 pb-[env(safe-area-inset-bottom)]">
        {(
          [
            ['giamsat', 'Giám sát', Radio, totalBadge],
            ['pheduyet', 'Phê duyệt', CheckCircle2, leaveCount],
            ['hethong', 'Hệ thống', Settings, 0],
          ] as const
        ).map(([k, label, Icon, badge]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setTab(k)
              if (k === 'hethong') setSysView('menu')
            }}
            className={`relative py-2.5 flex flex-col items-center gap-0.5 text-[11px] cursor-pointer ${
              tab === k ? 'text-slate-900 font-semibold' : 'text-slate-400 font-medium'
            }`}
          >
            <Icon className="w-5 h-5" />
            {badge > 0 && (
              <span className="absolute top-1 right-1/2 translate-x-4 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold flex items-center justify-center">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
            <span className="text-center leading-tight">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
