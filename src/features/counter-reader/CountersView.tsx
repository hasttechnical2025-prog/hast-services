'use client'

import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Printer as PrinterIcon,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Send,
  ArrowUpDown,
  Eye,
  Trash2,
  CheckCheck,
  Palette,
  FileText,
  RefreshCw,
  MapPin,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import MonthField from '@/components/MonthField'
import { Badge, SearchInput, StatCard, StatRow, normVi, useToast } from '@/ui'
import { CounterShell, useCrSession } from './CounterShell'
import { fmtCrDateTime, fmtCrNum, type CrDashboardData, type CrPrinterRow } from './types'

type TabKey = 'all' | 'pending' | 'synced'
type BrandFilter = 'all' | 'Konica Minolta' | 'Fujifilm' | 'Epson'
type SortField = 'customerCode' | 'customer' | 'model' | 'total' | 'bw' | 'color' | 'usedTotal' | 'usedColor' | 'lastSeen'

function getCurrentMonth() {
  const vn = new Date(Date.now() + 7 * 3600 * 1000)
  return vn.toISOString().slice(0, 7)
}

function CountersContent() {
  const { me, refreshMe } = useCrSession()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [month, setMonth] = useState(getCurrentMonth)
  const [data, setData] = useState<CrDashboardData | null>(null)
  const [loading, setLoading] = useState(true)

  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [customerCodeFilter, setCustomerCodeFilter] = useState('')
  const [brandFilter, setBrandFilter] = useState<BrandFilter>('all')
  const [sortField, setSortField] = useState<SortField>('customerCode')
  const [sortAsc, setSortAsc] = useState(true)
  const [pageSize, setPageSize] = useState(50)
  const [page, setPage] = useState(1)

  const [pushing, setPushing] = useState(false)
  const [sendingTele, setSendingTele] = useState(false)

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const res = await fetch(`/api/counter/dashboard?month=${encodeURIComponent(month)}`, { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok) throw new Error(json.error || 'Không tải được dữ liệu')
        setData(json.data)
      } catch (e: unknown) {
        notify('error', e instanceof Error ? e.message : 'Lỗi tải dữ liệu')
      } finally {
        setLoading(false)
      }
    },
    [month, notify]
  )

  useEffect(() => {
    loadData()
  }, [loadData])

  const printers = data?.printers || []
  const pendingCount = useMemo(() => printers.filter((p) => p.closingStatus !== 'synced_sct').length, [printers])

  const customerCodes = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of printers) map.set(p.customerCode, p.customerName)
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [printers])

  const filtered = useMemo(() => {
    const q = normVi(deferredSearch)
    return printers.filter((p) => {
      if (tab === 'pending' && p.closingStatus === 'synced_sct') return false
      if (tab === 'synced' && p.closingStatus !== 'synced_sct') return false
      if (customerCodeFilter && p.customerCode !== customerCodeFilter) return false
      if (brandFilter !== 'all' && p.brand !== brandFilter) return false
      if (q) {
        const hay = normVi(`${p.customerCode} ${p.customerName} ${p.machineCode} ${p.model} ${p.brand} ${p.serial} ${p.ip} ${p.location}`)
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [printers, tab, customerCodeFilter, brandFilter, deferredSearch])

  const sorted = useMemo(() => {
    const arr = [...filtered]
    arr.sort((a, b) => {
      const mul = sortAsc ? 1 : -1
      switch (sortField) {
        case 'customerCode':
          return mul * a.customerCode.localeCompare(b.customerCode)
        case 'customer':
          return mul * a.customerName.localeCompare(b.customerName, 'vi')
        case 'model':
          return mul * a.model.localeCompare(b.model)
        case 'total':
          return mul * (a.total - b.total)
        case 'bw':
          return mul * (a.bw - b.bw)
        case 'color':
          return mul * (a.color - b.color)
        case 'usedTotal':
          return mul * (a.monthUsage.usedTotal - b.monthUsage.usedTotal)
        case 'usedColor':
          return mul * (a.monthUsage.usedColor - b.monthUsage.usedColor)
        case 'lastSeen':
          return mul * a.lastSeenAt.localeCompare(b.lastSeenAt)
        default:
          return 0
      }
    })
    return arr
  }, [filtered, sortField, sortAsc])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const rows = sorted.slice((safePage - 1) * pageSize, safePage * pageSize)

  const toggleSort = (f: SortField) => {
    if (sortField === f) setSortAsc((v) => !v)
    else {
      setSortField(f)
      setSortAsc(f === 'customerCode' || f === 'customer' || f === 'model')
    }
  }

  const pushToSct = async (serials: string[], label: string) => {
    const ok = await confirm(
      `Đẩy Counter sang Sổ công tác\n\nXác nhận ghi số counter kỳ ${month} của ${label} thẳng vào bảng Thuê / CPC của App Sổ công tác?`,
      { confirmLabel: 'Xác nhận đẩy', danger: false }
    )
    if (!ok) return
    setPushing(true)
    try {
      const res = await fetch('/api/counter/push-sct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, serials }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Đẩy Sổ công tác thất bại')
      const { pushedCount, skippedUnlinked } = json.data
      notify(
        'success',
        `Đã đẩy thành công ${pushedCount} máy vào Thuê/CPC kỳ ${month}${
          skippedUnlinked > 0 ? ` (bỏ qua ${skippedUnlinked} máy chưa liên kết Điểm máy)` : ''
        }.`
      )
      await loadData(true)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi đẩy Sổ công tác')
    } finally {
      setPushing(false)
    }
  }

  const handleDelete = async (p: CrPrinterRow) => {
    const ok = await confirm(
      `Xóa máy ${p.model} (Serial ${p.serial}) và toàn bộ lịch sử counter? Hành động không hoàn tác.`,
      { confirmLabel: 'Xác nhận xóa', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/counter/printers/${encodeURIComponent(p.serial)}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi xóa máy')
      notify('success', `Đã xóa máy ${p.serial}.`)
      await loadData(true)
      await refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi xóa máy')
    }
  }

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '')
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const headers = [
      'Mã KH',
      'Khách hàng',
      'Mã máy',
      'Model',
      'Hãng',
      'Serial',
      'IP',
      'Tổng Counter',
      'Đen trắng',
      'Màu',
      `Tổng kỳ (${month})`,
      `Màu kỳ (${month})`,
      'Trạng thái',
    ]
    const csvRows = sorted.map((p) => [
      p.customerCode,
      p.customerName,
      p.machineCode,
      p.model,
      p.brand,
      p.serial,
      p.ip,
      p.total,
      p.bw,
      p.color,
      p.monthUsage.usedTotal,
      p.monthUsage.usedColor,
      p.closingStatus === 'synced_sct' ? 'Đã đẩy Sổ CT' : 'Chờ chốt',
    ])
    const csv = '\uFEFF' + [headers, ...csvRows].map((r) => r.map(esc).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `counter-${month}.csv`
    a.click()
    URL.revokeObjectURL(url)
    notify('success', `Đã xuất ${sorted.length} máy đang lọc ra Excel (.csv).`)
  }

  const handleSendTelegram = async () => {
    if (!data) return
    setSendingTele(true)
    try {
      const res = await fetch('/api/counter/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'summary',
          month,
          totalPrinters: data.summary.totalPrinters,
          onlinePrinters: data.summary.onlinePrinters,
          usedBw: data.summary.monthUsedBw,
          usedColor: data.summary.monthUsedColor,
          issuePrinters: data.summary.issuePrinters,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Gửi Telegram thất bại')
      notify('success', `Đã gửi báo cáo kỳ ${month} qua Telegram (@HAST_Report_bot).`)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi gửi Telegram')
    } finally {
      setSendingTele(false)
    }
  }

  const SortTh = ({
    field,
    label,
    align = 'left',
    rowSpan,
    className = '',
  }: {
    field: SortField
    label: string
    align?: 'left' | 'right'
    rowSpan?: number
    className?: string
  }) => (
    <th
      rowSpan={rowSpan}
      onClick={() => toggleSort(field)}
      className={[
        'px-3 py-2 cursor-pointer select-none hover:text-slate-900 whitespace-nowrap font-semibold',
        align === 'right' ? 'text-right' : 'text-left',
        className,
      ].join(' ')}
    >
      <span className="inline-flex items-center gap-1">
        <span>{label}</span>
        <ArrowUpDown className={`w-3 h-3 ${sortField === field ? 'text-blue-600' : 'text-slate-300'}`} />
      </span>
    </th>
  )

  const perms = me?.permissions
  const summary = data?.summary

  return (
    <>
      {toastNode}
      {confirmNode}

      {/* KPI Strip outside ListFrame */}
      <StatRow>
        <StatCard label="Tổng số máy" value={fmtCrNum(summary?.totalPrinters)} icon={PrinterIcon} tone="blue" />
        <StatCard
          label="Đang Online"
          value={`${fmtCrNum(summary?.onlinePrinters)} / ${fmtCrNum(summary?.totalPrinters)}`}
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          label="Cần kiểm tra"
          value={fmtCrNum(summary?.issuePrinters)}
          icon={AlertTriangle}
          tone={(summary?.issuePrinters || 0) > 0 ? 'amber' : 'slate'}
        />
        <StatCard label="Sản lượng B&W kỳ" value={fmtCrNum(summary?.monthUsedBw)} icon={FileText} tone="slate" />
        <StatCard label="Sản lượng Màu kỳ" value={fmtCrNum(summary?.monthUsedColor)} icon={Palette} tone="indigo" />
      </StatRow>

      {(summary?.issuePrinters || 0) > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/90 text-amber-900 px-3 py-2 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              <strong className="font-semibold">{summary?.issuePrinters} máy</strong> đang Offline hoặc tụt counter cần kiểm tra trước khi đẩy Sổ công tác.
            </span>
          </div>
          <Link href="/counter/alerts" className="font-semibold text-amber-800 hover:underline whitespace-nowrap">
            Xem →
          </Link>
        </div>
      )}

      {/* Underline module tabs (12px crisp) + MonthField right-aligned */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300/80">
        <div className="flex items-center gap-1">
          {[
            { k: 'all' as TabKey, label: 'Danh sách máy' },
            { k: 'pending' as TabKey, label: 'Chờ đẩy Sổ CT', badge: pendingCount },
            { k: 'synced' as TabKey, label: 'Đã đẩy Sổ CT' },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => {
                setTab(t.k)
                setPage(1)
              }}
              className={[
                'px-3 py-1.5 text-[12px] border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5',
                tab === t.k
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 font-medium hover:text-slate-900',
              ].join(' ')}
            >
              <span>{t.label}</span>
              {t.badge ? (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold">
                  {t.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2 pb-1">
          <span className="text-xs font-medium text-slate-600">Kỳ</span>
          <MonthField value={month} onChange={(v) => v && setMonth(v)} />
        </div>
      </div>

      {/* Main ListFrame */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v)
                setPage(1)
              }}
              placeholder="Tìm mã KH, tên khách, mã máy, serial…"
              className="w-full sm:w-64"
            />
            <select
              value={customerCodeFilter}
              onChange={(e) => {
                setCustomerCodeFilter(e.target.value)
                setPage(1)
              }}
              className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none focus:border-blue-500"
            >
              <option value="">Tất cả khách hàng</option>
              {customerCodes.map(([code, name]) => (
                <option key={code} value={code}>
                  {code} — {name}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
              {(['all', 'Konica Minolta', 'Fujifilm', 'Epson'] as BrandFilter[]).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => {
                    setBrandFilter(b)
                    setPage(1)
                  }}
                  className={[
                    'h-[26px] px-2.5 rounded-md text-xs cursor-pointer transition-colors',
                    brandFilter === b
                      ? 'bg-white text-blue-700 font-semibold border border-blue-200 shadow-xs'
                      : 'text-slate-500 font-medium border border-transparent hover:text-slate-800',
                  ].join(' ')}
                >
                  {b === 'all' ? 'Tất cả hãng' : b === 'Konica Minolta' ? 'Konica' : b}
                </button>
              ))}
            </div>

            <div className="ml-auto flex items-center gap-1.5 flex-wrap">
              {perms?.exportCsv && (
                <Button variant="outline" size="sm" onClick={handleExportCsv}>
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Xuất Excel</span>
                </Button>
              )}
              {perms?.sendTelegram && (
                <Button variant="outline" size="sm" disabled={sendingTele} onClick={handleSendTelegram}>
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingTele ? 'Đang gửi…' : 'Gửi Telegram'}</span>
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => loadData(false)}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tải lại</span>
              </Button>
              {perms?.closePeriod && pendingCount > 0 && (
                <Button
                  size="sm"
                  disabled={pushing}
                  onClick={() =>
                    pushToSct(
                      printers.filter((p) => p.closingStatus !== 'synced_sct' && p.khachHangId && !p.anomalyNote).map((p) => p.serial),
                      `${pendingCount} máy chờ chốt`
                    )
                  }
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>{pushing ? 'Đang đẩy…' : `Đẩy Sổ CT (${pendingCount})`}</span>
                </Button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between text-[11.5px] text-slate-500">
            <div className="flex items-center gap-2">
              <span>Hiển thị</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
                className="h-7 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none"
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>dòng · {sorted.length} dòng</span>
            </div>
            <div className="hidden md:flex items-center gap-3 t2 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-blue-500" /> Konica Minolta
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-teal-500" /> Fujifilm
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-violet-500" /> Epson
              </span>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr className="border-b border-slate-200">
                <SortTh field="customerCode" label="Mã KH" rowSpan={2} className="align-middle" />
                <SortTh field="customer" label="Khách hàng" rowSpan={2} className="align-middle" />
                <SortTh field="model" label="Máy / Mã máy" rowSpan={2} className="align-middle" />
                <th rowSpan={2} className="px-3 py-2 text-left align-middle whitespace-nowrap font-semibold">
                  Serial / IP
                </th>
                <th
                  colSpan={3}
                  className="px-3 py-1.5 text-center font-semibold text-blue-700 bg-blue-50/55 border-x border-slate-200"
                >
                  Counter hiện tại
                </th>
                <th
                  colSpan={2}
                  className="px-3 py-1.5 text-center font-semibold text-emerald-700 bg-emerald-50/55 border-r border-slate-200"
                >
                  Sản lượng kỳ
                </th>
                <th rowSpan={2} className="px-3 py-2 text-left align-middle whitespace-nowrap font-semibold">
                  Trạng thái
                </th>
                <SortTh field="lastSeen" label="Cập nhật" rowSpan={2} className="align-middle" />
                <th rowSpan={2} className="px-3 py-2 text-right align-middle whitespace-nowrap font-semibold">
                  Thao tác
                </th>
              </tr>
              <tr className="border-b border-slate-200">
                <SortTh field="total" label="Tổng" align="right" className="bg-blue-50/35 border-l border-slate-200 text-slate-600" />
                <SortTh field="bw" label="Đen trắng" align="right" className="bg-blue-50/35 text-slate-600" />
                <SortTh field="color" label="Màu" align="right" className="bg-blue-50/35 border-r border-slate-200 text-slate-600" />
                <SortTh field="usedTotal" label="Tổng kỳ" align="right" className="bg-emerald-50/35 text-slate-600" />
                <SortTh field="usedColor" label="Màu kỳ" align="right" className="bg-emerald-50/35 border-r border-slate-200 text-slate-600" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {loading ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-sm text-slate-400">
                    Đang tải dữ liệu counter…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-sm text-slate-400">
                    Chưa có máy photocopy nào. Cài Agent ở máy khách để tự động đồng bộ về đây.
                  </td>
                </tr>
              ) : (
                rows.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-700">{p.customerCode}</td>
                    <td className="px-3 py-2 max-w-[260px]">
                      <div className="font-medium text-slate-900 truncate">{p.customerName}</div>
                      {p.location && (
                        <div className="t2 text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="w-3 h-3 shrink-0 text-slate-300" />
                          <span className="truncate">{p.location}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <Link
                        href={`/counter/printers/${encodeURIComponent(p.serial)}`}
                        className="font-medium text-slate-900 hover:text-blue-600 inline-flex items-center gap-1.5"
                        title={p.fullModel}
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            p.brand === 'Konica Minolta'
                              ? 'bg-blue-500'
                              : p.brand === 'Fujifilm'
                                ? 'bg-teal-500'
                                : p.brand === 'Epson'
                                  ? 'bg-violet-500'
                                  : 'bg-slate-400'
                          }`}
                        />
                        <span>{p.model}</span>
                      </Link>
                      <div className="t2 text-slate-400 pl-3.5">{p.machineCode}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="text-slate-700">{p.serial}</div>
                      <div className="t2 text-slate-400">{p.ip}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-slate-900 bg-blue-50/15 border-l border-slate-100 whitespace-nowrap">
                      {fmtCrNum(p.total)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700 bg-blue-50/15 whitespace-nowrap">
                      {fmtCrNum(p.bw)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums bg-blue-50/15 border-r border-slate-100 whitespace-nowrap">
                      {p.color > 0 ? <span className="text-indigo-700 font-medium">{fmtCrNum(p.color)}</span> : <span className="text-slate-300">0</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums bg-emerald-50/15 whitespace-nowrap">
                      {p.anomalyNote ? (
                        <Badge tone="rose">Tụt số</Badge>
                      ) : (
                        <span className="font-medium text-emerald-700">+{fmtCrNum(p.monthUsage.usedTotal)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums bg-emerald-50/15 border-r border-slate-100 whitespace-nowrap">
                      {p.monthUsage.usedColor > 0 ? (
                        <span className="text-indigo-700 font-medium">+{fmtCrNum(p.monthUsage.usedColor)}</span>
                      ) : (
                        <span className="text-slate-300">0</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex flex-col items-start gap-1">
                        {p.closingStatus === 'synced_sct' ? (
                          <Badge tone="emerald">Đã đẩy Sổ CT</Badge>
                        ) : (
                          <Badge tone="amber">Chờ chốt</Badge>
                        )}
                        {!p.online && <Badge tone="slate">Offline</Badge>}
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="t2 text-slate-600">{fmtCrDateTime(p.lastSeenAt)}</div>
                      <div className="t3 text-slate-400">{p.online ? 'Online' : 'Mất tín hiệu'}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          href={`/counter/printers/${encodeURIComponent(p.serial)}`}
                          title="Xem chi tiết & Khổ A3"
                          className="h-7 w-7 rounded-md border border-blue-200 bg-white hover:bg-blue-50 text-blue-600 inline-flex items-center justify-center"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </Link>
                        {perms?.closePeriod && p.closingStatus !== 'synced_sct' && (
                          <button
                            type="button"
                            title="Đẩy counter vào Sổ công tác"
                            onClick={() => pushToSct([p.serial], `máy ${p.model} (${p.serial})`)}
                            className="h-7 w-7 rounded-md border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-600 inline-flex items-center justify-center cursor-pointer"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {perms?.deleteRecords && (
                          <button
                            type="button"
                            title="Xóa máy"
                            onClick={() => handleDelete(p)}
                            className="h-7 w-7 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-rose-500 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-3 py-2 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            Hiển thị {rows.length} / {sorted.length} máy
          </span>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => p - 1)}>
              ‹
            </Button>
            <span className="px-2">
              {safePage} / {totalPages}
            </span>
            <Button variant="outline" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => p + 1)}>
              ›
            </Button>
          </div>
        </div>
      </div>
    </>
  )
}

export function CountersView() {
  return (
    <CounterShell sectionLabel="Counter Reader" breadcrumb="Chốt counter">
      <CountersContent />
    </CounterShell>
  )
}
