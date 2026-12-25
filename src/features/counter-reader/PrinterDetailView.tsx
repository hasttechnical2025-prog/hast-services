'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, AlertTriangle, Printer as PrinterIcon, FileText, Palette, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, StatCard, StatRow, useToast } from '@/ui'
import { formatDisplaySerial } from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'
import { fmtCrDate, fmtCrDateTime, fmtCrNum, type CrPrinterDetails } from './types'
import { ConsumablesCard } from './ConsumablesWidgets'

interface DetailPayload {
  printer: {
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
  history: Array<{
    date: string
    total: number
    bw: number
    color: number
    deltaTotal: number
    ip: string
    anomaly: string | null
    syncedSctMonth: string | null
  }>
}

function PrinterDetailContent({ serial }: { serial: string }) {
  const { me, dashboard, loadDashboard, patchDashboard } = useCrSession()
  const router = useRouter()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [detail, setDetail] = useState<DetailPayload | null>(null)
  const [loading, setLoading] = useState(true)

  const [khachHangId, setKhachHangId] = useState('')
  const [machineCode, setMachineCode] = useState('')
  const [location, setLocation] = useState('')
  const [saving, setSaving] = useState(false)

  const sctMachines = dashboard?.sctMachines || []

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const detRes = await fetch(`/api/counter/printers/${encodeURIComponent(serial)}`, { cache: 'no-store' })
        const detJson = await detRes.json()
        if (detRes.ok && detJson.data) {
          setDetail(detJson.data)
          setKhachHangId(detJson.data.printer.khachHangId || '')
          setMachineCode(detJson.data.printer.machineCode === '—' ? '' : detJson.data.printer.machineCode)
          setLocation(detJson.data.printer.location || '')
        }
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [serial]
  )

  useEffect(() => {
    loadData(false)
    if (!dashboard) void loadDashboard({ silent: true })
  }, [loadData]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch(`/api/counter/printers/${encodeURIComponent(serial)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ khachHangId: khachHangId || null, machineCode, location }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu thông tin')
      notify('success', 'Đã lưu liên kết Sổ công tác & vị trí máy.')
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
      patchDashboard((prev) => ({
        ...prev,
        printers: prev.printers.filter((p) => p.serial !== serial),
      }))
      notify('success', 'Đã xóa máy photocopy.')
      router.push('/counter/counters')
    }
  }

  if (loading) {
    return <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-400">Đang tải…</div>
  }
  if (!detail) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3">
        <p className="text-sm text-slate-500">Không tìm thấy máy photocopy Serial {serial}.</p>
        <Link href="/counter/counters">
          <Button variant="outline" size="sm">Quay lại Chốt counter</Button>
        </Link>
      </div>
    )
  }

  const { printer, history } = detail
  const d = printer.details || {}
  const displaySerial = formatDisplaySerial(printer.serial, printer.brand)

  return (
    <>
      {toastNode}
      {confirmNode}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/counter/counters" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-blue-600">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Quay lại Chốt counter</span>
        </Link>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge tone={printer.brand === 'Konica Minolta' ? 'blue' : printer.brand === 'Fujifilm' ? 'teal' : printer.brand === 'Epson' ? 'violet' : 'slate'}>
            {printer.brand}
          </Badge>
          <span
            className="t2 text-slate-600"
            title={displaySerial !== printer.serial ? `Serial đầy đủ: ${printer.serial}` : undefined}
          >
            Serial: {displaySerial}
            {displaySerial !== printer.serial ? ` (${printer.serial})` : ''} · IP: {printer.ip}
          </span>
          <span className="t2 text-slate-500">· Cập nhật: {fmtCrDateTime(printer.lastSeenAt)}</span>
        </div>
      </div>

      {printer.anomalyNote && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-3.5 py-2 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{printer.anomalyNote}</span>
        </div>
      )}

      <StatRow>
        <StatCard label="Tổng Counter" value={fmtCrNum(printer.total)} icon={PrinterIcon} tone="blue" />
        <StatCard label="Đen trắng (B&W)" value={fmtCrNum(printer.bw)} icon={FileText} tone="slate" />
        <StatCard label="Màu (Color)" value={fmtCrNum(printer.color)} icon={Palette} tone="indigo" />
      </StatRow>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2">
        {/* Copy/In & Large A3 Breakdown */}
        <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Chi tiết Copy / In &amp; Khổ lớn (A3)</h2>
            <span className="t2 text-slate-400">{printer.fullModel}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
              <div className="t2 text-slate-500">Copy Đen trắng</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">{d.copyBw !== undefined ? fmtCrNum(d.copyBw) : '—'}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
              <div className="t2 text-slate-500">In Đen trắng</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">{d.printBw !== undefined ? fmtCrNum(d.printBw) : '—'}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
              <div className="t2 text-slate-500">Copy Màu</div>
              <div className="text-sm font-semibold text-indigo-700 tabular-nums mt-0.5">{d.copyColor !== undefined ? fmtCrNum(d.copyColor) : '0'}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3">
              <div className="t2 text-slate-500">In Màu</div>
              <div className="text-sm font-semibold text-indigo-700 tabular-nums mt-0.5">{d.printColor !== undefined ? fmtCrNum(d.printColor) : '0'}</div>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="t2 text-slate-500">Tổng khổ lớn (A3)</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">{d.largeTotal !== undefined ? fmtCrNum(d.largeTotal) : '—'}</div>
            </div>
            <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 p-3">
              <div className="t2 text-indigo-700">Màu khổ lớn (Color Large A3)</div>
              <div className="text-sm font-semibold text-indigo-700 tabular-nums mt-0.5">{d.largeColor !== undefined ? fmtCrNum(d.largeColor) : '—'}</div>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <div className="t2 text-slate-500">Đen trắng khổ lớn (A3)</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">{d.largeBw !== undefined ? fmtCrNum(d.largeBw) : '—'}</div>
            </div>
          </div>
        </div>

        {/* Link to App Sổ công tác machine */}
        <form onSubmit={handleSave} className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-xs p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Liên kết Sổ công tác</h2>
            <Badge tone={printer.khachHangId ? 'emerald' : 'amber'}>{printer.khachHangId ? 'Đã liên kết' : 'Chưa liên kết'}</Badge>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Điểm máy Thuê / CPC trong Sổ công tác</label>
            <select
              value={khachHangId}
              disabled={!me?.permissions.editMachineMeta}
              onChange={(e) => setKhachHangId(e.target.value)}
              className="h-9 w-full px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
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
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Mã máy hiển thị (tùy chọn)</label>
            <input
              value={machineCode}
              disabled={!me?.permissions.editMachineMeta}
              onChange={(e) => setMachineCode(e.target.value)}
              className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Vị trí đặt máy</label>
            <input
              value={location}
              disabled={!me?.permissions.editMachineMeta}
              onChange={(e) => setLocation(e.target.value)}
              className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
            />
          </div>
          <div className="mt-auto pt-2 flex items-center justify-between gap-2">
            {me?.permissions.deleteRecords ? (
              <Button type="button" variant="destructive" size="sm" className="gap-1.5" onClick={handleDelete}>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa</span>
              </Button>
            ) : (
              <span />
            )}
            {me?.permissions.editMachineMeta && (
              <Button type="submit" size="sm" className="gap-1.5" disabled={saving}>
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Đang lưu…' : 'Lưu'}</span>
              </Button>
            )}
          </div>
        </form>
      </div>

      {/* Vật tư tiêu hao (Consumables: Mực K/C/M/Y, Trống, Sấy, Hộp mực thải) */}
      <ConsumablesCard
        details={printer.details}
        isColor={Boolean(printer.isColor || printer.color > 0)}
        tonerThreshold={dashboard?.summary.tonerAlertThreshold ?? 15}
      />

      {/* Daily History */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Lịch sử counter theo ngày</h2>
          <span className="t2 text-slate-400">Định dạng ngày DD/MM/YYYY</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left">Ngày</th>
                <th className="px-3 py-2 text-right bg-blue-50/35 border-l border-slate-200">Tổng</th>
                <th className="px-3 py-2 text-right bg-blue-50/35">Đen trắng</th>
                <th className="px-3 py-2 text-right bg-blue-50/35 border-r border-slate-200">Màu</th>
                <th className="px-3 py-2 text-right">Chênh lệch</th>
                <th className="px-3 py-2 text-left">IP LAN</th>
                <th className="px-3 py-2 text-left">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {history.map((h) => (
                <tr key={h.date} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2 font-medium text-slate-800">{fmtCrDate(h.date)}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold bg-blue-50/15 border-l border-slate-100">{fmtCrNum(h.total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums bg-blue-50/15">{fmtCrNum(h.bw)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-indigo-700 bg-blue-50/15 border-r border-slate-100">{fmtCrNum(h.color)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {h.deltaTotal < 0 ? (
                      <Badge tone="rose">{fmtCrNum(h.deltaTotal)}</Badge>
                    ) : h.deltaTotal > 0 ? (
                      <span className="text-emerald-700 font-medium">+{fmtCrNum(h.deltaTotal)}</span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-500">{h.ip}</td>
                  <td className="px-3 py-2">
                    {h.anomaly ? (
                      <Badge tone="rose">{h.anomaly}</Badge>
                    ) : h.syncedSctMonth ? (
                      <Badge tone="emerald">Đã đẩy Sổ công tác ({h.syncedSctMonth})</Badge>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}

export function PrinterDetailView({ serial }: { serial: string }) {
  return <PrinterDetailContent serial={serial} />
}
