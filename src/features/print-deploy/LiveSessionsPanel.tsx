'use client'

import React, { useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Loader2,
  MessageSquare,
  QrCode,
  Trash2,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, SearchInput, compareVi, normVi } from '@/ui'
import {
  buildZaloDeployMessage,
  formatCountdown,
  formatScanLocationLabel,
  formatVnDateTime,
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
}: {
  machine: PdMachineView
  sessionId: string
  canEdit: boolean
  onSaved: (machineId: string, displayName: string) => void
  notify: (type: 'success' | 'error', msg: string) => void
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
    return <span className="font-medium text-slate-800">{machine.displayName}</span>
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
        className="h-8 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 min-w-[135px] flex-1"
      />
      <Button
        type="button"
        size="sm"
        disabled={!isDirty || saving}
        onClick={handleSave}
        className={justSaved ? 'bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-100' : ''}
      >
        {saving ? (
          <Loader2 className="w-3 h-3 animate-spin" />
        ) : justSaved ? (
          <>
            <Check className="w-3 h-3" /> Đã lưu
          </>
        ) : (
          'Lưu'
        )}
      </Button>
    </div>
  )
}

export function LiveSessionsPanel({
  sessions,
  selectedId,
  onSelectId,
  installHost,
  permissions,
  onRefresh,
  notify,
}: {
  sessions: PdSessionView[]
  selectedId: string | null
  onSelectId: (id: string) => void
  installHost: string
  permissions: PdPermMap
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
      if (sortCol === 'reportedAt') {
        cmp = a.reportedAt.localeCompare(b.reportedAt)
      } else {
        cmp = compareVi(a[sortCol], b[sortCol])
      }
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
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-400">
        Hiện chưa có phiên triển khai nào đang chạy. Hãy chuyển sang tab <strong>Tạo phiên mới</strong> để sinh mã 4 số.
      </div>
    )
  }

  const shortCmd = buildShortPsCommand(installHost, active.shortCode)
  const portalUrl = `https://${installHost.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}/${active.shortCode}`
  const zaloMsg = buildZaloDeployMessage({
    installHost,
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

  const handleCloseSession = async () => {
    const ok = await confirm(
      `XÓA CỨNG (không thể hoàn tác) phiên ${active.shortCode}${active.siteLabel ? ` (${active.siteLabel})` : ''} cùng toàn bộ ${active.machines.length} máy PC đã báo cáo?\n\nHãy đảm bảo bạn đã tải đủ các file CSV cần thiết (Konica / Fujifilm / IP–MAC) trước khi đóng.`,
      { confirmLabel: 'Xóa cứng & Đóng phiên', danger: true }
    )
    if (!ok) return
    setBusyAction('close')
    try {
      const res = await fetch(`/api/deploy/sessions/${encodeURIComponent(active.id)}`, {
        method: 'DELETE',
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        notify('error', json.error || 'Không đóng được phiên.')
        return
      }
      notify('success', `Đã đóng và xóa sạch dữ liệu phiên ${active.shortCode}.`)
      await onRefresh()
    } catch {
      notify('error', 'Lỗi kết nối khi xóa phiên.')
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="space-y-4">
      {confirmNode}

      {/* Switcher khi có nhiều phiên đang chạy */}
      {sessions.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectId(s.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border whitespace-nowrap transition cursor-pointer ${
                s.id === active.id
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Mã {s.shortCode}
              {s.siteLabel ? ` · ${s.siteLabel}` : ''} ({s.machines.length} PC)
            </button>
          ))}
        </div>
      )}

      {/* Hero card */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-800">
                {active.siteLabel || `Phiên cài đặt #${active.shortCode}`}
              </h2>
              <Badge tone="emerald">● Đang hoạt động</Badge>
              <Badge tone="amber">
                <Clock className="w-3 h-3 mr-1" /> Còn {formatCountdown(active.expiresAt, nowMs)}
              </Badge>
              <Badge tone="slate">Tạo bởi: {active.createdByName}</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {active.printers.length > 0
                ? `${active.printers.length} máy in: ${active.printers.map((p) => `${p.printerName} (${p.ip})`).join(' · ')}`
                : 'Chỉ cài Scan SMB'}
              {active.scanConfig.enabled
                ? ` · Scan: ${formatScanLocationLabel(active.scanConfig.locationMode, active.scanConfig.customPath)} (${active.scanConfig.scanUser})`
                : ' · Scan: Tắt'}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyAction === 'extend'}
            onClick={handleExtend}
          >
            {busyAction === 'extend' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '+ Gia hạn 2h'}
          </Button>
        </div>

        <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-5 rounded-xl border-2 border-dashed border-blue-200 bg-slate-50 p-4 text-center">
            <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
              Mã phiên cài đặt (4 số)
            </div>
            <div className="font-mono text-4xl font-bold tracking-[0.25em] pl-[0.25em] text-blue-700 my-1.5">
              {active.shortCode}
            </div>
            <div className="text-xs text-slate-600 break-all">
              Mở trên máy khách: <span className="font-mono font-medium text-blue-700">{portalUrl}</span>
            </div>
          </div>

          <div className="md:col-span-7 space-y-2.5">
            <div className="text-xs font-medium text-slate-600">
              Lệnh cài nhanh 1 dòng (dán trực tiếp vào PowerShell — Win 10 &amp; Win 11 SAC)
            </div>
            <div className="rounded-lg bg-slate-900 text-slate-100 px-3 py-2.5 font-mono text-xs break-all select-all">
              {shortCmd}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                type="button"
                onClick={handleCopyCmd}
                className={copiedCmd ? 'bg-emerald-600 hover:bg-emerald-700' : ''}
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCmd ? 'Đã copy lệnh!' : 'Copy lệnh ngắn'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setZaloOpen(true)}>
                <MessageSquare className="w-3.5 h-3.5" /> Copy tin nhắn Zalo
              </Button>
              <Button type="button" variant="outline" onClick={handleOpenQr}>
                <QrCode className="w-3.5 h-3.5" /> Hiện QR Code
              </Button>
            </div>
            <p className="text-[11px] text-slate-500">
              Dán lệnh → Enter → bấm <strong>Yes</strong> UAC. Cửa sổ tự thu nhỏ chạy ngầm ~20 giây, KTV sang bàn khác ngay.
            </p>
          </div>
        </div>
      </section>

      {/* Reported machines + Export bar */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-800">Danh sách PC đã cài đặt</h2>
              <Badge tone="blue">{active.machines.length} máy</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Sửa <em>Tên hiển thị</em> rồi bấm <strong>Lưu</strong> trước khi xuất CSV nạp Address Book.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Tìm tên / IP / MAC…"
              className="w-48 sm:w-56"
            />
            <Badge tone="emerald">In OK: {printOkCount}/{active.machines.length}</Badge>
            {scanErrCount > 0 && <Badge tone="rose">Scan lỗi: {scanErrCount}</Badge>}
          </div>
        </div>

        {filteredMachines.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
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
                    <tr key={m.id} className={!m.printOk || (active.scanConfig.enabled && !m.scanOk) ? 'bg-rose-50/30' : 'hover:bg-slate-50'}>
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
            <div className="md:hidden divide-y divide-slate-100">
              {filteredMachines.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 space-y-2 ${!m.printOk || (active.scanConfig.enabled && !m.scanOk) ? 'bg-rose-50/40' : 'bg-white'}`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono text-xs font-medium text-slate-800">{m.hostname}</span>
                    <div className="flex items-center gap-1">
                      <Badge tone={m.printOk ? 'emerald' : 'rose'}>
                        {m.printOk ? 'In OK' : 'In lỗi'}
                      </Badge>
                      {active.scanConfig.enabled && (
                        <Badge tone={m.scanOk ? 'emerald' : 'rose'}>
                          {m.scanOk ? 'Scan OK' : 'Scan lỗi'}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {m.ipAddress || '—'} · {m.macAddress || '—'}
                    {m.localScanPath ? ` · ${m.localScanPath}` : ''}
                  </div>
                  {m.errorNote && <div className="text-[11px] text-rose-700">{m.errorNote}</div>}
                  <MachineNameEditor
                    machine={m}
                    sessionId={active.id}
                    canEdit={permissions.editMachineName}
                    onSaved={() => void onRefresh()}
                    notify={notify}
                  />
                  <div className="text-[10.5px] text-slate-400">
                    Báo cáo lúc: {formatVnDateTime(m.reportedAt)}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Export bar separated from Close & Wipe (Chốt #3a) */}
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
          {permissions.exportCsv ? (
            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex items-center gap-1.5 mr-1">
                <span className="text-xs font-medium text-slate-600">Địa chỉ CSV:</span>
                <div className="inline-flex bg-slate-200 p-0.5 rounded-md">
                  {(['hostname', 'ip'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void handleChangeAddrMode(m)}
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition ${
                        addrMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {m === 'hostname' ? 'Hostname' : 'IPv4'}
                    </button>
                  ))}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null || active.machines.length === 0}
                onClick={() => void handleExportCsv('km')}
              >
                {busyAction === 'csv-km' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                CSV Konica
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null || active.machines.length === 0}
                onClick={() => void handleExportCsv('ff')}
              >
                {busyAction === 'csv-ff' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                CSV Fujifilm
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyAction !== null || active.machines.length === 0}
                onClick={() => void handleExportCsv('dhcp')}
              >
                {busyAction === 'csv-dhcp' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                IP–MAC (DHCP)
              </Button>
            </div>
          ) : (
            <span className="text-xs text-slate-400">Chưa có quyền xuất CSV.</span>
          )}

          {permissions.closeSession && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void handleCloseSession()}
              className="border-rose-200 text-rose-600 hover:bg-rose-50 hover:border-rose-400"
            >
              {busyAction === 'close' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Đóng phiên &amp; Xóa sạch dữ liệu
            </Button>
          )}
        </div>
      </section>

      {/* Zalo modal */}
      {zaloOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZaloOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">Tin nhắn Zalo gửi khách</h3>
              <button
                type="button"
                onClick={() => setZaloOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <pre className="whitespace-pre-wrap text-xs leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3 font-sans text-slate-700">
                {zaloMsg}
              </pre>
              <p className="text-[11px] text-slate-500">
                Cố ý <strong>không đính kèm mật khẩu Scan</strong> trong nội dung tin nhắn.
              </p>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setZaloOpen(false)}>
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
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setQrDataUrl(null)}
        >
          <div
            className="w-full max-w-xs bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">QR mở trang cài đặt</h3>
              <button
                type="button"
                onClick={() => setQrDataUrl(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col items-center gap-2.5 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt={`QR ${portalUrl}`}
                className="w-52 h-52 rounded-lg border border-slate-200 p-1 bg-white"
              />
              <div className="font-mono text-xs font-medium text-blue-700 break-all">{portalUrl}</div>
            </div>
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <Button type="button" variant="outline" onClick={() => setQrDataUrl(null)}>
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
