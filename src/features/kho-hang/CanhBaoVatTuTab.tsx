'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { usePaged, ListFrame, SearchInput, ClearFilters, fmtDate } from '@/ui'
import { useConfirm } from '@/components/ConfirmDialog'
import { useAlerts } from '@/features/_shell/AlertsProvider'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { THUECPC_TOPIC, KHO_TOPIC } from '@/lib/realtime'
import { Check, Undo2, RefreshCw, ChevronUp, ChevronDown } from 'lucide-react'

type Notify = (type: 'success' | 'error', message: string) => void

export type MucAlertRow = {
  ma_may: string
  ten_khach_hang: string
  model: string
  ma_muc: string
  ma_muc_list?: string[]
  loai: string
  nhom: string
  dinh_luong: number
  dinh_luong_hop?: number
  dinh_luong_dau?: number | null
  dl_hoc?: boolean
  counter: number
  counter_chot?: number
  muc_in_ngay?: number
  days_since?: number
  da_in: number
  con_lai: number
  so_hop: number
  thang_nam: string
  du_phong: number
  trang_thai: 'da_gui' | 'du_phong' | 'canh_bao' | 'on'
  giao_gan_nhat?: { so_phieu: string; ngay: string; so_luong: number } | null
}

type SortField = 'khach' | 'muc' | 'loai' | 'counter' | 'da_in' | 'con_lai' | 'giao'

function SortTh({
  field,
  label,
  sortField,
  sortAsc,
  onSort,
  align = 'left',
}: {
  field: SortField
  label: string
  sortField: SortField
  sortAsc: boolean
  onSort: (f: SortField) => void
  align?: 'left' | 'center' | 'right'
}) {
  const active = sortField === field
  const alignCls = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
  const justifyCls = align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : ''
  return (
    <th
      onClick={() => onSort(field)}
      className={`px-2.5 py-2 ${alignCls} cursor-pointer select-none transition-colors hover:bg-slate-100 ${active ? 'text-blue-600 bg-blue-50/60' : ''}`}
    >
      <span className={`inline-flex items-center gap-1 ${justifyCls}`}>
        {label}
        {active && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
      </span>
    </th>
  )
}

const normStr = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()

const cmpStr = (a: unknown, b: unknown) =>
  String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })

export default function CanhBaoVatTuTab({ showNotification }: { showNotification: Notify }) {
  const alerts = useAlerts()
  const { confirm, confirmNode } = useConfirm()
  const [rows, setRows] = useState<MucAlertRow[]>([])
  const [nguong, setNguong] = useState(2000)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [xemTatCa, setXemTatCa] = useState(false)
  const [sortField, setSortField] = useState<SortField>('khach')
  const [sortAsc, setSortAsc] = useState<boolean>(true)
  const [nhomFilter, setNhomFilter] = useState<'all' | 'muc' | 'trong'>(() => {
    try {
      const v = localStorage.getItem('soct_cbvt_nhom2')
      return v === 'all' || v === 'trong' ? v : 'muc'
    } catch {
      return 'muc'
    }
  })

  const setNhom = (v: 'all' | 'muc' | 'trong') => {
    setNhomFilter(v)
    try {
      localStorage.setItem('soct_cbvt_nhom2', v)
    } catch {
      /* ignore storage errors */
    }
  }

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortAsc(p => !p)
    else {
      setSortField(field)
      setSortAsc(true)
    }
  }

  const load = useCallback(() => {
    setLoading(true)
    setErr('')
    fetch('/api/admin/muc-sap-het' + (xemTatCa ? '?all=1' : ''))
      .then(async r => {
        const j = await r.json().catch(() => ({}))
        if (!r.ok) {
          setErr(j.error || `Lỗi tải (${r.status})`)
          setRows([])
          return
        }
        setRows(j.data || [])
        if (j.nguong) setNguong(j.nguong)
      })
      .catch(() => setErr('Lỗi kết nối'))
      .finally(() => setLoading(false))
  }, [xemTatCa])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) load()
    })
    return () => {
      active = false
    }
  }, [load])

  useRealtimeRefetch([THUECPC_TOPIC, KHO_TOPIC], 'changed', load, true, 0, undefined, 30000)

  const filtered = useMemo(() => {
    const kw = normStr(q).trim()
    return rows.filter(r => {
      if (nhomFilter !== 'all' && (r.nhom || 'muc') !== nhomFilter) return false
      if (kw && !normStr([r.ten_khach_hang, r.ma_may, r.model, r.ma_muc].join(' ')).includes(kw)) return false
      return true
    })
  }, [rows, q, nhomFilter])

  const list = useMemo(() => {
    const arr = [...filtered]
    arr.sort((a, b) => {
      if (sortField === 'khach') {
        const kc = cmpStr(a.ten_khach_hang, b.ten_khach_hang) || cmpStr(a.ma_may, b.ma_may)
        if (kc !== 0) return sortAsc ? kc : -kc
        return (Number(a.con_lai) || 0) - (Number(b.con_lai) || 0) || cmpStr(a.ma_muc, b.ma_muc)
      }
      let c = 0
      if (sortField === 'muc') c = cmpStr(a.ma_muc, b.ma_muc)
      else if (sortField === 'loai') c = cmpStr(a.loai, b.loai)
      else if (sortField === 'counter') c = (Number(a.counter) || 0) - (Number(b.counter) || 0)
      else if (sortField === 'da_in') c = (Number(a.da_in) || 0) - (Number(b.da_in) || 0)
      else if (sortField === 'con_lai') c = (Number(a.con_lai) || 0) - (Number(b.con_lai) || 0)
      else if (sortField === 'giao') c = cmpStr(a.giao_gan_nhat?.ngay, b.giao_gan_nhat?.ngay)
      if (c === 0) c = cmpStr(a.ma_may, b.ma_may) || cmpStr(a.ma_muc, b.ma_muc)
      return sortAsc ? c : -c
    })
    return arr
  }, [filtered, sortField, sortAsc])

  const zebra = useMemo(() => {
    const res: boolean[] = []
    let idx = 0
    let prev: string | null = null
    for (const r of list) {
      const key = String(r.ten_khach_hang || '')
      if (prev !== null && key !== prev) idx++
      prev = key
      res.push(idx % 2 === 1)
    }
    return res
  }, [list])

  const paged = usePaged(list, 'kho-may-thue-cbvt')

  const hasFilters = q.trim() !== '' || nhomFilter !== 'muc' || xemTatCa
  const clearFilters = () => {
    setQ('')
    setNhom('muc')
    setXemTatCa(false)
  }

  const daGui = async (r: MucAlertRow) => {
    const nhomLabel = r.nhom === 'trong' ? 'trống' : 'mực'
    const ok = await confirm(
      `Đánh dấu đã gửi ${nhomLabel} ${r.ma_muc} cho máy ${r.ma_may || '—'} (${r.ten_khach_hang}) — hộp thứ ${r.so_hop + 1}?\n\nCảnh báo này sẽ tắt cho tới chu kỳ hộp kế tiếp.`,
      { confirmLabel: 'Đã gửi', danger: false }
    )
    if (!ok) return
    const key = `${r.ma_may}|${r.ma_muc}|${r.so_hop}`
    setBusyKey(key)
    try {
      const res = await fetch('/api/admin/muc-sap-het', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ma_may: r.ma_may, ma_mucs: r.ma_muc_list || [r.ma_muc], so_hop: r.so_hop }),
      })
      if (res.ok) {
        showNotification('success', `Đã đánh dấu gửi ${nhomLabel} ${r.ma_muc}.`)
        load()
        alerts.refetch()
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Lỗi đánh dấu')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setBusyKey('')
    }
  }

  const hoanTac = async (r: MucAlertRow) => {
    const nhomLabel = r.nhom === 'trong' ? 'trống' : 'mực'
    const ok = await confirm(
      `Hoàn tác trạng thái "Đã gửi" cho ${nhomLabel} ${r.ma_muc} của máy ${r.ma_may || '—'} (${r.ten_khach_hang})?\n\nCảnh báo sẽ bật lại nếu máy vẫn sắp hết vật tư.`,
      { confirmLabel: 'Hoàn tác', danger: true }
    )
    if (!ok) return
    const key = `${r.ma_may}|${r.ma_muc}|${r.so_hop}`
    setBusyKey(key)
    try {
      const res = await fetch('/api/admin/muc-sap-het', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ma_may: r.ma_may, ma_muc: r.ma_muc, so_hop: r.so_hop }),
      })
      if (res.ok) {
        showNotification('success', `Đã hoàn tác trạng thái gửi ${nhomLabel} ${r.ma_muc}.`)
        load()
        alerts.refetch()
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Lỗi hoàn tác')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setBusyKey('')
    }
  }

  return (
    <div className="space-y-3">
      <ListFrame
        paged={!err && list.length > 0 ? paged : undefined}
        unit="vật tư"
        toolbar={
          <div className="flex items-center gap-2 flex-wrap">
            <SearchInput value={q} onChange={setQ} placeholder="Tìm khách / mã máy / model / mã mực…" className="flex-1 min-w-[200px] max-w-xs" />
            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden shrink-0 text-xs">
              {([['all', 'Tất cả'], ['muc', 'Mực'], ['trong', 'Trống']] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setNhom(v)}
                  className={`px-3 h-9 font-semibold transition border-l first:border-l-0 border-slate-200 ${
                    nhomFilter === v
                      ? v === 'trong'
                        ? 'bg-violet-600 text-white'
                        : v === 'muc'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-700 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
              <input type="checkbox" checked={xemTatCa} onChange={e => setXemTatCa(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              Xem tất cả máy
            </label>
            <ClearFilters show={hasFilters} onClear={clearFilters} />
            <span className="t3 text-slate-400 hidden xl:inline" title="Ngưỡng cố định cảnh báo vật tư (cấu hình trong Cài đặt)">
              Ngưỡng: ≤ {nguong.toLocaleString('vi-VN')} trang
            </span>
            <Button variant="outline" onClick={load} className="h-9 w-9 p-0 shrink-0 ml-auto" title="Tải lại" aria-label="Tải lại">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        }
      >
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 t2 font-semibold uppercase border-b border-slate-200 select-none">
            <tr>
              <SortTh field="khach" label="Khách / máy" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="muc" label="Vật tư" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="loai" label="Loại" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
              <SortTh field="counter" label="Counter hôm nay" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
              <SortTh field="da_in" label="Đã in / Định lượng" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
              <SortTh field="con_lai" label="Còn lại" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
              <SortTh field="giao" label="Giao gần nhất" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <th className="px-2.5 py-2 text-center">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && list.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-sm text-slate-400">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
                  Đang tải cảnh báo vật tư...
                </td>
              </tr>
            ) : err ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-rose-600">
                  ⚠ {err} — bấm Tải lại để thử lại.
                </td>
              </tr>
            ) : list.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  {xemTatCa ? 'Không có máy khớp tìm kiếm.' : 'Không có máy nào sắp cần thay vật tư.'}
                </td>
              </tr>
            ) : (
              paged.pageItems.map((r, i) => {
                const idx = (paged.page - 1) * paged.perPage + i
                const rowKey = `${r.ma_may}|${r.ma_muc}|${r.so_hop}`
                const isBusy = busyKey === rowKey
                return (
                  <tr key={rowKey} className={`hover:bg-amber-50/60 ${sortField === 'khach' ? (zebra[idx] ? 'bg-sky-50/40' : 'bg-white') : ''}`}>
                    <td className="px-2.5 py-2 font-normal">
                      <div className="t1 text-slate-800">{r.ten_khach_hang}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono t2 font-medium text-slate-700">{r.ma_may || '—'}</span>
                        {r.model && <span className="t3 text-slate-400">· {r.model}</span>}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 font-normal whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium border mr-1.5 ${r.nhom === 'trong' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-sky-50 text-sky-700 border-sky-200'}`}>
                        {r.nhom === 'trong' ? 'Trống' : 'Mực'}
                      </span>
                      <span className="font-mono t2 font-medium text-slate-700">{r.ma_muc}</span>
                    </td>
                    <td className="px-2.5 py-2 text-center font-normal">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                          r.loai === 'mau' ? 'bg-amber-50 text-amber-700 border-amber-200' : r.loai === 'tong' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {r.loai === 'mau' ? 'Màu' : r.loai === 'tong' ? 'Tổng' : 'BW'}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right font-normal">
                      <span className="font-mono text-slate-700">{Number(r.counter).toLocaleString('vi-VN')}</span>{' '}
                      <span className="t3 text-blue-500">dự đoán</span>
                      <div className="t3 text-slate-400">
                        chốt {Number(r.counter_chot ?? r.counter).toLocaleString('vi-VN')} · kỳ {r.thang_nam}
                        {r.days_since ? ` · +${r.days_since}n × ${Number(r.muc_in_ngay || 0).toLocaleString('vi-VN')}/n` : ''}
                      </div>
                    </td>
                    <td className="px-2.5 py-2 text-right font-normal">
                      {Number(r.da_in).toLocaleString('vi-VN')} /{' '}
                      <span
                        title={`Khai ${Number(r.dinh_luong).toLocaleString('vi-VN')} · đang dùng ${Number(r.dinh_luong_hop ?? r.dinh_luong).toLocaleString('vi-VN')} (${r.dl_hoc ? 'học từ lịch sử thay của chính máy này' : 'theo số khai'})`}
                        className={r.dl_hoc ? 'border-b border-dotted border-emerald-400 cursor-help' : 'cursor-help'}
                      >
                        {Number(r.dinh_luong_hop ?? r.dinh_luong).toLocaleString('vi-VN')}
                      </span>
                      {r.dl_hoc && <span className="ml-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 align-middle">học</span>}
                      <div className="t3 text-slate-400">
                        hộp thứ {r.so_hop + 1}
                        {r.so_hop === 0 && r.dinh_luong_dau ? ' · hộp theo máy' : ''}
                      </div>
                    </td>
                    <td className={`px-2.5 py-2 text-right font-semibold ${r.trang_thai !== 'canh_bao' ? 'text-slate-600' : 'text-red-600'}`}>
                      {Number(r.con_lai).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-2.5 py-2 font-normal whitespace-nowrap">
                      {r.giao_gan_nhat ? (
                        <div>
                          <span className="font-mono t2 font-medium text-slate-700">{r.giao_gan_nhat.so_phieu || '—'}</span>{' '}
                          <span className="t3 text-slate-400">×{r.giao_gan_nhat.so_luong}</span>
                          <div className="t-time text-slate-400">{fmtDate(r.giao_gan_nhat.ngay)}</div>
                        </div>
                      ) : (
                        <span className="text-slate-300">Chưa có</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        {r.trang_thai === 'canh_bao' && (
                          <button
                            type="button"
                            onClick={() => daGui(r)}
                            disabled={isBusy}
                            title="Đánh dấu đã gửi mực / vật tư"
                            aria-label="Đánh dấu đã gửi mực"
                            className="w-7 h-7 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white inline-flex items-center justify-center transition disabled:opacity-50"
                          >
                            {isBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {r.trang_thai === 'da_gui' && (
                          <>
                            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                              Đã gửi
                            </span>
                            <button
                              type="button"
                              onClick={() => hoanTac(r)}
                              disabled={isBusy}
                              title="Hoàn tác trạng thái đã gửi"
                              aria-label="Hoàn tác trạng thái đã gửi"
                              className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700 inline-flex items-center justify-center transition disabled:opacity-50"
                            >
                              {isBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                            </button>
                          </>
                        )}
                        {r.trang_thai === 'du_phong' && (
                          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Còn dự phòng{r.du_phong > 0 ? ` (${r.du_phong})` : ''}
                          </span>
                        )}
                        {r.trang_thai === 'on' && (
                          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                            Còn nhiều
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListFrame>
      {confirmNode}
    </div>
  )
}
