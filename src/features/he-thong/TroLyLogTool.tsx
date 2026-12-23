'use client'
import { useState, useEffect, useMemo } from 'react'
import {
  RefreshCw,
  Info,
  Plus,
  ChevronUp,
  ChevronDown,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import DateField from '@/components/DateField'
import { TableLoading, usePaged, ListFrame, SearchInput, compareVi } from '@/ui'
import { formatVnTimestamp, todayVnIso } from '@/lib/audit-utils'
import { roleLabel } from '@/lib/users-validate'
import { TROLY_TOOL_LABELS, extractAliasHint } from '@/lib/tro-ly-validate'

export type TroLyLogRow = {
  id: string
  cau_hoi: string
  tra_loi: string | null
  tham_so: string | null
  tool: string | null
  so_ket_qua: number | null
  nguoi_hoi: string | null
  role: string | null
  created_at: string
}

type PresetKey = 'today' | '7d' | '30d' | 'all' | 'custom'
type TroLySortCol = 'created_at' | 'nguoi_hoi' | 'tool' | 'so_ket_qua'

export function TroLyLogTool({
  showNotification,
  onQuickAddAlias,
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
  onQuickAddAlias?: (hintKeyword: string) => void
}) {
  const defaultTo = useMemo(() => todayVnIso(0), [])
  const defaultFrom = useMemo(() => todayVnIso(-29), [])

  const [preset, setPreset] = useState<PresetKey>('30d')
  const [fromDate, setFromDate] = useState(defaultFrom)
  const [toDate, setToDate] = useState(defaultTo)
  const [debouncedQ, setDebouncedQ] = useState('')
  const [tool, setTool] = useState<string>('all')
  const [miss, setMiss] = useState(false)
  const [limit, setLimit] = useState<string>('200')
  const [refreshTick, setRefreshTick] = useState(0)
  const [sortCol, setSortCol] = useState<TroLySortCol>('created_at')
  const [sortAsc, setSortAsc] = useState(false)

  const [result, setResult] = useState<{ key: string; rows: TroLyLogRow[]; hasMore: boolean }>({
    key: '',
    rows: [],
    hasMore: false,
  })

  const queryKey = `${fromDate}|${toDate}|${debouncedQ}|${tool}|${miss ? 1 : 0}|${limit}|${refreshTick}`
  const loading = result.key !== queryKey

  useEffect(() => {
    const ac = new AbortController()
    const params = new URLSearchParams()
    params.set('limit', limit)
    if (fromDate) params.set('from', fromDate)
    if (toDate) params.set('to', toDate)
    if (debouncedQ) params.set('q', debouncedQ)
    if (tool !== 'all') params.set('tool', tool)
    if (miss) params.set('miss', '1')

    fetch(`/api/admin/tro-ly?${params.toString()}`, { signal: ac.signal })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as {
          data?: TroLyLogRow[]
          hasMore?: boolean
          error?: string
        }
        if (ac.signal.aborted) return
        if (r.ok) {
          setResult({ key: queryKey, rows: j.data || [], hasMore: Boolean(j.hasMore) })
        } else {
          showNotification('error', j.error || 'Không tải được nhật ký Trợ lý AI.')
          setResult((prev) => ({ ...prev, key: queryKey }))
        }
      })
      .catch((err) => {
        if (ac.signal.aborted || err?.name === 'AbortError') return
        showNotification('error', 'Lỗi kết nối!')
        setResult((prev) => ({ ...prev, key: queryKey }))
      })

    return () => ac.abort()
  }, [queryKey, fromDate, toDate, debouncedQ, tool, miss, limit, showNotification])

  const toggleSort = (c: TroLySortCol) => {
    if (sortCol === c) setSortAsc((a) => !a)
    else { setSortCol(c); setSortAsc(c !== 'created_at') }
  }

  const sortedRows = useMemo(() => {
    const list = [...result.rows]
    list.sort((a, b) => {
      let cmp = 0
      if (sortCol === 'created_at') cmp = (a.created_at || '').localeCompare(b.created_at || '')
      else if (sortCol === 'nguoi_hoi') cmp = compareVi(a.nguoi_hoi || '', b.nguoi_hoi || '')
      else if (sortCol === 'tool') cmp = compareVi((a.tool && TROLY_TOOL_LABELS[a.tool]) || a.tool || '', (b.tool && TROLY_TOOL_LABELS[b.tool]) || b.tool || '')
      else cmp = (a.so_ket_qua ?? -1) - (b.so_ket_qua ?? -1)
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [result.rows, sortCol, sortAsc])

  const paged = usePaged(sortedRows, 'troly-log')

  const stats = useMemo(() => {
    const total = result.rows.length
    const missed = result.rows.filter((r) => r.tool === 'none' || r.so_ket_qua === 0).length
    const ok = total - missed
    const rate = total > 0 ? Math.round((ok / total) * 100) : 0
    return { total, ok, missed, rate }
  }, [result.rows])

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
    debouncedQ.trim() || tool !== 'all' || miss || preset !== '30d'
  )

  const resetFilters = () => {
    setDebouncedQ('')
    setTool('all')
    setMiss(false)
    setLimit('200')
    applyPreset('30d')
  }

  return (
    <div className="space-y-4">
      <ListFrame
        paged={paged}
        unit="câu hỏi"
        toolbar={
          <div className="space-y-2.5 w-full">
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
                  <DateField value={fromDate} onChange={(v) => { setFromDate(v); setPreset('custom') }} className="w-32" />
                  <span className="text-xs text-slate-400">→</span>
                  <DateField value={toDate} onChange={(v) => { setToDate(v); setPreset('custom') }} className="w-32" />
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={() => setRefreshTick((t) => t + 1)}
                disabled={loading}
                className="gap-1.5 h-8 px-2.5 text-xs shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={debouncedQ}
                onChange={(v) => setDebouncedQ(v.trim())}
                placeholder="Tìm câu hỏi, câu trả lời, người hỏi…"
                className="flex-1 min-w-[200px] max-w-sm"
              />

              <select
                value={tool}
                onChange={(e) => setTool(e.target.value)}
                aria-label="Lọc theo loại công cụ"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
              >
                <option value="all">Tất cả loại câu hỏi</option>
                {Object.entries(TROLY_TOOL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none px-2 py-1.5 rounded-md border border-slate-200 bg-white">
                <input
                  type="checkbox"
                  checked={miss}
                  onChange={(e) => setMiss(e.target.checked)}
                  className="w-3.5 h-3.5 accent-blue-600"
                />
                Chỉ xem câu trượt
              </label>

              <div className="flex items-center gap-1.5 ml-auto">
                <span className="text-xs text-slate-500">Tối đa</span>
                <select
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                  aria-label="Giới hạn số bản ghi tải về"
                  className="h-9 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-700"
                >
                  <option value="50">50</option>
                  <option value="200">200</option>
                  <option value="500">500</option>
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
                  Đang hiển thị <b>{result.rows.length.toLocaleString('vi-VN')}</b> câu hỏi mới nhất khớp bộ lọc —
                  vẫn còn dữ liệu cũ hơn. Hãy thu hẹp khoảng ngày hoặc tăng mức &quot;Tối đa&quot;.
                </span>
              </div>
            )}
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide sticky top-0 border-b border-slate-200 select-none">
              <tr>
                <th
                  onClick={() => toggleSort('created_at')}
                  className={`px-3 py-2 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortCol === 'created_at' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Thời gian (VN)
                    {sortCol === 'created_at' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
                <th
                  onClick={() => toggleSort('nguoi_hoi')}
                  className={`px-3 py-2 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortCol === 'nguoi_hoi' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Người hỏi
                    {sortCol === 'nguoi_hoi' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
                <th className="px-3 py-2">Câu hỏi &amp; Trả lời</th>
                <th
                  onClick={() => toggleSort('tool')}
                  className={`px-3 py-2 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortCol === 'tool' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Loại
                    {sortCol === 'tool' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
                <th
                  onClick={() => toggleSort('so_ket_qua')}
                  className={`px-3 py-2 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortCol === 'so_ket_qua' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Kết quả
                    {sortCol === 'so_ket_qua' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && result.rows.length === 0 ? (
                <TableLoading colSpan={5} label="Đang tải nhật ký Trợ lý…" />
              ) : result.rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                    Không có câu hỏi nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                paged.pageItems.map((r) => {
                  const truot = r.tool === 'none' || r.so_ket_qua === 0
                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-slate-50 ${truot ? 'bg-amber-50/40' : ''} ${loading ? 'opacity-60' : ''}`}
                    >
                      <td className="px-3 py-2 text-xs text-slate-500 whitespace-nowrap align-top tabular-nums">
                        {formatVnTimestamp(r.created_at).slice(0, 16)}
                      </td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap align-top">
                        <div className="font-medium">{r.nguoi_hoi || '—'}</div>
                        {r.role && (
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                            {roleLabel(r.role)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top max-w-xl break-words">
                        <div className="text-slate-800 font-medium">{r.cau_hoi}</div>
                        {r.tra_loi && <div className="text-xs text-slate-500 mt-0.5">↳ {r.tra_loi}</div>}
                        {r.tham_so && r.tham_so !== '{}' && (
                          <div className="t2 text-slate-400 mt-0.5 font-mono">AI hiểu: {r.tham_so}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap align-top">
                        <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          {(r.tool && TROLY_TOOL_LABELS[r.tool]) || r.tool || '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap align-top">
                        {truot ? (
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-xs font-semibold text-amber-700">Trượt</span>
                            {onQuickAddAlias && (
                              <button
                                type="button"
                                onClick={() => onQuickAddAlias(extractAliasHint(r.tham_so))}
                                title="Thêm biệt danh cho cụm từ viết tắt bị trượt"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded t3 font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition"
                              >
                                <Plus className="w-2.5 h-2.5" /> Biệt danh
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700">
                            {(r.so_ket_qua ?? 0).toLocaleString('vi-VN')} dòng
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </ListFrame>
    </div>
  )
}
