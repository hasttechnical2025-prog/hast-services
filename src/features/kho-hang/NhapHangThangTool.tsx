'use client'
import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  Package,
  Search,
  ShoppingCart,
  ChevronUp,
  ChevronDown,
  SlidersHorizontal,
  AlertTriangle,
  X,
  Download,
  History,
  Save,
  Check,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import MonthField from '@/components/MonthField'
import { TableLoading, usePaged, ListFrame, Pagination, SearchInput, ClearFilters, normVi } from '@/ui'
import { exportRowsToExcel } from '@/lib/excel'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { KHO_TOPIC, DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'

export interface CanhBaoMember {
  ma_hang: string
  ton_kho: number
  ngung_su_dung: boolean
}

export interface CanhBaoItem {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  hang?: string | null
  ton_kho: number
  nguong_dat: number | null
  cho_ve: number
  members?: CanhBaoMember[]
}

interface NhapHangRow {
  id: string
  ma_hang: string
  thang_nam: string
  so_luong_nhap: number
  soct_kho_hang?: {
    ten_hang?: string | null
    hang?: string | null
    model?: string | null
  } | null
}

function fmtMonthVN(ym: string): string {
  const parts = String(ym || '').split('-')
  return parts.length === 2 ? `${parts[1]}/${parts[0]}` : ym
}

// Panel Cảnh báo tồn + Thống kê nhập theo tháng.
// Gọi /api/admin/nhap-hang-thang và /api/admin/canh-bao-ton.
export function NhapHangThangTool({
  showNotification,
  canhBao,
  refetchCanhBao,
  hangOptions,
  cartCount,
  onAddToCart,
  onGoToCart,
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
  canhBao: CanhBaoItem[]
  refetchCanhBao: () => void
  hangOptions?: string[]
  cartCount?: number
  onAddToCart?: (items: { ma_hang: string; sl_dat: string }[], redirectToDatHang?: boolean) => void
  onGoToCart?: () => void
}) {
  // ===== Thống kê nhập theo tháng =====
  const [thang, setThang] = useState('')
  const [nhapHang, setNhapHang] = useState('')
  const [rows, setRows] = useState<NhapHangRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [olderCount, setOlderCount] = useState(0)
  const [allLoaded, setAllLoaded] = useState(false)
  const allLoadedRef = useRef(false)
  const [nhapSortField, setNhapSortField] = useState<string>('thang_nam')
  const [nhapSortAsc, setNhapSortAsc] = useState<boolean>(false)
  const [q, setQ] = useState('')

  const handleNhapSort = (field: string) => {
    if (nhapSortField === field) {
      setNhapSortAsc(prev => !prev)
    } else {
      setNhapSortField(field)
      setNhapSortAsc(field === 'thang_nam' ? false : true)
    }
  }

  const fetchRows = useCallback(async (targetThang: string, quiet = false, forceAll = false) => {
    const wantAll = !targetThang && (forceAll || allLoadedRef.current)
    if (!quiet) {
      if (forceAll && !allLoadedRef.current) setLoadingOlder(true)
      else setLoading(true)
    }
    try {
      const qs = targetThang
        ? `?thang_nam=${encodeURIComponent(targetThang)}`
        : wantAll
          ? '?all=1'
          : ''
      const res = await fetch('/api/admin/nhap-hang-thang' + qs)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không tải được thống kê nhập')
      setRows(json.data || [])
      setOlderCount(Number(json.olderCount) || 0)
      if (!targetThang && json.allLoaded) {
        allLoadedRef.current = true
        setAllLoaded(true)
      }
    } catch (e: unknown) {
      if (!quiet) showNotification('error', e instanceof Error ? e.message : 'Không tải được thống kê nhập')
    } finally {
      setLoading(false)
      setLoadingOlder(false)
    }
  }, [showNotification])

  useEffect(() => {
    let cancelled = false
    const qs = thang
      ? `?thang_nam=${encodeURIComponent(thang)}`
      : allLoadedRef.current
        ? '?all=1'
        : ''
    fetch('/api/admin/nhap-hang-thang' + qs)
      .then(async res => {
        const json = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(json.error || 'Không tải được thống kê nhập')
        setRows(json.data || [])
        setOlderCount(Number(json.olderCount) || 0)
        if (!thang && json.allLoaded) {
          allLoadedRef.current = true
          setAllLoaded(true)
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) showNotification('error', e instanceof Error ? e.message : 'Không tải được thống kê nhập')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [thang, showNotification])

  useRealtimeRefetch([KHO_TOPIC, DATHANG_TOPIC], DATA_EVENT, () => {
    void fetchRows(thang, true)
  }, true, 0, undefined, 45000)

  const nhapHangOptions = useMemo(() => {
    const set = new Set<string>(hangOptions || [])
    for (const r of rows) {
      const h = String(r.soct_kho_hang?.hang || '').trim()
      if (h) set.add(h)
    }
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'))
  }, [hangOptions, rows])

  const filteredRows = useMemo(() => {
    const kw = normVi(q)
    const hFilter = nhapHang.trim().toLowerCase()
    const list = rows.filter(r => {
      if (hFilter && String(r.soct_kho_hang?.hang || '').trim().toLowerCase() !== hFilter) return false
      if (kw) {
        const hay = normVi(`${r.ma_hang || ''} ${r.soct_kho_hang?.ten_hang || ''} ${r.soct_kho_hang?.model || ''}`)
        if (!hay.includes(kw)) return false
      }
      return true
    })
    list.sort((a, b) => {
      let cmp = 0
      if (nhapSortField === 'thang_nam') {
        cmp = String(a.thang_nam || '').localeCompare(String(b.thang_nam || ''))
      } else if (nhapSortField === 'ma_hang') {
        cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (nhapSortField === 'ten_hang') {
        const tA = a.soct_kho_hang?.ten_hang || ''
        const tB = b.soct_kho_hang?.ten_hang || ''
        cmp = tA.localeCompare(tB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (nhapSortField === 'hang') {
        const hA = String(a.soct_kho_hang?.hang || '').trim()
        const hB = String(b.soct_kho_hang?.hang || '').trim()
        if (!hA && hB) return 1
        if (hA && !hB) return -1
        cmp = hA.localeCompare(hB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (nhapSortField === 'so_luong_nhap') {
        cmp = (Number(a.so_luong_nhap) || 0) - (Number(b.so_luong_nhap) || 0)
      }
      if (cmp === 0) cmp = String(a.id || '').localeCompare(String(b.id || ''))
      return nhapSortAsc ? cmp : -cmp
    })
    return list
  }, [rows, q, nhapHang, nhapSortField, nhapSortAsc])

  const totalNhapQty = useMemo(
    () => filteredRows.reduce((s, r) => s + (Number(r.so_luong_nhap) || 0), 0),
    [filteredRows],
  )
  const nhapPaged = usePaged(filteredRows, 'nhap-thang')

  const exportNhapExcel = () => {
    if (filteredRows.length === 0) {
      showNotification('error', 'Không có dữ liệu nhập nào để xuất.')
      return
    }
    const headers = ['Tháng', 'Mã hàng', 'Tên vật tư', 'Hãng', 'Model', 'SL nhập']
    const dataRows = filteredRows.map(r => [
      fmtMonthVN(r.thang_nam),
      r.ma_hang,
      r.soct_kho_hang?.ten_hang || '',
      r.soct_kho_hang?.hang || '',
      r.soct_kho_hang?.model || '',
      Number(r.so_luong_nhap) || 0,
    ])
    const tag = thang ? `-${thang}` : ''
    exportRowsToExcel(`Thong-ke-nhap${tag}`, headers, dataRows)
  }

  // ===== Panel cảnh báo tồn kho =====
  const [ngMap, setNgMap] = useState<Record<string, string>>({})
  const [dirtyNg, setDirtyNg] = useState<Set<string>>(new Set())
  const dirtyNgRef = useRef<Set<string>>(new Set())
  const [savingNg, setSavingNg] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [filterSearch, setFilterSearch] = useState('')
  const [filterModel, setFilterModel] = useState('')
  const [filterHang, setFilterHang] = useState('')
  const [sortField, setSortField] = useState<string>('model')
  const [sortAsc, setSortAsc] = useState<boolean>(true)
  const [extraRows, setExtraRows] = useState<CanhBaoItem[]>([])
  const [findKw, setFindKw] = useState('')
  const [finding, setFinding] = useState(false)
  const [sug, setSug] = useState<CanhBaoItem[]>([])
  const [showSug, setShowSug] = useState(false)
  const [sugLoading, setSugLoading] = useState(false)
  const sugToken = useRef(0)
  const addWrapRef = useRef<HTMLDivElement>(null)
  const sugBoxRef = useRef<HTMLDivElement>(null)
  const [sugRect, setSugRect] = useState<{ left: number; top: number; width: number } | null>(null)

  // Map mọi mã (đại diện lẫn thành viên tương đương) -> mã đại diện đang có trong canhBaoMerged.
  const canhBaoMerged = useMemo(() => {
    const haveRepOrMem = new Set<string>()
    for (const x of canhBao || []) {
      haveRepOrMem.add(x.ma_hang.toUpperCase())
      for (const m of x.members || []) haveRepOrMem.add(m.ma_hang.toUpperCase())
    }
    return [...(canhBao || []), ...extraRows.filter(x => !haveRepOrMem.has(x.ma_hang.toUpperCase()))]
  }, [canhBao, extraRows])

  const repByCodeUpper = useMemo(() => {
    const map = new Map<string, string>()
    for (const x of canhBaoMerged) {
      map.set(x.ma_hang.toUpperCase(), x.ma_hang)
      for (const m of x.members || []) map.set(m.ma_hang.toUpperCase(), x.ma_hang)
    }
    return map
  }, [canhBaoMerged])

  // Đồng bộ ngMap khi canhBao từ server đổi, nhưng KHÔNG ghi đè các ô đang sửa dở (dirtyNgRef).
  useEffect(() => {
    setNgMap(prev => {
      const next: Record<string, string> = { ...prev }
      for (const x of canhBao || []) {
        if (!dirtyNgRef.current.has(x.ma_hang)) {
          next[x.ma_hang] = x.nguong_dat == null ? '' : String(x.nguong_dat)
        }
      }
      return next
    })
  }, [canhBao])

  useEffect(() => {
    const kw = findKw.trim()
    if (kw.length < 2) return
    const t = ++sugToken.current
    const id = setTimeout(async () => {
      setSugLoading(true)
      setShowSug(true)
      try {
        const res = await fetch('/api/admin/canh-bao-ton?find=' + encodeURIComponent(kw))
        const j = await res.json()
        if (t !== sugToken.current) return
        setSug(res.ok ? ((j.items || []) as CanhBaoItem[]).slice(0, 40) : [])
      } catch {
        if (t === sugToken.current) setSug([])
      } finally {
        if (t === sugToken.current) setSugLoading(false)
      }
    }, 250)
    return () => clearTimeout(id)
  }, [findKw])

  useEffect(() => {
    if (!showSug) return
    const upd = () => {
      const el = addWrapRef.current
      if (el) {
        const r = el.getBoundingClientRect()
        setSugRect({ left: r.left, top: r.bottom + 4, width: r.width })
      }
    }
    upd()
    window.addEventListener('scroll', upd, true)
    window.addEventListener('resize', upd)
    const onDoc = (e: MouseEvent) => {
      if (addWrapRef.current?.contains(e.target as Node)) return
      if (sugBoxRef.current?.contains(e.target as Node)) return
      setShowSug(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => {
      window.removeEventListener('scroll', upd, true)
      window.removeEventListener('resize', upd)
      document.removeEventListener('mousedown', onDoc)
    }
  }, [showSug, sug.length])

  const addOneRow = (item: CanhBaoItem) => {
    const existingRep = repByCodeUpper.get(item.ma_hang.toUpperCase())
    if (existingRep) {
      setShowAll(true)
      setFilterSearch(existingRep)
      setShowSug(false)
      setFindKw('')
      if (existingRep !== item.ma_hang) {
        showNotification('success', `${item.ma_hang} thuộc nhóm tương đương của ${existingRep} — đã lọc tới dòng này.`)
      } else {
        showNotification('success', `${item.ma_hang} đã có trong danh sách — đã lọc tới dòng này.`)
      }
      return
    }
    setExtraRows(prev => (prev.some(x => x.ma_hang === item.ma_hang) ? prev : [...prev, item]))
    setNgMap(prev => (item.ma_hang in prev ? prev : { ...prev, [item.ma_hang]: item.nguong_dat == null ? '' : String(item.nguong_dat) }))
    setShowAll(true)
    setShowSug(false)
    setFindKw('')
  }

  const doFindAll = async () => {
    const kw = findKw.trim()
    if (!kw) return
    setFinding(true)
    try {
      const res = await fetch('/api/admin/canh-bao-ton?find=' + encodeURIComponent(kw))
      const j = await res.json()
      if (!res.ok) {
        showNotification('error', j.error || 'Lỗi tìm kho')
        return
      }
      const items: CanhBaoItem[] = j.items || []
      const add = items.filter(x => !repByCodeUpper.has(x.ma_hang.toUpperCase()))
      if (add.length > 0) {
        setExtraRows(prev => {
          const seen = new Set(prev.map(x => x.ma_hang.toUpperCase()))
          return [...prev, ...add.filter(x => !seen.has(x.ma_hang.toUpperCase()))]
        })
        setNgMap(prev => {
          const m = { ...prev }
          for (const x of add) {
            if (!(x.ma_hang in m)) m[x.ma_hang] = x.nguong_dat == null ? '' : String(x.nguong_dat)
          }
          return m
        })
      }
      setShowAll(true)
      setShowSug(false)
      if (items.length === 0) showNotification('error', 'Không tìm thấy mã/tên trong kho.')
      else if (add.length === 0) showNotification('success', 'Các mã khớp đã có trong danh sách (kể cả qua nhóm tương đương).')
      else showNotification('success', `Đã thêm ${add.length} mặt hàng vào danh sách để đặt ngưỡng.`)
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setFinding(false)
    }
  }

  const handleSort = (field: string) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else {
      setSortField(field)
      setSortAsc(true)
    }
  }

  const allHangOptions = useMemo(() => {
    const set = new Set<string>(hangOptions || [])
    for (const x of canhBaoMerged) {
      const h = String(x.hang || '').trim()
      if (h) set.add(h)
    }
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'))
  }, [hangOptions, canhBaoMerged])

  const ngOf = useCallback((ma: string) => ngMap[ma] ?? '', [ngMap])
  const setNg = (ma: string, v: string) => {
    const digits = v.replace(/[^\d]/g, '')
    setNgMap(p => ({ ...p, [ma]: digits }))
    setDirtyNg(d => {
      const n = new Set(d)
      n.add(ma)
      dirtyNgRef.current = n
      return n
    })
  }

  // Ngưỡng = mức tối thiểu muốn giữ -> báo khi tồn < ngưỡng (tồn = ngưỡng là đủ, không báo).
  const isWarn = useCallback((x: CanhBaoItem) => {
    const n = Number(ngOf(x.ma_hang) || 0)
    return n > 0 && Number(x.ton_kho) < n
  }, [ngOf])

  const isSavedWarn = useCallback((x: CanhBaoItem) => {
    const n = Number(x.nguong_dat || 0)
    return n > 0 && Number(x.ton_kho) < n
  }, [])

  const cbRows = useMemo(() => {
    const kwSearch = normVi(filterSearch)
    const kwModel = normVi(filterModel)
    const hFilter = filterHang.trim().toLowerCase()

    return canhBaoMerged
      .filter(x => showAll || isSavedWarn(x) || dirtyNg.has(x.ma_hang))
      .filter(x => {
        if (kwSearch) {
          const memCodes = (x.members || []).map(m => m.ma_hang).join(' ')
          const hay = normVi(`${x.ma_hang || ''} ${x.ten_hang || ''} ${memCodes}`)
          if (!hay.includes(kwSearch)) return false
        }
        if (kwModel) {
          if (!normVi(x.model || '').includes(kwModel)) return false
        }
        if (hFilter && String(x.hang || '').trim().toLowerCase() !== hFilter) return false
        return true
      })
      .sort((a, b) => {
        let cmp = 0
        if (sortField === 'model') {
          const mA = String(a.model || '').trim()
          const mB = String(b.model || '').trim()
          if (!mA && mB) return 1
          if (mA && !mB) return -1
          cmp = mA.localeCompare(mB, 'vi', { numeric: true, sensitivity: 'base' })
        } else if (sortField === 'ma_hang') {
          cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
        } else if (sortField === 'ten_hang') {
          cmp = String(a.ten_hang || '').localeCompare(String(b.ten_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
        } else if (sortField === 'hang') {
          const hA = String(a.hang || '').trim()
          const hB = String(b.hang || '').trim()
          if (!hA && hB) return 1
          if (hA && !hB) return -1
          cmp = hA.localeCompare(hB, 'vi', { numeric: true, sensitivity: 'base' })
        } else if (sortField === 'ton_kho') {
          cmp = (Number(a.ton_kho) || 0) - (Number(b.ton_kho) || 0)
        } else if (sortField === 'cho_ve') {
          cmp = (Number(a.cho_ve) || 0) - (Number(b.cho_ve) || 0)
        } else if (sortField === 'nguong_dat') {
          cmp = (Number(ngOf(a.ma_hang)) || 0) - (Number(ngOf(b.ma_hang)) || 0)
        } else if (sortField === 'thieu') {
          const nA = Number(ngOf(a.ma_hang) || 0)
          const nB = Number(ngOf(b.ma_hang) || 0)
          const thieuA = nA > 0 && Number(a.ton_kho) < nA ? nA - Number(a.ton_kho) : 0
          const thieuB = nB > 0 && Number(b.ton_kho) < nB ? nB - Number(b.ton_kho) : 0
          cmp = thieuA - thieuB
        }
        if (cmp === 0) cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''))
        return sortAsc ? cmp : -cmp
      })
  }, [canhBaoMerged, showAll, isSavedWarn, dirtyNg, filterSearch, filterModel, filterHang, sortField, sortAsc, ngOf])

  const cbPaged = usePaged(cbRows, 'nhap-cb')
  const warnCount = useMemo(() => canhBaoMerged.filter(isWarn).length, [canhBaoMerged, isWarn])

  // Phương án 1.A: Thiếu = Ngưỡng - Tồn (để nhìn rõ thực tế kho);
  // Cần đặt thêm = max(0, Ngưỡng - Tồn - Chờ về) để không đặt trùng hàng đã đặt NCC.
  const canDatList = useMemo(() => {
    return cbRows
      .map(x => {
        const warn = isWarn(x)
        const n = Number(ngOf(x.ma_hang) || 0)
        const thieu = warn ? n - Number(x.ton_kho) : 0
        const canDat = warn ? Math.max(0, n - Number(x.ton_kho) - (Number(x.cho_ve) || 0)) : 0
        return { ma_hang: x.ma_hang, sl_dat: String(canDat), thieu, canDat }
      })
      .filter(it => it.canDat > 0)
  }, [cbRows, isWarn, ngOf])

  const coveredByPendingCount = useMemo(() => {
    return cbRows.filter(x => {
      if (!isWarn(x)) return false
      const n = Number(ngOf(x.ma_hang) || 0)
      return n - Number(x.ton_kho) - (Number(x.cho_ve) || 0) <= 0
    }).length
  }, [cbRows, isWarn, ngOf])

  const handleAddAllToCart = () => {
    if (canDatList.length === 0) return
    onAddToCart?.(canDatList.map(t => ({ ma_hang: t.ma_hang, sl_dat: t.sl_dat })), true)
    const skipNote = coveredByPendingCount > 0 ? ` (bỏ qua ${coveredByPendingCount} món đã đủ hàng chờ về)` : ''
    showNotification('success', `Đã nhặt ${canDatList.length} mặt hàng cần đặt thêm vào Giỏ đặt hàng${skipNote}.`)
  }

  const saveNg = async () => {
    if (dirtyNg.size === 0) return
    setSavingNg(true)
    try {
      const items = [...dirtyNg].map(ma => ({ ma_hang: ma, nguong_dat: ngOf(ma) === '' ? null : Number(ngOf(ma)) }))
      const res = await fetch('/api/admin/canh-bao-ton', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = await res.json()
      if (res.ok) {
        dirtyNgRef.current = new Set()
        setDirtyNg(new Set())
        setExtraRows([])
        showNotification('success', `Đã lưu ngưỡng ${j.saved} mặt hàng.`)
        refetchCanhBao()
      } else {
        showNotification('error', j.error || 'Lỗi lưu ngưỡng')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSavingNg(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* ===== Cảnh báo tồn kho ===== */}
      <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Package className="w-5 h-5 text-amber-600 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-800">
              Cảnh báo tồn kho {warnCount > 0 && <span className="text-amber-700">({warnCount})</span>}
            </h3>
            <p className="t2 text-slate-500">
              Mặt hàng nhập trong 12 tháng gần nhất + mặt hàng đã đặt ngưỡng (tồn gộp cả mã tương đương). Cảnh báo khi <span className="font-medium text-slate-700">tồn &lt; ngưỡng</span>; nhặt vào giỏ tự trừ số đang chờ về. Bỏ trống ngưỡng = tắt cảnh báo.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 items-center pt-1 border-t border-slate-100">
          <SearchInput value={filterSearch} onChange={setFilterSearch} placeholder="Gõ mã / tên vật tư…" className="w-56" />
          <SearchInput value={filterModel} onChange={setFilterModel} placeholder="Tìm / gõ model…" className="w-44" />
          <select
            value={filterHang}
            onChange={e => setFilterHang(e.target.value)}
            className="h-9 px-2.5 w-36 rounded-md border border-slate-300 text-xs bg-white outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">Hãng: Tất cả</option>
            {allHangOptions.map(h => <option key={h} value={h}>{h}</option>)}
          </select>
          <ClearFilters
            show={!!filterSearch || !!filterModel || !!filterHang}
            onClear={() => { setFilterSearch(''); setFilterModel(''); setFilterHang('') }}
          />
          <div className="ml-auto flex items-center gap-2 flex-wrap">
            {cartCount != null && cartCount > 0 && onGoToCart && (
              <button
                type="button"
                onClick={onGoToCart}
                className="h-9 text-xs font-medium px-2.5 rounded-md border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 inline-flex items-center gap-1.5 transition"
                title="Mở trang Đặt hàng để xem giỏ hàng"
              >
                <ShoppingCart className="w-3.5 h-3.5" /> Xem giỏ ({cartCount})
              </button>
            )}
            {canDatList.length > 0 && onAddToCart && (
              <button
                type="button"
                onClick={handleAddAllToCart}
                className="h-9 text-xs font-medium px-2.5 rounded-md border border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100 inline-flex items-center gap-1.5 transition"
                title="Nhặt toàn bộ các mặt hàng còn cần đặt thêm (Ngưỡng − Tồn − Chờ về > 0) vào Giỏ đặt hàng"
              >
                <ShoppingCart className="w-3.5 h-3.5 text-amber-600" /> Nhặt vào Giỏ ({canDatList.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAll(s => !s)}
              className={`h-9 text-xs font-medium px-2.5 rounded-md border inline-flex items-center gap-1.5 transition ${
                showAll
                  ? 'border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100'
                  : 'border-slate-300 text-slate-700 bg-white hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showAll ? 'Chỉ hiện cảnh báo' : 'Thiết lập ngưỡng (tất cả)'}
            </button>
            {dirtyNg.size === 0 && !savingNg ? (
              <span className="h-9 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium text-emerald-600">
                <Check className="w-3.5 h-3.5" /> Đã lưu
              </span>
            ) : (
              <Button onClick={saveNg} disabled={savingNg} className="h-9 gap-1.5 text-xs">
                <Save className="w-3.5 h-3.5" />
                {savingNg ? 'Đang lưu…' : `Lưu (${dirtyNg.size})`}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 items-center bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
          <span className="t2 font-medium text-slate-600">Thêm mặt hàng cũ:</span>
          <div className="relative w-72" ref={addWrapRef}>
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <Input
              placeholder="Gõ mã / tên vật tư (gợi ý từ toàn kho)…"
              className="pl-8 pr-7 h-9 text-xs bg-white"
              value={findKw}
              onChange={e => {
                const v = e.target.value
                setFindKw(v)
                if (v.trim().length < 2) {
                  setSug([])
                  setSugLoading(false)
                  setShowSug(false)
                }
              }}
              onFocus={() => { if (findKw.trim().length >= 2) setShowSug(true) }}
            />
            {findKw && (
              <button
                type="button"
                onClick={() => { setFindKw(''); setSug([]); setShowSug(false) }}
                aria-label="Xóa từ khóa tìm kho"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title="Xóa"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={doFindAll}
            disabled={finding || !findKw.trim()}
            className="h-9 text-xs font-medium px-3 rounded-md border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 transition"
            title="Thêm tất cả mặt hàng khớp mã/tên vào danh sách để đặt ngưỡng"
          >
            {finding ? 'Đang tra…' : 'Thêm tất cả khớp'}
          </button>
        </div>

        {showSug && sugRect && findKw.trim().length >= 2 && typeof document !== 'undefined' && createPortal(
          <div
            ref={sugBoxRef}
            style={{ position: 'fixed', left: sugRect.left, top: sugRect.top, width: Math.max(sugRect.width, 360), zIndex: 9999 }}
            className="bg-white border border-slate-200 rounded-lg shadow-xl max-h-80 overflow-y-auto text-xs"
          >
            {sugLoading && <div className="px-3 py-2.5 text-slate-400">Đang tra kho…</div>}
            {!sugLoading && sug.length === 0 && <div className="px-3 py-2.5 text-rose-600">Không có mã/tên nào khớp trong kho.</div>}
            {!sugLoading && sug.map(it => {
              const existingRep = repByCodeUpper.get(it.ma_hang.toUpperCase())
              const hasNg = it.nguong_dat != null && Number(it.nguong_dat) > 0
              return (
                <button
                  key={it.ma_hang}
                  type="button"
                  onClick={() => addOneRow(it)}
                  className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-slate-100 last:border-b-0 flex items-start gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-medium text-slate-800">{it.ma_hang}</span>
                      {hasNg && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                          ngưỡng {Number(it.nguong_dat).toLocaleString('vi-VN')}
                        </span>
                      )}
                      {existingRep && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                          {existingRep === it.ma_hang ? 'đã trong danh sách' : `≡ nhóm ${existingRep}`}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-600 truncate">{it.ten_hang || <span className="italic text-slate-400">(chưa có tên)</span>}</div>
                    {(it.model || it.hang) && (
                      <div className="t2 text-slate-400 truncate">{[it.hang, it.model].filter(Boolean).join(' · ')}</div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="t3 text-slate-400 uppercase">Tồn</div>
                    <div className={`font-medium ${Number(it.ton_kho) <= 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                      {Number(it.ton_kho || 0).toLocaleString('vi-VN')}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>,
          document.body,
        )}

        {dirtyNg.size > 0 && (
          <div className="t2 text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              Còn <span className="font-semibold">{dirtyNg.size}</span> ngưỡng chưa lưu — bấm <span className="font-semibold">Lưu</span> để áp dụng.
            </span>
          </div>
        )}

        <Pagination
          top
          unit="mặt hàng"
          page={cbPaged.page}
          pageCount={cbPaged.pageCount}
          total={cbPaged.total}
          perPage={cbPaged.perPage}
          onPage={cbPaged.setPage}
          onPerPage={cbPaged.setPerPage}
        />

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 t2 font-semibold uppercase border-b border-slate-200 select-none">
              <tr>
                <th onClick={() => handleSort('ma_hang')} className={`px-3 py-2 cursor-pointer transition-colors ${sortField === 'ma_hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Mã hàng">
                  <div className="flex items-center gap-1"><span>Mã hàng</span>{sortField === 'ma_hang' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('ten_hang')} className={`px-3 py-2 cursor-pointer transition-colors ${sortField === 'ten_hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Tên hàng">
                  <div className="flex items-center gap-1"><span>Tên hàng</span>{sortField === 'ten_hang' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('hang')} className={`px-2 py-2 cursor-pointer transition-colors ${sortField === 'hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Hãng">
                  <div className="flex items-center gap-1"><span>Hãng</span>{sortField === 'hang' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('model')} className={`px-3 py-2 cursor-pointer transition-colors ${sortField === 'model' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Model máy">
                  <div className="flex items-center gap-1"><span>Model</span>{sortField === 'model' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('ton_kho')} className={`px-2 py-2 text-center cursor-pointer transition-colors ${sortField === 'ton_kho' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Tồn kho (gộp mã tương đương)">
                  <div className="flex items-center justify-center gap-1"><span>Tồn</span>{sortField === 'ton_kho' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('cho_ve')} className={`px-2 py-2 text-center cursor-pointer transition-colors ${sortField === 'cho_ve' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo SL Chờ về (đơn đã đặt NCC)">
                  <div className="flex items-center justify-center gap-1"><span>Chờ về</span>{sortField === 'cho_ve' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('nguong_dat')} className={`px-3 py-2 text-center w-28 cursor-pointer transition-colors ${sortField === 'nguong_dat' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Ngưỡng">
                  <div className="flex items-center justify-center gap-1"><span>Ngưỡng</span>{sortField === 'nguong_dat' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                <th onClick={() => handleSort('thieu')} className={`px-2 py-2 text-center cursor-pointer transition-colors ${sortField === 'thieu' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo SL Thiếu (Ngưỡng − Tồn)">
                  <div className="flex items-center justify-center gap-1"><span>Thiếu</span>{sortField === 'thieu' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</div>
                </th>
                {onAddToCart && <th className="px-2 py-2 text-center w-20">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cbRows.length === 0 ? (
                <tr>
                  <td colSpan={onAddToCart ? 9 : 8} className="px-4 py-6 text-center text-slate-400">
                    {(filterSearch || filterModel || filterHang)
                      ? 'Không tìm thấy mặt hàng khớp bộ lọc.'
                      : showAll
                        ? 'Không có mặt hàng nào đã nhập trong 12 tháng.'
                        : 'Không có mặt hàng nào dưới ngưỡng. Bấm "Thiết lập ngưỡng (tất cả)" để xem và đặt ngưỡng.'}
                  </td>
                </tr>
              ) : cbPaged.pageItems.map(x => {
                const warn = isWarn(x)
                const n = Number(ngOf(x.ma_hang) || 0)
                const ton = Number(x.ton_kho) || 0
                const choVe = Number(x.cho_ve) || 0
                const thieu = warn ? n - ton : 0
                const canDat = warn ? Math.max(0, n - ton - choVe) : 0
                const mem = x.members || []
                const memTooltip = mem.length > 0
                  ? `Tồn gộp cả nhóm tương đương:\n${mem.map(m => `• ${m.ma_hang}: tồn ${m.ton_kho}${m.ngung_su_dung ? ' (ngưng dùng)' : ''}`).join('\n')}`
                  : ''
                return (
                  <tr key={x.ma_hang} className={warn ? 'bg-amber-50/50 hover:bg-amber-50/80' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2">
                      <div className="font-mono text-slate-800">{x.ma_hang}</div>
                      {mem.length > 0 && (
                        <div className="t3 text-blue-600 font-mono mt-0.5 cursor-help" title={memTooltip}>
                          ≡ +{mem.length} mã ({mem.map(m => m.ma_hang).join(', ')})
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-700">{x.ten_hang || '—'}</td>
                    <td className="px-2 py-2 t2 text-slate-500">{x.hang || '—'}</td>
                    <td className="px-3 py-2 t2 text-slate-500">{x.model || '—'}</td>
                    <td className={`px-2 py-2 text-center ${warn ? 'text-amber-700 font-medium' : 'text-slate-700'}`} title={memTooltip || undefined}>
                      {ton.toLocaleString('vi-VN')}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {choVe > 0 ? (
                        <span className="inline-block text-[11px] font-medium text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full border border-blue-200">
                          {choVe.toLocaleString('vi-VN')}
                        </span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Input
                        value={ngOf(x.ma_hang)}
                        onChange={e => setNg(x.ma_hang, e.target.value)}
                        placeholder="—"
                        className="h-7 bg-white text-center text-xs w-20 mx-auto"
                      />
                    </td>
                    <td className="px-2 py-2 text-center">
                      {thieu > 0 ? (
                        <span className="text-rose-600 font-medium">{thieu.toLocaleString('vi-VN')}</span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                    {onAddToCart && (
                      <td className="px-2 py-2 text-center">
                        {canDat > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              onAddToCart([{ ma_hang: x.ma_hang, sl_dat: String(canDat) }], false)
                              showNotification('success', `Đã thêm ${x.ma_hang} (${canDat}) vào giỏ đặt hàng.`)
                            }}
                            aria-label={`Nhặt ${canDat} ${x.ma_hang} vào giỏ đặt hàng`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition"
                            title={choVe > 0 ? `Nhặt thêm ${canDat} ${x.ma_hang} vào giỏ (Thiếu ${thieu}, chờ về ${choVe})` : `Nhặt ${canDat} ${x.ma_hang} vào giỏ đặt hàng`}
                          >
                            <ShoppingCart className="w-3.5 h-3.5" />
                          </button>
                        ) : warn && choVe > 0 ? (
                          <span
                            className="inline-block text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                            title={`Đã có ${choVe} đang chờ về, đủ ngưỡng ${n}`}
                          >
                            đủ chờ
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <Pagination unit="mặt hàng" page={cbPaged.page} pageCount={cbPaged.pageCount} total={cbPaged.total} perPage={cbPaged.perPage} onPage={cbPaged.setPage} />
      </div>

      {/* ===== Danh sách Thống kê nhập hàng theo tháng ===== */}
      <ListFrame
        paged={nhapPaged}
        unit="lượt nhập"
        aboveTable={
          !thang && olderCount > 0 && !allLoaded ? (
            <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 t2 text-slate-600">
              <span>Đang hiển thị lịch sử nhập 12 tháng gần nhất (còn {olderCount.toLocaleString('vi-VN')} dòng cũ hơn).</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loadingOlder}
                onClick={() => void fetchRows('', false, true)}
                className="h-7 px-2.5 text-xs gap-1.5"
              >
                <History className="w-3.5 h-3.5" />
                {loadingOlder ? 'Đang tải…' : `Tải toàn bộ lịch sử (+${olderCount.toLocaleString('vi-VN')})`}
              </Button>
            </div>
          ) : undefined
        }
        toolbar={
          <div className="flex items-center gap-2 flex-wrap w-full">
            <SearchInput value={q} onChange={setQ} placeholder="Tìm mã hàng, tên vật tư, model…" className="w-60" />
            <MonthField value={thang} onChange={setThang} className="h-9 px-3 text-xs w-44" />
            <select
              value={nhapHang}
              onChange={e => setNhapHang(e.target.value)}
              className="h-9 px-2.5 w-36 rounded-md border border-slate-300 text-xs bg-white outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">Hãng: Tất cả</option>
              {nhapHangOptions.map(h => <option key={h} value={h}>{h}</option>)}
            </select>
            <ClearFilters
              show={!!q || !!thang || !!nhapHang}
              onClear={() => { setQ(''); setThang(''); setNhapHang('') }}
            />
            <div className="ml-auto flex items-center gap-2">
              {filteredRows.length > 0 && (
                <span className="t2 text-slate-500 whitespace-nowrap">
                  Tổng nhập: <span className="font-medium text-emerald-700">{totalNhapQty.toLocaleString('vi-VN')}</span>
                </span>
              )}
              <button
                type="button"
                onClick={exportNhapExcel}
                disabled={filteredRows.length === 0}
                className="h-9 px-2.5 rounded-md border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-400 disabled:opacity-40 text-xs inline-flex items-center gap-1.5 transition"
                title="Xuất Excel thống kê nhập theo bộ lọc hiện tại"
              >
                <Download className="w-3.5 h-3.5" /> Xuất Excel
              </button>
            </div>
          </div>
        }
      >
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 t2 font-semibold uppercase tracking-wide sticky top-0 border-b border-slate-200 z-10 select-none">
            <tr>
              <th onClick={() => handleNhapSort('thang_nam')} className={`px-4 py-2.5 cursor-pointer transition-colors ${nhapSortField === 'thang_nam' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Tháng">
                <div className="inline-flex items-center gap-1"><span>Tháng</span>{nhapSortField === 'thang_nam' && (nhapSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
              </th>
              <th onClick={() => handleNhapSort('ma_hang')} className={`px-4 py-2.5 cursor-pointer transition-colors ${nhapSortField === 'ma_hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Mã hàng">
                <div className="inline-flex items-center gap-1"><span>Mã hàng</span>{nhapSortField === 'ma_hang' && (nhapSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
              </th>
              <th onClick={() => handleNhapSort('ten_hang')} className={`px-4 py-2.5 cursor-pointer transition-colors ${nhapSortField === 'ten_hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Tên vật tư">
                <div className="inline-flex items-center gap-1"><span>Tên vật tư</span>{nhapSortField === 'ten_hang' && (nhapSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
              </th>
              <th onClick={() => handleNhapSort('hang')} className={`px-3 py-2.5 cursor-pointer transition-colors ${nhapSortField === 'hang' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo Hãng">
                <div className="inline-flex items-center gap-1"><span>Hãng</span>{nhapSortField === 'hang' && (nhapSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
              </th>
              <th onClick={() => handleNhapSort('so_luong_nhap')} className={`px-4 py-2.5 text-center cursor-pointer transition-colors ${nhapSortField === 'so_luong_nhap' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`} title="Sắp xếp theo SL nhập">
                <div className="inline-flex items-center justify-center gap-1"><span>SL nhập</span>{nhapSortField === 'so_luong_nhap' && (nhapSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && rows.length === 0 ? (
              <TableLoading colSpan={5} label="Đang tải thống kê nhập…" />
            ) : filteredRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  {q.trim() || nhapHang ? 'Không có mặt hàng khớp bộ lọc.' : 'Chưa có dữ liệu nhập.'}
                </td>
              </tr>
            ) : nhapPaged.pageItems.map(r => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{fmtMonthVN(r.thang_nam)}</td>
                <td className="px-4 py-2 font-mono text-slate-800 whitespace-nowrap">{r.ma_hang}</td>
                <td className="px-4 py-2 text-slate-700">
                  <div>{r.soct_kho_hang?.ten_hang || '—'}</div>
                  {r.soct_kho_hang?.model && <div className="t3 text-slate-400">{r.soct_kho_hang.model}</div>}
                </td>
                <td className="px-3 py-2 t2 text-slate-500 whitespace-nowrap">{r.soct_kho_hang?.hang || '—'}</td>
                <td className="px-4 py-2 text-center font-medium text-emerald-700">
                  {Number(r.so_luong_nhap || 0).toLocaleString('vi-VN')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ListFrame>
    </div>
  )
}
