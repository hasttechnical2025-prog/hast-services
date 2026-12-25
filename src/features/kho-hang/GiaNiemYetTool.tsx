'use client'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  Upload,
  RefreshCw,
  Save,
  ChevronUp,
  ChevronDown,
  Download,
  AlertTriangle,
  Check,
  X,
  RotateCcw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TableLoading, usePaged, ListFrame, SearchInput, ClearFilters, normVi, MoneyInput, fmtMoneyDec, parseDecMoney } from '@/ui'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import { exportRowsToExcel } from '@/lib/excel'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { KHO_TOPIC, DATA_EVENT } from '@/lib/realtime'

type PriceKey = 'gia_niem_yet' | 'gia_nhan_vien' | 'gia_quan_ly'

interface GiaRow {
  ma_hang: string
  ten_hang: string | null
  model: string | null
  hang: string | null
  ton_kho: number
  ngung_su_dung?: boolean
  ma_thay_the?: string | null
  gia_niem_yet?: number | null
  gia_nhan_vien?: number | null
  gia_quan_ly?: number | null
}

interface PriceCols {
  niem_yet: boolean
  nhan_vien: boolean
  quan_ly: boolean
}

interface EditEntry {
  gia_niem_yet: string
  gia_nhan_vien: string
  gia_quan_ly: string
}

interface PreviewRow {
  ma_hang: string
  prices: Partial<Record<PriceKey, number>>
  status: 'ok' | 'err'
  note: string
}

const PRICE_OPTS: Array<[string, string]> = [
  ['', '— bỏ qua —'],
  ['gia_niem_yet', 'Giá niêm yết'],
  ['gia_nhan_vien', 'Giá nhân viên'],
  ['gia_quan_ly', 'Giá quản lý'],
]

const PRICE_LABEL: Record<PriceKey, string> = {
  gia_niem_yet: 'Niêm yết',
  gia_nhan_vien: 'Nhân viên',
  gia_quan_ly: 'Quản lý',
}

function rowToEdit(r: GiaRow): EditEntry {
  return {
    gia_niem_yet: r.gia_niem_yet != null ? String(r.gia_niem_yet) : '',
    gia_nhan_vien: r.gia_nhan_vien != null ? String(r.gia_nhan_vien) : '',
    gia_quan_ly: r.gia_quan_ly != null ? String(r.gia_quan_ly) : '',
  }
}

function isRowDirty(r: GiaRow, e: EditEntry | undefined, cols: PriceCols): boolean {
  if (!e) return false
  const orig = rowToEdit(r)
  if (cols.niem_yet && e.gia_niem_yet !== orig.gia_niem_yet) return true
  if (cols.nhan_vien && e.gia_nhan_vien !== orig.gia_nhan_vien) return true
  if (cols.quan_ly && e.gia_quan_ly !== orig.gia_quan_ly) return true
  return false
}

function fmtNum(n: number | null | undefined): string {
  return n == null ? '—' : fmtMoneyDec(n, INVOICE_MAX_DECIMALS)
}

export function GiaNiemYetTool({
  showNotification,
  hangOptions,
}: {
  showNotification: (t: 'success' | 'error', m: string) => void
  hangOptions: string[]
}) {
  const [rows, setRows] = useState<GiaRow[]>([])
  const [cols, setCols] = useState<PriceCols>({ niem_yet: true, nhan_vien: false, quan_ly: false })
  const [canEdit, setCanEdit] = useState(false)
  const [loading, setLoading] = useState(true)

  const [q, setQ] = useState('')
  const [qModel, setQModel] = useState('')
  const [fHang, setFHang] = useState('')
  // Bộ lọc trạng thái (chỉ Admin có quyền sửa mới thấy; mặc định ẩn hàng ngưng sử dụng).
  const [fStatus, setFStatus] = useState<'active' | 'no_price' | 'has_price' | 'inactive' | 'all'>('active')

  const [edits, setEdits] = useState<Record<string, EditEntry>>({})
  const [savingMa, setSavingMa] = useState<string | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [colMap, setColMap] = useState<string[]>(['gia_niem_yet', 'gia_nhan_vien', 'gia_quan_ly'])
  const [preview, setPreview] = useState<PreviewRow[] | null>(null)
  const [importing, setImporting] = useState(false)

  const [sortField, setSortField] = useState<string>('ma_hang')
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const dirtySetRef = useRef<Set<string>>(new Set())

  const dirtyRows = useMemo(() => {
    if (!canEdit) return []
    return rows.filter(r => isRowDirty(r, edits[r.ma_hang], cols))
  }, [canEdit, rows, edits, cols])

  useEffect(() => {
    dirtySetRef.current = new Set(dirtyRows.map(r => r.ma_hang))
  }, [dirtyRows])

  const load = useCallback(async (quiet = false, resetEdits = false) => {
    if (!quiet) setLoading(true)
    try {
      const res = await fetch('/api/admin/gia-niem-yet')
      const j = (await res.json()) as { data?: GiaRow[]; cols?: PriceCols; canEdit?: boolean; error?: string }
      if (!res.ok) throw new Error(j.error || 'Không tải được giá niêm yết')
      const data = j.data || []
      setRows(data)
      if (j.cols) setCols(j.cols)
      setCanEdit(!!j.canEdit)
      setEdits(prev => {
        const next: Record<string, EditEntry> = {}
        for (const r of data) {
          if (!resetEdits && dirtySetRef.current.has(r.ma_hang) && prev[r.ma_hang]) {
            next[r.ma_hang] = prev[r.ma_hang]
          } else {
            next[r.ma_hang] = rowToEdit(r)
          }
        }
        return next
      })
    } catch (e: unknown) {
      if (!quiet) showNotification('error', e instanceof Error ? e.message : 'Không tải được giá niêm yết')
    } finally {
      setLoading(false)
    }
  }, [showNotification])

  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/gia-niem-yet')
      .then(async res => {
        const j = (await res.json()) as { data?: GiaRow[]; cols?: PriceCols; canEdit?: boolean; error?: string }
        if (cancelled) return
        if (!res.ok) throw new Error(j.error || 'Không tải được giá niêm yết')
        const data = j.data || []
        setRows(data)
        if (j.cols) setCols(j.cols)
        setCanEdit(!!j.canEdit)
        const m: Record<string, EditEntry> = {}
        for (const r of data) m[r.ma_hang] = rowToEdit(r)
        setEdits(m)
      })
      .catch((e: unknown) => {
        if (!cancelled) showNotification('error', e instanceof Error ? e.message : 'Không tải được giá niêm yết')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [showNotification])

  useRealtimeRefetch(KHO_TOPIC, DATA_EVENT, () => { void load(true, false) }, true, 0, undefined, 45000)

  const maCanonicalByUpper = useMemo(() => {
    const map = new Map<string, string>()
    for (const r of rows) map.set(String(r.ma_hang || '').trim().toUpperCase(), r.ma_hang)
    return map
  }, [rows])

  const allHangOptions = useMemo(() => {
    const set = new Set<string>(hangOptions || [])
    for (const r of rows) {
      const h = String(r.hang || '').trim()
      if (h) set.add(h)
    }
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'))
  }, [hangOptions, rows])

  const setBulk = (v: string) => {
    setBulkText(v)
    setPreview(null)
  }

  const dupColTargets = useMemo(() => {
    const seen = new Set<string>()
    const dups = new Set<string>()
    for (const c of colMap) {
      if (!c) continue
      if (seen.has(c)) dups.add(c)
      else seen.add(c)
    }
    return [...dups] as PriceKey[]
  }, [colMap])

  const doCheck = () => {
    if (dupColTargets.length > 0) {
      showNotification('error', `Đang chọn trùng cột giá (${dupColTargets.map(c => PRICE_LABEL[c]).join(', ')}) — hãy chỉnh lại trước khi kiểm tra.`)
      return
    }
    const seenMa = new Map<string, number>()
    const out: PreviewRow[] = bulkText
      .split(/\r?\n/)
      .map(l => l.replace(/\s+$/, ''))
      .filter(l => l.trim())
      .map(l => {
        const c = l.split('\t').length > 1 ? l.split('\t') : l.split(/\s{2,}|;/)
        const maRaw = (c[0] || '').trim().toUpperCase()
        const canonical = maCanonicalByUpper.get(maRaw)
        const prices: Partial<Record<PriceKey, number>> = {}
        colMap.forEach((tgt, i) => {
          if (tgt) {
            const parsed = parseDecMoney(String(c[i + 1] ?? ''))
            if (parsed != null && parsed >= 0) prices[tgt as PriceKey] = roundDec(parsed, INVOICE_MAX_DECIMALS)
          }
        })
        let status: 'ok' | 'err' = 'ok'
        let note = ''
        if (!maRaw) {
          status = 'err'
          note = 'Thiếu mã'
        } else if (!canonical) {
          status = 'err'
          note = 'Không có trong kho'
        } else if (Object.keys(prices).length === 0) {
          status = 'err'
          note = 'Không có giá'
        } else {
          const prevCount = seenMa.get(canonical) || 0
          seenMa.set(canonical, prevCount + 1)
          if (prevCount > 0) note = 'Trùng mã (lấy dòng sau)'
        }
        return { ma_hang: canonical || maRaw, prices, status, note }
      })
    if (out.length === 0) {
      showNotification('error', 'Chưa có dòng để kiểm tra')
      return
    }
    setPreview(out)
  }

  const doImport = async () => {
    const items = (preview || []).filter(r => r.status === 'ok').map(r => ({ ma_hang: r.ma_hang, ...r.prices }))
    if (items.length === 0) {
      showNotification('error', 'Không có dòng hợp lệ để nhập')
      return
    }
    setImporting(true)
    try {
      const res = await fetch('/api/admin/gia-niem-yet', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = (await res.json()) as { count?: number; error?: string }
      if (res.ok) {
        showNotification('success', `Đã nhập giá cho ${j.count ?? items.length} mã.`)
        setBulkText('')
        setPreview(null)
        setBulkOpen(false)
        await load(false, true)
      } else {
        showNotification('error', j.error || 'Lỗi import')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setImporting(false)
    }
  }

  const handleSort = (f: string) => {
    if (sortField === f) setSortAsc(p => !p)
    else {
      setSortField(f)
      setSortAsc(true)
    }
  }

  const filtered = useMemo(() => {
    const kw = normVi(q)
    const km = normVi(qModel)
    const hFilter = fHang.trim().toLowerCase()
    const base = rows.filter(r => {
      if (canEdit) {
        const hasAnyPrice = r.gia_niem_yet != null || r.gia_nhan_vien != null || r.gia_quan_ly != null
        if (fStatus === 'active' && r.ngung_su_dung) return false
        if (fStatus === 'inactive' && !r.ngung_su_dung) return false
        if (fStatus === 'no_price' && (r.ngung_su_dung || hasAnyPrice)) return false
        if (fStatus === 'has_price' && (r.ngung_su_dung || !hasAnyPrice)) return false
      }
      if (kw) {
        const hay = normVi(`${r.ma_hang || ''} ${r.ten_hang || ''} ${r.ma_thay_the || ''}`)
        if (!hay.includes(kw)) return false
      }
      if (km && !normVi(r.model || '').includes(km)) return false
      if (hFilter && String(r.hang || '').trim().toLowerCase() !== hFilter) return false
      return true
    })

    const txt = (a: string | null | undefined, b: string | null | undefined) =>
      String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })
    const numNullable = (a: number | null | undefined, b: number | null | undefined) => {
      if (a == null && b == null) return 0
      if (a == null) return 1
      if (b == null) return -1
      const diff = Number(a) - Number(b)
      return sortAsc ? diff : -diff
    }

    base.sort((a, b) => {
      if (sortField === 'gia_niem_yet') {
        const c = numNullable(a.gia_niem_yet, b.gia_niem_yet)
        return c !== 0 ? c : txt(a.ma_hang, b.ma_hang)
      }
      if (sortField === 'gia_nhan_vien') {
        const c = numNullable(a.gia_nhan_vien, b.gia_nhan_vien)
        return c !== 0 ? c : txt(a.ma_hang, b.ma_hang)
      }
      if (sortField === 'gia_quan_ly') {
        const c = numNullable(a.gia_quan_ly, b.gia_quan_ly)
        return c !== 0 ? c : txt(a.ma_hang, b.ma_hang)
      }
      let c = 0
      if (sortField === 'ma_hang') c = txt(a.ma_hang, b.ma_hang)
      else if (sortField === 'ten_hang') c = txt(a.ten_hang, b.ten_hang)
      else if (sortField === 'model') c = txt(a.model, b.model)
      else if (sortField === 'hang') c = txt(a.hang, b.hang)
      else if (sortField === 'ton_kho') c = (Number(a.ton_kho) || 0) - (Number(b.ton_kho) || 0)
      if (c === 0) c = txt(a.ma_hang, b.ma_hang)
      return sortAsc ? c : -c
    })
    return base
  }, [rows, q, qModel, fHang, fStatus, canEdit, sortField, sortAsc])

  const paged = usePaged(filtered, 'gia-niem-yet')

  const setE = (ma: string, k: PriceKey, v: string) =>
    setEdits(p => ({ ...p, [ma]: { ...(p[ma] || { gia_niem_yet: '', gia_nhan_vien: '', gia_quan_ly: '' }), [k]: v.replace(/\D/g, '') } }))

  const saveRow = async (ma: string) => {
    setSavingMa(ma)
    try {
      const e = edits[ma] || { gia_niem_yet: '', gia_nhan_vien: '', gia_quan_ly: '' }
      const body: { ma_hang: string; gia_niem_yet?: string; gia_nhan_vien?: string; gia_quan_ly?: string } = { ma_hang: ma }
      if (cols.niem_yet) body.gia_niem_yet = e.gia_niem_yet
      if (cols.nhan_vien) body.gia_nhan_vien = e.gia_nhan_vien
      if (cols.quan_ly) body.gia_quan_ly = e.gia_quan_ly
      const res = await fetch('/api/admin/gia-niem-yet', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) {
        showNotification('success', `Đã lưu giá ${ma}`)
        setRows(prev =>
          prev.map(r =>
            r.ma_hang === ma
              ? {
                  ...r,
                  gia_niem_yet: cols.niem_yet ? (e.gia_niem_yet === '' ? null : Number(e.gia_niem_yet)) : r.gia_niem_yet,
                  gia_nhan_vien: cols.nhan_vien ? (e.gia_nhan_vien === '' ? null : Number(e.gia_nhan_vien)) : r.gia_nhan_vien,
                  gia_quan_ly: cols.quan_ly ? (e.gia_quan_ly === '' ? null : Number(e.gia_quan_ly)) : r.gia_quan_ly,
                }
              : r,
          ),
        )
      } else {
        showNotification('error', j.error || 'Lỗi lưu giá')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setSavingMa(null)
    }
  }

  const saveAllDirty = async () => {
    if (dirtyRows.length === 0) return
    setSavingAll(true)
    try {
      const items = dirtyRows.map(r => {
        const e = edits[r.ma_hang] || rowToEdit(r)
        const it: { ma_hang: string; gia_niem_yet?: string; gia_nhan_vien?: string; gia_quan_ly?: string } = { ma_hang: r.ma_hang }
        if (cols.niem_yet) it.gia_niem_yet = e.gia_niem_yet
        if (cols.nhan_vien) it.gia_nhan_vien = e.gia_nhan_vien
        if (cols.quan_ly) it.gia_quan_ly = e.gia_quan_ly
        return it
      })
      const res = await fetch('/api/admin/gia-niem-yet', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = (await res.json()) as { count?: number; error?: string }
      if (res.ok) {
        showNotification('success', `Đã lưu giá cho ${j.count ?? items.length} mặt hàng.`)
        await load(false, true)
      } else {
        showNotification('error', j.error || 'Lỗi lưu giá hàng loạt')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setSavingAll(false)
    }
  }

  const discardDirty = () => {
    setEdits(() => {
      const m: Record<string, EditEntry> = {}
      for (const r of rows) m[r.ma_hang] = rowToEdit(r)
      return m
    })
  }

  const exportExcel = () => {
    if (filtered.length === 0) {
      showNotification('error', 'Không có vật tư nào để xuất.')
      return
    }
    const headers = ['Mã hàng', 'Tên vật tư', 'Model', 'Hãng', 'Tồn']
    if (cols.niem_yet) headers.push('Giá niêm yết')
    if (cols.nhan_vien) headers.push('Giá nhân viên')
    if (cols.quan_ly) headers.push('Giá quản lý')
    const dataRows = filtered.map(r => {
      const line: (string | number)[] = [
        r.ma_hang,
        r.ten_hang || '',
        r.model || '',
        r.hang || '',
        Number(r.ton_kho) || 0,
      ]
      if (cols.niem_yet) line.push(r.gia_niem_yet ?? '')
      if (cols.nhan_vien) line.push(r.gia_nhan_vien ?? '')
      if (cols.quan_ly) line.push(r.gia_quan_ly ?? '')
      return line
    })
    exportRowsToExcel('Gia-niem-yet', headers, dataRows)
  }

  const hasActiveFilters = !!q || !!qModel || !!fHang || (canEdit && fStatus !== 'active')
  const colSpanCount =
    5 + (cols.niem_yet ? 1 : 0) + (cols.nhan_vien ? 1 : 0) + (cols.quan_ly ? 1 : 0) + (canEdit ? 1 : 0)

  const renderSortTh = (f: string, label: string, align: 'left' | 'center' | 'right' = 'left') => (
    <th
      onClick={() => handleSort(f)}
      className={`px-2.5 py-2.5 cursor-pointer select-none transition-colors hover:bg-slate-100 ${
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
      } ${sortField === f ? 'text-blue-600 bg-blue-50/60' : ''}`}
    >
      <span className={`inline-flex items-center gap-1 ${align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : ''}`}>
        {label}
        {sortField === f && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
      </span>
    </th>
  )

  const toolbar = (
    <div className="flex flex-wrap gap-2 items-center w-full">
      <SearchInput value={q} onChange={setQ} placeholder="Tìm mã / tên / mã tương đương…" className="w-60" />
      <SearchInput value={qModel} onChange={setQModel} placeholder="Tìm model…" className="w-40" />
      <select
        value={fHang}
        onChange={e => setFHang(e.target.value)}
        className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-blue-500"
      >
        <option value="">Hãng: Tất cả</option>
        {allHangOptions.map(h => <option key={h} value={h}>{h}</option>)}
      </select>
      {canEdit && (
        <select
          value={fStatus}
          onChange={e => setFStatus(e.target.value as typeof fStatus)}
          className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-blue-500"
        >
          <option value="active">Còn sử dụng</option>
          <option value="no_price">Chưa có giá</option>
          <option value="has_price">Đã có giá</option>
          <option value="inactive">Ngưng sử dụng</option>
          <option value="all">Tất cả trạng thái</option>
        </select>
      )}
      <ClearFilters
        show={hasActiveFilters}
        onClear={() => {
          setQ('')
          setQModel('')
          setFHang('')
          if (canEdit) setFStatus('active')
        }}
      />
      {!canEdit && <span className="t2 text-slate-400">Chỉ tra cứu</span>}
      <div className="ml-auto flex items-center gap-2 flex-wrap">
        {canEdit && dirtyRows.length > 0 && (
          <Button
            type="button"
            onClick={saveAllDirty}
            disabled={savingAll}
            className="h-9 gap-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white"
          >
            <Save className="w-3.5 h-3.5" />
            {savingAll ? 'Đang lưu…' : `Lưu tất cả (${dirtyRows.length})`}
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" type="button" onClick={() => setBulkOpen(v => !v)} className="h-9 gap-1.5 text-xs">
            <Upload className="w-3.5 h-3.5" /> Nhập giá hàng loạt
          </Button>
        )}
        <Button
          variant="outline"
          type="button"
          onClick={exportExcel}
          disabled={filtered.length === 0}
          className="h-9 gap-1.5 text-xs"
          title="Xuất Excel bảng giá theo bộ lọc hiện tại"
        >
          <Download className="w-3.5 h-3.5" /> Xuất Excel
        </Button>
        <Button variant="outline" type="button" onClick={() => void load(false, false)} className="h-9 gap-1.5 text-xs">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
        </Button>
      </div>
    </div>
  )

  const aboveTable = (canEdit && (dirtyRows.length > 0 || bulkOpen)) ? (
    <div className="space-y-2.5">
      {dirtyRows.length > 0 && (
        <div className="t2 text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              Đang có <span className="font-semibold">{dirtyRows.length}</span> mặt hàng chưa lưu thay đổi giá.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={discardDirty}
              className="h-7 px-2 rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 t2 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> Hủy sửa
            </button>
            <button
              type="button"
              onClick={saveAllDirty}
              disabled={savingAll}
              className="h-7 px-2.5 rounded bg-blue-600 hover:bg-blue-700 text-white t2 inline-flex items-center gap-1 disabled:opacity-50"
            >
              <Save className="w-3 h-3" /> {savingAll ? 'Đang lưu…' : `Lưu tất cả (${dirtyRows.length})`}
            </button>
          </div>
        </div>
      )}

      {bulkOpen && (
        <div className="bg-slate-50/80 p-3.5 rounded-lg border border-slate-200 space-y-2.5">
          <p className="t2 text-slate-600">
            Dán từ Excel: <span className="font-medium text-slate-800">cột 1 = Mã hàng</span>, các cột sau là giá — chọn loại giá ứng với từng cột bên dưới. Chỉ cập nhật mã <span className="font-medium text-slate-800">đã có trong kho</span>; trùng mã thì ghi đè. Bấm <span className="font-medium text-slate-800">Kiểm tra</span> rồi <span className="font-medium text-slate-800">Nhập</span>.
          </p>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {[0, 1, 2].map(i => (
              <label key={i} className="flex items-center gap-1.5">
                <span className="text-slate-500">Cột {i + 2}:</span>
                <select
                  value={colMap[i]}
                  onChange={e => {
                    const m = [...colMap]
                    m[i] = e.target.value
                    setColMap(m)
                    setPreview(null)
                  }}
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                >
                  {PRICE_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
            ))}
            {dupColTargets.length > 0 && (
              <span className="t2 text-rose-600 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Trùng cột giá: {dupColTargets.map(c => PRICE_LABEL[c]).join(', ')}
              </span>
            )}
          </div>
          <textarea
            value={bulkText}
            onChange={e => setBulk(e.target.value)}
            rows={6}
            placeholder={'CT200401\t936000\t1123000\nCT200719\t1058000\t1270000'}
            className="w-full rounded-md border border-slate-300 bg-white p-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => { setBulkText(''); setPreview(null); setBulkOpen(false) }} className="h-8 text-xs text-slate-600">
              Đóng
            </Button>
            <Button variant="outline" type="button" onClick={doCheck} className="h-8 text-xs">
              Kiểm tra
            </Button>
            <Button
              type="button"
              onClick={doImport}
              disabled={importing || !preview || preview.every(r => r.status === 'err')}
              className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white"
            >
              {importing ? 'Đang nhập…' : 'Nhập'}
            </Button>
          </div>
          {preview && (() => {
            const ok = preview.filter(r => r.status === 'ok').length
            const er = preview.length - ok
            const cols2 = colMap.filter((c): c is PriceKey => Boolean(c))
            return (
              <div className="space-y-1.5">
                <div className="flex gap-2 t2">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                    Hợp lệ: {ok}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-medium">
                    Lỗi (bỏ qua): {er}
                  </span>
                </div>
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto bg-white">
                  <table className="w-full text-left t2 text-slate-600">
                    <thead className="bg-slate-100 text-slate-500 uppercase sticky top-0">
                      <tr>
                        <th className="px-2.5 py-1.5">Mã</th>
                        {cols2.map(c => <th key={c} className="px-2.5 py-1.5 text-right">{PRICE_LABEL[c]}</th>)}
                        <th className="px-2.5 py-1.5">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.map((r, idx) => (
                        <tr key={idx} className={r.status === 'err' ? 'bg-rose-50/40' : ''}>
                          <td className="px-2.5 py-1.5 font-mono t2 font-medium text-slate-800">
                            {r.ma_hang || <span className="text-rose-500 italic font-normal">(trống)</span>}
                          </td>
                          {cols2.map(c => (
                            <td key={c} className="px-2.5 py-1.5 text-right">
                              {r.prices[c] != null ? Number(r.prices[c]).toLocaleString('vi-VN') : ''}
                            </td>
                          ))}
                          <td className="px-2.5 py-1.5">
                            {r.status === 'ok' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <Check className="w-3 h-3" /> {r.note || 'Cập nhật'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-600">
                                <X className="w-3 h-3" /> {r.note}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })()}
        </div>
      )}
    </div>
  ) : undefined

  return (
    <div className="space-y-4">
      <ListFrame toolbar={toolbar} aboveTable={aboveTable} paged={paged} unit="vật tư">
        <table className="w-full text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 t2 font-semibold uppercase border-b border-slate-200">
            <tr>
              {renderSortTh('ma_hang', 'Mã hàng')}
              {renderSortTh('ten_hang', 'Tên vật tư')}
              {renderSortTh('model', 'Model')}
              {renderSortTh('hang', 'Hãng')}
              {renderSortTh('ton_kho', 'Tồn', 'center')}
              {cols.niem_yet && renderSortTh('gia_niem_yet', 'Giá niêm yết', 'right')}
              {cols.nhan_vien && renderSortTh('gia_nhan_vien', 'Giá NV', 'right')}
              {cols.quan_ly && renderSortTh('gia_quan_ly', 'Giá QL', 'right')}
              {canEdit && <th className="px-2.5 py-2.5 text-center w-20">Thao tác</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && rows.length === 0 ? (
              <TableLoading colSpan={colSpanCount} label="Đang tải giá niêm yết…" />
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={colSpanCount} className="px-4 py-8 text-center text-slate-400">
                  Không có vật tư nào khớp bộ lọc.
                </td>
              </tr>
            ) : paged.pageItems.map(r => {
              const e = edits[r.ma_hang] || rowToEdit(r)
              const dirty = canEdit && isRowDirty(r, e, cols)
              return (
                <tr key={r.ma_hang} className={`${dirty ? 'bg-blue-50/30' : 'hover:bg-slate-50'} ${r.ngung_su_dung ? 'opacity-65' : ''}`}>
                  <td className="px-2.5 py-2 whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono t2 font-medium text-slate-800">{r.ma_hang}</span>
                      {r.ngung_su_dung && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          ngưng
                        </span>
                      )}
                    </div>
                    {r.ma_thay_the && (
                      <div className="t3 text-blue-600 font-mono leading-tight mt-0.5" title={`Mã tương đương: ${r.ma_thay_the}`}>
                        ≡ {r.ma_thay_the}
                      </div>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-slate-700">{r.ten_hang || '—'}</td>
                  <td className="px-2.5 py-2 t3 text-slate-500 max-w-[140px] truncate" title={r.model || ''}>
                    {r.model || '—'}
                  </td>
                  <td className="px-2.5 py-2 t2 text-slate-500 whitespace-nowrap">{r.hang || '—'}</td>
                  <td className={`px-2.5 py-2 text-center ${Number(r.ton_kho) <= 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                    {Number(r.ton_kho || 0).toLocaleString('vi-VN')}
                  </td>
                  {cols.niem_yet && (
                    <td className="px-2.5 py-2 text-right">
                      {canEdit ? (
                        <MoneyInput
                          value={e.gia_niem_yet}
                          maxDecimals={INVOICE_MAX_DECIMALS}
                          onChange={val => setE(r.ma_hang, 'gia_niem_yet', val)}
                          className={`h-8 w-28 text-right text-xs px-1.5 ml-auto bg-white ${dirty ? 'border-blue-400' : ''}`}
                        />
                      ) : (
                        <span className="text-slate-700">{fmtNum(r.gia_niem_yet)}</span>
                      )}
                    </td>
                  )}
                  {cols.nhan_vien && (
                    <td className="px-2.5 py-2 text-right">
                      {canEdit ? (
                        <MoneyInput
                          value={e.gia_nhan_vien}
                          maxDecimals={INVOICE_MAX_DECIMALS}
                          onChange={val => setE(r.ma_hang, 'gia_nhan_vien', val)}
                          className={`h-8 w-28 text-right text-xs px-1.5 ml-auto bg-white ${dirty ? 'border-blue-400' : ''}`}
                        />
                      ) : (
                        <span className="text-slate-700">{fmtNum(r.gia_nhan_vien)}</span>
                      )}
                    </td>
                  )}
                  {cols.quan_ly && (
                    <td className="px-2.5 py-2 text-right">
                      {canEdit ? (
                        <MoneyInput
                          value={e.gia_quan_ly}
                          maxDecimals={INVOICE_MAX_DECIMALS}
                          onChange={val => setE(r.ma_hang, 'gia_quan_ly', val)}
                          className={`h-8 w-28 text-right text-xs px-1.5 ml-auto bg-white ${dirty ? 'border-blue-400' : ''}`}
                        />
                      ) : (
                        <span className="text-slate-700">{fmtNum(r.gia_quan_ly)}</span>
                      )}
                    </td>
                  )}
                  {canEdit && (
                    <td className="px-2.5 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => void saveRow(r.ma_hang)}
                        disabled={savingMa === r.ma_hang || !dirty}
                        aria-label={`Lưu giá ${r.ma_hang}`}
                        title={dirty ? `Lưu giá ${r.ma_hang}` : 'Chưa có thay đổi'}
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition ${
                          dirty
                            ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                            : 'border-slate-200 bg-white text-slate-300 cursor-not-allowed'
                        }`}
                      >
                        {savingMa === r.ma_hang ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </ListFrame>
    </div>
  )
}
