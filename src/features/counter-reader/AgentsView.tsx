'use client'

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  KeyRound,
  Send,
  Clock,
  Wifi,
  CalendarClock,
  Trash2,
  X,
  Copy,
  MapPin,
  Plus,
  Cpu,
  ArrowUpDown,
  RefreshCw,
  EyeOff,
  RotateCcw,
  Loader2,
  Link2,
  ExternalLink,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, SearchInput, StatCard, StatRow, normVi, useDirtyState, useToast } from '@/ui'
import { normDirtyCodeList, normDirtyText } from '@/lib/dirty-state'
import {
  CR_SKIP_REASONS,
  formatScheduleSummary,
  normalizeSnmpCommunity,
  scheduleFromChotSo,
  type CrSchedule,
} from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'
import { ScheduleEditor } from './ScheduleEditor'
import {
  fmtCrDate,
  fmtCrDateTime,
  fmtNextHeartbeatHHmm,
  formatPendingReadLabel,
  hasPendingOnDemand,
  type CrAgentRow,
  type CrSctMachine,
} from './types'

type SubTab = 'active' | 'unconfigured' | 'excluded'
type ActiveSort = 'code' | 'name' | 'status' | 'printers' | 'lastBeat'
type UnconfSort = 'code' | 'name' | 'loai' | 'chotSo'

const INSTALL_URL = (process.env.NEXT_PUBLIC_COUNTER_INSTALL_URL || 'https://setup.hasttech.app').replace(/\/+$/, '')
const INSTALL_DISPLAY = INSTALL_URL.replace(/^https?:\/\//, '')
const PORTAL_URL = (process.env.NEXT_PUBLIC_COUNTER_PORTAL_URL || 'https://counter.hasttech.app').replace(/\/+$/, '')

function fmtChotSo(m: CrSctMachine): string {
  if (m.chotSoCuoiThang) return 'Cuối tháng'
  if (m.chotSoNgay) return `Ngày ${m.chotSoNgay}`
  return '—'
}

type AgentSchedDraft = {
  name: string
  notes: string
  schedule: CrSchedule
}

function normalizeAgentSchedDraft(d: AgentSchedDraft) {
  const targets = normDirtyCodeList(d.schedule.targets || [], { sort: true })
  const recurring = [...(d.schedule.recurring || [])]
    .map((r) => ({ day: r.day, time: normDirtyText(r.time) }))
    .sort((a, b) => `${a.day}-${a.time}`.localeCompare(`${b.day}-${b.time}`))
  const specificDates = [...(d.schedule.specificDates || [])]
    .map((s) => ({ date: normDirtyText(s.date), time: normDirtyText(s.time) }))
    .sort((a, b) => `${a.date}-${a.time}`.localeCompare(`${b.date}-${b.time}`))
  return {
    name: normDirtyText(d.name),
    notes: normDirtyText(d.notes),
    schedule: {
      recurring,
      specificDates,
      catchUpMissed: Boolean(d.schedule.catchUpMissed),
      shiftWeekendToFriday: Boolean(d.schedule.shiftWeekendToFriday),
      targets,
      community: normalizeSnmpCommunity(d.schedule.community),
      onlyCustomTargets: Boolean(d.schedule.onlyCustomTargets && targets.length > 0),
    },
  }
}

export function AgentsView() {
  const { me, refreshMe, dashboard, dashLoading, dashAllMachines, loadDashboard, patchDashboard } = useCrSession()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [tab, setTab] = useState<SubTab>('active')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [hideOnline, setHideOnline] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const [activeSort, setActiveSort] = useState<ActiveSort>('code')
  const [activeAsc, setActiveAsc] = useState(true)
  const [unconfSort, setUnconfSort] = useState<UnconfSort>('code')
  const [unconfAsc, setUnconfAsc] = useState(true)

  // Modal: Bật Trạm Agent cho Điểm máy Sổ công tác
  const [enableTarget, setEnableTarget] = useState<CrSctMachine | null>(null)
  const [enableLabel, setEnableLabel] = useState('')
  const [enableNotes, setEnableNotes] = useState('')
  const [enableSchedule, setEnableSchedule] = useState<CrSchedule>(() => scheduleFromChotSo())
  const [saving, setSaving] = useState(false)

  // Modal: Loại trừ điểm máy không dùng Agent
  const [excludeTarget, setExcludeTarget] = useState<CrSctMachine | null>(null)
  const [excludeReason, setExcludeReason] = useState<string>(CR_SKIP_REASONS[0])

  // Modal: Sửa lịch / thông tin Trạm Agent
  const [schedTarget, setSchedTarget] = useState<CrAgentRow | null>(null)
  const [schedName, setSchedName] = useState('')
  const [schedNotes, setSchedNotes] = useState('')
  const [schedDraft, setSchedDraft] = useState<CrSchedule>(() => scheduleFromChotSo())

  const schedFormDraft = useMemo<AgentSchedDraft>(
    () => ({ name: schedName, notes: schedNotes, schedule: schedDraft }),
    [schedName, schedNotes, schedDraft]
  )
  const schedDirty = useDirtyState(schedFormDraft, { normalize: normalizeAgentSchedDraft })

  // Modal: Link tra cứu Counter cho Khách hàng (counter.hasttech.app/v/<token>)
  const [portalTarget, setPortalTarget] = useState<CrAgentRow | null>(null)
  const [portalBusy, setPortalBusy] = useState(false)

  const handlePortalAction = async (
    agent: CrAgentRow,
    payload: { action: 'enable' | 'disable' | 'rotate' | 'update'; showToner?: boolean; showLogs?: boolean },
  ) => {
    if (payload.action === 'rotate') {
      const ok = await confirm(
        `Đổi mã đường dẫn tra cứu mới cho "${agent.customerCode} — ${agent.name}"?\n\nĐường dẫn cũ sẽ lập tức trả 404 và không còn truy cập được nữa.`,
        { confirmLabel: 'Đổi mã link mới', danger: true },
      )
      if (!ok) return
    }
    setPortalBusy(true)
    try {
      const res = await fetch(`/api/counter/agents/${agent.id}/portal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Lỗi cập nhật link tra cứu khách hàng')
      const d = json.data as {
        portalEnabled: boolean
        portalToken: string | null
        portalShowToner: boolean
        portalShowLogs: boolean
      }
      patchDashboard((prev) => ({
        ...prev,
        agents: prev.agents.map((x) =>
          x.id === agent.id
            ? {
                ...x,
                portalEnabled: d.portalEnabled,
                portalToken: d.portalToken,
                portalShowToner: d.portalShowToner,
                portalShowLogs: d.portalShowLogs,
              }
            : x,
        ),
      }))
      setPortalTarget((prev) =>
        prev && prev.id === agent.id
          ? {
              ...prev,
              portalEnabled: d.portalEnabled,
              portalToken: d.portalToken,
              portalShowToner: d.portalShowToner,
              portalShowLogs: d.portalShowLogs,
            }
          : prev,
      )
      if (payload.action === 'enable') notify('success', 'Đã bật đường dẫn tra cứu cho khách hàng.')
      else if (payload.action === 'disable') notify('success', 'Đã tắt đường dẫn tra cứu (link cũ ngừng hoạt động).')
      else if (payload.action === 'rotate') notify('success', 'Đã đổi mã link mới — link cũ đã bị vô hiệu hóa.')
      else notify('success', 'Đã cập nhật tùy chọn hiển thị cho khách hàng.')
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi cập nhật link tra cứu')
    } finally {
      setPortalBusy(false)
    }
  }

  // Modal: OTP 6 số (10 phút)
  const [otpModal, setOtpModal] = useState<{
    code: string
    name: string
    customerCode: string
    alreadyInstalled?: boolean
  } | null>(null)

  useEffect(() => {
    loadDashboard({ silent: Boolean(dashboard) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const perms = me?.permissions
  const loading = dashLoading && !dashboard
  const allAgents = dashboard?.agents || []
  const sctMachines = dashboard?.sctMachines || []

  const activeAgents = useMemo(() => allAgents.filter((a) => a.status === 'active'), [allAgents])

  // Điểm máy Sổ công tác chưa cài Agent (đã loại bỏ các điểm bị đánh dấu Không dùng Agent)
  const unconfiguredMachines = useMemo(
    () => sctMachines.filter((m) => !m.hasAgent && !m.hasPrinter && !m.excluded),
    [sctMachines]
  )

  const excludedMachines = useMemo(() => sctMachines.filter((m) => m.excluded), [sctMachines])

  const q = normVi(deferredSearch)

  const filteredActive = useMemo(() => {
    const list = q
      ? activeAgents.filter((a) =>
          normVi(`${a.customerCode} ${a.machineCode} ${a.name} ${a.address} ${a.scheduleLabel} ${a.lastHost || ''}`).includes(q)
        )
      : activeAgents
    const arr = [...list]
    const mul = activeAsc ? 1 : -1
    arr.sort((a, b) => {
      switch (activeSort) {
        case 'code':
          return mul * a.customerCode.localeCompare(b.customerCode)
        case 'name':
          return mul * a.name.localeCompare(b.name, 'vi')
        case 'status':
          return mul * a.agentStatus.localeCompare(b.agentStatus)
        case 'printers':
          return mul * (a.printerCount - b.printerCount)
        case 'lastBeat':
          return mul * String(a.lastHeartbeatAt || '').localeCompare(String(b.lastHeartbeatAt || ''))
      }
    })
    return arr
  }, [activeAgents, q, activeSort, activeAsc])

  const filteredUnconfigured = useMemo(() => {
    const base = hideOnline ? unconfiguredMachines.filter((m) => !m.counterOnline) : unconfiguredMachines
    const list = q
      ? base.filter((m) =>
          normVi(`${m.machineCode} ${m.customerName} ${m.viTriDatMay} ${m.diaChi} ${m.model} ${m.serial} ${m.loaiHd}`).includes(q)
        )
      : base
    const arr = [...list]
    const mul = unconfAsc ? 1 : -1
    arr.sort((a, b) => {
      switch (unconfSort) {
        case 'code':
          return mul * a.machineCode.localeCompare(b.machineCode)
        case 'name':
          return mul * a.customerName.localeCompare(b.customerName, 'vi')
        case 'loai':
          return mul * a.loaiHd.localeCompare(b.loaiHd, 'vi')
        case 'chotSo': {
          const av = a.chotSoCuoiThang ? 32 : a.chotSoNgay || 99
          const bv = b.chotSoCuoiThang ? 32 : b.chotSoNgay || 99
          return mul * (av - bv)
        }
      }
    })
    return arr
  }, [unconfiguredMachines, hideOnline, q, unconfSort, unconfAsc])

  const filteredExcluded = useMemo(() => {
    if (!q) return excludedMachines
    return excludedMachines.filter((m) =>
      normVi(`${m.machineCode} ${m.customerName} ${m.viTriDatMay} ${m.model} ${m.excludeReason}`).includes(q)
    )
  }, [excludedMachines, q])

  const toggleActiveSort = (col: ActiveSort) => {
    if (activeSort === col) setActiveAsc((v) => !v)
    else {
      setActiveSort(col)
      setActiveAsc(true)
    }
  }

  const toggleUnconfSort = (col: UnconfSort) => {
    if (unconfSort === col) setUnconfAsc((v) => !v)
    else {
      setUnconfSort(col)
      setUnconfAsc(true)
    }
  }

  const openEnableModal = (m: CrSctMachine) => {
    setEnableTarget(m)
    setEnableLabel('')
    setEnableNotes('')
    setEnableSchedule(scheduleFromChotSo(m.chotSoNgay, m.chotSoCuoiThang))
  }

  const handleEnableSubmit = async (generateOtp: boolean) => {
    if (!enableTarget || saving) return
    setSaving(true)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          khachHangId: enableTarget.id,
          label: enableLabel.trim(),
          notes: enableNotes.trim(),
          schedule: enableSchedule,
          generateOtp,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không bật được Trạm Agent')

      const targetName = enableLabel.trim()
        ? `${enableTarget.customerName} (${enableLabel.trim()})`
        : enableTarget.customerName
      const targetCode = enableTarget.machineCode || '—'
      setEnableTarget(null)
      notify('success', `Đã bật Trạm Agent cho điểm máy ${targetCode}.`)

      if (generateOtp && json.otp?.code) {
        setOtpModal({
          code: json.otp.code,
          name: targetName,
          customerCode: targetCode,
          alreadyInstalled: false,
        })
      }
      await loadDashboard({ silent: true })
      await refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi bật Trạm Agent')
    } finally {
      setSaving(false)
    }
  }

  const openScheduleModal = (a: CrAgentRow) => {
    const initialSchedule: CrSchedule = {
      ...a.schedule,
      recurring: (a.schedule.recurring || []).map((r) => ({ ...r })),
      specificDates: (a.schedule.specificDates || []).map((s) => ({ ...s })),
      targets: a.schedule.targets ? [...a.schedule.targets] : undefined,
    }
    setSchedTarget(a)
    setSchedName(a.name)
    setSchedNotes(a.notes)
    setSchedDraft(initialSchedule)
    schedDirty.setBaseline({ name: a.name, notes: a.notes, schedule: initialSchedule })
  }

  const handleSaveSchedule = async () => {
    if (!schedTarget || !schedDirty.canSave) return
    const target = schedTarget
    const nextName = schedName.trim() || target.name
    const nextNotes = schedNotes.trim()
    const nextSched = schedDraft
    schedDirty.setSaving(true)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: target.id,
          name: nextName,
          notes: nextNotes,
          schedule: nextSched,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không cập nhật được lịch đọc')
      patchDashboard((prev) => ({
        ...prev,
        agents: prev.agents.map((a) =>
          a.id === target.id
            ? {
                ...a,
                name: nextName,
                notes: nextNotes,
                schedule: nextSched,
                scheduleLabel: formatScheduleSummary(nextSched),
              }
            : a
        ),
      }))
      schedDirty.markSaved({ name: nextName, notes: nextNotes, schedule: nextSched }, { flash: false })
      setSchedTarget(null)
      notify('success', `Đã lưu lịch đọc cho ${target.customerCode}.`)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu lịch đọc')
    } finally {
      schedDirty.setSaving(false)
    }
  }

  const handleOnDemand = async (a: CrAgentRow) => {
    const k = `ondemand:${a.id}`
    if (busyKey === k || hasPendingOnDemand(a)) return
    setBusyKey(k)
    const snapshot = dashboard
    const nowIso = new Date().toISOString()
    patchDashboard((prev) => ({
      ...prev,
      agents: prev.agents.map((x) => (x.id === a.id ? { ...x, onDemandRequestedAt: nowIso } : x)),
    }))
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'on_demand', agentId: a.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi gửi lệnh đọc')
      if (a.agentStatus === 'offline') {
        notify('success', `Đã xếp lệnh đọc cho ${a.customerCode} — Agent sẽ tự quét ngay khi máy khách bật lại.`)
      } else {
        const next = fmtNextHeartbeatHHmm(a)
        notify(
          'success',
          `Đã gửi lệnh đọc tới ${a.lastHost || a.customerCode} (dự kiến ${next ? `~${next}` : '≤15 phút'}).`
        )
      }
    } catch (e: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', e instanceof Error ? e.message : 'Lỗi gửi lệnh đọc')
    } finally {
      setBusyKey(null)
    }
  }

  const handlePairing = async (a: CrAgentRow) => {
    const k = `pair:${a.id}`
    if (busyKey === k) return
    setBusyKey(k)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pairing', agentId: a.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi tạo mã 6 số')
      setOtpModal({
        code: json.data.code,
        name: a.name,
        customerCode: a.customerCode,
        alreadyInstalled: Boolean(json.data.alreadyInstalled),
      })
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo mã 6 số')
    } finally {
      setBusyKey(null)
    }
  }

  const handleRevoke = async (a: CrAgentRow) => {
    const ok = await confirm(
      `Thu hồi Trạm Agent "${a.customerCode} — ${a.name}"?\n\nAgent trên máy tính khách sẽ ngừng gửi dữ liệu ngay lập tức. Điểm máy trong Sổ công tác KHÔNG bị xóa.`,
      { confirmLabel: 'Thu hồi', danger: true }
    )
    if (!ok) return
    const snapshot = dashboard
    // Optimistic UI: gỡ trạm ngay lập tức (0ms)
    patchDashboard((prev) => ({
      ...prev,
      agents: prev.agents.filter((x) => x.id !== a.id),
      sctMachines: prev.sctMachines.map((m) => (m.id === a.khachHangId ? { ...m, hasAgent: false } : m)),
    }))
    try {
      const res = await fetch(`/api/counter/agents?id=${encodeURIComponent(a.id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Không thể thu hồi Trạm Agent')
      notify('success', `Đã thu hồi Trạm Agent ${a.customerCode}.`)
      void refreshMe()
    } catch (e: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', e instanceof Error ? e.message : 'Lỗi thu hồi')
    }
  }

  const handleExcludeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!excludeTarget || saving) return
    const target = excludeTarget
    const reason = excludeReason.trim() || 'Không dùng Agent'
    const snapshot = dashboard
    // Optimistic UI: đóng modal và chuyển máy sang tab Đã loại trừ ngay tức thì (0ms)
    patchDashboard((prev) => ({
      ...prev,
      sctMachines: prev.sctMachines.map((m) =>
        m.id === target.id
          ? {
              ...m,
              excluded: true,
              excludeReason: reason,
              excludedAt: new Date().toISOString(),
              excludedBy: me?.user.full_name || 'Admin',
            }
          : m
      ),
    }))
    setExcludeTarget(null)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'exclude_machine',
          khachHangId: target.id,
          reason,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không loại trừ được điểm máy')
      notify('success', `Đã loại trừ điểm máy ${target.machineCode || target.customerName}.`)
    } catch (err: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', err instanceof Error ? err.message : 'Lỗi loại trừ điểm máy')
    }
  }

  const handleRestoreMachine = async (m: CrSctMachine) => {
    const snapshot = dashboard
    // Optimistic UI: khôi phục về danh sách chưa cài Agent ngay tức thì (0ms)
    patchDashboard((prev) => ({
      ...prev,
      sctMachines: prev.sctMachines.map((x) =>
        x.id === m.id ? { ...x, excluded: false, excludeReason: '', excludedAt: '', excludedBy: '' } : x
      ),
    }))
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore_machine', khachHangId: m.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không khôi phục được điểm máy')
      notify('success', `Đã khôi phục điểm máy ${m.machineCode || m.customerName} về danh sách chưa cài Agent.`)
    } catch (err: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', err instanceof Error ? err.message : 'Lỗi khôi phục điểm máy')
    }
  }

  const onlineCount = activeAgents.filter((a) => a.agentStatus === 'online').length
  const offlineCount = activeAgents.filter((a) => a.agentStatus === 'offline').length

  return (
    <>
      {toastNode}
      {confirmNode}

      {/* KPI Strip */}
      <StatRow>
        <StatCard
          label="Trạm Agent đang theo dõi"
          value={activeAgents.length}
          sub={`${onlineCount} Online · ${offlineCount} Offline`}
          tone="blue"
          icon={Cpu}
        />
        <StatCard
          label="Agent Online"
          value={onlineCount}
          sub="Heartbeat ổn định"
          tone="emerald"
          icon={Wifi}
        />
        <StatCard
          label="Điểm máy chưa cài Agent"
          value={unconfiguredMachines.length}
          sub={dashAllMachines ? 'Trên toàn bộ điểm máy' : 'Trong nhóm Máy thuê / CPC'}
          tone="amber"
          icon={MapPin}
        />
      </StatRow>

      {/* Underline module tabs (chuẩn v2: nền xám, ngoài thẻ trắng, px-4 py-2 text-sm) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300/80">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { k: 'active' as SubTab, label: 'Đang theo dõi', count: activeAgents.length },
            { k: 'unconfigured' as SubTab, label: 'Điểm máy chưa cài Agent', count: unconfiguredMachines.length },
            { k: 'excluded' as SubTab, label: 'Đã loại trừ', count: excludedMachines.length },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => setTab(t.k)}
              className={[
                'px-4 py-2 text-sm border-b-2 transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5',
                tab === t.k
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-500 font-medium hover:text-slate-800',
              ].join(' ')}
            >
              <span>{t.label}</span>
              <span className="text-xs text-slate-400 font-normal">({t.count})</span>
            </button>
          ))}
        </div>

        <div className="ml-auto pb-1.5 flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 bg-white"
            onClick={() => loadDashboard({ silent: false })}
            disabled={dashLoading}
            title="Làm mới dữ liệu"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dashLoading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </Button>
        </div>
      </div>

      {/* Main ListFrame */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">

        {/* Toolbar */}
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={
                  tab === 'active'
                    ? 'Tìm mã máy, tên điểm máy, địa chỉ, lịch đọc…'
                    : 'Tìm mã máy, tên khách, model, serial, địa chỉ…'
                }
                className="w-72"
              />
              {tab === 'unconfigured' && (
                <>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none px-2 py-1 rounded-md hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={hideOnline}
                      onChange={(e) => setHideOnline(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Ẩn máy đã bật Lấy online</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none px-2 py-1 rounded-md hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={dashAllMachines}
                      onChange={(e) => loadDashboard({ allMachines: e.target.checked, silent: false })}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Hiện cả điểm máy khác (HĐBT/MF…)</span>
                  </label>
                </>
              )}
            </div>

            <div className="t2 text-slate-500">
              Nguồn danh sách: <strong>Điểm máy Sổ công tác</strong> · 1 Trạm Agent có thể quét nhiều máy trong cùng mạng LAN
            </div>
          </div>

        {/* TAB 1: Active Agent Stations */}
        {tab === 'active' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th
                    onClick={() => toggleActiveSort('code')}
                    className="px-3 py-2 text-left font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Mã máy</span>
                      <ArrowUpDown className={`w-3 h-3 ${activeSort === 'code' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th
                    onClick={() => toggleActiveSort('name')}
                    className="px-3 py-2 text-left font-semibold cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Điểm máy &amp; Địa chỉ</span>
                      <ArrowUpDown className={`w-3 h-3 ${activeSort === 'name' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Lịch đọc</th>
                  <th
                    onClick={() => toggleActiveSort('status')}
                    className="px-3 py-2 text-left font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Trạng thái Agent</span>
                      <ArrowUpDown className={`w-3 h-3 ${activeSort === 'status' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th
                    onClick={() => toggleActiveSort('printers')}
                    className="px-3 py-2 text-right font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Máy LAN</span>
                      <ArrowUpDown className={`w-3 h-3 ${activeSort === 'printers' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Xác nhận KH</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 t1">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                      Đang tải danh sách Trạm Agent…
                    </td>
                  </tr>
                ) : filteredActive.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center space-y-2">
                      <div className="text-sm text-slate-500">Chưa có Trạm Agent nào đang theo dõi.</div>
                      <Button size="sm" variant="outline" onClick={() => setTab('unconfigured')}>
                        <Plus className="w-3.5 h-3.5" />
                        <span>Chọn từ Điểm máy chưa cài Agent ({unconfiguredMachines.length})</span>
                      </Button>
                    </td>
                  </tr>
                ) : (
                  filteredActive.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-700">{a.customerCode}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-slate-900">{a.name}</div>
                        {a.address && <div className="t2 text-slate-500">{a.address}</div>}
                        {a.notes && <div className="t3 text-slate-400 mt-0.5">Ghi chú: {a.notes}</div>}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="text-slate-800 font-medium">{a.scheduleLabel}</div>
                        <div className="t3 text-slate-400">
                          {a.schedule.catchUpMissed ? 'Tự quét bù' : 'Đúng hẹn'}
                          {a.schedule.shiftWeekendToFriday ? ' · Tránh T7/CN' : ''}
                        </div>
                        {a.schedule.targets && a.schedule.targets.length > 0 && (
                          <div
                            className="t3 text-teal-700 font-mono truncate max-w-[210px] mt-0.5"
                            title={`IP / dải mạng đích: ${a.schedule.targets.join(', ')}${a.schedule.onlyCustomTargets ? ' (chỉ quét IP đích)' : ''}`}
                          >
                            {a.schedule.onlyCustomTargets ? 'Chỉ quét: ' : 'IP đích: '}
                            {a.schedule.targets.join(', ')}
                          </div>
                        )}
                        {a.schedule.community && a.schedule.community !== 'public' && (
                          <div className="t3 text-indigo-600 font-mono truncate max-w-[210px]">
                            SNMP: {a.schedule.community}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {a.agentStatus === 'online' ? (
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge tone="emerald">Online</Badge>
                              {hasPendingOnDemand(a) && (
                                <Badge tone="amber" className="gap-1">
                                  <Clock className="w-3 h-3" />
                                  <span>{formatPendingReadLabel(a)}</span>
                                </Badge>
                              )}
                            </div>
                            <div className="t3 text-slate-400">
                              {a.lastHost || 'PC'} · {fmtCrDateTime(a.lastHeartbeatAt || a.lastSyncAt)}
                            </div>
                          </div>
                        ) : a.agentStatus === 'offline' ? (
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge tone="rose">Offline</Badge>
                              {hasPendingOnDemand(a) && (
                                <Badge tone="amber" className="gap-1">
                                  <Clock className="w-3 h-3" />
                                  <span>{formatPendingReadLabel(a)}</span>
                                </Badge>
                              )}
                            </div>
                            <div className="t3 text-slate-400">Lần cuối: {fmtCrDateTime(a.lastHeartbeatAt || a.lastSyncAt)}</div>
                          </div>
                        ) : (
                          <Badge tone="slate">Chưa cài trên máy khách</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-700 whitespace-nowrap">
                        {a.printerCount}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {a.consentSigned ? (
                          <div className="space-y-0.5">
                            <Badge tone="emerald">{a.consentDepartment || 'Đã xác nhận'}</Badge>
                            <div className="t3 text-slate-400">
                              {fmtCrDate(a.consentAt)} · {a.consentKtv || 'KTV'}
                            </div>
                          </div>
                        ) : (
                          <span className="t2 text-slate-400">Chưa ký xác nhận</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {perms?.manageCustomers && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openScheduleModal(a)}
                              title="Sửa lịch đọc & ghi chú"
                              aria-label="Sửa lịch đọc & ghi chú"
                              className="h-7 w-7 p-0"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {perms?.manageCustomers && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setPortalTarget(a)}
                              title={
                                a.portalEnabled
                                  ? 'Link tra cứu Counter khách hàng (Đang bật)'
                                  : 'Cấp link tra cứu Counter cho khách hàng'
                              }
                              aria-label="Link tra cứu khách hàng"
                              className={`h-7 w-7 p-0 ${
                                a.portalEnabled ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100' : ''
                              }`}
                            >
                              <Link2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                          {perms?.downloadAgentConfig && a.agentStatus !== 'not_installed' && (() => {
                            const pending = hasPendingOnDemand(a)
                            const nextHHmm = fmtNextHeartbeatHHmm(a)
                            const titleText = pending
                              ? a.agentStatus === 'offline'
                                ? 'Đã xếp lệnh đọc · Agent sẽ tự quét ngay khi máy khách bật lại'
                                : `Đã gửi lệnh đọc · Dự kiến ${nextHHmm ? `~${nextHHmm}` : 'trong ≤15 phút'}`
                              : a.agentStatus === 'offline'
                                ? 'Gửi lệnh đọc trước (Agent tự quét ngay khi máy khách bật lại)'
                                : 'Gửi lệnh đọc (Agent tự nhận trong ≤15 phút)'
                            return (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busyKey === `ondemand:${a.id}` || pending}
                                onClick={() => handleOnDemand(a)}
                                title={titleText}
                                aria-label={pending ? 'Đang chờ Agent đọc' : 'Gửi lệnh đọc'}
                                className={`h-7 w-7 p-0 ${pending ? 'border-amber-300 bg-amber-50 text-amber-700 disabled:opacity-90' : ''}`}
                              >
                                {busyKey === `ondemand:${a.id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : pending ? (
                                  <Clock className="w-3.5 h-3.5" />
                                ) : (
                                  <Send className="w-3.5 h-3.5" />
                                )}
                              </Button>
                            )
                          })()}
                          {perms?.downloadAgentConfig && (
                            <Button
                              size="sm"
                              disabled={busyKey === `pair:${a.id}`}
                              onClick={() => handlePairing(a)}
                              title="Tạo mã OTP 6 số cài đặt"
                              aria-label="Lấy mã 6 số"
                              className="h-7 w-7 p-0"
                            >
                              {busyKey === `pair:${a.id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <KeyRound className="w-3.5 h-3.5" />
                              )}
                            </Button>
                          )}
                          {perms?.deleteRecords && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleRevoke(a)}
                              title="Thu hồi Trạm Agent"
                              aria-label="Thu hồi Trạm Agent"
                              className="h-7 w-7 p-0 text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 2: Sổ công tác Điểm máy chưa cài Agent */}
        {tab === 'unconfigured' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th
                    onClick={() => toggleUnconfSort('code')}
                    className="px-3 py-2 text-left font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Mã máy</span>
                      <ArrowUpDown className={`w-3 h-3 ${unconfSort === 'code' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th
                    onClick={() => toggleUnconfSort('loai')}
                    className="px-3 py-2 text-left font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Loại HĐ</span>
                      <ArrowUpDown className={`w-3 h-3 ${unconfSort === 'loai' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th
                    onClick={() => toggleUnconfSort('name')}
                    className="px-3 py-2 text-left font-semibold cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Điểm máy &amp; Địa chỉ (Sổ công tác)</span>
                      <ArrowUpDown className={`w-3 h-3 ${unconfSort === 'name' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Model / Serial</th>
                  <th
                    onClick={() => toggleUnconfSort('chotSo')}
                    className="px-3 py-2 text-left font-semibold whitespace-nowrap cursor-pointer select-none hover:text-slate-900"
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>Ngày chốt (Thuê/CPC)</span>
                      <ArrowUpDown className={`w-3 h-3 ${unconfSort === 'chotSo' ? 'text-blue-600' : 'text-slate-300'}`} />
                    </span>
                  </th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 t1">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                      Đang tải Điểm máy từ Sổ công tác…
                    </td>
                  </tr>
                ) : filteredUnconfigured.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                      Không có điểm máy nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  filteredUnconfigured.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">{m.machineCode || '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge tone={m.loaiHd === 'Máy CPC' ? 'violet' : m.loaiHd === 'Máy thuê' ? 'blue' : 'slate'}>
                          {m.loaiHd || 'Khác'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">{m.customerName}</div>
                        <div className="t2 text-slate-500">
                          {m.diaChi || '—'}
                          {m.viTriDatMay ? ` · ${m.viTriDatMay}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="text-slate-800">{m.model || '—'}</div>
                        <div className="t3 font-mono text-slate-400">{m.serial || 'Chưa có serial'}</div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="text-slate-700">{fmtChotSo(m)}</div>
                        {m.counterOnline && <Badge tone="teal">Lấy online</Badge>}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {perms?.manageCustomers && (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setExcludeTarget(m)
                                setExcludeReason(m.counterOnline ? 'Đã lấy qua Email / Zalo' : CR_SKIP_REASONS[0])
                              }}
                              title="Loại trừ (Không dùng Agent)"
                              aria-label="Loại trừ"
                              className="h-7 w-7 p-0 text-slate-600 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEnableModal(m)}
                              title="Bật Trạm Agent cho điểm máy này"
                              aria-label="Bật Agent"
                              className="h-7 w-7 p-0 text-blue-600 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 3: Điểm máy đã loại trừ (Không dùng Agent) */}
        {tab === 'excluded' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã máy</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Loại HĐ</th>
                  <th className="px-3 py-2 text-left font-semibold">Điểm máy &amp; Vị trí đặt máy</th>
                  <th className="px-3 py-2 text-left font-semibold">Lý do không dùng Agent</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Người đánh dấu</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 t1">
                {filteredExcluded.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                      Chưa có điểm máy nào bị loại trừ.
                    </td>
                  </tr>
                ) : (
                  filteredExcluded.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">{m.machineCode || '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge tone={m.loaiHd === 'Máy CPC' ? 'violet' : m.loaiHd === 'Máy thuê' ? 'blue' : 'slate'}>
                          {m.loaiHd || 'Khác'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900">
                          {m.customerName}
                          {m.model && <span className="font-normal text-slate-500"> · {m.model}</span>}
                        </div>
                        <div className="t2 text-slate-500">{m.viTriDatMay || m.diaChi || '—'}</div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone="slate">{m.excludeReason || 'Không dùng Agent'}</Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="t2 text-slate-700">{m.excludedBy || '—'}</div>
                        <div className="t3 text-slate-400">{m.excludedAt ? fmtCrDate(m.excludedAt) : ''}</div>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {perms?.manageCustomers && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleRestoreMachine(m)}
                            title="Khôi phục về danh sách chưa cài Agent"
                            aria-label="Khôi phục"
                            className="h-7 w-7 p-0 text-blue-600 hover:text-blue-700 hover:border-blue-300 hover:bg-blue-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Loại trừ điểm máy khỏi danh sách cài Agent (never close on backdrop click) */}
      {excludeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Loại trừ điểm máy (Không dùng Agent)</h3>
                <p className="t2 text-slate-500">
                  {excludeTarget.machineCode || '—'} · {excludeTarget.customerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExcludeTarget(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleExcludeSubmit} className="p-5 space-y-3">
              <div className="t2 text-slate-600">
                Điểm máy sẽ được ẩn khỏi danh sách cần cài Agent trên cả PC &amp; Mobile KTV. Có thể khôi phục bất kỳ lúc nào ở tab <strong>Đã loại trừ</strong>.
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700">Chọn nhanh lý do</label>
                <div className="flex flex-wrap gap-1.5">
                  {CR_SKIP_REASONS.map((r) => {
                    const active = excludeReason === r
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setExcludeReason(r)}
                        className={[
                          'px-2.5 py-1 rounded-full text-xs border cursor-pointer transition-colors',
                          active
                            ? 'bg-blue-50 text-blue-700 border-blue-300 font-medium'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                        ].join(' ')}
                      >
                        {r}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Ghi chú lý do</label>
                <input
                  value={excludeReason}
                  onChange={(e) => setExcludeReason(e.target.value)}
                  placeholder="Nhập lý do ngắn gọn…"
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="outline" size="sm" onClick={() => setExcludeTarget(null)}>
                  Hủy
                </Button>
                <Button type="submit" size="sm" disabled={saving}>
                  {saving ? 'Đang lưu…' : 'Xác nhận loại trừ'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Bật Trạm Agent cho Điểm máy Sổ công tác (never close on backdrop click) */}
      {enableTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Bật Trạm Agent đọc Counter</h3>
                <p className="t2 text-slate-500">Neo trực tiếp vào Điểm máy Sổ công tác (không tạo bản sao khách hàng)</p>
              </div>
              <button
                type="button"
                onClick={() => setEnableTarget(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Read-only Điểm máy info from Sổ công tác */}
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge tone="blue">{enableTarget.machineCode || 'Chưa mã'}</Badge>
                  <Badge tone="slate">{enableTarget.loaiHd || 'Điểm máy'}</Badge>
                  <span className="text-xs font-semibold text-slate-900">{enableTarget.customerName}</span>
                </div>
                <div className="t2 text-slate-600">{enableTarget.diaChi || 'Chưa có địa chỉ'}</div>
                <div className="t3 text-slate-500">
                  Model: <strong>{enableTarget.model || '—'}</strong> · Serial:{' '}
                  <code className="font-mono">{enableTarget.serial || 'Chưa khai'}</code> · Chốt số Thuê/CPC:{' '}
                  <strong>{fmtChotSo(enableTarget)}</strong>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nhãn vị trí / LAN chung (tùy chọn)
                  </label>
                  <input
                    value={enableLabel}
                    onChange={(e) => setEnableLabel(e.target.value)}
                    placeholder="VD: Tầng 3 - LAN chung 4 máy"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú kỹ thuật (tùy chọn)</label>
                  <input
                    value={enableNotes}
                    onChange={(e) => setEnableNotes(e.target.value)}
                    placeholder="VD: Cài trên máy PC hành chính"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <ScheduleEditor value={enableSchedule} onChange={setEnableSchedule} />
            </div>

            <div className="bg-slate-50 px-5 py-3 border-t border-slate-100 flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEnableTarget(null)}>
                Hủy
              </Button>
              <Button variant="outline" size="sm" disabled={saving} onClick={() => handleEnableSubmit(false)}>
                Lưu trạm Agent
              </Button>
              {perms?.downloadAgentConfig && (
                <Button size="sm" disabled={saving} onClick={() => handleEnableSubmit(true)}>
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{saving ? 'Đang lưu…' : 'Lưu & Lấy mã 6 số'}</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Sửa lịch đọc / ghi chú Trạm Agent (never close on backdrop click) */}
      {schedTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Lịch đọc Counter — {schedTarget.customerCode}</h3>
                <p className="t2 text-slate-500">{schedTarget.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setSchedTarget(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Tên hiển thị trạm</label>
                  <input
                    value={schedName}
                    onChange={(e) => setSchedName(e.target.value)}
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Ghi chú kỹ thuật</label>
                  <input
                    value={schedNotes}
                    onChange={(e) => setSchedNotes(e.target.value)}
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <ScheduleEditor value={schedDraft} onChange={setSchedDraft} />
            </div>
            <div className="bg-slate-50 px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" size="sm" disabled={schedDirty.saving} onClick={() => setSchedTarget(null)}>
                Hủy
              </Button>
              <Button size="sm" className="gap-1.5" disabled={!schedDirty.canSave} onClick={handleSaveSchedule}>
                {schedDirty.saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{schedDirty.saving ? 'Đang lưu…' : 'Lưu lịch đọc'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Link tra cứu Counter cho Khách hàng (counter.hasttech.app/v/<token>) */}
      {portalTarget && (() => {
        const enabled = Boolean(portalTarget.portalEnabled)
        const token = portalTarget.portalToken || ''
        const shareUrl = token ? `${PORTAL_URL}/v/${token}` : ''
        const showToner = portalTarget.portalShowToner !== false
        const showLogs = portalTarget.portalShowLogs !== false
        const previewHref =
          typeof window !== 'undefined' &&
          (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
          token
            ? `/counter/portal/${token}`
            : shareUrl
        const zaloMsg =
          `Kính gửi Anh/Chị (${portalTarget.name}),\n` +
          `Gửi Anh/Chị đường dẫn riêng để theo dõi trực tiếp chỉ số Counter và thời điểm đọc tự động của máy photocopy:\n` +
          `${shareUrl}\n` +
          `• Lịch đọc định kỳ: ${portalTarget.scheduleLabel}\n` +
          `• Đường dẫn chỉ xem (Read-Only), không cần đăng nhập.`

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900">Link tra cứu Counter cho Khách hàng</h3>
                  <p className="t2 text-slate-500 truncate mt-0.5">
                    {portalTarget.customerCode} · {portalTarget.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPortalTarget(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                  <div>
                    <div className="font-semibold text-slate-800">Cho phép khách hàng xem qua đường dẫn riêng</div>
                    <div className="t3 text-slate-500 mt-0.5">
                      Cô lập hoàn toàn trên <code>counter.hasttech.app</code> · chỉ xem Counter &amp; giờ đọc
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={portalBusy}
                    onClick={() =>
                      void handlePortalAction(portalTarget, { action: enabled ? 'disable' : 'enable' })
                    }
                    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                      enabled ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                    aria-label="Bật tắt chia sẻ link khách hàng"
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                        enabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {enabled && shareUrl ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="font-semibold text-slate-700">Đường dẫn tra cứu riêng (mã 128-bit)</label>
                        <span className="t3 text-slate-400">Không chứa mã máy · Không cần đăng nhập</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          readOnly
                          value={shareUrl}
                          className="h-9 flex-1 px-2.5 rounded-md border border-slate-300 bg-slate-50 font-mono text-xs text-slate-800 outline-none"
                        />
                        <Button
                          type="button"
                          size="sm"
                          className="h-9 gap-1.5 shrink-0"
                          onClick={() => {
                            navigator.clipboard?.writeText(shareUrl)
                            notify('success', 'Đã copy link tra cứu cho khách hàng.')
                          }}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy link</span>
                        </Button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2">
                      <div className="font-semibold text-slate-700">Thông tin hiển thị trên trang khách</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                          <input
                            type="checkbox"
                            disabled={portalBusy}
                            checked={showLogs}
                            onChange={(e) =>
                              void handlePortalAction(portalTarget, {
                                action: 'update',
                                showLogs: e.target.checked,
                                showToner,
                              })
                            }
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>Nhật ký thời điểm đọc Counter</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                          <input
                            type="checkbox"
                            disabled={portalBusy}
                            checked={showToner}
                            onChange={(e) =>
                              void handlePortalAction(portalTarget, {
                                action: 'update',
                                showToner: e.target.checked,
                                showLogs,
                              })
                            }
                            className="w-4 h-4 accent-blue-600"
                          />
                          <span>Hiển thị mức mực còn lại</span>
                        </label>
                      </div>
                      <p className="t3 text-slate-400">
                        Không hiển thị Sản lượng kỳ, giá tiền hay tên nhân viên nội bộ để tránh lệch với bảng thanh toán.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={portalBusy}
                        onClick={() => void handlePortalAction(portalTarget, { action: 'rotate' })}
                        className="border-amber-300 bg-amber-50/60 text-amber-800 hover:bg-amber-100 gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Đổi mã link mới</span>
                      </Button>

                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="gap-1.5"
                          onClick={() => {
                            navigator.clipboard?.writeText(zaloMsg)
                            notify('success', 'Đã copy tin nhắn mẫu gửi Zalo kèm link tra cứu.')
                          }}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy tin Zalo</span>
                        </Button>
                        <a
                          href={previewHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-8 px-3 rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Xem thử</span>
                        </a>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-slate-500">
                    Đang tắt chia sẻ. Bật công tắc phía trên để sinh đường dẫn riêng 128-bit gửi khách hàng (nếu tắt lại,
                    link cũ sẽ trả 404 ngay lập tức).
                  </p>
                )}
              </div>

              <div className="bg-slate-50 px-5 py-3 border-t border-slate-100 flex justify-end">
                <Button variant="outline" size="sm" onClick={() => setPortalTarget(null)}>
                  Đóng
                </Button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal: 1-Time 6-Digit Pairing Code (10 min expiry) */}
      {otpModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-sm p-5 text-center space-y-3">
            <Badge tone="blue">Mã cài đặt 1 lần · Hạn 10 phút</Badge>
            <div className="text-sm font-semibold text-slate-900">
              {otpModal.customerCode} · {otpModal.name}
            </div>
            {otpModal.alreadyInstalled && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 text-left">
                <b>Lưu ý:</b> Điểm này đang có Agent chạy. Tải bộ cài mới sẽ thay thế khóa cũ (Agent cũ ngừng gửi).
              </div>
            )}
            <div className="py-3 px-4 rounded-xl bg-blue-50 border border-blue-200 text-3xl font-semibold tracking-[0.25em] text-blue-700 tabular-nums">
              {otpModal.code}
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-left space-y-1">
              <div className="t3 text-slate-500">Mở link này trên máy tính khách hàng (ưu tiên Ẩn danh):</div>
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-[11px] text-blue-700 truncate">{INSTALL_DISPLAY}</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(INSTALL_URL)
                    notify('success', 'Đã copy link cài đặt.')
                  }}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:text-blue-700 cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> Copy link
                </button>
              </div>
            </div>
            <div className="flex justify-center gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard?.writeText(otpModal.code)
                  notify('success', 'Đã copy mã 6 số.')
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy mã</span>
              </Button>
              <Button size="sm" onClick={() => setOtpModal(null)}>
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
