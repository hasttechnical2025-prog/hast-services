'use client'

import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  Bell,
  KeyRound,
  Printer as PrinterIcon,
  CheckCircle2,
  AlertTriangle,
  Play,
  Send,
  CheckCheck,
  Building2,
  Copy,
  RefreshCw,
  Plus,
  X,
  HelpCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, SearchInput, normVi, useToast } from '@/ui'
import { fmtCrDateTime, fmtCrNum, type CrAgentRow, type CrDashboardData, type CrMeData } from './types'

type MobileTab = 'primary' | 'second' | 'third'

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

  const [me, setMe] = useState<CrMeData | null>(null)
  const [data, setData] = useState<CrDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<MobileTab>('primary')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)

  const [otpModal, setOtpModal] = useState<{ code: string; name: string; customerCode: string; alreadyInstalled?: boolean } | null>(null)
  const [newSiteOpen, setNewSiteOpen] = useState(false)
  const [newSiteName, setNewSiteName] = useState('')
  const [newSiteAddress, setNewSiteAddress] = useState('')
  const [creatingSite, setCreatingSite] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [approveInput, setApproveInput] = useState<Record<string, string>>({})

  const loadAll = useCallback(async () => {
    setLoading(true)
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
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const role = me?.user.role || 'ktv'
  const perms = me?.permissions
  const isKtv = role === 'ktv'
  const isStaff = role === 'staff'
  const backHref = isKtv ? '/ktv' : role === 'admin' || role === 'tech_admin' ? '/m' : '/qlkt'

  const q = normVi(deferredSearch)

  const filteredPrinters = useMemo(() => {
    const list = data?.printers || []
    if (!q) return list
    return list.filter((p) => normVi(`${p.customerCode} ${p.customerName} ${p.machineCode} ${p.model} ${p.serial} ${p.ip}`).includes(q))
  }, [data?.printers, q])

  const activeAgents = useMemo(() => {
    const list = (data?.agents || []).filter((a) => a.status === 'active')
    if (!q) return list
    return list.filter((a) => normVi(`${a.customerCode} ${a.name} ${a.address}`).includes(q))
  }, [data?.agents, q])

  const pendingAgents = useMemo(() => (data?.agents || []).filter((a) => a.status === 'pending_approval'), [data?.agents])
  const openAlerts = useMemo(() => (data?.alerts || []).filter((a) => !a.resolved), [data?.alerts])

  const handleOtp = async (a: CrAgentRow) => {
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pairing', agentId: a.id }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi tạo mã')
      setOtpModal({
        code: j.data.code,
        name: a.name,
        customerCode: a.customerCode,
        alreadyInstalled: Boolean(j.data.alreadyInstalled),
      })
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo mã 6 số')
    }
  }

  const handleCreatePendingAndOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newSiteName.trim().length < 4 || creatingSite) return
    setCreatingSite(true)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_pending_pairing',
          name: newSiteName.trim(),
          address: newSiteAddress.trim(),
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Không tạo được điểm mới')
      setNewSiteOpen(false)
      setNewSiteName('')
      setNewSiteAddress('')
      setOtpModal({
        code: j.data.code,
        name: j.data.name,
        customerCode: j.data.customerCode || 'CHỜ GÁN MÃ',
        alreadyInstalled: false,
      })
      loadAll()
    } catch (err: unknown) {
      notify('error', err instanceof Error ? err.message : 'Lỗi tạo điểm mới')
    } finally {
      setCreatingSite(false)
    }
  }

  const handleOnDemand = async (a: CrAgentRow) => {
    const res = await fetch('/api/counter/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'on_demand', agentId: a.id }),
    })
    if (res.ok) notify('success', `Đã gửi lệnh đọc ngay tới ${a.customerCode}.`)
  }

  const handleResolveAlert = async (id: string) => {
    const res = await fetch('/api/counter/alerts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    if (res.ok) {
      notify('success', 'Đã xác nhận xử lý cảnh báo.')
      loadAll()
    }
  }

  const handleApproveSite = async (a: CrAgentRow) => {
    const code = (approveInput[a.id] || '').trim()
    if (!code) {
      notify('error', 'Nhập Mã KH trước khi duyệt.')
      return
    }
    const res = await fetch('/api/counter/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approve', agentId: a.id, customerCode: code }),
    })
    if (res.ok) {
      notify('success', `Đã duyệt & gán mã ${code}.`)
      loadAll()
    }
  }

  const handlePushSingle = async (serial: string) => {
    if (!data) return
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
    notify('success', 'Đã đẩy số counter sang Sổ công tác.')
    loadAll()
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
        { k: 'second' as MobileTab, label: 'Cảnh báo', icon: Bell, badge: openAlerts.length },
        { k: 'third' as MobileTab, label: 'Máy photo', icon: PrinterIcon, badge: 0 },
      ]
    : isStaff
      ? [
          { k: 'primary' as MobileTab, label: 'Chốt kỳ', icon: CheckCheck, badge: 0 },
          { k: 'second' as MobileTab, label: 'Khách hàng', icon: Building2, badge: 0 },
          { k: 'third' as MobileTab, label: 'Cảnh báo', icon: Bell, badge: openAlerts.length },
        ]
      : [
          { k: 'primary' as MobileTab, label: 'Tổng quan', icon: PrinterIcon, badge: 0 },
          { k: 'second' as MobileTab, label: 'Cần duyệt', icon: Bell, badge: openAlerts.length + pendingAgents.length },
          { k: 'third' as MobileTab, label: 'Khách & Agent', icon: Building2, badge: 0 },
        ]

  const renderAgentsCards = (showOtp: boolean, showOnDemand: boolean) => (
    <div className="space-y-2">
      <SearchInput value={search} onChange={setSearch} placeholder="Tìm Mã KH, tên đơn vị…" />
      {showOtp && perms?.downloadAgentConfig && (
        <Button
          variant="outline"
          size="sm"
          className="w-full bg-white border-dashed border-blue-300 text-blue-700"
          onClick={() => setNewSiteOpen(true)}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Khách mới chưa có mã · Tạo &amp; lấy OTP 6 số</span>
        </Button>
      )}
      {activeAgents.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
          Chưa có điểm khách hàng nào.
        </div>
      ) : (
        activeAgents.map((a) => (
          <div key={a.id} className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Badge tone="slate">{a.customerCode}</Badge>
                  <Badge tone={a.agentStatus === 'online' ? 'emerald' : a.agentStatus === 'offline' ? 'rose' : 'slate'}>
                    {a.agentStatus === 'online' ? 'Online' : a.agentStatus === 'offline' ? 'Offline' : 'Chưa cài'}
                  </Badge>
                </div>
                <div className="text-sm font-semibold text-slate-900 mt-1">{a.name}</div>
                <div className="t2 text-slate-500">Lịch: {a.scheduleLabel} · {a.printerCount} máy</div>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              {showOtp && perms?.downloadAgentConfig && (
                <Button size="sm" className="flex-1" onClick={() => handleOtp(a)}>
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Lấy mã 6 số</span>
                </Button>
              )}
              {showOnDemand && perms?.downloadAgentConfig && a.agentStatus === 'online' && (
                <Button variant="outline" size="sm" className="flex-1" onClick={() => handleOnDemand(a)}>
                  <Play className="w-3.5 h-3.5" />
                  <span>Đọc ngay</span>
                </Button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  )

  const renderPrintersCards = (showPush: boolean) => (
    <div className="space-y-2">
      <SearchInput value={search} onChange={setSearch} placeholder="Tìm Mã KH, mã máy, serial…" />
      {filteredPrinters.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
          Không có máy photocopy nào.
        </div>
      ) : (
        filteredPrinters.map((p) => (
          <div key={p.id} className="bg-white rounded-xl border border-slate-200 shadow-xs p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Badge tone={p.brand === 'Konica Minolta' ? 'blue' : p.brand === 'Fujifilm' ? 'teal' : p.brand === 'Epson' ? 'violet' : 'slate'}>
                    {p.brand === 'Konica Minolta' ? 'Konica' : p.brand}
                  </Badge>
                  <span className="t2 font-medium text-slate-500">{p.customerCode} · {p.machineCode}</span>
                </div>
                <Link href={`/counter/printers/${encodeURIComponent(p.serial)}`} className="text-sm font-semibold text-slate-900 block mt-0.5">
                  {p.model}
                </Link>
                <div className="t2 text-slate-500 truncate">{p.customerName}</div>
              </div>
              <Badge tone={p.closingStatus === 'synced_sct' ? 'emerald' : 'amber'}>
                {p.closingStatus === 'synced_sct' ? 'Đã đẩy' : 'Chờ chốt'}
              </Badge>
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
              <span className="t2 text-slate-400">Kỳ: +{fmtCrNum(p.monthUsage.usedTotal)} · {fmtCrDateTime(p.lastSeenAt)}</span>
              {showPush && perms?.closePeriod && p.closingStatus !== 'synced_sct' && (
                <Button size="sm" onClick={() => handlePushSingle(p.serial)}>
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Đẩy Sổ CT</span>
                </Button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  )

  const renderAlertsList = (includePendingApprovals: boolean) => (
    <div className="space-y-2.5">
      {includePendingApprovals && pendingAgents.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 px-1">Điểm mới KTV cài chờ gán Mã KH ({pendingAgents.length})</div>
          {pendingAgents.map((a) => (
            <div key={a.id} className="bg-white rounded-xl border border-amber-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">{a.name}</span>
                <Badge tone="amber">Chờ duyệt</Badge>
              </div>
              <div className="t2 text-slate-500">KTV: {a.consentKtv || '—'} · {a.printerCount} máy</div>
              {perms?.manageCustomers && (
                <div className="flex gap-1.5">
                  <input
                    value={approveInput[a.id] || ''}
                    onChange={(e) => setApproveInput((prev) => ({ ...prev, [a.id]: e.target.value }))}
                    placeholder="Nhập Mã KH (vd KH36301)…"
                    className="h-8 flex-1 px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                  <Button size="sm" onClick={() => handleApproveSite(a)}>Duyệt</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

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
              <Button size="sm" className="w-full" onClick={() => handleResolveAlert(al.id)}>
                <CheckCircle2 className="w-3.5 h-3.5" />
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
              onClick={loadAll}
              title="Tải lại"
              className="h-8 w-8 rounded-md border border-slate-200 bg-white inline-flex items-center justify-center text-slate-600 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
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
            <Button variant="outline" size="sm" className="w-full bg-white" onClick={handleTelegram}>
              <Send className="w-3.5 h-3.5" />
              <span>Gửi báo cáo kỳ {data?.summary.month} qua Telegram</span>
            </Button>
          )}

          {/* Role-specific tab bodies */}
          {isKtv ? (
            <>
              {tab === 'primary' && renderAgentsCards(true, false)}
              {tab === 'second' && renderAlertsList(false)}
              {tab === 'third' && renderPrintersCards(false)}
            </>
          ) : isStaff ? (
            <>
              {tab === 'primary' && renderPrintersCards(true)}
              {tab === 'second' && renderAgentsCards(false, true)}
              {tab === 'third' && renderAlertsList(false)}
            </>
          ) : (
            <>
              {tab === 'primary' && renderPrintersCards(true)}
              {tab === 'second' && renderAlertsList(true)}
              {tab === 'third' && renderAgentsCards(true, true)}
            </>
          )}
        </main>

        {/* Bottom Navigation Bar */}
        <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-white border-t border-slate-200 grid grid-cols-3 py-1.5 px-2 z-30">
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
                <div className="font-semibold text-slate-900">A. Khách ĐÃ CÓ trong danh sách (6 bước)</div>
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>
                    <strong>Trên điện thoại KTV:</strong> mở tab <strong>Cài Agent</strong> → tìm đúng khách → bấm <strong>Lấy mã 6 số</strong> <span className="text-slate-500">(dùng 1 lần, hạn 10 phút)</span>.
                  </li>
                  <li>
                    <strong>Trên máy tính khách:</strong> mở trình duyệt <span className="text-slate-500">(ưu tiên Ẩn danh / Incognito)</span> → vào địa chỉ:
                    <div className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1.5">
                      <code className="font-mono text-[11px] font-medium text-blue-700 break-all">
                        services.hasttech.app/counter/install
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText('https://services.hasttech.app/counter/install')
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
                <div className="font-semibold text-slate-900">B. Khách MỚI chưa có trong danh sách</div>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>
                    <strong>Trên điện thoại KTV:</strong> trong tab <strong>Cài Agent</strong>, bấm nút <strong>+ Khách mới chưa có mã · Tạo &amp; lấy OTP 6 số</strong> → nhập <strong>Tên đơn vị + địa chỉ (tương đối)</strong> → nhận ngay <strong>mã 6 số</strong>.
                  </li>
                  <li>
                    Làm tiếp từ <strong>Bước 2 → Bước 6</strong> ở mục A <span className="text-slate-500">(điểm mới tự gửi về Văn phòng duyệt &amp; gán Mã KH sau)</span>.
                  </li>
                </ol>
              </div>

              {/* Section C */}
              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                <div className="font-semibold text-slate-900">C. Xử lý nhanh khi gặp cảnh báo / gỡ bỏ</div>
                <ul className="list-disc pl-4 space-y-1">
                  <li>
                    <strong>Báo Offline:</strong> kiểm tra máy tính cài Agent có tắt nguồn, mất mạng, hay bị phần mềm diệt virus chặn <code className="font-mono bg-slate-100 px-1 rounded">C:\PhotocopyCounterAgent\PhotocopyAgent.exe</code>. Nếu chuyển sang máy tính khác → lấy mã 6 số mới cài lại <span className="text-slate-500">(sẽ tự thay thế khóa máy cũ)</span>.
                  </li>
                  <li>
                    <strong>Báo Tụt counter:</strong> kiểm tra máy photo có vừa thay main/NVRAM hoặc reset counter không, báo Văn phòng rồi bấm <strong>Xác nhận đã xử lý</strong>.
                  </li>
                  <li>
                    <strong>Khách yêu cầu gỡ bỏ:</strong> xóa thư mục <code className="font-mono bg-slate-100 px-1 rounded">C:\PhotocopyCounterAgent</code> và xóa tác vụ <code className="font-mono bg-slate-100 px-1 rounded">PhotocopyCounterAgent</code> trong Task Scheduler là sạch hoàn toàn.
                  </li>
                </ul>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 shrink-0">
              <Button size="sm" className="w-full" onClick={() => setGuideOpen(false)}>
                Đã hiểu · Đóng hướng dẫn
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Create new pending site + OTP modal (authenticated KTV/Tech/Admin only — never close on backdrop click) */}
      {newSiteOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Tạo điểm khách mới &amp; lấy mã 6 số</h3>
              <button
                type="button"
                onClick={() => setNewSiteOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="t2 text-slate-500">
              Điểm tạm sẽ gửi về hàng chờ để Văn phòng duyệt &amp; gán Mã KH. KTV dùng ngay mã 6 số để cài tại máy khách.
            </p>
            <form onSubmit={handleCreatePendingAndOtp} className="space-y-2.5">
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1">
                  Tên đơn vị / Điểm đặt máy <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  minLength={4}
                  value={newSiteName}
                  onChange={(e) => setNewSiteName(e.target.value)}
                  placeholder="VD: Công ty TNHH ABC — Cầu Giấy"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1">Địa chỉ tương đối (tùy chọn)</label>
                <input
                  value={newSiteAddress}
                  onChange={(e) => setNewSiteAddress(e.target.value)}
                  placeholder="VD: Cầu Giấy, Hà Nội hoặc tầng/tòa nhà…"
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <Button type="button" variant="outline" size="sm" className="flex-1" onClick={() => setNewSiteOpen(false)}>
                  Hủy
                </Button>
                <Button type="submit" size="sm" className="flex-1" disabled={creatingSite || newSiteName.trim().length < 4}>
                  {creatingSite ? 'Đang tạo…' : 'Tạo & Lấy OTP'}
                </Button>
              </div>
            </form>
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
              Gõ 6 số này vào <strong>/counter/install</strong> trên máy tính khách hàng.
            </p>
            <div className="flex gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                onClick={() => {
                  navigator.clipboard?.writeText(otpModal.code)
                  notify('success', 'Đã copy mã 6 số.')
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </Button>
              <Button size="sm" className="flex-1" onClick={() => setOtpModal(null)}>
                Xong
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
