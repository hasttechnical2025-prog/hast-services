'use client'
import { useState, useEffect, useMemo } from 'react'
import { Download, RefreshCw, Search, X, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePaged, ListFrame, useColView, ColumnMenu, TableLoading, type ColDef } from '@/ui'
import { ROLE_LABELS, roleLabel } from '@/lib/users-validate'
import type { Role } from '@/lib/session'
import {
  buildAuditCsv,
  classifyAuditAction,
  formatVnTimestamp,
  todayVnIso,
  type AuditActionGroup,
  type AuditLogRow,
} from '@/lib/audit-utils'

const AUDIT_COLS: ColDef[] = [
  { key: 'thoi_gian', label: 'Thời gian', locked: true },
  { key: 'nguoi_dung', label: 'Người dùng' },
  { key: 'hanh_dong', label: 'Hành động', locked: true },
  { key: 'chi_tiet', label: 'Chi tiết' },
]

type PresetKey = 'today' | '7d' | '30d' | 'all' | 'custom'

function actionBadgeClass(action: string): string {
  switch (classifyAuditAction(action)) {
    case 'delete':
      return 'bg-rose-50 text-rose-700 border border-rose-200'
    case 'create':
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    case 'update':
      return 'bg-blue-50 text-blue-700 border border-blue-200'
    case 'auth':
      return 'bg-violet-50 text-violet-700 border border-violet-200'
    default:
      return 'bg-slate-100 text-slate-700 border border-slate-200'
  }
}

export function AuditLogsTool({
  showNotification,
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const defaultTo = useMemo(() => todayVnIso(0), [])
  const defaultFrom = useMemo(() => todayVnIso(-6), [])

  const [preset, setPreset] = useState<PresetKey>('7d')
  const [fromDate, setFromDate] = useState<string>(defaultFrom)
  const [toDate, setToDate] = useState<string>(defaultTo)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQ, setDebouncedQ] = useState('')
  const [role, setRole] = useState<string>('all')
  const [group, setGroup] = useState<AuditActionGroup>('all')
  const [limit, setLimit] = useState<string>('200')
  const [refreshTick, setRefreshTick] = useState(0)

  const [result, setResult] = useState<{ key: string; rows: AuditLogRow[]; hasMore: boolean }>({
    key: '',
    rows: [],
    hasMore: false,
  })

  // Debounce từ khóa tìm kiếm 300ms để tránh gọi API mỗi phím gõ
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(searchInput.trim()), 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const queryKey = `${fromDate}|${toDate}|${debouncedQ}|${role}|${group}|${limit}|${refreshTick}`
  const loading = result.key !== queryKey

  useEffect(() => {
    const ac = new AbortController()
    const params = new URLSearchParams()
    params.set('limit', limit)
    if (fromDate) params.set('from', fromDate)
    if (toDate) params.set('to', toDate)
    if (debouncedQ) params.set('q', debouncedQ)
    if (role !== 'all') params.set('role', role)
    if (group !== 'all') params.set('group', group)

    fetch(`/api/admin/audit-logs?${params.toString()}`, { signal: ac.signal })
      .then(async (res) => {
        const j = (await res.json().catch(() => ({}))) as {
          data?: AuditLogRow[]
          hasMore?: boolean
          error?: string
        }
        if (ac.signal.aborted) return
        if (res.ok) {
          setResult({ key: queryKey, rows: j.data || [], hasMore: Boolean(j.hasMore) })
        } else {
          showNotification('error', j.error || 'Không tải được nhật ký.')
          setResult((prev) => ({ ...prev, key: queryKey }))
        }
      })
      .catch((err) => {
        if (ac.signal.aborted || err?.name === 'AbortError') return
        showNotification('error', 'Lỗi kết nối!')
        setResult((prev) => ({ ...prev, key: queryKey }))
      })

    return () => ac.abort()
  }, [queryKey, fromDate, toDate, debouncedQ, role, group, limit, showNotification])

  const col = useColView('audit', AUDIT_COLS)
  const paged = usePaged(result.rows, 'audit')

  const applyPreset = (p: PresetKey) => {
    setPreset(p)
    const today = todayVnIso(0)
    if (p === 'today') {
      setFromDate(today)
      setToDate(today)
    } else if (p === '7d') {
      setFromDate(todayVnIso(-6))
      setToDate(today)
    } else if (p === '30d') {
      setFromDate(todayVnIso(-29))
      setToDate(today)
    } else if (p === 'all') {
      setFromDate('')
      setToDate('')
    }
  }

  const hasCustomFilter = Boolean(
    searchInput.trim() || role !== 'all' || group !== 'all' || preset !== '7d'
  )

  const resetFilters = () => {
    setSearchInput('')
    setDebouncedQ('')
    setRole('all')
    setGroup('all')
    setLimit('200')
    applyPreset('7d')
  }

  const exportCsv = () => {
    if (result.rows.length === 0) return
    const csv = buildAuditCsv(result.rows)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `audit-logs-${todayVnIso(0)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <ListFrame
        paged={paged}
        unit="bản ghi"
        toolbar={
          <div className="space-y-2.5 w-full">
            {/* Dòng 1: Chọn nhanh khoảng ngày + Từ ngày – Đến ngày + Hành động phải */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'today', label: 'Hôm nay' },
                    { key: '7d', label: '7 ngày' },
                    { key: '30d', label: '30 ngày' },
                    { key: 'all', label: 'Tất cả' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPreset(p.key)}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium border transition ${
                      preset === p.key
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}

                <div className="flex items-center gap-1.5 ml-1">
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value)
                      setPreset('custom')
                    }}
                    aria-label="Từ ngày"
                    className="h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
                  />
                  <span className="text-xs text-slate-400">→</span>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value)
                      setPreset('custom')
                    }}
                    aria-label="Đến ngày"
                    className="h-8 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRefreshTick((t) => t + 1)}
                  disabled={loading}
                  className="h-8 px-2.5 text-xs gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
                </Button>
                <ColumnMenu view={col} />
                <Button
                  type="button"
                  variant="outline"
                  onClick={exportCsv}
                  disabled={result.rows.length === 0}
                  className="h-8 px-2.5 text-xs gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Xuất CSV
                </Button>
              </div>
            </div>

            {/* Dòng 2: Tìm kiếm + Lọc vai trò + Lọc nhóm hành động + Giới hạn */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm chi tiết, số phiếu, mã máy, người dùng…"
                  className="bg-white h-9 pl-8 pr-7 text-xs"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => setSearchInput('')}
                    aria-label="Xóa tìm kiếm"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                aria-label="Lọc theo vai trò"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
              >
                <option value="all">Tất cả vai trò</option>
                {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>

              <select
                value={group}
                onChange={(e) => setGroup(e.target.value as AuditActionGroup)}
                aria-label="Lọc theo nhóm hành động"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
              >
                <option value="all">Tất cả thao tác</option>
                <option value="create">Thêm / Nhập / Xuất</option>
                <option value="update">Sửa / Cập nhật / Duyệt</option>
                <option value="delete">Xóa / Hủy / Chặn</option>
                <option value="auth">Đăng nhập / Đổi MK / QR</option>
              </select>

              <div className="flex items-center gap-1.5 ml-auto">
                <span className="text-xs text-slate-500 whitespace-nowrap">Tối đa</span>
                <select
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                  aria-label="Giới hạn số bản ghi tải về"
                  className="h-9 px-2 rounded-md border border-slate-200 text-xs bg-white text-slate-700"
                >
                  <option value="50">50</option>
                  <option value="200">200</option>
                  <option value="500">500</option>
                  <option value="2000">2.000</option>
                </select>
                {hasCustomFilter && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="text-xs text-blue-600 hover:text-blue-800 font-medium px-1.5 whitespace-nowrap"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>

            {result.hasMore && (
              <div className="flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Đang hiển thị <b>{result.rows.length.toLocaleString('vi-VN')}</b> bản ghi mới nhất khớp bộ lọc — vẫn
                  còn dữ liệu cũ hơn. Hãy thu hẹp khoảng ngày, nhập từ khóa hoặc tăng mức &quot;Tối đa&quot;.
                </span>
              </div>
            )}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide border-b border-slate-200">
              <tr>
                {col.show('thoi_gian') && <th className="px-4 py-2 whitespace-nowrap">Thời gian (VN)</th>}
                {col.show('nguoi_dung') && <th className="px-4 py-2 whitespace-nowrap">Người dùng</th>}
                {col.show('hanh_dong') && <th className="px-4 py-2 whitespace-nowrap">Hành động</th>}
                {col.show('chi_tiet') && <th className="px-4 py-2">Chi tiết</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && result.rows.length === 0 ? (
                <TableLoading colSpan={4} label="Đang tải nhật ký…" />
              ) : result.rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                    Không có bản ghi nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                paged.pageItems.map((l) => (
                  <tr key={l.id} className={`hover:bg-slate-50 ${loading ? 'opacity-60' : ''}`}>
                    {col.show('thoi_gian') && (
                      <td className="px-4 py-2 whitespace-nowrap text-xs tabular-nums text-slate-600">
                        {formatVnTimestamp(l.created_at)}
                      </td>
                    )}
                    {col.show('nguoi_dung') && (
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className="font-medium text-slate-800">{l.user_name || '—'}</span>
                        {l.user_role && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded t3 font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                            {roleLabel(l.user_role)}
                          </span>
                        )}
                      </td>
                    )}
                    {col.show('hanh_dong') && (
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${actionBadgeClass(l.action)}`}
                        >
                          {l.action}
                        </span>
                      </td>
                    )}
                    {col.show('chi_tiet') && (
                      <td className="px-4 py-2 text-xs text-slate-600 break-words max-w-xl">
                        {l.detail || <span className="text-slate-300">—</span>}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </ListFrame>
    </div>
  )
}
