'use client'

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  Bell,
  KeyRound,
  Printer as PrinterIcon,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Send,
  CheckCheck,
  Building2,
  Copy,
  RefreshCw,
  X,
  HelpCircle,
  Search,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, SearchInput, normVi, useToast } from '@/ui'
import { formatDisplaySerial } from '@/lib/counter-reader'
import { COUNTER_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { TonerMiniStrip } from './ConsumablesWidgets'
import {
  fmtCrDateTime,
  fmtCrNum,
  fmtNextHeartbeatHHmm,
  formatPendingReadLabel,
  hasPendingOnDemand,
  type CrAgentRow,
  type CrDashboardData,
  type CrMeData,
} from './types'

type MobileTab = 'primary' | 'second' | 'third'

const INSTALL_URL = (process.env.NEXT_PUBLIC_COUNTER_INSTALL_URL || 'https://setup.hasttech.app').replace(/\/+$/, '')
const INSTALL_DISPLAY = INSTALL_URL.replace(/^https?:\/\//, '')

/**
 * Role-Tailored Mobile Surface (/counter/m):
 * - Uses the SAME soct_session cookie as App Sổ công tác (zero extra Home Screen icon!)
 * - KTV:        [Cài Agent (OTP 6 số)] · [Cảnh báo] · [Tra cứu máy]
 * - Staff:      [Chốt kỳ & Đẩy Sổ CT]  · [Khách hàng] · [Cảnh báo]
 * - Admin/Tech: [Tổng quan]            · [Cần duyệt]  · [Khách & Agent]
 */
export function MobileCounterView() {
  const router = useRouter()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [me, setMe] = useState<CrMeData | null>(null)
  const [data, setData] = useState<CrDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const rtTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [tab, setTab] = useState<MobileTab>('primary')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)

  const [otpModal, setOtpModal] = useState<{ code: string; name: string; customerCode: string; alreadyInstalled?: boolean } | null>(null)
  const [confirmOtp, setConfirmOtp] = useState<
    | {
        kind: 'agent'
        agent: CrAgentRow
        machineCode: string
        customerName: string
        model: string
        viTriDatMay: string
        alreadyInstalled: boolean
      }
    | {
        kind: 'site'
        khachHangId: string
        machineCode: string
        customerName: string
        model: string
        viTriDatMay: string
        alreadyInstalled: false
      }
    | null
  >(null)
  const [generatingOtp, setGeneratingOtp] = useState(false)
  const [confirmOnDemand, setConfirmOnDemand] = useState<CrAgentRow | null>(null)
  const [sendingOnDemand, setSendingOnDemand] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)

  // Tra cứu CHÍNH XÁC 1 điểm máy theo Mã máy cho KTV (không liệt kê toàn bộ danh sách khách thuê)
  const [lookupCode, setLookupCode] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookupResult, setLookupResult] = useState<{
    site: {
      id: string
      customerCode: string
      customerName: string
      diaChi: string
      viTriDatMay: string
      machineCode: string
      serial: string
      model: string
      loaiHd: string
      hasAgent: boolean
    }
    agent: CrAgentRow | null
  } | null>(null)

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const meRes = await fetch('/api/counter/me', { cache: 'no-store' })
        if (meRes.status === 401) {
          router.replace('/login')
          return
        }
        const meJson = await meRes.json()
        if (meJson.data) setMe(meJson.data)
        if (!meJson.data?.permissions?.viewCounters) return

        const dRes = await fetch('/api/counter/dashboard', { cache: 'no-store' })
        const dJson = await dRes.json()
        if (dRes.ok && dJson.data) setData(dJson.data)
      } finally {
        if (silent) setRefreshing(false)
        else setLoading(false)
      }
    },
    [router]
  )

  useEffect(() => {
    loadAll(false)
  }, [loadAll])

  // Realtime broadcast: cập nhật ngầm (silent=true, debounce 350ms -> TUYỆT ĐỐI không reload trắng màn hình!)
  useRealtimeRefetch(
    COUNTER_TOPIC,
    DATA_EVENT,
    () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
      rtTimerRef.current = setTimeout(() => {
        void loadAll(true)
      }, 350)
    },
    Boolean(me?.permissions?.viewCounters)
  )
  useEffect(() => {
    return () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
    }
  }, [])

  const role = me?.user.role || 'ktv'
  const perms = me?.permissions
  const isKtv = role === 'ktv'
  const isStaff = role === 'staff'
  const backHref = isKtv ? '/ktv' : role === 'admin' || role === 'tech_admin' ? '/m' : '/qlkt'

  const q = normVi(deferredSearch)

  const filteredPrinters = useMemo(() => {
    const list = data?.printers || []
    if (!q) return list
    return list.filter((p) =>
      normVi(`${p.customerCode} ${p.customerName} ${p.machineCode} ${p.model} ${p.serial} ${p.ip} ${p.location}`).includes(q)
    )
  }, [data?.printers, q])

  const activeAgents = useMemo(() => {
    const list = (data?.agents || []).filter((a) => a.status === 'active')
    if (!q) return list
    return list.filter((a) =>
      normVi(`${a.customerCode} ${a.name} ${a.model} ${a.viTriDatMay} ${a.address}`).includes(q)
    )
  }, [data?.agents, q])

  const unconfiguredSites = useMemo(() => {
    const list = (data?.sctMachines || []).filter((m) => !m.hasAgent && !m.hasPrinter && !m.excluded)
    if (!q) return list
    return list.filter((m) =>
      normVi(`${m.machineCode} ${m.customerName} ${m.viTriDatMay} ${m.diaChi} ${m.model} ${m.serial}`).includes(q)
    )
  }, [data?.sctMachines, q])

  const openAlerts = useMemo(() => (data?.alerts || []).filter((a) => !a.resolved), [data?.alerts])

  const executeConfirmedOtp = async () => {
    if (!confirmOtp || generatingOtp) return
    setGeneratingOtp(true)
    try {
      if (confirmOtp.kind === 'agent') {
        const a = confirmOtp.agent
        const res = await fetch('/api/counter/agents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'pairing', agentId: a.id }),
        })
        const j = await res.json()
        if (!res.ok) throw new Error(j.error || 'Lỗi tạo mã')
        setConfirmOtp(null)
        setOtpModal({
          code: j.data.code,
          name: a.name,
          customerCode: a.customerCode,
          alreadyInstalled: Boolean(j.data.alreadyInstalled),
        })
        void loadAll(true)
      } else {
        const res = await fetch('/api/counter/agents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'create_from_site_and_pairing', khachHangId: confirmOtp.khachHangId }),
        })
        const j = await res.json()
        if (!res.ok) throw new Error(j.error || 'Lỗi tạo mã 6 số')
        setConfirmOtp(null)
        setOtpModal({
          code: j.data.code,
          name: j.data.name,
          customerCode: j.data.customerCode,
          alreadyInstalled: Boolean(j.data.alreadyInstalled),
        })
        void loadAll(true)
      }
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo mã 6 số')
    } finally {
      setGeneratingOtp(false)
    }
  }

  const handleLookupSite = async (e: React.FormEvent) => {
    e.preventDefault()
    const code = lookupCode.trim()
    if (code.length < 2) {
      setLookupError('Nhập chính xác Mã máy (tối thiểu 2 ký tự).')
      return
    }
    setLookupBusy(true)
    setLookupError(null)
    setLookupResult(null)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'lookup_site', code }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        setLookupError(j.error || 'Không tìm thấy điểm máy khớp mã này.')
        return
      }
      setLookupResult(j.data)
    } catch {
      setLookupError('Lỗi kết nối khi tra cứu Mã máy.')
    } finally {
      setLookupBusy(false)
    }
  }

  const executeConfirmedOnDemand = async () => {
    if (!confirmOnDemand || sendingOnDemand) return
    setSendingOnDemand(true)
    const target = confirmOnDemand
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'on_demand', agentId: target.id }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify('error', j.error || 'Không gửi được lệnh đọc')
        return
      }
      const reqIso = String(j.data?.requestedAt || new Date().toISOString())
      // Optimistic UI: đổi nút sang trạng thái chờ ngay tức thì, không reload trắng màn hình
      setData((prev) =>
        prev
          ? {
              ...prev,
              agents: prev.agents.map((x) => (x.id === target.id ? { ...x, onDemandRequestedAt: reqIso } : x)),
            }
          : prev
      )
      setConfirmOnDemand(null)
      if (target.agentStatus === 'offline') {
        notify('success', `Đã xếp lệnh đọc cho ${target.customerCode} — Agent sẽ tự quét khi máy khách bật lại.`)
      } else {
        const next = fmtNextHeartbeatHHmm(target)
        notify('success', `Đã gửi lệnh đọc tới ${target.customerCode} (dự kiến ${next ? `~${next}` : '≤15 phút'}).`)
      }
    } catch {
      notify('error', 'Lỗi kết nối khi gửi lệnh đọc')
    } finally {
      setSendingOnDemand(false)
    }
  }

  const handleResolveAlert = async (id: string) => {
    const snapshot = data
    setData((prev) =>
      prev
        ? {
            ...prev,
            alerts: prev.alerts.map((a) => (a.id === id ? { ...a, resolved: true } : a)),
          }
        : prev
    )
    const res = await fetch('/api/counter/alerts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (res.ok) {
      notify('success', 'Đã xác nhận xử lý cảnh báo.')
    } else {
      if (snapshot) setData(snapshot)
      notify('error', 'Không xử lý được cảnh báo.')
    }
  }

  const handlePushSingle = async (serial: string) => {
    if (!data) return
    const target = data.printers.find((p) => p.serial === serial)
    let message = `Đẩy số counter kỳ ${data.summary.month} của máy ${target ? `${target.customerCode} · ${target.model}` : serial} sang Sổ công tác?`
    let confirmLabel = 'Xác nhận đẩy'
    let danger = false
    if (target && !target.online) {
      const stLabel =
        target.connectionState === 'agent_offline'
          ? 'Agent Offline'
          : target.connectionState === 'missing_in_lan'
            ? 'Không thấy trong LAN'
            : 'Mất tín hiệu'
      message =
        `⚠️ CẢNH BÁO: Máy ${target.customerCode} · ${target.model} hiện đang ${stLabel}.\n\n` +
        `Đọc lần cuối: ${fmtCrDateTime(target.lastSeenAt)}\n` +
        `Nếu đây đã là số đúng ngày chốt kỳ ${data.summary.month}, bạn có thể bấm Vẫn đẩy Sổ công tác.`
      confirmLabel = 'Vẫn đẩy Sổ công tác'
      danger = true
    }
    const ok = await confirm(message, { confirmLabel, danger })
    if (!ok) return
    const res = await fetch('/api/counter/push-sct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: data.summary.month, serials: [serial] }),
    })
    const j = await res.json()
    if (!res.ok) {
      notify('error', j.error || 'Đẩy Sổ công tác thất bại')
      return
    }
    setData((prev) =>
      prev
        ? {
            ...prev,
            printers: prev.printers.map((p) => (p.serial === serial ? { ...p, closingStatus: 'synced_sct' } : p)),
          }
        : prev
    )
    notify('success', 'Đã đẩy số counter sang Sổ công tác.')
  }

  const handleTelegram = async () => {
    if (!data) return
    const res = await fetch('/api/counter/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'summary',
        month: data.summary.month,
        totalPrinters: data.summary.totalPrinters,
        onlinePrinters: data.summary.onlinePrinters,
        usedBw: data.summary.monthUsedBw,
        usedColor: data.summary.monthUsedColor,
        issuePrinters: data.summary.issuePrinters,
      }),
    })
    const j = await res.json()
    if (!res.ok) notify('error', j.error || 'Lỗi gửi Telegram')
    else notify('success', 'Đã gửi báo cáo qua Telegram.')
  }

  if (loading || !me) {
    return <div className="min-h-screen bg-slate-200 flex items-center justify-center text-sm text-slate-500">Đang tải…</div>
  }

  if (!perms?.viewCounters) {
    return (
      <div className="min-h-screen bg-slate-200 flex items-center justify-center p-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-3 shadow-sm">
          <div className="text-sm font-semibold text-slate-800">Chưa mở quyền Đọc Counter tự động</div>
          <p className="text-xs text-slate-500">
            Tính năng này hiện đang được Admin mở thử nghiệm. Liên hệ Admin khi cần cấp quyền sử dụng.
          </p>
          <Link
            href={backHref}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Quay lại
          </Link>
        </div>
      </div>
    )
  }

  const accentBg = isKtv ? 'bg-emerald-600' : 'bg-blue-600'
  const navConfig = isKtv
    ? [
        { k: 'primary' as MobileTab, label: 'Cài Agent', icon: KeyRound, badge: 0 },
        { k: 'third' as MobileTab, label: 'Chi tiết máy', icon: PrinterIcon, badge: 0 },
      ]
    : isStaff
      ? [
          { k: 'primary' as MobileTab, label: 'Chốt kỳ', icon: CheckCheck, badge: 0 },
          { k: 'second' as MobileTab, label: 'Trạm Agent', icon: Building2, badge: 0 },
          { k: 'third' as MobileTab, label: 'Cảnh báo', icon: Bell, badge: openAlerts.length },
        ]
      : [
          { k: 'primary' as MobileTab, label: 'Tổng quan', icon: PrinterIcon, badge: 0 },
          { k: 'second' as MobileTab, label: 'Cảnh báo', icon: Bell, badge: openAlerts.length },
          { k: 'third' as MobileTab, label: 'Trạm Agent', icon: Building2, badge: 0 },
        ]

  const renderAgentsCards = (showOtp: boolean, showOnDemand: boolean) => (
    <div className="space-y-2.5">
      {isKtv ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-2">
          <div className="text-xs font-semibold text-slate-800">Tra Mã máy để cài đặt Agent</div>
          <p className="text-[11px] text-slate-500">
            Nhập chính xác <b>Mã máy</b> tại điểm khách hàng để lấy mã cài đặt.
          </p>
          <form onSubmit={handleLookupSite} className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={lookupCode}
              onChange={(e) => {
                setLookupCode(e.target.value)
                if (lookupError) setLookupError(null)
              }}
              placeholder="VD: 36293 hoặc 99999…"
              className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-emerald-500"
            />
            {lookupCode && (
              <button
                type="button"
                onClick={() => {
                  setLookupCode('')
                  setLookupResult(null)
                  setLookupError(null)
                }}
                aria-label="Xóa mã tìm"
                className="h-9 w-9 rounded-lg border border-slate-200 bg-slate-50 text-slate-500 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <Button type="submit" disabled={lookupBusy} className="h-9 px-3 text-xs gap-1 shrink-0">
              <Search className="w-3.5 h-3.5" />
              <span>{lookupBusy ? 'Tìm…' : 'Tìm'}</span>
            </Button>
          </form>

          {lookupError && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-2 text-[11px] text-rose-700">
              {lookupError}
            </div>
          )}

          {lookupResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Badge tone="blue">{lookupResult.site.machineCode || 'Chưa mã'}</Badge>
                  {lookupResult.agent ? (
                    <Badge
                      tone={
                        lookupResult.agent.agentStatus === 'online'
                          ? 'emerald'
                          : lookupResult.agent.agentStatus === 'offline'
                            ? 'rose'
                            : 'slate'
                      }
                    >
                      {lookupResult.agent.agentStatus === 'online'
                        ? 'Đã cài · Online'
                        : lookupResult.agent.agentStatus === 'offline'
                          ? 'Đã cài · Offline'
                          : 'Chưa cài'}
                    </Badge>
                  ) : (
                    <Badge tone="slate">{lookupResult.site.loaiHd || 'Chưa cài Agent'}</Badge>
                  )}
                </div>
              </div>
              <div className="text-[13px] font-semibold text-slate-900 leading-snug">
                {lookupResult.site.customerName}
                {lookupResult.site.model && (
                  <span className="font-medium text-slate-500"> · {lookupResult.site.model}</span>
                )}
              </div>
              <div className="text-[11px] text-slate-600">
                {lookupResult.site.viTriDatMay || lookupResult.site.diaChi || 'Chưa khai vị trí đặt máy'}
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                {lookupResult.agent ? (
                  <>
                    <Button
                      className="flex-1 h-10 text-[13px] font-medium gap-1.5"
                      onClick={() =>
                        setConfirmOtp({
                          kind: 'agent',
                          agent: lookupResult.agent!,
                          machineCode: lookupResult.site.machineCode,
                          customerName: lookupResult.site.customerName,
                          model: lookupResult.site.model,
                          viTriDatMay: lookupResult.site.viTriDatMay,
                          alreadyInstalled: lookupResult.agent!.agentStatus !== 'not_installed',
                        })
                      }
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>Lấy mã</span>
                    </Button>
                    {lookupResult.agent.agentStatus !== 'not_installed' && (
                      <Button
                        variant="outline"
                        className="flex-1 h-10 text-[13px] font-medium gap-1.5 bg-white"
                        onClick={() => setConfirmOnDemand(lookupResult.agent!)}
                      >
                        <Send className="w-4 h-4" />
                        <span>Gửi lệnh đọc</span>
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    className="w-full h-10 text-[13px] font-medium gap-1.5"
                    onClick={() =>
                      setConfirmOtp({
                        kind: 'site',
                        khachHangId: lookupResult.site.id,
                        machineCode: lookupResult.site.machineCode,
                        customerName: lookupResult.site.customerName,
                        model: lookupResult.site.model,
                        viTriDatMay: lookupResult.site.viTriDatMay,
                        alreadyInstalled: false,
                      })
                    }
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Bật Agent &amp; Lấy mã</span>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <SearchInput value={search} onChange={setSearch} placeholder="Tìm mã máy, tên đơn vị, serial…" />
      )}
      {activeAgents.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 px-1">
            {isKtv
              ? `Điểm đang xử lý của bạn (${activeAgents.length})`
              : `Trạm Agent đang theo dõi (${activeAgents.length})`}
          </div>
          {activeAgents.map((a) => (
            <div key={a.id} className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Badge tone="slate">{a.customerCode}</Badge>
                    <Badge tone={a.agentStatus === 'online' ? 'emerald' : a.agentStatus === 'offline' ? 'rose' : 'slate'}>
                      {a.agentStatus === 'online' ? 'Online' : a.agentStatus === 'offline' ? 'Offline' : 'Chưa cài'}
                    </Badge>
                    {hasPendingOnDemand(a) && (
                      <Badge tone="amber" className="gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{formatPendingReadLabel(a)}</span>
                      </Badge>
                    )}
                  </div>
                  <div className="text-[13px] font-semibold text-slate-900 mt-1 leading-snug">
                    {a.name}
                    {a.model && <span className="font-medium text-slate-500"> · {a.model}</span>}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {a.viTriDatMay || 'Chưa khai vị trí đặt máy'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">Lịch: {a.scheduleLabel} · {a.printerCount} máy</div>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                {showOtp && perms?.downloadAgentConfig && (
                  <Button
                    className="flex-1 h-10 text-[13px] font-medium gap-1.5"
                    onClick={() =>
                      setConfirmOtp({
                        kind: 'agent',
                        agent: a,
                        machineCode: a.customerCode,
                        customerName: a.name,
                        model: a.model,
                        viTriDatMay: a.viTriDatMay,
                        alreadyInstalled: a.agentStatus !== 'not_installed',
                      })
                    }
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Lấy mã</span>
                  </Button>
                )}
                {showOnDemand && perms?.downloadAgentConfig && a.agentStatus !== 'not_installed' && (
                  hasPendingOnDemand(a) ? (
                    <Button
                      variant="outline"
                      disabled
                      className="flex-1 h-10 text-[12px] font-medium gap-1.5 text-amber-700 border-amber-200 bg-amber-50/70"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>{formatPendingReadLabel(a)}</span>
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      className="flex-1 h-10 text-[13px] font-medium gap-1.5"
                      onClick={() => setConfirmOnDemand(a)}
                    >
                      <Send className="w-4 h-4" />
                      <span>Gửi lệnh đọc</span>
                    </Button>
                  )
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showOtp && perms?.downloadAgentConfig && unconfiguredSites.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-xs font-semibold text-slate-700 px-1">
            {isKtv
              ? `Điểm máy có việc hôm nay chưa cài Agent (${unconfiguredSites.length})`
              : `Điểm máy Sổ công tác chưa cài Agent (${unconfiguredSites.length})`}
          </div>
          {unconfiguredSites.map((m) => (
            <div key={m.id} className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Badge tone="blue">{m.machineCode || 'Chưa mã'}</Badge>
                <Badge tone="slate">{m.loaiHd || 'Thuê/CPC'}</Badge>
              </div>
              <div className="text-[13px] font-semibold text-slate-900 leading-snug">
                {m.customerName}
                {m.model && <span className="font-medium text-slate-500"> · {m.model}</span>}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {m.viTriDatMay || 'Chưa khai vị trí đặt máy'}
              </div>
              <Button
                variant="outline"
                className="w-full h-10 text-[13px] font-medium gap-1.5 mt-0.5"
                onClick={() =>
                  setConfirmOtp({
                    kind: 'site',
                    khachHangId: m.id,
                    machineCode: m.machineCode || 'Chưa mã',
                    customerName: m.customerName,
                    model: m.model,
                    viTriDatMay: m.viTriDatMay,
                    alreadyInstalled: false,
                  })
                }
              >
                <KeyRound className="w-4 h-4" />
                <span>Bật Agent &amp; Lấy mã</span>
              </Button>
            </div>
          ))}
        </div>
      )}

      {activeAgents.length === 0 && (!showOtp || unconfiguredSites.length === 0) && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 text-center text-xs text-slate-400">
          {isKtv
            ? 'Hiện chưa có điểm máy nào đang xử lý trong 24h hoặc trong lịch việc hôm nay. Nhập Mã máy ở ô phía trên để cài đặt Agent.'
            : 'Không tìm thấy Điểm máy phù hợp.'}
        </div>
      )}
    </div>
  )

  const renderPrintersCards = (showPush: boolean) => (
    <div className="space-y-2">
      {!isKtv && <SearchInput value={search} onChange={setSearch} placeholder="Tìm Mã KH, mã máy, serial…" />}
      {filteredPrinters.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
          {isKtv
            ? 'Chưa có máy nào tại điểm bạn đang cài đặt Agent. Sau khi cài xong và Agent quét lần đầu, thông tin máy & mực sẽ tự hiện tại đây.'
            : 'Không có máy photocopy nào.'}
        </div>
      ) : (
        filteredPrinters.map((p) => {
          const displaySerial = formatDisplaySerial(p.serial, p.brand)
          return (
          <div key={p.id} className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge tone={p.brand === 'Konica Minolta' ? 'blue' : p.brand === 'Fujifilm' ? 'teal' : p.brand === 'Epson' ? 'violet' : 'slate'}>
                    {p.brand === 'Konica Minolta' ? 'Konica' : p.brand}
                  </Badge>
                  <span className="t2 font-medium text-slate-500">
                    {p.machineCode !== '—' ? p.machineCode : 'Chưa ghép'} · SN: {displaySerial}
                  </span>
                </div>
                <div className="text-[13px] font-semibold text-slate-900 mt-1 leading-snug">
                  {isKtv ? (
                    <span>
                      {p.model}
                      <span className="font-normal text-slate-500"> · {p.customerName}</span>
                    </span>
                  ) : (
                    <Link href={`/counter/printers/${encodeURIComponent(p.serial)}`}>
                      {p.customerName}
                      {p.model && <span className="font-medium text-slate-500"> · {p.model}</span>}
                    </Link>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {p.location || 'Chưa khai vị trí đặt máy'} · IP: {p.ip || '—'}
                </div>
                <div className="-ml-3.5">
                  <TonerMiniStrip details={p.details} isColor={p.isColor} />
                </div>
              </div>
              {!isKtv && (
                <Badge tone={p.closingStatus === 'synced_sct' ? 'emerald' : 'amber'}>
                  {p.closingStatus === 'synced_sct' ? 'Đã đẩy' : 'Chờ chốt'}
                </Badge>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-50 rounded-lg p-2 text-center border border-slate-100">
              <div>
                <div className="t3 text-slate-400">Tổng</div>
                <div className="t1 font-semibold tabular-nums">{fmtCrNum(p.total)}</div>
              </div>
              <div>
                <div className="t3 text-slate-400">Đen trắng</div>
                <div className="t1 tabular-nums">{fmtCrNum(p.bw)}</div>
              </div>
              <div>
                <div className="t3 text-slate-400">Màu</div>
                <div className="t1 font-medium text-indigo-700 tabular-nums">{fmtCrNum(p.color)}</div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="t2 text-slate-400">
                {p.monthUsage.hasBaseline ? `Kỳ: +${fmtCrNum(p.monthUsage.usedTotal)} · ` : ''}
                {fmtCrDateTime(p.lastSeenAt)}
                {p.connectionState === 'agent_offline'
                  ? ' · Agent Offline'
                  : p.connectionState === 'missing_in_lan'
                    ? ' · Không thấy LAN'
                    : ''}
              </span>
              {showPush && perms?.closePeriod && p.closingStatus !== 'synced_sct' && (
                <Button size="sm" className="h-9 px-3 gap-1.5" onClick={() => handlePushSingle(p.serial)}>
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Đẩy Sổ công tác</span>
                </Button>
              )}
            </div>
          </div>
          )
        })
      )}
    </div>
  )

  const renderAlertsList = () => (
    <div className="space-y-2.5">
      <div className="text-xs font-semibold text-slate-700 px-1">Cảnh báo máy ({openAlerts.length})</div>
      {openAlerts.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
          Không có cảnh báo nào chưa xử lý.
        </div>
      ) : (
        openAlerts.map((al) => (
          <div key={al.id} className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Badge tone={al.severity}>{al.type === 'counter_drop' ? 'Tụt counter' : 'Offline'}</Badge>
              <span className="t2 text-slate-400">{fmtCrDateTime(al.detectedAt)}</span>
            </div>
            <div className="text-xs font-semibold text-slate-900">
              {al.customerCode} · {al.model} ({al.machineCode})
            </div>
            <p className="t2 text-slate-600 flex items-start gap-1">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
              <span>{al.message}</span>
            </p>
            {perms?.resolveAlerts && (
              <Button className="w-full h-10 text-[13px] font-medium gap-1.5" onClick={() => handleResolveAlert(al.id)}>
                <CheckCircle2 className="w-4 h-4" />
                <span>Xác nhận đã xử lý</span>
              </Button>
            )}
          </div>
        ))
      )}
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-200 flex justify-center">
      {toastNode}
      {confirmNode}
      <div className="w-full max-w-md min-h-screen bg-slate-200 flex flex-col">
        {/* Sticky Mobile Header */}
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href={backHref}
              className="h-8 px-2 rounded-md border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Sổ CT</span>
            </Link>
            <div className="min-w-0 leading-tight">
              <div className="text-xs font-semibold text-slate-900 truncate">Counter Mobile</div>
              <div className="t3 text-slate-400 truncate">
                {me.user.full_name} · <span className="uppercase">{role}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {(isKtv || role === 'admin' || role === 'tech_admin') && (
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                title="Hướng dẫn cài đặt tại hiện trường"
                className="h-8 px-2 rounded-md border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:text-blue-700 text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5 text-blue-600" />
                <span>Hướng dẫn</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => loadAll(true)}
              disabled={refreshing}
              title="Tải lại"
              className="h-8 w-8 rounded-md border border-slate-200 bg-white inline-flex items-center justify-center text-slate-600 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-blue-600' : ''}`} />
            </button>
          </div>
        </header>

        {/* Body */}
        <main className="flex-1 p-2.5 pb-20 space-y-2.5">
          {/* Quick KPI strip for Admin/Tech/Staff */}
          {!isKtv && tab === 'primary' && data && (
            <div className="grid grid-cols-3 gap-2">
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                <div className="t3 uppercase text-slate-400 font-semibold">Online</div>
                <div className="text-sm font-bold text-emerald-700 tabular-nums">
                  {data.summary.onlinePrinters}/{data.summary.totalPrinters}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                <div className="t3 uppercase text-slate-400 font-semibold">B&amp;W kỳ</div>
                <div className="text-sm font-bold text-slate-900 tabular-nums">{fmtCrNum(data.summary.monthUsedBw)}</div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-2.5 text-center">
                <div className="t3 uppercase text-slate-400 font-semibold">Màu kỳ</div>
                <div className="text-sm font-bold text-indigo-700 tabular-nums">{fmtCrNum(data.summary.monthUsedColor)}</div>
              </div>
            </div>
          )}

          {!isKtv && tab === 'primary' && perms?.sendTelegram && (
            <Button variant="outline" size="sm" className="w-full h-9 gap-1.5 bg-white" onClick={handleTelegram}>
              <Send className="w-3.5 h-3.5" />
              <span>Gửi báo cáo kỳ {data?.summary.month} qua Telegram</span>
            </Button>
          )}

          {/* Role-specific tab bodies */}
          {isKtv ? (
            <>
              {tab === 'primary' && renderAgentsCards(true, true)}
              {tab === 'third' && renderPrintersCards(false)}
            </>
          ) : isStaff ? (
            <>
              {tab === 'primary' && renderPrintersCards(true)}
              {tab === 'second' && renderAgentsCards(false, true)}
              {tab === 'third' && renderAlertsList()}
            </>
          ) : (
            <>
              {tab === 'primary' && renderPrintersCards(true)}
              {tab === 'second' && renderAlertsList()}
              {tab === 'third' && renderAgentsCards(true, true)}
            </>
          )}
        </main>

        {/* Bottom Navigation Bar */}
        <nav
          className={`fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-white border-t border-slate-200 grid ${
            isKtv ? 'grid-cols-2' : 'grid-cols-3'
          } py-1.5 px-2 z-30`}
        >
          {navConfig.map((item) => {
            const Ic = item.icon
            const active = tab === item.k
            return (
              <button
                key={item.k}
                type="button"
                onClick={() => setTab(item.k)}
                className={[
                  'relative flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg cursor-pointer',
                  active ? (isKtv ? 'text-emerald-700 font-semibold' : 'text-blue-700 font-semibold') : 'text-slate-500',
                ].join(' ')}
              >
                <div className="relative">
                  <Ic className="w-4 h-4" />
                  {item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold inline-flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px]">{item.label}</span>
              </button>
            )
          })}
        </nav>
      </div>

      {/* Field installation guide modal for KTV */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[88dvh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <HelpCircle className="w-4 h-4 text-blue-600 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 truncate">
                  Hướng dẫn cài Agent tại khách hàng
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3.5 text-xs text-slate-700 leading-relaxed">
              {/* 2 mandatory rules */}
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1.5">
                <div className="font-semibold text-amber-900">2 nguyên tắc bắt buộc trước khi làm</div>
                <ol className="list-decimal pl-4 space-y-1 text-amber-900/90">
                  <li>
                    <strong>Tuyệt đối KHÔNG đăng nhập</strong> Sổ công tác / tài khoản KTV trên máy tính khách hàng. Mọi bước tạo mã làm trên <strong>điện thoại của KTV</strong>.
                  </li>
                  <li>
                    Chọn <strong>1 máy tính Windows</strong> bật thường xuyên và nằm <strong>cùng mạng LAN</strong> với máy photocopy (in được ra máy photo đó).
                  </li>
                </ol>
              </div>

              {/* Section A */}
              <div className="space-y-1.5">
                <div className="font-semibold text-slate-900">A. Quy trình cài đặt tại khách hàng (6 bước)</div>
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>
                    <strong>Trên điện thoại KTV:</strong> mở tab <strong>Cài Agent</strong> → gõ <strong>Mã máy</strong> trên phiếu công tác (hoặc tên khách) → bấm <strong>Lấy mã</strong> <span className="text-slate-500">(mã 6 số dùng 1 lần, hạn 10 phút)</span>.
                  </li>
                  <li>
                    <strong>Trên máy tính khách:</strong> mở trình duyệt <span className="text-slate-500">(ưu tiên Ẩn danh / Incognito)</span> → vào địa chỉ:
                    <div className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1.5">
                      <code className="font-mono text-[11px] font-medium text-blue-700 break-all">
                        {INSTALL_DISPLAY}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(INSTALL_URL)
                          notify('success', 'Đã copy link cài đặt.')
                        }}
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:text-blue-700 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Copy
                      </button>
                    </div>
                  </li>
                  <li>
                    Nhập <strong>6 số</strong> vừa tạo → bấm <strong>Xác thực</strong> → kiểm tra đúng tên đơn vị khách hàng.
                  </li>
                  <li>
                    Mời đại diện khách (Hành chính / IT) xem cam kết, điền <strong>tên Phòng ban</strong> <span className="text-slate-500">(không ghi SĐT cá nhân)</span>, tick <strong>Đồng ý</strong> → bấm <strong>Đồng ý &amp; Tải bộ cài 1-click</strong>.
                  </li>
                  <li>
                    Mở file <code className="font-mono bg-slate-100 px-1 rounded">CaiDat-Counter-….cmd</code> vừa tải, bấm đúp chạy:
                    <ul className="list-disc pl-4 mt-1 space-y-0.5 text-slate-600">
                      <li>Nếu Windows hiện bảng xanh <em>SmartScreen</em> → bấm <strong>More info</strong> → <strong>Run anyway</strong>.</li>
                      <li>Chờ màn hình báo <code className="font-mono bg-slate-100 px-1 rounded text-emerald-700">[DONE]</code> là xong, đóng cửa sổ đen và đóng tab trình duyệt khách.</li>
                    </ul>
                  </li>
                  <li>
                    <strong>Kiểm tra lại trên điện thoại KTV:</strong> sang tab <strong>Máy photo</strong>, bấm tải lại (↻) — thấy máy photo lên số counter là thành công.
                  </li>
                </ol>
              </div>

              {/* Section B */}
              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                <div className="font-semibold text-slate-900">B. Xử lý nhanh khi gặp cảnh báo / gỡ bỏ</div>
                <ul className="list-disc pl-4 space-y-1">
                  <li>
                    <strong>Báo Offline:</strong> kiểm tra máy tính cài Agent có tắt nguồn, mất mạng, hay bị phần mềm diệt virus chặn <code className="font-mono bg-slate-100 px-1 rounded">%LOCALAPPDATA%\PhotocopyCounterAgent\PhotocopyAgent.exe</code>. Nếu chuyển sang máy tính khác → lấy mã 6 số mới cài lại <span className="text-slate-500">(sẽ tự thay thế khóa máy cũ)</span>.
                  </li>
                  <li>
                    <strong>Báo Tụt counter:</strong> kiểm tra máy photo có vừa thay main/NVRAM hoặc reset counter không, báo Văn phòng rồi bấm <strong>Xác nhận đã xử lý</strong>.
                  </li>
                  <li>
                    <strong>Khách yêu cầu gỡ bỏ:</strong> mở <strong>Control Panel → Uninstall a program</strong> (hoặc <em>Settings → Apps</em>), chọn <strong>Photocopy Counter Agent</strong> → bấm <strong>Uninstall</strong> là tự dừng, xóa sạch tác vụ và thư mục cài đặt.
                  </li>
                </ul>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 shrink-0">
              <Button className="w-full h-10 text-sm font-medium" onClick={() => setGuideOpen(false)}>
                Đã hiểu
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 1-tap confirmation modal before issuing OTP (prevents fat-finger mistakes on phone!) */}
      {confirmOtp && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Xác nhận đúng điểm máy?</h3>
              <button
                type="button"
                onClick={() => setConfirmOtp(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
              <div>
                <Badge tone="blue">{confirmOtp.machineCode}</Badge>
              </div>
              <div className="text-sm font-semibold text-slate-900 leading-snug pt-0.5">
                {confirmOtp.customerName}
              </div>
              {confirmOtp.model && (
                <div className="text-xs text-slate-600">
                  Model: <strong>{confirmOtp.model}</strong>
                </div>
              )}
              <div className="text-xs text-slate-600">
                Vị trí: <strong>{confirmOtp.viTriDatMay || 'Chưa khai vị trí đặt máy'}</strong>
              </div>
            </div>
            {confirmOtp.alreadyInstalled && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-800">
                <b>Lưu ý:</b> Điểm này đã cài Agent. Tải bộ cài mới sẽ thay thế khóa của máy cũ.
              </div>
            )}
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                className="flex-1 h-10 text-xs font-medium"
                disabled={generatingOtp}
                onClick={() => setConfirmOtp(null)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                className="flex-1 h-10 text-xs font-medium"
                disabled={generatingOtp}
                onClick={executeConfirmedOtp}
              >
                {generatingOtp ? 'Đang tạo…' : 'Đúng máy này'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 1-tap Confirmation Modal before sending On-Demand scan (prevents accidental taps) */}
      {confirmOnDemand && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !sendingOnDemand) setConfirmOnDemand(null)
          }}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900">Xác nhận gửi lệnh đọc</div>
              <button
                type="button"
                disabled={sendingOnDemand}
                onClick={() => setConfirmOnDemand(null)}
                className="h-7 w-7 rounded-md hover:bg-slate-100 inline-flex items-center justify-center text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
              <div>
                <Badge tone="blue">{confirmOnDemand.customerCode}</Badge>
              </div>
              <div className="text-sm font-semibold text-slate-900 leading-snug pt-0.5">
                {confirmOnDemand.name}
              </div>
              {confirmOnDemand.model && (
                <div className="text-xs text-slate-600">
                  Model: <strong>{confirmOnDemand.model}</strong>
                </div>
              )}
              <div className="text-xs text-slate-600">
                Vị trí: <strong>{confirmOnDemand.viTriDatMay || 'Chưa khai vị trí đặt máy'}</strong>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {confirmOnDemand.agentStatus === 'offline'
                ? 'Máy khách hiện đang Offline — lệnh sẽ được xếp sẵn và Agent tự quét ngay khi máy khách bật lại.'
                : 'Agent trên máy khách sẽ tự nhận lệnh và quét counter ở nhịp tiếp theo (tối đa 15 phút).'}
              {isKtv &&
                (() => {
                  const cd = me?.onDemandLimits?.cooldownMinutes ?? 30
                  const dl = me?.onDemandLimits?.ktvDailyLimit ?? 10
                  const parts: string[] = []
                  if (cd > 0) parts.push(`Hồi chiêu ${cd} phút/trạm`)
                  if (dl > 0) parts.push(`tối đa ${dl} lượt/ngày`)
                  return parts.length > 0 ? ` (${parts.join(' · ')})` : ''
                })()}
            </p>
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                className="flex-1 h-10 text-xs font-medium"
                disabled={sendingOnDemand}
                onClick={() => setConfirmOnDemand(null)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                className="flex-1 h-10 text-xs font-medium gap-1.5"
                disabled={sendingOnDemand}
                onClick={executeConfirmedOnDemand}
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sendingOnDemand ? 'Đang gửi…' : 'Gửi lệnh đọc'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Big OTP Pairing Code Sheet for KTV at customer site */}
      {otpModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOtpModal(null)
          }}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 text-center space-y-3">
            <div className={`inline-block px-3 py-1 rounded-full text-white text-[11px] font-medium ${accentBg}`}>
              Mã cài 1 lần · Hạn 10 phút
            </div>
            <div className="text-sm font-semibold text-slate-900">
              {otpModal.customerCode} · {otpModal.name}
            </div>
            {otpModal.alreadyInstalled && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-800 text-left">
                <b>Lưu ý:</b> Điểm này đang có Agent chạy. Tải bộ cài mới sẽ thay thế khóa cũ (Agent cũ ngừng gửi).
              </div>
            )}
            <div className="py-4 px-3 rounded-xl bg-slate-50 border border-slate-200 text-4xl font-bold tracking-[0.25em] text-slate-900 tabular-nums">
              {otpModal.code}
            </div>
            <p className="t2 text-slate-500">
              Gõ 6 số này vào <strong>{INSTALL_DISPLAY}</strong> trên máy tính khách hàng.
            </p>
            <div className="flex gap-2 pt-1">
              <Button
                variant="outline"
                className="flex-1 h-10 text-[13px] font-medium gap-1.5"
                onClick={() => {
                  navigator.clipboard?.writeText(otpModal.code)
                  notify('success', 'Đã copy mã 6 số.')
                }}
              >
                <Copy className="w-4 h-4" />
                <span>Copy</span>
              </Button>
              <Button className="flex-1 h-10 text-[13px] font-medium" onClick={() => setOtpModal(null)}>
                Xong
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
