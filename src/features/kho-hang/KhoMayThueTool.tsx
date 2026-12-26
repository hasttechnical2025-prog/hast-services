'use client'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  RefreshCw,
  PenSquare,
  X,
  FileText,
  AlertTriangle,
  Printer,
  ChevronUp,
  ChevronDown,
  Download,
  Loader2,
} from 'lucide-react'
import { usePaged, ListFrame, SearchInput, ClearFilters, TableLoading, fmtDate, normVi, useDirtyState } from '@/ui'
import { normDirtyText } from '@/lib/dirty-state'
import { exportRowsToExcel } from '@/lib/excel'

// Kho máy thuê: danh sách biên bản giám định máy thuê/CPC lấy từ app Techbot (bảng
// `inspections`, chung Supabase). Xem chi tiết vật tư + sửa; cảnh báo máy đã cho khách khác thuê.
interface Insp {
  id: string
  serial: string
  model: string
  khach_hang: string
  dia_chi: string
  tinh_trang: string
  counter: string
  ktv: string
  ngay: string
  khach_hien_tai: string
  loai_hd_hien_tai: string
  da_thue_lai: boolean
  chi_tiet: Record<string, unknown>
}

// Các mục vật tư/bộ phận trong biên bản Techbot (key trong data.jsonb -> nhãn hiển thị).
const VAT_TU_FIELDS: Array<[string, string]> = [
  ['toner_k', 'Mực đen (K)'], ['toner_c', 'Mực xanh (C)'], ['toner_m', 'Mực hồng (M)'], ['toner_y', 'Mực vàng (Y)'],
  ['drum_k', 'Trống đen (K)'], ['drum_c', 'Trống (C)'], ['drum_m', 'Trống (M)'], ['drum_y', 'Trống (Y)'],
  ['dev_k', 'Mực từ đen (K)'], ['dev_c', 'Mực từ (C)'], ['dev_m', 'Mực từ (M)'], ['dev_y', 'Mực từ (Y)'],
  ['fuse', 'Bộ sấy'], ['belt', 'Đai (belt)'], ['roller', 'Lô / Trục'],
  ['feed0', 'Nạp giấy khay tay'], ['feed1', 'Nạp giấy khay 1'], ['feed2', 'Nạp giấy khay 2'],
  ['feed_df', 'Nạp giấy (DF)'], ['feed_du', 'Nạp giấy (DU)'],
  ['finisher', 'Finisher'], ['options', 'Tùy chọn'], ['others', 'Khác'],
]

// Lấy cụm số đầu tiên trong chuỗi counter (VD "12.000 / 3.400" -> 12000) để sort đúng.
function parsePrimaryCounter(raw: string): number {
  const firstSegment = String(raw || '').split(/[/,|;]/)[0] || ''
  const digits = firstSegment.replace(/\D/g, '')
  return digits ? Number(digits) : 0
}

// Hiển thị counter: nếu là 1 số nguyên thuần (vd "1259525") thì chấm nghìn cho dễ đọc;
// dạng ghép (đen/màu, có "/") hoặc có chữ thì giữ nguyên.
function fmtCounterDisplay(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) return '—'
  const digits = s.replace(/[.,\s]/g, '')
  if (/^\d+$/.test(digits) && !/[/|;\-–a-zA-Z]/.test(s)) {
    return Number(digits).toLocaleString('vi-VN')
  }
  return s
}

export default function KhoMayThueTool({
  showNotification,
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const [rows, setRows] = useState<Insp[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [fStatus, setFStatus] = useState<'all' | 'chua_thue' | 'dang_thue' | 'thue_lai'>('all')
  const [sortField, setSortField] = useState<string>('model')
  const [sortAsc, setSortAsc] = useState<boolean>(true)
  const [editing, setEditing] = useState<Insp | null>(null)
  const [detail, setDetail] = useState<Insp | null>(null)
  const [saving, setSaving] = useState(false)
  const [vatTu, setVatTu] = useState<Record<string, string>>({})

  const editDraft = useMemo(
    () =>
      editing
        ? {
            khach_hang: normDirtyText(editing.khach_hang),
            dia_chi: normDirtyText(editing.dia_chi),
            tinh_trang: normDirtyText(editing.tinh_trang),
            counter: normDirtyText(editing.counter),
            vat_tu: vatTu,
          }
        : null,
    [editing, vatTu]
  )
  const editDirty = useDirtyState(editDraft)

  const openEdit = (r: Insp) => {
    const d = r.chi_tiet || {}
    const v: Record<string, string> = {}
    for (const [k] of VAT_TU_FIELDS) v[k] = String(d[k] ?? '')
    setVatTu(v)
    setEditing({ ...r })
    editDirty.setBaseline({
      khach_hang: normDirtyText(r.khach_hang),
      dia_chi: normDirtyText(r.dia_chi),
      tinh_trang: normDirtyText(r.tinh_trang),
      counter: normDirtyText(r.counter),
      vat_tu: { ...v },
    })
  }

  const fetchList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/kho-may-thue')
      const j = (await res.json()) as { data?: Insp[]; error?: string }
      if (res.ok) setRows(j.data || [])
      else showNotification('error', j.error || 'Lỗi tải danh sách')
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setLoading(false)
    }
  }, [showNotification])

  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/kho-may-thue')
      .then(async res => {
        const j = (await res.json()) as { data?: Insp[]; error?: string }
        if (cancelled) return
        if (res.ok) setRows(j.data || [])
        else showNotification('error', j.error || 'Lỗi tải danh sách')
      })
      .catch(() => {
        if (!cancelled) showNotification('error', 'Lỗi kết nối')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [showNotification])

  const counts = useMemo(() => {
    let chuaThue = 0
    let thueLai = 0
    for (const r of rows) {
      if (!String(r.khach_hien_tai || '').trim()) chuaThue++
      if (r.da_thue_lai) thueLai++
    }
    return { chuaThue, thueLai }
  }, [rows])

  const filtered = useMemo(() => {
    const toks = normVi(q).split(/\s+/).filter(Boolean)
    return rows.filter(r => {
      const hasCur = String(r.khach_hien_tai || '').trim() !== ''
      if (fStatus === 'chua_thue' && hasCur) return false
      if (fStatus === 'dang_thue' && !hasCur) return false
      if (fStatus === 'thue_lai' && !r.da_thue_lai) return false
      if (!toks.length) return true
      const hay = normVi(`${r.serial} ${r.model} ${r.khach_hang} ${r.khach_hien_tai} ${r.dia_chi} ${r.ktv}`)
      return toks.every(t => hay.includes(t))
    })
  }, [rows, q, fStatus])

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortAsc(prev => !prev)
    } else {
      setSortField(field)
      setSortAsc(field === 'ngay' ? false : true)
    }
  }

  const sortedRows = useMemo(() => {
    const list = [...filtered]
    list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'serial') {
        cmp = (a.serial || '').localeCompare(b.serial || '', 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'model') {
        cmp = (a.model || '').localeCompare(b.model || '', 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'khach_hang') {
        cmp = (a.khach_hang || '').localeCompare(b.khach_hang || '', 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'khach_hien_tai') {
        cmp = (a.khach_hien_tai || '').localeCompare(b.khach_hien_tai || '', 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'tinh_trang') {
        cmp = (a.tinh_trang || '').localeCompare(b.tinh_trang || '', 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'counter') {
        cmp = parsePrimaryCounter(a.counter) - parsePrimaryCounter(b.counter)
      } else if (sortField === 'ngay') {
        cmp = (a.ngay || '').localeCompare(b.ngay || '')
      }
      if (cmp === 0) cmp = (a.serial || '').localeCompare(b.serial || '', 'vi', { numeric: true, sensitivity: 'base' })
      if (cmp === 0) cmp = (a.id || '').localeCompare(b.id || '')
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filtered, sortField, sortAsc])

  const paged = usePaged(sortedRows, 'kho-may-thue')

  const exportBienBan = async (r: Insp) => {
    try {
      const res = await fetch(`/api/admin/kho-may-thue/bien-ban?id=${encodeURIComponent(r.id)}`)
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string }
        showNotification('error', j.error || 'Lỗi xuất biên bản')
        return
      }
      const blob = await res.blob()
      const cd = res.headers.get('Content-Disposition') || ''
      const fname = decodeURIComponent((cd.match(/filename="?([^"]+)"?/) || [])[1] || 'Bien-ban-giam-dinh.docx')
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fname
      a.click()
      URL.revokeObjectURL(url)
      showNotification('success', 'Đã xuất biên bản giám định (.docx).')
    } catch {
      showNotification('error', 'Lỗi kết nối')
    }
  }

  const exportExcel = () => {
    if (sortedRows.length === 0) {
      showNotification('error', 'Không có biên bản nào để xuất.')
      return
    }
    const headers = ['Serial', 'Model', 'Khách lúc giám định', 'Khách đang thuê (HAST)', 'Loại HĐ', 'Tình trạng', 'Counter', 'KTV', 'Ngày lập']
    const dataRows = sortedRows.map(r => [
      r.serial || '',
      r.model || '',
      r.khach_hang || '',
      r.khach_hien_tai || '',
      r.loai_hd_hien_tai || '',
      r.tinh_trang || '',
      r.counter || '',
      r.ktv || '',
      fmtDate(r.ngay),
    ])
    exportRowsToExcel('Kho-may-thue', headers, dataRows)
  }

  const save = async () => {
    if (!editing || !editDirty.isDirty) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/kho-may-thue', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editing.id,
          khach_hang: editing.khach_hang,
          dia_chi: editing.dia_chi,
          tinh_trang: editing.tinh_trang,
          counter: editing.counter,
          vat_tu: vatTu,
        }),
      })
      if (res.ok) {
        showNotification('success', 'Đã cập nhật biên bản.')
        setEditing(null)
        await fetchList()
      } else {
        const e = (await res.json()) as { error?: string }
        showNotification('error', e.error || 'Lỗi lưu')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setSaving(false)
    }
  }

  const renderSortTh = (field: string, label: string, extraCls = '') => (
    <th
      onClick={() => handleSort(field)}
      className={`text-left px-3 py-2.5 font-semibold whitespace-nowrap cursor-pointer select-none transition-colors hover:bg-slate-100 ${extraCls} ${
        sortField === field ? 'text-blue-600 bg-blue-50/60' : ''
      }`}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {sortField === field && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
      </span>
    </th>
  )

  return (
    <div className="space-y-4">
      <ListFrame
        paged={paged}
        unit="máy"
        toolbar={
          <div className="flex items-center gap-2 flex-wrap w-full">
            <SearchInput value={q} onChange={setQ} placeholder="Tìm serial / model / khách / KTV…" className="w-64" />
            <select
              value={fStatus}
              onChange={e => setFStatus(e.target.value as typeof fStatus)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="all">Tất cả ({rows.length})</option>
              <option value="chua_thue">Chưa cho thuê ({counts.chuaThue})</option>
              <option value="dang_thue">Đang cho thuê ({rows.length - counts.chuaThue})</option>
              <option value="thue_lai">Đã thuê lại khách khác ({counts.thueLai})</option>
            </select>
            <ClearFilters
              show={!!q || fStatus !== 'all'}
              onClear={() => { setQ(''); setFStatus('all') }}
            />
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={exportExcel}
                disabled={sortedRows.length === 0}
                className="gap-1.5 h-9 text-xs px-3"
                title="Xuất Excel danh sách máy thuê theo bộ lọc"
              >
                <Download className="w-3.5 h-3.5" /> Xuất Excel
              </Button>
              <Button variant="outline" type="button" onClick={fetchList} disabled={loading} className="gap-1.5 h-9 text-xs px-3">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
              </Button>
            </div>
          </div>
        }
      >
        <table className="w-full text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 t2 uppercase border-b border-slate-200">
            <tr>
              {renderSortTh('serial', 'Serial')}
              {renderSortTh('model', 'Model')}
              {renderSortTh('khach_hang', 'Khách lúc giám định')}
              {renderSortTh('khach_hien_tai', 'Khách đang thuê (HAST)')}
              {renderSortTh('tinh_trang', 'Tình trạng')}
              {renderSortTh('counter', 'Counter')}
              {renderSortTh('ngay', 'Ngày')}
              <th className="text-center px-3 py-2.5 font-semibold whitespace-nowrap w-28">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && sortedRows.length === 0 ? (
              <TableLoading colSpan={8} label="Đang tải kho máy thuê…" />
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="text-center text-slate-400 py-8">
                  Không có biên bản nào khớp bộ lọc.
                </td>
              </tr>
            ) : paged.pageItems.map(r => (
              <tr key={r.id} className={`hover:bg-slate-50/70 align-top ${r.da_thue_lai ? 'bg-rose-50/40' : ''}`}>
                <td className="px-3 py-2 font-mono t2 font-medium text-slate-800 whitespace-nowrap">{r.serial || '—'}</td>
                <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{r.model || '—'}</td>
                <td className="px-3 py-2 text-slate-700">{r.khach_hang || '—'}</td>
                <td className="px-3 py-2">
                  {r.khach_hien_tai ? (
                    <span className={r.da_thue_lai ? 'text-rose-700 font-medium' : 'text-slate-700'}>
                      {r.da_thue_lai && <AlertTriangle className="w-3.5 h-3.5 inline -mt-0.5 mr-1 text-rose-600" />}
                      {r.khach_hien_tai}
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
                <td className="px-3 py-2 min-w-[14rem] text-slate-600">{r.tinh_trang || '—'}</td>
                <td className="px-3 py-2 font-mono t2 text-slate-700 whitespace-nowrap">{fmtCounterDisplay(r.counter)}</td>
                <td className="px-3 py-2 font-mono t2 text-slate-600 whitespace-nowrap">{fmtDate(r.ngay) || '—'}</td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <div className="flex items-center justify-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDetail(r)}
                      aria-label={`Xem chi tiết ${r.serial}`}
                      title="Xem chi tiết vật tư"
                      className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-blue-700 hover:bg-blue-50 hover:border-blue-200 transition"
                    >
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportBienBan(r)}
                      aria-label={`Xuất biên bản ${r.serial}`}
                      title="Xuất biên bản giám định (.docx)"
                      className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      aria-label={`Sửa biên bản ${r.serial}`}
                      title="Sửa biên bản"
                      className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition"
                    >
                      <PenSquare className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ListFrame>

      {/* MODAL CHI TIẾT VẬT TƯ (KHÔNG đóng khi bấm nền tối) */}
      {detail && (() => {
        const d = detail.chi_tiet || {}
        const vt = VAT_TU_FIELDS.filter(([k]) => String(d[k] ?? '').trim())
        return (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
              <div className="flex items-center justify-between p-4 border-b border-slate-100">
                <h3 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" /> Chi tiết giám định
                </h3>
                <button
                  type="button"
                  onClick={() => setDetail(null)}
                  aria-label="Đóng"
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {detail.da_thue_lai && (
                  <div className="text-xs bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-rose-700 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>
                      Máy đã <span className="font-semibold">cho khách khác thuê</span>. Lúc giám định: <span className="font-semibold">{detail.khach_hang || '—'}</span> → hiện đang thuê: <span className="font-semibold">{detail.khach_hien_tai}</span>{detail.loai_hd_hien_tai ? ` (${detail.loai_hd_hien_tai})` : ''}.
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <Info label="Serial" value={detail.serial} mono />
                  <Info label="Model" value={detail.model} />
                  <Info label="Mã máy" value={d.code} mono />
                  <Info label="Khách lúc giám định" value={detail.khach_hang} />
                  <Info label="Khách đang thuê (HAST)" value={detail.khach_hien_tai} />
                  <Info label="Counter" value={fmtCounterDisplay(detail.counter)} mono />
                  <Info label="KTV giám định" value={detail.ktv} />
                  <Info label="Ngày lập" value={fmtDate(detail.ngay)} />
                  <Info label="Ngày kiểm tra" value={d.ins_date} />
                </div>

                {String(d.machine_condition ?? '').trim() && (
                  <div className="space-y-1">
                    <div className="t3 font-semibold text-slate-400 uppercase">Tình trạng chung</div>
                    <div className="text-xs text-slate-700 bg-slate-50 rounded-md px-3 py-2 whitespace-pre-wrap">
                      {String(d.machine_condition)}
                    </div>
                  </div>
                )}
                {String(d.ly_do ?? '').trim() && (
                  <div className="space-y-1">
                    <div className="t3 font-semibold text-slate-400 uppercase">Lý do giám định</div>
                    <div className="text-xs text-slate-700 bg-slate-50 rounded-md px-3 py-2 whitespace-pre-wrap">
                      {String(d.ly_do)}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="t3 font-semibold text-slate-400 uppercase">Chi tiết vật tư / bộ phận ({vt.length})</div>
                  {vt.length === 0 ? (
                    <p className="text-xs text-slate-400">Biên bản không ghi chi tiết vật tư.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 border border-slate-200 rounded-lg p-3">
                      {vt.map(([k, label]) => (
                        <div key={k} className="flex items-center justify-between gap-2 text-xs border-b border-dashed border-slate-100 py-0.5">
                          <span className="text-slate-500">{label}</span>
                          <span className="font-medium text-slate-800 text-right">{String(d[k])}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    const target = detail
                    setDetail(null)
                    openEdit(target)
                  }}
                  className="gap-1.5 h-8 text-xs"
                >
                  <PenSquare className="w-3.5 h-3.5" /> Sửa
                </Button>
                <Button type="button" onClick={() => setDetail(null)} className="h-8 text-xs">
                  Đóng
                </Button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* MODAL SỬA (KHÔNG đóng khi bấm nền tối) */}
      {editing && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
            <div className="p-4 border-b border-slate-100">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-800">Cập nhật biên bản</h3>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  aria-label="Đóng"
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="t2 text-slate-500 mt-1">
                Máy <span className="font-mono font-semibold text-slate-700">{editing.serial || '—'}</span> · {editing.model || '—'} · lập {fmtDate(editing.ngay)}
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">Khách hàng (lúc giám định)</label>
                  <Input value={editing.khach_hang} onChange={e => setEditing({ ...editing, khach_hang: e.target.value })} className="bg-white h-9 text-xs" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">Địa chỉ</label>
                  <Input value={editing.dia_chi} onChange={e => setEditing({ ...editing, dia_chi: e.target.value })} className="bg-white h-9 text-xs" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">Counter (đen / màu)</label>
                  <Input value={editing.counter} onChange={e => setEditing({ ...editing, counter: e.target.value })} className="bg-white h-9 text-xs" placeholder="VD: 12.000 / 3.400" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">Tình trạng máy</label>
                  <textarea
                    value={editing.tinh_trang}
                    onChange={e => setEditing({ ...editing, tinh_trang: e.target.value })}
                    rows={4}
                    className="w-full p-2.5 rounded-md border border-slate-300 text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="t3 font-semibold text-slate-400 uppercase">Chi tiết trống / mực / vật tư</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 border border-slate-200 rounded-lg p-3">
                  {VAT_TU_FIELDS.map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2">
                      <span className="t2 text-slate-500 w-28 shrink-0">{label}</span>
                      <Input
                        value={vatTu[k] ?? ''}
                        onChange={e => setVatTu({ ...vatTu, [k]: e.target.value })}
                        className="h-8 bg-white text-xs flex-1"
                        placeholder="—"
                      />
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setEditing(null)} disabled={saving} className="h-8 text-xs">
                Hủy
              </Button>
              <Button type="button" onClick={save} disabled={saving || !editDirty.isDirty} className="h-8 text-xs gap-1.5">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{saving ? 'Đang lưu…' : 'Lưu'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Info({ label, value, mono }: { label: string; value: unknown; mono?: boolean }) {
  return (
    <div className="space-y-0.5">
      <div className="t3 font-semibold text-slate-400 uppercase">{label}</div>
      <div className={`text-xs text-slate-800 ${mono ? 'font-mono' : ''}`}>{String(value ?? '').trim() || '—'}</div>
    </div>
  )
}
