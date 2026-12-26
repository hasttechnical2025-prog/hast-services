'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Link2, Loader2, Save, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, useDirtyState, useToast } from '@/ui'
import { normDirtyText } from '@/lib/dirty-state'
import { formatDisplaySerial } from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'
import { fmtCrDate, fmtCrDateTime, fmtCrNum, type CrPrinterDetails, type CrPrinterRow } from './types'
import { ConsumablesCard } from './ConsumablesWidgets'

interface DetailPrinter {
  id: string
  serial: string
  khachHangId: string | null
  customerCode: string
  customerName: string
  machineCode: string
  brand: string
  model: string
  fullModel: string
  ip: string
  location: string
  isColor?: boolean
  total: number
  bw: number
  color: number
  details: CrPrinterDetails
  anomalyNote: string | null
  lastSeenAt: string
}

interface DetailHistoryRow {
  date: string
  total: number
  bw: number
  color: number
  deltaTotal: number
  ip: string
  anomaly: string | null
  syncedSctMonth: string | null
}

interface DetailPayload {
  printer: DetailPrinter
  history: DetailHistoryRow[]
}

function fromCachedRow(p: CrPrinterRow): DetailPrinter {
  return {
    id: p.id,
    serial: p.serial,
    khachHangId: p.khachHangId,
    customerCode: p.customerCode,
    customerName: p.customerName,
    machineCode: p.machineCode,
    brand: p.brand,
    model: p.model,
    fullModel: p.fullModel,
    ip: p.ip,
    location: p.location,
    isColor: p.isColor,
    total: p.total,
    bw: p.bw,
    color: p.color,
    details: p.details || {},
    anomalyNote: p.anomalyNote,
    lastSeenAt: p.lastSeenAt,
  }
}

function PrinterDetailContent({ serial }: { serial: string }) {
  const { me, dashboard, loadDashboard, patchDashboard } = useCrSession()
  const router = useRouter()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  // Seed tức thì (0ms) từ cache dashboard để không bao giờ trắng màn hình khi bấm từ Danh sách máy
  const cachedRow = useMemo(
    () => dashboard?.printers.find((p) => p.serial === serial) || null,
    [dashboard?.printers, serial]
  )

  const [detail, setDetail] = useState<DetailPayload | null>(null)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  // Modal Thiết lập & Liên kết Sổ công tác
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [khachHangId, setKhachHangId] = useState('')
  const [machineCode, setMachineCode] = useState('')
  const [location, setLocation] = useState('')

  const settingsDraft = useMemo(
    () => ({ khachHangId, machineCode, location }),
    [khachHangId, machineCode, location]
  )
  const settingsDirty = useDirtyState(settingsDraft, {
    normalize: (d) => ({
      khachHangId: normDirtyText(d.khachHangId),
      machineCode: normDirtyText(d.machineCode),
      location: normDirtyText(d.location),
    }),
  })
  const { setSaving } = settingsDirty

  const sctMachines = dashboard?.sctMachines || []

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setHistoryLoading(true)
      try {
        const detRes = await fetch(`/api/counter/printers/${encodeURIComponent(serial)}`, { cache: 'no-store' })
        const detJson = await detRes.json().catch(() => ({}))
        if (detRes.status === 404) {
          setNotFound(true)
          setDetail(null)
          return
        }
        if (detRes.ok && detJson.data) {
          setNotFound(false)
          setDetail(detJson.data)
        }
      } finally {
        if (!silent) setHistoryLoading(false)
      }
    },
    [serial]
  )

  useEffect(() => {
    setDetail(null)
    setNotFound(false)
    loadData(false)
    if (!dashboard) void loadDashboard({ silent: true })
  }, [loadData]) // eslint-disable-line react-hooks/exhaustive-deps

  const printer: DetailPrinter | null = detail?.printer || (cachedRow ? fromCachedRow(cachedRow) : null)
  const history = detail?.history || []

  const openSettingsModal = () => {
    if (!printer) return
    const initial = {
      khachHangId: printer.khachHangId || '',
      machineCode: printer.machineCode === '—' ? '' : printer.machineCode,
      location: printer.location || '',
    }
    setKhachHangId(initial.khachHangId)
    setMachineCode(initial.machineCode)
    setLocation(initial.location)
    settingsDirty.setBaseline(initial)
    setSettingsOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!settingsDirty.canSave) return
    setSaving(true)
    try {
      const cleanKhachHangId = khachHangId.trim()
      const cleanMachineCode = machineCode.trim()
      const cleanLocation = location.trim()
      const res = await fetch(`/api/counter/printers/${encodeURIComponent(serial)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          khachHangId: cleanKhachHangId || null,
          machineCode: cleanMachineCode,
          location: cleanLocation,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu thông tin')
      settingsDirty.markSaved(
        { khachHangId: cleanKhachHangId, machineCode: cleanMachineCode, location: cleanLocation },
        { flash: false }
      )
      notify('success', 'Đã lưu liên kết Sổ công tác & vị trí máy.')
      setSettingsOpen(false)
      await loadData(true)
      void loadDashboard({ silent: true })
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    const ok = await confirm(
      `Xóa máy Serial ${serial} và toàn bộ lịch sử counter? Hành động không hoàn tác.`,
      { confirmLabel: 'Xác nhận xóa', danger: true }
    )
    if (!ok) return
    const res = await fetch(`/api/counter/printers/${encodeURIComponent(serial)}`, { method: 'DELETE' })
    if (res.ok) {
      setSettingsOpen(false)
      patchDashboard((prev) => ({
        ...prev,
        printers: prev.printers.filter((p) => p.serial !== serial),
      }))
      notify('success', 'Đã xóa máy photocopy.')
      router.push('/counter/counters')
    } else {
      const json = await res.json().catch(() => ({}))
      notify('error', json.error || 'Lỗi xóa máy')
    }
  }

  // Trường hợp F5 trực tiếp link khi cache dashboard chưa tải xong
  if (!printer && historyLoading) {
    return (
      <div className="space-y-2 animate-pulse">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
          <div className="h-5 w-64 rounded bg-slate-200" />
          <div className="h-3.5 w-96 max-w-full rounded bg-slate-100" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white rounded-xl border border-slate-200 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="p-3.5 space-y-2">
              <div className="h-3 w-24 rounded bg-slate-100" />
              <div className="h-6 w-20 rounded bg-slate-200" />
              <div className="h-3 w-32 rounded bg-slate-100" />
            </div>
          ))}
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 h-36" />
        <div className="bg-white rounded-xl border border-slate-200 p-4 h-48" />
      </div>
    )
  }

  if (notFound || !printer) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3">
        <p className="text-sm text-slate-500">Không tìm thấy máy photocopy Serial {serial}.</p>
        <Link href="/counter/counters">
          <Button variant="outline" size="sm">Về Danh sách máy</Button>
        </Link>
      </div>
    )
  }

  const d = printer.details || {}
  const displaySerial = formatDisplaySerial(printer.serial, printer.brand)

  const connState = cachedRow?.connectionState || (Date.now() - new Date(printer.lastSeenAt).getTime() <= 45 * 60 * 1000 ? 'online' : 'offline')
  const connBadge: { label: string; tone: 'emerald' | 'amber' | 'rose' | 'slate'; dot: string } =
    connState === 'online'
      ? { label: 'Online', tone: 'emerald', dot: 'bg-emerald-500' }
      : connState === 'agent_offline'
        ? { label: 'Agent Offline', tone: 'amber', dot: 'bg-amber-500' }
        : connState === 'missing_in_lan'
          ? { label: 'Không thấy LAN', tone: 'rose', dot: 'bg-rose-500' }
          : { label: 'Offline', tone: 'slate', dot: 'bg-slate-400' }

  const brandTone =
    printer.brand === 'Konica Minolta'
      ? 'blue'
      : printer.brand === 'Fujifilm'
        ? 'teal'
        : printer.brand === 'Epson'
          ? 'violet'
          : 'slate'

  const isSyncedSct = cachedRow ? cachedRow.closingStatus === 'synced_sct' : Boolean(history[0]?.syncedSctMonth)
  const monthUsage = cachedRow?.monthUsage

  // Phân tách Copy / In / Khổ lớn A3 ngay dưới từng chỉ số Counter tương ứng (KHÔNG có dấu ":" sau Khổ lớn A3)
  const totalSub = d.largeTotal !== undefined ? `Khổ lớn A3 ${fmtCrNum(d.largeTotal)}` : ''
  const bwSubParts = [
    d.copyBw !== undefined ? `Copy ${fmtCrNum(d.copyBw)}` : null,
    d.printBw !== undefined ? `In ${fmtCrNum(d.printBw)}` : null,
    d.largeBw !== undefined ? `A3 ${fmtCrNum(d.largeBw)}` : null,
  ].filter(Boolean)
  const colorSubParts = [
    d.copyColor !== undefined ? `Copy ${fmtCrNum(d.copyColor)}` : null,
    d.printColor !== undefined ? `In ${fmtCrNum(d.printColor)}` : null,
    d.largeColor !== undefined ? `A3 ${fmtCrNum(d.largeColor)}` : null,
  ].filter(Boolean)

  const canManage = Boolean(me?.permissions.editMachineMeta || me?.permissions.deleteRecords)
  const customerDisplay =
    printer.machineCode && printer.machineCode !== '—'
      ? `${printer.machineCode} · ${printer.customerName}`
      : printer.customerName

  return (
    <>
      {toastNode}
      {confirmNode}

      {/* 1. THẺ ĐỊNH DANH MÁY (FULL-WIDTH, BỎ HẲN NÚT <- QUAY LẠI TRÊN PC) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base font-bold text-slate-900">{printer.fullModel || printer.model}</h1>
            <Badge tone={connBadge.tone} className="inline-flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full ${connBadge.dot}`} />
              <span>{connBadge.label}</span>
            </Badge>
            <Badge tone={brandTone}>{printer.brand}</Badge>
            <Badge tone={isSyncedSct ? 'emerald' : 'amber'}>
              {isSyncedSct ? 'Đã đẩy Sổ công tác' : 'Chờ chốt'}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
            {printer.khachHangId ? (
              <span className="font-semibold text-slate-800">{customerDisplay}</span>
            ) : (
              <Badge tone="amber">Chưa liên kết Sổ công tác</Badge>
            )}
            {printer.location && (
              <span>
                · Vị trí: <strong className="font-medium text-slate-700">{printer.location}</strong>
              </span>
            )}
            <span title={displaySerial !== printer.serial ? `Serial đầy đủ: ${printer.serial}` : undefined}>
              · Serial:{' '}
              <code className="font-mono text-slate-700">
                {displaySerial}
                {displaySerial !== printer.serial ? ` (${printer.serial})` : ''}
              </code>
            </span>
            {printer.ip && (
              <span>
                · IP: <code className="font-mono text-slate-700">{printer.ip}</code>
              </span>
            )}
            <span>· Cập nhật: {fmtCrDateTime(printer.lastSeenAt)}</span>
          </div>
        </div>

        {canManage && (
          <div className="shrink-0">
            <Button
              type="button"
              variant={printer.khachHangId ? 'outline' : 'default'}
              size="sm"
              className="gap-1.5"
              onClick={openSettingsModal}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{printer.khachHangId ? 'Thiết lập & Liên kết' : 'Liên kết Sổ công tác'}</span>
            </Button>
          </div>
        )}
      </div>

      {printer.anomalyNote && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3.5 py-2 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{printer.anomalyNote}</span>
        </div>
      )}

      {/* 2. KHỐI COUNTER HIỆN TẠI (GỘP KPI + COPY / IN / KHỔ LỚN A3 TRONG CÙNG 1 THẺ) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white rounded-xl border border-slate-200 shadow-xs divide-y lg:divide-y-0 lg:divide-x divide-slate-100 overflow-hidden">
        <div className="p-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Tổng Counter</div>
          <div className="text-lg font-bold text-blue-600 tabular-nums mt-1">{fmtCrNum(printer.total)}</div>
          {totalSub && <div className="t2 text-slate-500 tabular-nums mt-1">{totalSub}</div>}
        </div>

        <div className="p-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Đen trắng (B&amp;W)</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1">{fmtCrNum(printer.bw)}</div>
          {bwSubParts.length > 0 && (
            <div className="t2 text-slate-500 tabular-nums mt-1">{bwSubParts.join(' · ')}</div>
          )}
        </div>

        <div className="p-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Màu (Color)</div>
          <div className="text-lg font-bold text-indigo-600 tabular-nums mt-1">{fmtCrNum(printer.color)}</div>
          {colorSubParts.length > 0 && (
            <div className="t2 text-slate-500 tabular-nums mt-1">{colorSubParts.join(' · ')}</div>
          )}
        </div>

        <div className="p-3.5">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Sản lượng kỳ này</div>
          {monthUsage?.hasBaseline ? (
            <>
              <div className="text-lg font-bold text-emerald-600 tabular-nums mt-1">
                +{fmtCrNum(monthUsage.usedTotal)}
              </div>
              <div className="t2 text-slate-500 tabular-nums mt-1">
                Kỳ {monthUsage.monthKey}
                {monthUsage.usedColor > 0 ? ` · Màu +${fmtCrNum(monthUsage.usedColor)}` : ''}
              </div>
            </>
          ) : (
            <>
              <div className="text-lg font-bold text-slate-300 tabular-nums mt-1">—</div>
              <div className="t2 text-slate-400 mt-1">Chưa có mốc Sổ công tác</div>
            </>
          )}
        </div>
      </div>

      {/* 3. VẬT TƯ TIÊU HAO (CONSUMABLES: MỰC K/C/M/Y, TRỐNG, SẤY, HỘP MỰC THẢI) */}
      <ConsumablesCard
        details={printer.details}
        isColor={Boolean(printer.isColor || printer.color > 0)}
        tonerThreshold={dashboard?.summary.tonerAlertThreshold ?? 15}
      />

      {/* 4. LỊCH SỬ COUNTER THEO NGÀY */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Lịch sử counter theo ngày</h2>
          <span className="t2 text-slate-400">Định dạng ngày DD/MM/YYYY</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3.5 py-2 text-left">Ngày</th>
                <th className="px-3.5 py-2 text-right bg-blue-50/35 border-l border-slate-200">Tổng</th>
                <th className="px-3.5 py-2 text-right bg-blue-50/35">Đen trắng</th>
                <th className="px-3.5 py-2 text-right bg-blue-50/35 border-r border-slate-200">Màu</th>
                <th className="px-3.5 py-2 text-right">Chênh lệch</th>
                <th className="px-3.5 py-2 text-left">IP LAN</th>
                <th className="px-3.5 py-2 text-left">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {historyLoading && history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">
                    Đang tải lịch sử counter…
                  </td>
                </tr>
              ) : history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-xs text-slate-400">
                    Chưa có lịch sử counter theo ngày.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.date} className="hover:bg-slate-50/70">
                    <td className="px-3.5 py-2 font-medium text-slate-800 tabular-nums">{fmtCrDate(h.date)}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums font-semibold bg-blue-50/15 border-l border-slate-100">
                      {fmtCrNum(h.total)}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums bg-blue-50/15">{fmtCrNum(h.bw)}</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-indigo-700 bg-blue-50/15 border-r border-slate-100">
                      {fmtCrNum(h.color)}
                    </td>
                    <td className="px-3.5 py-2 text-right tabular-nums">
                      {h.deltaTotal < 0 ? (
                        <Badge tone="rose">{fmtCrNum(h.deltaTotal)}</Badge>
                      ) : h.deltaTotal > 0 ? (
                        <span className="text-emerald-700 font-medium">+{fmtCrNum(h.deltaTotal)}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-3.5 py-2 font-mono text-xs text-slate-500">{h.ip}</td>
                    <td className="px-3.5 py-2">
                      {h.anomaly ? (
                        <Badge tone="rose">{h.anomaly}</Badge>
                      ) : h.syncedSctMonth ? (
                        <Badge tone="emerald">Đã đẩy Sổ công tác ({h.syncedSctMonth})</Badge>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL THIẾT LẬP & LIÊN KẾT SỔ CÔNG TÁC (KHÔNG ĐÓNG KHI CLICK NỀN) */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">Thiết lập &amp; Liên kết Sổ công tác</h3>
                <p className="t2 text-slate-500 truncate mt-0.5">
                  {printer.model} · Serial {displaySerial}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Đóng"
                className="w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Điểm máy Thuê / CPC trong Sổ công tác
                </label>
                <select
                  value={khachHangId}
                  disabled={!me?.permissions.editMachineMeta}
                  onChange={(e) => setKhachHangId(e.target.value)}
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500 disabled:bg-slate-50"
                >
                  <option value="">-- Chưa liên kết --</option>
                  {printer.khachHangId && !sctMachines.some((m) => m.id === printer.khachHangId) && (
                    <option value={printer.khachHangId}>
                      {printer.customerCode} · {printer.customerName} (Đang liên kết)
                    </option>
                  )}
                  {sctMachines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.machineCode} · {m.customerName} ({m.serial || 'chưa có serial'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Mã máy hiển thị (tùy chọn)</label>
                  <input
                    value={machineCode}
                    disabled={!me?.permissions.editMachineMeta}
                    onChange={(e) => setMachineCode(e.target.value)}
                    placeholder="Tự theo Sổ công tác"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500 disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Vị trí đặt máy</label>
                  <input
                    value={location}
                    disabled={!me?.permissions.editMachineMeta}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="VD: Phòng Kỹ thuật"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500 disabled:bg-slate-50"
                  />
                </div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
              {me?.permissions.deleteRecords ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5 border-rose-200 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  onClick={handleDelete}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa máy này</span>
                </Button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setSettingsOpen(false)}>
                  Đóng
                </Button>
                {me?.permissions.editMachineMeta && (
                  <Button type="submit" size="sm" className="gap-1.5" disabled={!settingsDirty.canSave}>
                    {settingsDirty.saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>{settingsDirty.saving ? 'Đang lưu…' : 'Lưu thay đổi'}</span>
                  </Button>
                )}
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  )
}

export function PrinterDetailView({ serial }: { serial: string }) {
  return <PrinterDetailContent serial={serial} />
}
