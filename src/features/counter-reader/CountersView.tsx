'use client'

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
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
  Layers,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import MonthField from '@/components/MonthField'
import { Badge, SearchInput, StatCard, StatRow, normVi, useToast } from '@/ui'
import { formatDisplaySerial } from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'
import { fmtCrDateTime, fmtCrNum, type CrPrinterRow } from './types'
import { TonerMiniStrip, hasLowConsumable } from './ConsumablesWidgets'

type TabKey = 'all' | 'pending' | 'synced'
type BrandFilter = 'all' | 'Konica Minolta' | 'Fujifilm' | 'Epson'
type HealthFilter = 'all' | 'online' | 'issue' | 'low_supply'
type SortField =
  | 'customerCode'
  | 'customer'
  | 'model'
  | 'total'
  | 'bw'
  | 'color'
  | 'usedTotal'
  | 'usedColor'
  | 'lastSeen'

function getCurrentMonth() {
  const vn = new Date(Date.now() + 7 * 3600 * 1000)
  return vn.toISOString().slice(0, 7)
}

function getClosingDayKey(p: CrPrinterRow): string {
  if (p.chotSoCuoiThang) return 'month_end'
  if (p.chotSoNgay && p.chotSoNgay >= 1 && p.chotSoNgay <= 31) return `day_${p.chotSoNgay}`
  return 'unset'
}

function formatClosingDayLabel(p: CrPrinterRow): string {
  if (p.chotSoCuoiThang) return 'Cuối tháng'
  if (p.chotSoNgay && p.chotSoNgay >= 1 && p.chotSoNgay <= 31) return `Ngày ${p.chotSoNgay}`
  return ''
}

function isPushEligible(p: CrPrinterRow): boolean {
  return p.closingStatus !== 'synced_sct' && Boolean(p.khachHangId) && !p.anomalyNote
}

function getPushDisabledReason(p: CrPrinterRow): string {
  if (p.closingStatus === 'synced_sct') return 'Đã đẩy Sổ công tác kỳ này'
  if (!p.khachHangId) return 'Chưa ghép với Điểm máy trên Sổ công tác'
  if (p.anomalyNote) return 'Máy đang có cảnh báo tụt counter — cần kiểm tra trước'
  return ''
}

function CountersContent() {
  const { me, refreshMe, dashboard, dashLoading, dashMonth, loadDashboard, patchDashboard } = useCrSession()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [month, setMonth] = useState(dashMonth || getCurrentMonth)
  const data = dashboard
  const loading = dashLoading && !data

  const [tab, setTab] = useState<TabKey>('all')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [brandFilter, setBrandFilter] = useState<BrandFilter>('all')
  const [closingDayFilter, setClosingDayFilter] = useState<string>('all')
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all')
  const [groupByCustomer, setGroupByCustomer] = useState(true)
  const [sortField, setSortField] = useState<SortField>('customerCode')
  const [sortAsc, setSortAsc] = useState(true)
  const [pageSize, setPageSize] = useState(50)
  const [page, setPage] = useState(1)
  const [selectedSerials, setSelectedSerials] = useState<Set<string>>(() => new Set())

  const [pushing, setPushing] = useState(false)
  const [sendingTele, setSendingTele] = useState(false)
  const selectAllRef = useRef<HTMLInputElement | null>(null)

  const loadData = useCallback(
    async (silent = false) => {
      const res = await loadDashboard({ month, silent })
      if (!res) notify('error', 'Không tải được dữ liệu Counter')
    },
    [month, loadDashboard, notify]
  )

  useEffect(() => {
    if (!dashboard || dashboard.summary.month !== month) {
      loadDashboard({ month, silent: Boolean(dashboard) })
    }
  }, [month, dashboard, loadDashboard])

  const printers = data?.printers || []
  const tonerThreshold = data?.summary.tonerAlertThreshold ?? 15
  const pendingCount = useMemo(
    () => printers.filter((p) => p.closingStatus !== 'synced_sct').length,
    [printers]
  )
  const syncedCount = useMemo(
    () => printers.filter((p) => p.closingStatus === 'synced_sct').length,
    [printers]
  )

  // Danh sách các mốc Ngày chốt thực tế có trong dữ liệu
  const closingDayOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of printers) {
      const key = getClosingDayKey(p)
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    const days = Array.from(counts.entries())
      .filter(([k]) => k.startsWith('day_'))
      .sort((a, b) => Number(a[0].slice(4)) - Number(b[0].slice(4)))
      .map(([k, count]) => ({ value: k, label: `Ngày ${k.slice(4)} (${count})` }))

    const opts: Array<{ value: string; label: string }> = [...days]
    if (counts.has('month_end')) {
      opts.push({ value: 'month_end', label: `Cuối tháng (${counts.get('month_end')})` })
    }
    if (counts.has('unset')) {
      opts.push({ value: 'unset', label: `Chưa khai ngày chốt (${counts.get('unset')})` })
    }
    return opts
  }, [printers])

  const filtered = useMemo(() => {
    const q = normVi(deferredSearch)
    return printers.filter((p) => {
      if (tab === 'pending' && p.closingStatus === 'synced_sct') return false
      if (tab === 'synced' && p.closingStatus !== 'synced_sct') return false
      if (brandFilter !== 'all' && p.brand !== brandFilter) return false
      if (closingDayFilter !== 'all' && getClosingDayKey(p) !== closingDayFilter) return false
      if (healthFilter === 'online' && !p.online) return false
      if (healthFilter === 'issue' && p.online && !p.anomalyNote) return false
      if (healthFilter === 'low_supply' && !hasLowConsumable(p.details, tonerThreshold)) return false
      if (q) {
        const hay = normVi(
          `${p.customerCode} ${p.customerName} ${p.machineCode} ${p.model} ${p.brand} ${p.serial} ${p.ip} ${p.location}`
        )
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [printers, tab, brandFilter, closingDayFilter, healthFilter, deferredSearch, tonerThreshold])

  const sorted = useMemo(() => {
    const arr = [...filtered]
    const compareField = (a: CrPrinterRow, b: CrPrinterRow, field: SortField, asc: boolean) => {
      const mul = asc ? 1 : -1
      switch (field) {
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
    }
    arr.sort((a, b) => {
      if (groupByCustomer) {
        const g = (a.customerGroupName || a.customerName).localeCompare(b.customerGroupName || b.customerName, 'vi')
        if (g !== 0) return g
      }
      return compareField(a, b, sortField, sortAsc)
    })
    return arr
  }, [filtered, sortField, sortAsc, groupByCustomer])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const rows = useMemo(
    () => sorted.slice((safePage - 1) * pageSize, safePage * pageSize),
    [sorted, safePage, pageSize]
  )

  const filteredEligible = useMemo(() => sorted.filter(isPushEligible), [sorted])
  const pageEligible = useMemo(() => rows.filter(isPushEligible), [rows])

  // Danh sách serial đang chọn hợp lệ trong tập đang lọc
  const validFilteredSerialSet = useMemo(
    () => new Set(filteredEligible.map((p) => p.serial)),
    [filteredEligible]
  )

  const activeSelectedSerials = useMemo(() => {
    const list: string[] = []
    selectedSerials.forEach((s) => {
      if (validFilteredSerialSet.has(s)) list.push(s)
    })
    return list
  }, [selectedSerials, validFilteredSerialSet])

  const allPageSelected =
    pageEligible.length > 0 && pageEligible.every((p) => selectedSerials.has(p.serial))
  const somePageSelected = pageEligible.some((p) => selectedSerials.has(p.serial))

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = somePageSelected && !allPageSelected
    }
  }, [somePageSelected, allPageSelected])

  const toggleSelectRow = (serial: string) => {
    setSelectedSerials((prev) => {
      const next = new Set(prev)
      if (next.has(serial)) next.delete(serial)
      else next.add(serial)
      return next
    })
  }

  const toggleSelectPage = () => {
    setSelectedSerials((prev) => {
      const next = new Set(prev)
      if (allPageSelected) {
        for (const p of pageEligible) next.delete(p.serial)
      } else {
        for (const p of pageEligible) next.add(p.serial)
      }
      return next
    })
  }

  const selectAllFiltered = () => {
    setSelectedSerials(new Set(filteredEligible.map((p) => p.serial)))
  }

  const clearSelection = () => {
    setSelectedSerials(new Set())
  }

  const hasActiveFilters =
    Boolean(search.trim()) ||
    brandFilter !== 'all' ||
    closingDayFilter !== 'all' ||
    healthFilter !== 'all'

  const resetFilters = () => {
    setSearch('')
    setBrandFilter('all')
    setClosingDayFilter('all')
    setHealthFilter('all')
    setPage(1)
  }

  // Gom nhóm trên trang hiện tại khi bật chế độ Gom theo khách
  const groupedRows = useMemo(() => {
    if (!groupByCustomer) return null
    const groups: Array<{
      key: string
      customerName: string
      items: CrPrinterRow[]
      usedTotal: number
      usedColor: number
      hasBaseline: boolean
    }> = []
    const byKey = new Map<string, (typeof groups)[number]>()
    for (const p of rows) {
      const groupTitle = p.customerGroupName || p.customerName
      const key = normVi(groupTitle) || p.customerCode
      let g = byKey.get(key)
      if (!g) {
        g = { key, customerName: groupTitle, items: [], usedTotal: 0, usedColor: 0, hasBaseline: false }
        byKey.set(key, g)
        groups.push(g)
      }
      g.items.push(p)
      if (p.monthUsage.hasBaseline) {
        g.hasBaseline = true
        g.usedTotal += p.monthUsage.usedTotal
        g.usedColor += p.monthUsage.usedColor
      }
    }
    return groups
  }, [groupByCustomer, rows])

  const toggleSort = (f: SortField) => {
    if (sortField === f) setSortAsc((v) => !v)
    else {
      setSortField(f)
      setSortAsc(f === 'customerCode' || f === 'customer' || f === 'model')
    }
  }

  const pushToSct = async (serials: string[], label: string) => {
    if (serials.length === 0) return
    const serialSet = new Set(serials)
    const targets = printers.filter((p) => serialSet.has(p.serial))
    const offlineTargets = targets.filter((p) => !p.online)

    let message = `Đẩy Counter sang Sổ công tác\n\nXác nhận ghi số counter kỳ ${month} của ${label} thẳng vào bảng Thuê / CPC của App Sổ công tác?`
    let confirmLabel = 'Xác nhận đẩy'
    let danger = false

    if (offlineTargets.length > 0) {
      const stateLabel = (st: CrPrinterRow['connectionState']) =>
        st === 'agent_offline'
          ? 'Agent Offline'
          : st === 'missing_in_lan'
            ? 'Không thấy trong LAN'
            : 'Mất tín hiệu'
      const preview = offlineTargets
        .slice(0, 6)
        .map(
          (p) =>
            `• ${p.customerCode} · ${p.model} — đọc lần cuối ${fmtCrDateTime(p.lastSeenAt)} (${stateLabel(p.connectionState)})`
        )
        .join('\n')
      const extra = offlineTargets.length > 6 ? `\n… và ${offlineTargets.length - 6} máy Offline khác.` : ''
      message =
        `⚠️ CẢNH BÁO: Có ${offlineTargets.length}/${targets.length} máy đang Offline khi đẩy kỳ ${month}\n\n` +
        `${preview}${extra}\n\n` +
        `Kiểm tra kỹ ngày giờ đọc lần cuối: nếu đây đã là số đúng ngày chốt, bạn có thể tiếp tục đẩy sang Sổ công tác.`
      confirmLabel = 'Vẫn đẩy Sổ công tác'
      danger = true
    }

    const ok = await confirm(message, { confirmLabel, danger })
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
      const pushedSet = new Set(serials)
      patchDashboard((prev) => ({
        ...prev,
        printers: prev.printers.map((p) =>
          pushedSet.has(p.serial) && p.khachHangId && !p.anomalyNote
            ? { ...p, closingStatus: 'synced_sct', monthUsage: { ...p.monthUsage, syncedToSct: true } }
            : p
        ),
      }))
      setSelectedSerials((prev) => {
        const next = new Set(prev)
        for (const s of serials) next.delete(s)
        return next
      })
      void loadData(true)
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
    // Optimistic UI: xóa dòng ngay tức thì (0ms)
    const snapshot = dashboard
    patchDashboard((prev) => {
      const nextPrinters = prev.printers.filter((x) => x.id !== p.id)
      return {
        ...prev,
        printers: nextPrinters,
        summary: {
          ...prev.summary,
          totalPrinters: nextPrinters.length,
          onlinePrinters: nextPrinters.filter((x) => x.online).length,
          issuePrinters: nextPrinters.filter((x) => !x.online || Boolean(x.anomalyNote)).length,
        },
      }
    })
    setSelectedSerials((prev) => {
      const next = new Set(prev)
      next.delete(p.serial)
      return next
    })
    try {
      const res = await fetch(`/api/counter/printers/${encodeURIComponent(p.serial)}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi xóa máy')
      notify('success', `Đã xóa máy ${p.serial}.`)
      void refreshMe()
    } catch (e: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', e instanceof Error ? e.message : 'Lỗi xóa máy')
    }
  }

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? '')
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const headers = [
      'Mã máy',
      'Khách hàng',
      'Vị trí đặt máy',
      'Ngày chốt',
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
      p.location,
      formatClosingDayLabel(p) || 'Chưa khai',
      p.model,
      p.brand,
      formatDisplaySerial(p.serial, p.brand),
      p.ip,
      p.total,
      p.bw,
      p.color,
      p.monthUsage.hasBaseline ? p.monthUsage.usedTotal : '',
      p.monthUsage.hasBaseline ? p.monthUsage.usedColor : '',
      p.closingStatus === 'synced_sct' ? 'Đã đẩy Sổ công tác' : 'Chờ chốt',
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
        'px-2.5 py-2 cursor-pointer select-none hover:text-slate-900 whitespace-nowrap font-semibold',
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
  const showCheckboxCol = Boolean(perms?.closePeriod)
  const showCustomerCol = !groupByCustomer
  const colCount = (showCheckboxCol ? 1 : 0) + (showCustomerCol ? 1 : 0) + 11

  const pushTargetSerials =
    activeSelectedSerials.length > 0
      ? activeSelectedSerials
      : filteredEligible.map((p) => p.serial)

  const renderPrinterRow = (p: CrPrinterRow) => {
    const eligible = isPushEligible(p)
    const checked = eligible && selectedSerials.has(p.serial)
    const closingLabel = formatClosingDayLabel(p)
    const displaySerial = formatDisplaySerial(p.serial, p.brand)
    const isMissingLan = p.connectionState === 'missing_in_lan'
    const isAgentOffline = !isMissingLan && !p.online
    const dimCellCls = isMissingLan ? 'opacity-55' : isAgentOffline ? 'opacity-75' : ''
    const rowBgCls = checked
      ? 'bg-blue-50/45 hover:bg-blue-50/65'
      : isMissingLan
        ? 'bg-rose-50/45 hover:bg-rose-50/70'
        : isAgentOffline
          ? 'bg-amber-50/45 hover:bg-amber-50/70'
          : 'hover:bg-slate-50/80'
    const leftAccentCls = isMissingLan
      ? 'border-l-[3px] border-l-rose-500'
      : isAgentOffline
        ? 'border-l-[3px] border-l-amber-500'
        : 'border-l-[3px] border-l-transparent'
    const counterColBgCls = isMissingLan || isAgentOffline ? '' : 'bg-blue-50/15'
    const usageColBgCls = isMissingLan || isAgentOffline ? '' : 'bg-emerald-50/15'
    const statusDotCls =
      p.connectionState === 'online'
        ? 'bg-emerald-500'
        : isMissingLan
          ? 'bg-rose-500'
          : 'bg-amber-500'
    const statusDotTitle =
      p.connectionState === 'online'
        ? 'Đang Online'
        : isMissingLan
          ? 'Không thấy trong LAN'
          : 'Agent Offline'

    return (
      <tr key={p.id} className={rowBgCls}>
        {showCheckboxCol && (
          <td className={`px-2.5 py-2 text-center align-middle w-9 ${leftAccentCls}`}>
            <input
              type="checkbox"
              checked={checked}
              disabled={!eligible}
              title={eligible ? 'Chọn máy để đẩy Sổ công tác' : getPushDisabledReason(p)}
              onChange={() => toggleSelectRow(p.serial)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            />
          </td>
        )}
        <td
          className={`px-2.5 py-2 whitespace-nowrap font-medium text-slate-700 ${dimCellCls} ${
            !showCheckboxCol ? leftAccentCls : ''
          }`}
        >
          {p.machineCode && p.machineCode !== '—' ? (
            p.machineCode
          ) : (
            <span className="text-slate-300 font-normal">—</span>
          )}
        </td>
        {showCustomerCol && (
          <td className={`px-2.5 py-2 max-w-[230px] ${dimCellCls}`}>
            <div className="font-medium text-slate-900 truncate">{p.customerName}</div>
            {p.location && (
              <div className="t2 text-slate-400 flex items-center gap-1 mt-0.5 truncate">
                <MapPin className="w-3 h-3 shrink-0 text-slate-300" />
                <span className="truncate">{p.location}</span>
              </div>
            )}
          </td>
        )}
        <td className={`px-2.5 py-2 whitespace-nowrap ${dimCellCls}`}>
          <Link
            href={`/counter/printers/${encodeURIComponent(p.serial)}`}
            className={`font-medium hover:text-blue-600 inline-flex items-center gap-1.5 ${
              isMissingLan ? 'text-slate-500' : 'text-slate-900'
            }`}
            title={p.fullModel}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotCls}`} title={statusDotTitle} />
            <span>{p.model}</span>
          </Link>
          <div className="mt-0.5 pl-3.5 flex items-center gap-2 flex-wrap">
            {!p.khachHangId ? (
              <Badge tone="slate" className="text-[10px] px-2 py-[1px]">Chưa ghép Sổ công tác</Badge>
            ) : (
              <span className="t2 text-slate-400">{p.brand}</span>
            )}
            {!showCustomerCol && p.location && (
              <span className="t2 text-slate-400 inline-flex items-center gap-0.5 truncate max-w-[220px]" title={p.location}>
                <MapPin className="w-3 h-3 shrink-0 text-slate-300" />
                <span className="truncate">{p.location}</span>
              </span>
            )}
          </div>
          <TonerMiniStrip details={p.details} isColor={p.isColor} tonerThreshold={tonerThreshold} />
        </td>
        <td className={`px-2.5 py-2 whitespace-nowrap ${dimCellCls}`}>
          <div className="text-slate-700" title={displaySerial !== p.serial ? `Serial đầy đủ: ${p.serial}` : undefined}>
            {displaySerial}
          </div>
          <div className="t2 text-slate-400">{p.ip}</div>
        </td>
        <td
          className={`px-2.5 py-2 text-right tabular-nums font-semibold border-l border-slate-100 whitespace-nowrap ${counterColBgCls} ${
            isMissingLan ? 'text-slate-500' : 'text-slate-900'
          } ${dimCellCls}`}
        >
          {fmtCrNum(p.total)}
        </td>
        <td className={`px-2.5 py-2 text-right tabular-nums text-slate-700 whitespace-nowrap ${counterColBgCls} ${dimCellCls}`}>
          {fmtCrNum(p.bw)}
        </td>
        <td className={`px-2.5 py-2 text-right tabular-nums border-r border-slate-100 whitespace-nowrap ${counterColBgCls} ${dimCellCls}`}>
          {p.color > 0 ? (
            <span className="text-indigo-700 font-medium">{fmtCrNum(p.color)}</span>
          ) : (
            <span className="text-slate-300">0</span>
          )}
        </td>
        <td className={`px-2.5 py-2 text-right tabular-nums whitespace-nowrap ${usageColBgCls} ${dimCellCls}`}>
          {p.anomalyNote ? (
            <Badge tone="rose" className="text-[10px] px-2 py-[1px]">Tụt số</Badge>
          ) : p.monthUsage.hasBaseline ? (
            <span className="font-medium text-emerald-700">+{fmtCrNum(p.monthUsage.usedTotal)}</span>
          ) : (
            <span className="text-slate-300" title="Chưa có số counter đã chốt kỳ trước trong Sổ công tác">
              —
            </span>
          )}
        </td>
        <td className={`px-2.5 py-2 text-right tabular-nums border-r border-slate-100 whitespace-nowrap ${usageColBgCls} ${dimCellCls}`}>
          {!p.monthUsage.hasBaseline ? (
            <span className="text-slate-300" title="Chưa có số counter đã chốt kỳ trước trong Sổ công tác">
              —
            </span>
          ) : p.monthUsage.usedColor > 0 ? (
            <span className="text-indigo-700 font-medium">+{fmtCrNum(p.monthUsage.usedColor)}</span>
          ) : (
            <span className="text-slate-300">0</span>
          )}
        </td>
        <td className="px-2.5 py-2 whitespace-nowrap">
          <div className="flex flex-col items-start gap-1">
            {p.closingStatus === 'synced_sct' ? (
              <Badge tone="emerald" className="text-[10px] px-2 py-[1px]">Đã đẩy Sổ công tác</Badge>
            ) : (
              <Badge tone="amber" className="text-[10px] px-2 py-[1px]">Chờ chốt</Badge>
            )}
            {closingLabel && <span className="t3 text-slate-400">Chốt: {closingLabel}</span>}
            {p.connectionState === 'missing_in_lan' ? (
              <Badge tone="rose" className="text-[10px] px-2 py-[1px]">Không thấy LAN</Badge>
            ) : !p.online ? (
              <Badge tone="slate" className="text-[10px] px-2 py-[1px]">
                {p.connectionState === 'agent_offline' ? 'Agent Offline' : 'Offline'}
              </Badge>
            ) : null}
          </div>
        </td>
        <td className="px-2.5 py-2 whitespace-nowrap">
          <div className="t2 text-slate-600">{fmtCrDateTime(p.lastSeenAt)}</div>
          <div
            className={[
              't3',
              p.connectionState === 'missing_in_lan'
                ? 'text-rose-600'
                : p.connectionState === 'agent_offline'
                  ? 'text-amber-600'
                  : 'text-slate-400',
            ].join(' ')}
          >
            {p.connectionState === 'online'
              ? 'Online'
              : p.connectionState === 'agent_offline'
                ? 'Agent Offline'
                : p.connectionState === 'missing_in_lan'
                  ? 'Không thấy trong LAN'
                  : 'Mất tín hiệu'}
          </div>
        </td>
        <td className="px-2.5 py-2 whitespace-nowrap">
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
                title={eligible ? 'Đẩy counter vào Sổ công tác' : getPushDisabledReason(p)}
                disabled={!eligible || pushing}
                onClick={() => pushToSct([p.serial], `máy ${p.model} (${p.serial})`)}
                className="h-7 w-7 rounded-md border border-emerald-200 bg-white hover:bg-emerald-50 text-emerald-600 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
    )
  }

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
              <strong className="font-semibold">{summary?.issuePrinters} máy</strong> đang Offline hoặc tụt counter cần
              kiểm tra trước khi đẩy Sổ công tác.
            </span>
          </div>
          <Link href="/counter/alerts" className="font-semibold text-amber-800 hover:underline whitespace-nowrap">
            Xem →
          </Link>
        </div>
      )}

      {/* Underline module tabs (chuẩn v2: nền xám, ngoài thẻ trắng, px-4 py-2 text-sm) + MonthField căn phải */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300/80">
        <div className="flex items-center gap-1 overflow-x-auto">
          {[
            { k: 'all' as TabKey, label: 'Danh sách máy', count: printers.length },
            { k: 'pending' as TabKey, label: 'Chờ đẩy Sổ công tác', badge: pendingCount },
            { k: 'synced' as TabKey, label: 'Đã đẩy Sổ công tác', count: syncedCount > 0 ? syncedCount : undefined },
          ].map((t) => (
            <button
              key={t.k}
              type="button"
              onClick={() => {
                setTab(t.k)
                setPage(1)
              }}
              className={[
                'px-4 py-2 text-sm border-b-2 transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5',
                tab === t.k
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-500 font-medium hover:text-slate-800',
              ].join(' ')}
            >
              <span>{t.label}</span>
              {t.badge ? (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white t3 font-bold">
                  {t.badge}
                </span>
              ) : t.count !== undefined ? (
                <span className="text-xs text-slate-400 font-normal">({t.count})</span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1.5 pb-1.5">
          <span className="text-xs font-medium text-slate-600">Kỳ</span>
          <MonthField
            value={month}
            onChange={(v) => {
              if (!v) return
              setMonth(v)
              setSelectedSerials(new Set())
            }}
            className="h-8 text-xs bg-white"
          />
        </div>
      </div>

      {/* Main ListFrame */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 space-y-2">
          {/* Toolbar Hàng 1: Search + Bộ lọc gọn (Hãng / Ngày chốt / Kết nối) + Hành động */}
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={(v) => {
                setSearch(v)
                setPage(1)
              }}
              placeholder="Tìm mã máy, tên khách, vị trí, serial, IP…"
              className="w-full sm:w-64"
            />

            <select
              value={brandFilter}
              onChange={(e) => {
                setBrandFilter(e.target.value as BrandFilter)
                setPage(1)
              }}
              aria-label="Lọc theo hãng máy"
              className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none focus:border-blue-500"
            >
              <option value="all">Tất cả hãng</option>
              <option value="Konica Minolta">Konica Minolta</option>
              <option value="Fujifilm">Fujifilm</option>
              <option value="Epson">Epson</option>
            </select>

            <select
              value={closingDayFilter}
              onChange={(e) => {
                setClosingDayFilter(e.target.value)
                setPage(1)
              }}
              aria-label="Lọc theo ngày chốt số"
              className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none focus:border-blue-500"
            >
              <option value="all">Tất cả ngày chốt</option>
              {closingDayOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={healthFilter}
              onChange={(e) => {
                setHealthFilter(e.target.value as HealthFilter)
                setPage(1)
              }}
              aria-label="Lọc theo trạng thái kết nối"
              className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none focus:border-blue-500"
            >
              <option value="all">Mọi kết nối</option>
              <option value="online">Đang Online</option>
              <option value="issue">Offline / Có lỗi</option>
              <option value="low_supply">Sắp hết mực / vật tư</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="h-9 px-2 text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 cursor-pointer"
                title="Xóa toàn bộ bộ lọc"
              >
                <X className="w-3.5 h-3.5" />
                <span>Xóa lọc</span>
              </button>
            )}

            <div className="ml-auto flex items-center gap-1.5 flex-wrap">
              {perms?.exportCsv && (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={handleExportCsv}>
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Xuất Excel</span>
                </Button>
              )}
              {perms?.sendTelegram && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={sendingTele}
                  onClick={handleSendTelegram}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingTele ? 'Đang gửi…' : 'Gửi Telegram'}</span>
                </Button>
              )}
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => loadData(false)}>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tải lại</span>
              </Button>
              {perms?.closePeriod && pushTargetSerials.length > 0 && (
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={pushing}
                  onClick={() =>
                    pushToSct(
                      pushTargetSerials,
                      activeSelectedSerials.length > 0
                        ? `${activeSelectedSerials.length} máy đã chọn`
                        : `${filteredEligible.length} máy chờ chốt đang lọc`
                    )
                  }
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>
                    {pushing
                      ? 'Đang đẩy…'
                      : activeSelectedSerials.length > 0
                        ? `Đẩy Sổ công tác (${activeSelectedSerials.length} đã chọn)`
                        : `Đẩy Sổ công tác (${filteredEligible.length})`}
                  </span>
                </Button>
              )}
            </div>
          </div>

          {/* Toolbar Hàng 2: Phân trang + Gom theo khách + Trạng thái chọn nhiều + Legend */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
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
                <span>
                  dòng · <strong className="font-semibold text-slate-700">{sorted.length}</strong> / {printers.length} máy
                </span>
              </div>

              <span className="text-slate-300">|</span>

              <button
                type="button"
                onClick={() => setGroupByCustomer((v) => !v)}
                className={[
                  'h-7 px-2.5 rounded-md border text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer',
                  groupByCustomer
                    ? 'bg-blue-50 text-blue-700 border-blue-200 font-semibold'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 font-medium',
                ].join(' ')}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Gom theo khách</span>
              </button>

              {showCheckboxCol && activeSelectedSerials.length > 0 && (
                <>
                  <span className="text-slate-300">|</span>
                  <div className="inline-flex items-center gap-2 text-blue-700 bg-blue-50/80 border border-blue-200/80 rounded-full px-2.5 py-0.5 text-[11px]">
                    <span className="font-semibold">Đã chọn {activeSelectedSerials.length} máy</span>
                    {activeSelectedSerials.length < filteredEligible.length && (
                      <button
                        type="button"
                        onClick={selectAllFiltered}
                        className="underline hover:text-blue-900 cursor-pointer"
                      >
                        Chọn cả {filteredEligible.length} máy
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="hidden md:flex items-center gap-3 t2 text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-500" /> Online
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-500" /> Agent Offline
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-rose-500" /> Không thấy LAN
              </span>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr className="border-b border-slate-200">
                {showCheckboxCol && (
                  <th rowSpan={2} className="px-2.5 py-2 text-center align-middle w-9">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allPageSelected}
                      disabled={pageEligible.length === 0}
                      title="Chọn tất cả máy hợp lệ trên trang này"
                      onChange={toggleSelectPage}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                    />
                  </th>
                )}
                <SortTh field="customerCode" label="Mã máy" rowSpan={2} className="align-middle" />
                {showCustomerCol && <SortTh field="customer" label="Khách hàng" rowSpan={2} className="align-middle" />}
                <SortTh field="model" label="Máy" rowSpan={2} className="align-middle" />
                <th rowSpan={2} className="px-2.5 py-2 text-left align-middle whitespace-nowrap font-semibold">
                  Serial / IP
                </th>
                <th
                  colSpan={3}
                  className="px-2.5 py-1.5 text-center font-semibold text-blue-700 bg-blue-50/55 border-x border-slate-200"
                >
                  Counter hiện tại
                </th>
                <th
                  colSpan={2}
                  className="px-2.5 py-1.5 text-center font-semibold text-emerald-700 bg-emerald-50/55 border-r border-slate-200"
                >
                  Sản lượng kỳ
                </th>
                <th rowSpan={2} className="px-2.5 py-2 text-left align-middle whitespace-nowrap font-semibold">
                  Trạng thái
                </th>
                <SortTh field="lastSeen" label="Cập nhật" rowSpan={2} className="align-middle" />
                <th rowSpan={2} className="px-2.5 py-2 text-right align-middle whitespace-nowrap font-semibold">
                  Thao tác
                </th>
              </tr>
              <tr className="border-b border-slate-200">
                <SortTh
                  field="total"
                  label="Tổng"
                  align="right"
                  className="bg-blue-50/35 border-l border-slate-200 text-slate-600"
                />
                <SortTh field="bw" label="Đen trắng" align="right" className="bg-blue-50/35 text-slate-600" />
                <SortTh
                  field="color"
                  label="Màu"
                  align="right"
                  className="bg-blue-50/35 border-r border-slate-200 text-slate-600"
                />
                <SortTh field="usedTotal" label="Tổng kỳ" align="right" className="bg-emerald-50/35 text-slate-600" />
                <SortTh
                  field="usedColor"
                  label="Màu kỳ"
                  align="right"
                  className="bg-emerald-50/35 border-r border-slate-200 text-slate-600"
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {loading ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-10 text-center text-sm text-slate-400">
                    Đang tải dữ liệu counter…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-10 text-center text-sm text-slate-400">
                    {hasActiveFilters || tab !== 'all'
                      ? 'Không tìm thấy máy phù hợp với bộ lọc hiện tại.'
                      : 'Chưa có máy photocopy nào. Cài Agent ở máy khách để tự động đồng bộ về đây.'}
                  </td>
                </tr>
              ) : groupedRows ? (
                groupedRows.map((group) => (
                  <React.Fragment key={group.key}>
                    <tr className="bg-blue-50/65 border-t border-b border-blue-100/90">
                      <td colSpan={colCount} className="px-3 py-1.5 border-l-[3px] border-l-blue-600">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-blue-950 truncate">{group.customerName}</span>
                            <Badge tone="sky">{group.items.length} máy</Badge>
                          </div>
                          <div className="hidden sm:flex items-center gap-3 text-[11px] text-slate-500 tabular-nums shrink-0">
                            {group.hasBaseline ? (
                              <>
                                <span>
                                  Tổng kỳ:{' '}
                                  <strong className="font-semibold text-emerald-700">+{fmtCrNum(group.usedTotal)}</strong>
                                </span>
                                {group.usedColor > 0 && (
                                  <span>
                                    Màu kỳ:{' '}
                                    <strong className="font-semibold text-indigo-700">+{fmtCrNum(group.usedColor)}</strong>
                                  </span>
                                )}
                              </>
                            ) : (
                              <span className="text-slate-400">Chưa có số đầu kỳ</span>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                    {group.items.map(renderPrinterRow)}
                  </React.Fragment>
                ))
              ) : (
                rows.map(renderPrinterRow)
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
  return <CountersContent />
}
