'use client'

import React, { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Loader2,
  MessageSquare,
  Power,
  QrCode,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, SearchInput, compareVi, normVi } from '@/ui'
import {
  buildZaloDeployMessage,
  formatCountdown,
  formatRelativeMinutes,
  formatScanLocationLabel,
  formatVnDateTime,
  getSessionLastActivityIso,
  isSessionLikelyStale,
  type PdMachineView,
  type PdPermMap,
  type PdSessionView,
} from '@/lib/print-deploy'
import { buildShortPsCommand } from '@/lib/print-deploy-script'

type SortCol = 'displayName' | 'hostname' | 'ipAddress' | 'reportedAt'

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    try {
      return document.execCommand('copy')
    } finally {
      ta.remove()
    }
  }
}

function MachineNameEditor({
  machine,
  sessionId,
  canEdit,
  onSaved,
  notify,
  mobile = false,
}: {
  machine: PdMachineView
  sessionId: string
  canEdit: boolean
  onSaved: (machineId: string, displayName: string) => void
  notify: (type: 'success' | 'error', msg: string) => void
  mobile?: boolean
}) {
  const [draft, setDraft] = useState(machine.displayName)
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  useEffect(() => {
    setDraft(machine.displayName)
  }, [machine.id, machine.displayName])

  const trimmed = draft.trim()
  const isDirty = trimmed.length > 0 && trimmed !== machine.displayName.trim()

  if (!canEdit) {
    return (
      <span className={mobile ? 'text-[14.5px] font-medium text-slate-900' : 'font-medium text-slate-800'}>
        {machine.displayName}
      </span>
    )
  }

  const handleSave = async () => {
    if (!isDirty || saving) return
    setSaving(true)
    try {
      const res = await fetch(`/api/deploy/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ machineId: machine.id, displayName: trimmed }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        notify('error', json.error || 'Không lưu được tên hiển thị.')
        return
      }
      onSaved(machine.id, trimmed)
      setJustSaved(true)
      setTimeout(() => setJustSaved(false), 1500)
      notify('success', `Đã lưu tên hiển thị: ${trimmed}`)
    } catch {
      notify('error', 'Lỗi kết nối khi lưu tên PC.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={80}
        className={
          mobile
            ? 'h-[44px] px-3 rounded-xl border-[1.5px] border-slate-300 bg-white text-[14.5px] text-slate-900 outline-none focus:border-blue-600 flex-1 min-w-0'
            : 'h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 min-w-[135px] flex-1'
        }
      />
      <button
        type="button"
        disabled={!isDirty || saving}
        onClick={handleSave}
        className={`${
          mobile
            ? 'h-[44px] px-3.5 rounded-xl text-[14px]'
            : 'h-8 px-2.5 rounded-md text-xs'
        } font-semibold inline-flex items-center justify-center gap-1 shrink-0 transition cursor-pointer disabled:cursor-not-allowed ${
          justSaved
            ? 'bg-emerald-600 text-white'
            : 'bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white'
        }`}
      >
        {saving ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : justSaved ? (
          <>
            <Check className="w-3.5 h-3.5" /> Đã lưu
          </>
        ) : (
          'Lưu'
        )}
      </button>
    </div>
  )
}

export function LiveSessionsPanel({
  sessions,
  selectedId,
  onSelectId,
  installHost,
  permissions,
  canViewAll = false,
  openDetailSeq = 0,
  resetListSeq = 0,
  onRefresh,
  notify,
}: {
  sessions: PdSessionView[]
  selectedId: string | null
  onSelectId: (id: string) => void
  installHost: string
  permissions: PdPermMap
  canViewAll?: boolean
  openDetailSeq?: number
  resetListSeq?: number
  onRefresh: () => Promise<void>
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState<SortCol>('reportedAt')
  const [sortAsc, setSortAsc] = useState(false)
  const [addrMode, setAddrMode] = useState<'hostname' | 'ip'>('hostname')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [copiedCmd, setCopiedCmd] = useState(false)
  const [zaloOpen, setZaloOpen] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [mobileShowDetail, setMobileShowDetail] = useState(() => openDetailSeq > 0)

  useEffect(() => {
    if (openDetailSeq > 0) setMobileShowDetail(true)
  }, [openDetailSeq])

  useEffect(() => {
    if (resetListSeq > 0) setMobileShowDetail(false)
  }, [resetListSeq])

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const active = useMemo(() => {
    if (sessions.length === 0) return null
    return sessions.find((s) => s.id === selectedId) || sessions[0]
  }, [sessions, selectedId])

  useEffect(() => {
    if (active) {
      setAddrMode(active.scanConfig.addressMode || 'hostname')
      setSearch('')
    }
  }, [active?.id, active?.scanConfig.addressMode]) // eslint-disable-line react-hooks/exhaustive-deps

  const filteredMachines = useMemo(() => {
    if (!active) return []
    const q = normVi(search)
    const list = q
      ? active.machines.filter((m) =>
          normVi(`${m.displayName} ${m.hostname} ${m.ipAddress} ${m.macAddress} ${m.localScanPath}`).includes(q)
        )
      : [...active.machines]

    list.sort((a, b) => {
      let cmp = 0
      if (sortCol === 'reportedAt') cmp = a.reportedAt.localeCompare(b.reportedAt)
      else cmp = compareVi(a[sortCol], b[sortCol])
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [active, search, sortCol, sortAsc])

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) setSortAsc((v) => !v)
    else {
      setSortCol(col)
      setSortAsc(col !== 'reportedAt')
    }
  }

  if (!active) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl md:rounded-xl p-8 md:p-10 text-center text-[14px] md:text-sm text-slate-400">
        Hiện chưa có phiên triển khai nào đang chạy. Hãy chuyển sang mục <strong>Tạo phiên</strong> để sinh mã 4 số.
      </div>
    )
  }

  const cleanHost = installHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  const shortCmd = buildShortPsCommand(cleanHost, active.shortCode)
  const portalUrl = `https://${cleanHost}/${active.shortCode}`
  const zaloMsg = buildZaloDeployMessage({
    installHost: cleanHost,
    shortCode: active.shortCode,
    siteLabel: active.siteLabel,
    expiresAt: active.expiresAt,
  })
  const printOkCount = active.machines.filter((m) => m.printOk).length
  const scanErrCount = active.machines.filter((m) => !m.scanOk && active.scanConfig.enabled).length

  const handleCopyCmd = async () => {
    const ok = await copyTextSafe(shortCmd)
    if (ok) {
      setCopiedCmd(true)
      setTimeout(() => setCopiedCmd(false), 2500)
      notify('success', `Đã copy lệnh: ${shortCmd}`)
    }
  }

  const handleOpenQr = async () => {
    try {
      const url = await QRCode.toDataURL(portalUrl, { width: 260, margin: 2 })
      setQrDataUrl(url)
    } catch {
      notify('error', 'Không tạo được mã QR.')
    }
  }

  const handleChangeAddrMode = async (next: 'hostname' | 'ip') => {
    setAddrMode(next)
    try {
      await fetch(`/api/deploy/sessions/${encodeURIComponent(active.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ addressMode: next }),
      })
    } catch {
      /* giữ lựa chọn local để tải CSV */
    }
  }

  const handleExtend = async () => {
    setBusyAction('extend')
    try {
      const res = await fetch(`/api/deploy/sessions/${encodeURIComponent(active.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extendHours: 2 }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        notify('error', json.error || 'Không gia hạn được phiên.')
        return
      }
      notify('success', 'Đã gia hạn thêm 2 giờ.')
      await onRefresh()
    } catch {
      notify('error', 'Lỗi kết nối khi gia hạn.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleExportCsv = async (format: 'km' | 'ff' | 'dhcp') => {
    setBusyAction(`csv-${format}`)
    try {
      const res = await fetch(
        `/api/deploy/sessions/${encodeURIComponent(active.id)}/export?format=${format}&addressMode=${addrMode}&cleanup=0`,
        { cache: 'no-store' }
      )
      if (!res.ok) {
        const msg = await res.text().catch(() => '')
        notify('error', msg || 'Không xuất được file CSV.')
        return
      }
      const disp = res.headers.get('content-disposition') || ''
      const m = /filename="([^"]+)"/.exec(disp)
      const filename = m ? m[1] : `PrintDeploy-${format}-${active.shortCode}.csv`
      const blob = await res.blob()
      const objUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(objUrl), 5000)
      notify('success', `Đã tải ${filename} (giữ nguyên phiên).`)
    } catch {
      notify('error', 'Lỗi kết nối khi tải CSV.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleCloseSession = async (target: PdSessionView = active) => {
    const ok = await confirm(
      `ĐÓNG PHIÊN & XÓA SẠCH (không thể hoàn tác) phiên #${target.shortCode}${target.siteLabel ? ` (${target.siteLabel})` : ''} do ${target.createdByName} tạo cùng toàn bộ ${target.machines.length} máy PC đã báo cáo?\n\nMã 4 số sẽ ngừng hiệu lực ngay lập tức. Hãy đảm bảo đã tải đủ file CSV cần thiết trước khi đóng.`,
      { confirmLabel: 'Đóng & xóa sạch phiên', danger: true }
    )
    if (!ok) return
    setBusyAction(`close:${target.id}`)
    try {
      const res = await fetch(`/api/deploy/sessions/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        notify('error', json.error || 'Không đóng được phiên.')
        return
      }
      notify('success', `Đã đóng và xóa sạch dữ liệu phiên #${target.shortCode}.`)
      if (target.id === active.id && sessions.length > 2) {
        setMobileShowDetail(false)
      }
      await onRefresh()
    } catch {
      notify('error', 'Lỗi kết nối khi xóa phiên.')
    } finally {
      setBusyAction(null)
    }
  }

  const activeLastIso = getSessionLastActivityIso(active)
  const activeStale = isSessionLikelyStale(active, nowMs)
  const staleCount = sessions.filter((s) => isSessionLikelyStale(s, nowMs)).length
  // Mobile Master-Detail: khi có >= 2 phiên (quyền xem tất cả), tách riêng Danh sách -> Chi tiết.
  // Khi chỉ còn 1 phiên thì vào thẳng Chi tiết; PC luôn hiện song song 2 tầng (danh sách có cuộn gọn khi > 4 phiên).
  const mobileSplit = canViewAll && sessions.length >= 2
  const hideListOnMobile = mobileSplit && mobileShowDetail
  const hideDetailOnMobile = mobileSplit && !mobileShowDetail

  const handleOpenSession = (id: string) => {
    onSelectId(id)
    setMobileShowDetail(true)
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  return (
    <div className="space-y-3.5 md:space-y-4">
      {confirmNode}

      {/* Tổng quan tất cả phiên đang mở dành cho Admin / Tech Admin (PC: 2 tầng có cuộn gọn; Mobile >= 2 phiên: màn Danh sách riêng) */}
      {canViewAll ? (
        <section
          className={`bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden ${
            hideListOnMobile || sessions.length === 1 ? 'hidden md:block' : ''
          }`}
        >
          <div className="px-3.5 md:px-4 py-2.5 border-b border-slate-100 md:border-slate-200 flex items-center justify-between gap-2">
            <h2 className="text-[13px] md:text-xs font-semibold text-slate-800 uppercase tracking-wide whitespace-nowrap">
              {`Phiên đang mở (${sessions.length})`}
            </h2>
            {staleCount > 0 && (
              <Badge tone="amber" className="shrink-0">
                {`${staleCount} im ắng >30p`}
              </Badge>
            )}
          </div>
          <div className="divide-y divide-slate-100 md:max-h-[264px] md:overflow-y-auto">
            {sessions.map((s) => {
              const isSelected = s.id === active.id
              const lastIso = getSessionLastActivityIso(s)
              const stale = isSessionLikelyStale(s, nowMs)
              const closingThis = busyAction === `close:${s.id}`
              return (
                <div
                  key={s.id}
                  className={`px-3.5 md:px-4 py-2.5 flex items-center gap-2.5 transition ${
                    isSelected ? 'hover:bg-slate-50 md:bg-blue-50/75' : 'hover:bg-slate-50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenSession(s.id)}
                    className="min-w-0 flex-1 space-y-1 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`font-mono text-[12px] md:text-[11px] font-bold w-[52px] py-0.5 rounded-md text-center shrink-0 tabular-nums ${
                          isSelected
                            ? 'bg-slate-100 text-blue-700 md:bg-blue-600 md:text-white'
                            : 'bg-slate-100 text-blue-700'
                        }`}
                      >
                        {`#${s.shortCode}`}
                      </span>
                      <span
                        className={`text-[14px] md:text-xs font-semibold truncate ${
                          isSelected ? 'text-slate-900 md:text-blue-950' : 'text-slate-900'
                        }`}
                      >
                        {s.siteLabel || 'Chưa đặt nhãn'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11.5px] md:text-[11px] text-slate-500 min-w-0 flex-wrap">
                      <span className="font-medium text-slate-600 truncate max-w-[120px] md:max-w-none">
                        {s.createdByName}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span
                        className={`inline-flex items-center gap-1 whitespace-nowrap ${
                          stale ? 'text-amber-700 font-medium' : ''
                        }`}
                      >
                        {stale && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />}
                        {s.machines.length > 0
                          ? formatRelativeMinutes(lastIso, nowMs)
                          : 'Chưa có PC'}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="whitespace-nowrap tabular-nums">
                        {`Còn ${formatCountdown(s.expiresAt, nowMs)}`}
                      </span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone="blue" className="min-w-[52px] justify-center tabular-nums">
                      {`${s.machines.length} PC`}
                    </Badge>
                    {permissions.closeSession && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleCloseSession(s)}
                        aria-label={`Đóng phiên #${s.shortCode}`}
                        title={`Đóng & xóa sạch dữ liệu phiên #${s.shortCode}`}
                        className="h-8 md:h-7 px-2 md:px-2.5 rounded-lg md:rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[12px] md:text-[11px] font-semibold inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {closingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Power className="w-3.5 h-3.5" />
                        )}
                        <span className="md:hidden">Đóng</span>
                        <span className="hidden md:inline">Đóng phiên</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : (
        /* Switcher gọn cho KTV khi tự mở > 1 phiên */
        sessions.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelectId(s.id)}
                className={`h-9 md:h-8 px-3.5 md:px-3 rounded-full text-[13px] md:text-xs font-semibold md:font-medium border whitespace-nowrap transition cursor-pointer ${
                  s.id === active.id
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {s.shortCode}
                {s.siteLabel ? ` · ${s.siteLabel}` : ''} ({s.machines.length} PC)
              </button>
            ))}
          </div>
        )
      )}

      {/* Mobile detail back bar (chỉ hiện khi có >= 2 phiên và đang xem chi tiết 1 phiên) */}
      {mobileSplit && mobileShowDetail && (
        <div className="md:hidden flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMobileShowDetail(false)}
            className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer py-0.5"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{`Tất cả phiên (${sessions.length})`}</span>
          </button>
          <span className="font-mono text-[12px] font-bold text-slate-500">
            {`#${active.shortCode}`}
          </span>
        </div>
      )}

      {/* Hero card */}
      <section
        className={`bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden ${
          hideDetailOnMobile ? 'hidden md:block' : ''
        }`}
      >
        <div className="px-3.5 md:px-4 py-3 border-b border-slate-100 md:border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] md:text-sm font-semibold text-slate-900 md:text-slate-800 truncate min-w-0">
              {active.siteLabel || `Phiên cài đặt #${active.shortCode}`}
            </h2>
            <div className="flex items-center gap-2 shrink-0">
              <Badge tone="amber" className="text-[12px] md:text-[11px] tabular-nums gap-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>{formatCountdown(active.expiresAt, nowMs)}</span>
              </Badge>
              <button
                type="button"
                disabled={busyAction === 'extend'}
                onClick={handleExtend}
                className="hidden md:inline-flex h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 items-center gap-1 cursor-pointer"
              >
                {busyAction === 'extend' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '+ Gia hạn 2h'}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[12px] md:text-[11.5px] text-slate-500">
            <span className="font-medium text-slate-700">{active.createdByName}</span>
            <span className="text-slate-300">·</span>
            <span className="whitespace-nowrap">
              {active.machines.length > 0
                ? `PC cuối ${formatRelativeMinutes(activeLastIso, nowMs)}`
                : `Tạo ${formatRelativeMinutes(active.createdAt, nowMs)}`}
            </span>
            {activeStale && (
              <Badge tone="amber" className="text-[10.5px] py-0 px-2">
                Im ắng &gt;30p
              </Badge>
            )}
          </div>

          <p className="text-[12px] md:text-[11.5px] text-slate-500 leading-snug">
            {active.printers.length > 0
              ? active.printers.map((p) => `${p.printerName} (${p.ip})`).join(' · ')
              : 'Chỉ cài Scan SMB'}
            {active.scanConfig.enabled
              ? ` · Scan: ${formatScanLocationLabel(active.scanConfig.locationMode, active.scanConfig.customPath)}`
              : ' · Scan: Tắt'}
          </p>
        </div>

        <div className="p-3.5 md:p-4 grid grid-cols-1 md:grid-cols-12 gap-3.5 md:gap-4 items-center">
          <div className="md:col-span-5 rounded-2xl md:rounded-xl border-[1.5px] border-dashed border-blue-300 bg-slate-50 p-3.5 md:p-4 text-center">
            <div className="text-[12px] md:text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Mã phiên cài đặt (4 số)
            </div>
            <div className="font-mono text-[42px] md:text-4xl font-bold tracking-[0.25em] pl-[0.25em] text-blue-700 leading-tight my-1">
              {active.shortCode}
            </div>
            <div className="font-mono text-[13px] md:text-xs font-semibold md:font-medium text-blue-700 break-all">
              {cleanHost}/{active.shortCode}
            </div>
          </div>

          <div className="md:col-span-7 space-y-2.5">
            <div className="hidden md:block text-xs font-medium text-slate-600">
              Lệnh cài nhanh 1 dòng (dán trực tiếp vào PowerShell — Win 10 &amp; Win 11 SAC)
            </div>
            <div className="rounded-xl md:rounded-lg bg-slate-900 text-slate-100 px-3 py-2.5 font-mono text-[13.5px] md:text-xs text-center md:text-left break-all select-all">
              {shortCmd}
            </div>
            <div className="grid grid-cols-2 md:flex md:flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyCmd}
                className={`col-span-2 md:col-span-1 h-[50px] md:h-9 md:px-4 rounded-2xl md:rounded-md text-white text-[15.5px] md:text-xs font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer ${
                  copiedCmd
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-700'
                }`}
              >
                {copiedCmd ? <Check className="w-4 h-4 md:w-3.5 md:h-3.5" /> : <Copy className="w-4 h-4 md:w-3.5 md:h-3.5" />}
                <span>{copiedCmd ? 'Đã copy! Dán PowerShell → Enter' : 'Copy lệnh cài nhanh'}</span>
              </button>
              <button
                type="button"
                onClick={() => setZaloOpen(true)}
                className="h-[44px] md:h-9 px-3 rounded-xl md:rounded-md border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-[14px] md:text-xs font-medium text-slate-800 md:text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 md:w-3.5 md:h-3.5" />
                <span>Gửi Zalo</span>
              </button>
              <button
                type="button"
                onClick={handleOpenQr}
                className="h-[44px] md:h-9 px-3 rounded-xl md:rounded-md border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-[14px] md:text-xs font-medium text-slate-800 md:text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-4 h-4 md:w-3.5 md:h-3.5" />
                <span>Mã QR</span>
              </button>
            </div>
            <p className="hidden md:block text-[11px] text-slate-500">
              Dán lệnh → Enter → bấm <strong>Yes</strong> UAC. Cửa sổ tự thu nhỏ chạy ngầm ~20 giây, KTV sang bàn khác ngay.
            </p>
          </div>
        </div>
      </section>

      {/* Reported machines + Export bar */}
      <section
        className={`bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden ${
          hideDetailOnMobile ? 'hidden md:block' : ''
        }`}
      >
        <div className="px-3.5 md:px-4 py-3 border-b border-slate-100 md:border-slate-200 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[15px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
              PC đã cài đặt
            </h2>
            <Badge tone="blue" className="text-[12px] md:text-[11px]">
              {`${active.machines.length} máy`}
            </Badge>
            <Badge tone="emerald" className="hidden sm:inline-flex">
              {`In OK: ${printOkCount}/${active.machines.length}`}
            </Badge>
            {scanErrCount > 0 && <Badge tone="rose">{`Scan lỗi: ${scanErrCount}`}</Badge>}
          </div>

          <button
            type="button"
            disabled={busyAction === 'extend'}
            onClick={handleExtend}
            className="md:hidden text-[13.5px] font-semibold text-blue-600 cursor-pointer"
          >
            {busyAction === 'extend' ? 'Đang gia hạn…' : '+ Gia hạn 2h'}
          </button>

          {/* PC luôn hiện ô tìm khi có máy; Mobile chỉ hiện khi >= 4 máy để gọn màn */}
          {active.machines.length > 0 && (
            <div className={`${active.machines.length < 4 ? 'hidden md:block' : 'w-full md:w-56'}`}>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Tìm tên PC / IP / MAC…"
                inputClassName="h-[44px] md:h-9 text-[15px] md:text-xs rounded-xl md:rounded-md"
              />
            </div>
          )}
        </div>

        {filteredMachines.length === 0 ? (
          <div className="p-8 text-center text-[14px] md:text-sm text-slate-400">
            {active.machines.length === 0
              ? 'Đang chờ máy tính khách chạy lệnh cài đặt và gửi báo cáo về…'
              : 'Không có máy tính nào khớp từ khóa tìm kiếm.'}
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-semibold uppercase text-slate-500 select-none">
                  <tr>
                    {(
                      [
                        ['displayName', 'Tên hiển thị'],
                        ['hostname', 'Hostname'],
                        ['ipAddress', 'IPv4'],
                      ] as const
                    ).map(([col, label]) => (
                      <th
                        key={col}
                        onClick={() => toggleSort(col)}
                        className="px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap"
                      >
                        <span className="inline-flex items-center gap-1">
                          {label}
                          {sortCol === col &&
                            (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                        </span>
                      </th>
                    ))}
                    <th className="px-3 py-2.5 whitespace-nowrap">MAC</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Thư mục Scan</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Trạng thái</th>
                    <th
                      onClick={() => toggleSort('reportedAt')}
                      className="px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap"
                    >
                      <span className="inline-flex items-center gap-1">
                        Lúc
                        {sortCol === 'reportedAt' &&
                          (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredMachines.map((m) => (
                    <tr
                      key={m.id}
                      className={!m.printOk || (active.scanConfig.enabled && !m.scanOk) ? 'bg-rose-50/30' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3 py-2 min-w-[210px]">
                        <MachineNameEditor
                          machine={m}
                          sessionId={active.id}
                          canEdit={permissions.editMachineName}
                          onSaved={() => void onRefresh()}
                          notify={notify}
                        />
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-slate-800 whitespace-nowrap">{m.hostname}</td>
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">{m.ipAddress || '—'}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">{m.macAddress || '—'}</td>
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">{m.localScanPath || '—'}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1 flex-wrap">
                          <Badge tone={m.printOk ? 'emerald' : 'rose'}>
                            {m.printOk ? 'In OK' : 'In lỗi'}
                          </Badge>
                          {active.scanConfig.enabled && (
                            <Badge tone={m.scanOk ? 'emerald' : 'rose'}>
                              {m.scanOk ? 'Scan OK' : 'Scan lỗi'}
                            </Badge>
                          )}
                        </div>
                        {m.errorNote && (
                          <div className="text-[11px] text-rose-700 mt-1 max-w-xs">{m.errorNote}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-500 whitespace-nowrap">
                        {formatVnDateTime(m.reportedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden p-3 space-y-2.5">
              {filteredMachines.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl border p-3 space-y-2 ${
                    !m.printOk || (active.scanConfig.enabled && !m.scanOk)
                      ? 'border-rose-200 bg-rose-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono text-[14px] font-semibold text-slate-900">{m.hostname}</span>
                    <div className="flex items-center gap-1">
                      <Badge tone={m.printOk ? 'emerald' : 'rose'} className="text-[11.5px]">
                        {m.printOk ? 'In OK' : 'In lỗi'}
                      </Badge>
                      {active.scanConfig.enabled && (
                        <Badge tone={m.scanOk ? 'emerald' : 'rose'} className="text-[11.5px]">
                          {m.scanOk ? 'Scan OK' : 'Scan lỗi'}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-[12.5px] text-slate-500">
                    {m.ipAddress || '—'}
                    {m.localScanPath ? ` · ${m.localScanPath}` : ''}
                  </div>
                  {m.errorNote && <div className="text-[13px] text-rose-700">{m.errorNote}</div>}
                  <MachineNameEditor
                    machine={m}
                    sessionId={active.id}
                    canEdit={permissions.editMachineName}
                    onSaved={() => void onRefresh()}
                    notify={notify}
                    mobile
                  />
                </div>
              ))}
            </div>
          </>
        )}

        {/* Export bar separated from Close & Wipe (Chốt #3a) */}
        <div className="p-3.5 md:px-4 md:py-3 border-t border-slate-200 bg-slate-50 space-y-3 md:space-y-0 md:flex md:items-center md:justify-between md:gap-3 md:flex-wrap">
          {permissions.exportCsv ? (
            <div className="space-y-2.5 md:space-y-0 md:flex md:items-center md:gap-2 md:flex-wrap">
              <div className="flex items-center justify-between md:justify-start gap-2 md:mr-1">
                <span className="text-[13.5px] md:text-xs font-medium text-slate-700 md:text-slate-600">
                  Địa chỉ CSV:
                </span>
                <div className="inline-flex bg-slate-200 p-0.5 rounded-lg md:rounded-md">
                  {(['hostname', 'ip'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void handleChangeAddrMode(m)}
                      className={`h-8 md:h-auto px-3 md:px-2 md:py-1 rounded-md text-[13px] md:text-[11px] font-semibold md:font-medium cursor-pointer transition ${
                        addrMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {m === 'hostname' ? 'Hostname' : 'IPv4'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="md:hidden text-[12.5px] font-medium text-slate-500">
                Tải file CSV (giữ nguyên phiên):
              </div>

              <div className="grid grid-cols-3 gap-2 md:flex md:items-center md:gap-2">
                {(
                  [
                    ['km', 'Konica', 'CSV Konica'],
                    ['ff', 'Fujifilm', 'CSV Fujifilm'],
                    ['dhcp', 'IP–MAC', 'IP–MAC (DHCP)'],
                  ] as const
                ).map(([fmt, mobLabel, pcLabel]) => (
                  <button
                    key={fmt}
                    type="button"
                    disabled={busyAction !== null || active.machines.length === 0}
                    onClick={() => void handleExportCsv(fmt)}
                    className="h-[44px] md:h-8 px-2 md:px-2.5 rounded-xl md:rounded-md border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 disabled:opacity-45 text-[14px] md:text-xs font-medium text-slate-800 md:text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {busyAction === `csv-${fmt}` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="hidden md:inline w-3.5 h-3.5" />
                    )}
                    <span className="md:hidden">{mobLabel}</span>
                    <span className="hidden md:inline">{pcLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <span className="text-[13px] md:text-xs text-slate-400">Chưa có quyền xuất CSV.</span>
          )}

          {permissions.closeSession && (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleCloseSession()}
              className="w-full md:w-auto h-[44px] md:h-8 px-3 rounded-xl md:rounded-md border border-rose-200 bg-white hover:bg-rose-50 active:bg-rose-50 hover:border-rose-400 disabled:opacity-50 text-[14px] md:text-xs font-semibold text-rose-600 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {busyAction === `close:${active.id}` ? (
                <Loader2 className="w-4 h-4 md:w-3.5 md:h-3.5 animate-spin" />
              ) : (
                <Power className="w-4 h-4 md:w-3.5 md:h-3.5" />
              )}
              <span>Đóng phiên &amp; Xóa sạch dữ liệu</span>
            </button>
          )}
        </div>
      </section>

      {/* Zalo modal (Bottom sheet on Mobile, centered modal on PC) */}
      {zaloOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
          onClick={() => setZaloOpen(false)}
        >
          <div
            className="w-full md:max-w-md bg-white rounded-t-3xl md:rounded-xl border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-[15.5px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
                Tin nhắn Zalo gửi khách
              </h3>
              <button
                type="button"
                onClick={() => setZaloOpen(false)}
                className="w-9 h-9 md:w-7 md:h-7 rounded-xl md:rounded bg-slate-100 md:bg-transparent text-slate-500 hover:text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <pre className="whitespace-pre-wrap text-[13.5px] md:text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-xl md:rounded-lg p-3 font-sans text-slate-700">
                {zaloMsg}
              </pre>
              <p className="text-[12px] md:text-[11px] text-slate-500">
                Cố ý <strong>không đính kèm mật khẩu Scan</strong> trong nội dung tin nhắn.
              </p>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setZaloOpen(false)}
                className="flex-1 md:flex-none h-[44px] md:h-8 text-[14px] md:text-xs"
              >
                Đóng
              </Button>
              <Button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafe(zaloMsg)
                  if (ok) {
                    notify('success', 'Đã copy tin nhắn Zalo!')
                    setZaloOpen(false)
                  }
                }}
                className="flex-[1.4] md:flex-none h-[44px] md:h-8 text-[14px] md:text-xs"
              >
                <Copy className="w-3.5 h-3.5" /> Copy tin nhắn
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* QR modal */}
      {qrDataUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
          onClick={() => setQrDataUrl(null)}
        >
          <div
            className="w-full md:max-w-xs bg-white rounded-t-3xl md:rounded-xl border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-[15.5px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
                QR mở trang cài đặt
              </h3>
              <button
                type="button"
                onClick={() => setQrDataUrl(null)}
                className="w-9 h-9 md:w-7 md:h-7 rounded-xl md:rounded bg-slate-100 md:bg-transparent text-slate-500 hover:text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col items-center gap-3 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt={`QR ${portalUrl}`}
                className="w-52 h-52 rounded-xl border border-slate-200 p-1.5 bg-white"
              />
              <div className="font-mono text-[14px] md:text-xs font-semibold md:font-medium text-blue-700 break-all">
                {portalUrl}
              </div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setQrDataUrl(null)}
                className="w-full md:w-auto h-[44px] md:h-8 text-[14px] md:text-xs"
              >
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
