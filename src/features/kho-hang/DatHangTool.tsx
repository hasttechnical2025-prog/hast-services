'use client'
import { useState, useEffect, useMemo, useCallback, useRef, Fragment } from 'react'
import {
  ShoppingCart,
  CheckCircle2,
  Package,
  PackagePlus,
  AlertTriangle,
  Search,
  Download,
  Plus,
  Trash2,
  PenSquare,
  ChevronUp,
  ChevronDown,
  Bell,
  Save,
  Send,
  History,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import { useConfirm } from '@/components/ConfirmDialog'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { exportRowsToExcel } from '@/lib/excel'
import { todayIsoVN } from '@/lib/bao-tri'
import { usePaged, ListFrame, StatCard, StatRow, BoxLoading, DateRangeField, SearchInput, ClearFilters, fmtDate, normVi, useDirtyState } from '@/ui'
import { normDirtyNumber, normDirtyText } from '@/lib/dirty-state'
import type { DatHangLine } from './useDatHangCart'

export interface DatHangInventoryItem {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  hang?: string | null
  ton_kho?: number | null
  nguong_dat?: number | null
  ngung_su_dung?: boolean | null
  ma_thay_the?: string | null
}

export interface CanhBaoGroup {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  hang?: string | null
  ton_kho: number
  nguong_dat: number | null
  cho_ve: number
  members?: Array<{ ma_hang: string; ton_kho: number; ngung_su_dung?: boolean }>
}

interface HangVeDot {
  id: string
  ngay_nhan: string
  so_luong_nhan: number
  ma_hang?: string | null
}

interface DatHangCtRow {
  id: string
  ma_hang: string
  sl_dat: number
  hoan_thanh: boolean
  soct_kho_hang?: { ten_hang?: string | null; ton_kho?: number | null; model?: string | null } | null
  soct_hang_ve_dot?: HangVeDot[] | null
}

interface DatHangOrder {
  id: string
  created_at?: string | null
  ngay_dat: string
  nha_cung_cap?: string | null
  so_don_hang?: string | null
  da_dat: boolean
  hoan_thanh: boolean
  ghi_chu?: string | null
  soct_dat_hang_ct?: DatHangCtRow[] | null
}

function cutoff90DaysVN(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000)
  d.setUTCDate(d.getUTCDate() - 90)
  return d.toISOString().slice(0, 10)
}

function daNhanOf(line: DatHangCtRow): number {
  return (line.soct_hang_ve_dot || []).reduce((s, h) => s + (Number(h.so_luong_nhan) || 0), 0)
}

function orderReceivedOf(o: DatHangOrder): number {
  return (o.soct_dat_hang_ct || []).reduce((s, l) => s + daNhanOf(l), 0)
}

function genSoDonForDate(ngay: string, orders: DatHangOrder[]): string {
  const parts = String(ngay || '').split('-')
  const yy = parts[0] ? parts[0].slice(2) : todayIsoVN().slice(2, 4)
  const mm = parts[1] || todayIsoVN().slice(5, 7)
  const dd = parts[2] || todayIsoVN().slice(8, 10)
  const p = `PO-${yy}${mm}${dd}-`
  let max = 0
  for (const o of orders) {
    if (o.so_don_hang?.startsWith(p)) {
      const n = parseInt(o.so_don_hang.slice(p.length), 10) || 0
      if (n > max) max = n
    }
  }
  return p + String(max + 1).padStart(3, '0')
}

export function DatHangTool({
  inventory,
  committed,
  nhaCungCapOptions,
  hangOptions,
  onUpdateSuccess,
  showNotification,
  currentUserRole,
  lines,
  setLines,
  canhBao,
  readOnly = false,
}: {
  inventory: DatHangInventoryItem[]
  committed: Record<string, number>
  nhaCungCapOptions: string[]
  hangOptions: string[]
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
  currentUserRole: string
  lines: DatHangLine[]
  setLines: React.Dispatch<React.SetStateAction<DatHangLine[]>>
  canhBao?: CanhBaoGroup[]
  // readOnly: bản TRA CỨU (vd kthc) — ẩn Tạo đơn & mọi thao tác ghi, vẫn giữ lọc ngày + Xuất Excel.
  readOnly?: boolean
}) {
  const { confirm, confirmNode } = useConfirm()
  const [form, setForm] = useState(() => ({
    ngay_dat: todayIsoVN(),
    nha_cung_cap: '',
    so_don_hang: '',
    ghi_chu: '',
    da_dat: false,
  }))
  const [orders, setOrders] = useState<DatHangOrder[]>([])
  const [olderCount, setOlderCount] = useState(0)
  const [allLoaded, setAllLoaded] = useState(false)
  const allLoadedRef = useRef(false)
  const [loading, setLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savingReceipt, setSavingReceipt] = useState(false)
  const [receiving, setReceiving] = useState<{
    ctId: string
    ngay_nhan: string
    so_luong_nhan: string
    ma_dat: string
    ma_hang: string
  } | null>(null)

  // Bản tra cứu (kthc) mặc định "Tất cả trạng thái"; bản làm việc mặc định "Còn thiếu".
  const defTrangThai = readOnly ? 'all' : 'con_thieu'
  const [orderFilters, setOrderFilters] = useState({
    maHang: '',
    ncc: '',
    trangThai: defTrangThai,
    hvTu: '',
    hvDen: '',
  })

  const [leftSearch, setLeftSearch] = useState('')
  const [leftModel, setLeftModel] = useState('')
  const [leftHang, setLeftHang] = useState('')
  const [leftLowStock, setLeftLowStock] = useState(false)
  const [leftUnderWarn, setLeftUnderWarn] = useState(false)
  const [leftQuantities, setLeftQuantities] = useState<Record<string, string>>({})
  const [leftSortField, setLeftSortField] = useState<string>('model')
  const [leftSortAsc, setLeftSortAsc] = useState<boolean>(true)

  // Khi sửa đơn nháp: dùng giỏ riêng (draftLines) để KHÔNG ghi đè giỏ dùng chung từ Thống kê nhập.
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null)
  const [draftLines, setDraftLines] = useState<DatHangLine[]>([])
  const activeLines = editingDraftId ? draftLines : lines
  const setActiveLines: React.Dispatch<React.SetStateAction<DatHangLine[]>> = editingDraftId ? setDraftLines : setLines

  const buildDraftSnap = (
    f: { ngay_dat: string; nha_cung_cap: string; so_don_hang: string; ghi_chu: string },
    list: DatHangLine[],
  ) => ({
    ngay_dat: normDirtyText(f.ngay_dat),
    nha_cung_cap: normDirtyText(f.nha_cung_cap),
    so_don_hang: normDirtyText(f.so_don_hang),
    ghi_chu: normDirtyText(f.ghi_chu),
    lines: list
      .filter((l) => normDirtyText(l.ma_hang))
      .map((l) => ({
        ma_hang: normDirtyText(l.ma_hang).toUpperCase(),
        sl_dat: normDirtyNumber(l.sl_dat, 0, { integer: true }),
      })),
  })
  const draftSnap = useMemo(() => buildDraftSnap(form, draftLines), [form, draftLines])
  const draftDirty = useDirtyState(draftSnap)

  const [excelSuccessModal, setExcelSuccessModal] = useState<{ isOpen: boolean; order: DatHangOrder } | null>(null)
  const [tab, setTab] = useState<'tao_don' | 'danh_sach'>(readOnly ? 'danh_sach' : 'tao_don')

  // canhBao đã GỘP NHÓM tương đương (server): map mọi mã (đại diện + thành viên) -> nhóm.
  const groupByMa = useMemo(() => {
    const m = new Map<string, CanhBaoGroup>()
    for (const g of canhBao || []) {
      if (!g?.ma_hang) continue
      m.set(g.ma_hang, g)
      for (const mem of g.members || []) {
        if (mem?.ma_hang) m.set(mem.ma_hang, g)
      }
    }
    return m
  }, [canhBao])

  const getUnderWarnInfo = useCallback((item: DatHangInventoryItem) => {
    const g = groupByMa.get(item.ma_hang)
    if (g) {
      const nguong = g.nguong_dat != null ? Number(g.nguong_dat) : null
      const tonNhom = Number(g.ton_kho) || 0
      const choVeNhom = Number(g.cho_ve) || 0
      if (nguong != null && nguong > 0) {
        if (tonNhom < nguong && g.ma_hang === item.ma_hang) {
          const thieu = Math.max(1, nguong - tonNhom)
          const canDat = Math.max(0, nguong - tonNhom - choVeNhom)
          return { isUnder: true, nguong, thieu, canDat, tonNhom, choVeNhom, rep: g.ma_hang }
        }
      }
      return { isUnder: false, nguong, thieu: 0, canDat: 0, tonNhom, choVeNhom, rep: g.ma_hang }
    }
    return { isUnder: false, nguong: null as number | null, thieu: 0, canDat: 0, tonNhom: 0, choVeNhom: 0, rep: '' }
  }, [groupByMa])

  const underWarnItems = useMemo(
    () => inventory.filter(item => !item.ngung_su_dung && getUnderWarnInfo(item).isUnder),
    [inventory, getUnderWarnInfo],
  )

  const handleLeftSort = (field: string) => {
    if (leftSortField === field) setLeftSortAsc(prev => !prev)
    else { setLeftSortField(field); setLeftSortAsc(true) }
  }

  // Chờ về CHỈ tính đơn ĐÃ ĐẶT (da_dat = true, chưa hoàn thành) — khớp 100% với Tồn kho & Chuông.
  // Đơn nháp không cộng vào pendingQty (chỉ ghi chú phụ trong tooltip để tránh hiểu nhầm đã đặt).
  const pendingByMa = useMemo(() => {
    const map = new Map<string, { pendingQty: number; draftQty: number; orderedDetails: string[]; draftDetails: string[] }>()
    for (const o of orders) {
      if (o.hoan_thanh) continue
      for (const line of o.soct_dat_hang_ct || []) {
        const ma = String(line.ma_hang || '').toUpperCase()
        if (!ma) continue
        const thieu = Math.max(0, (Number(line.sl_dat) || 0) - daNhanOf(line))
        if (thieu <= 0) continue
        let entry = map.get(ma)
        if (!entry) {
          entry = { pendingQty: 0, draftQty: 0, orderedDetails: [], draftDetails: [] }
          map.set(ma, entry)
        }
        if (o.da_dat) {
          entry.pendingQty += thieu
          entry.orderedDetails.push(`• Đơn ${o.so_don_hang || '—'} (${o.nha_cung_cap || 'Chưa có NCC'}): chờ ${thieu}`)
        } else {
          entry.draftQty += thieu
          entry.draftDetails.push(`• Nháp ${o.so_don_hang || '—'} (${o.nha_cung_cap || 'Chưa có NCC'}): ${thieu}`)
        }
      }
    }
    return map
  }, [orders])

  const getPendingInfo = useCallback((ma_hang: string) => {
    const e = pendingByMa.get(String(ma_hang || '').toUpperCase())
    if (!e) return { pendingQty: 0, draftQty: 0, tooltip: '' }
    const parts: string[] = []
    if (e.orderedDetails.length) parts.push(`HÀNG CHỜ VỀ (đã đặt NCC):\n${e.orderedDetails.join('\n')}`)
    if (e.draftDetails.length) parts.push(`ĐANG Ở ĐƠN NHÁP (chưa gửi NCC):\n${e.draftDetails.join('\n')}`)
    return { pendingQty: e.pendingQty, draftQty: e.draftQty, tooltip: parts.join('\n\n') }
  }, [pendingByMa])

  const fetchOrders = useCallback(async (quiet = false, forceAll = false) => {
    const wantAll = forceAll || allLoadedRef.current
    if (!quiet) {
      if (forceAll && !allLoadedRef.current) setLoadingOlder(true)
      else setLoading(true)
    }
    try {
      const res = await fetch(wantAll ? '/api/admin/dat-hang?all=1' : '/api/admin/dat-hang')
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không tải được đơn đặt hàng')
      setOrders(json.data || [])
      setOlderCount(Number(json.olderCount) || 0)
      if (json.allLoaded) {
        allLoadedRef.current = true
        setAllLoaded(true)
      }
    } catch (e: unknown) {
      if (!quiet) showNotification('error', e instanceof Error ? e.message : 'Không tải được đơn đặt hàng')
    } finally {
      setLoading(false)
      setLoadingOlder(false)
    }
  }, [showNotification])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(allLoadedRef.current ? '/api/admin/dat-hang?all=1' : '/api/admin/dat-hang')
        const json = await res.json()
        if (cancelled) return
        if (!res.ok) throw new Error(json.error || 'Không tải được đơn đặt hàng')
        setOrders(json.data || [])
        setOlderCount(Number(json.olderCount) || 0)
        if (json.allLoaded) {
          allLoadedRef.current = true
          setAllLoaded(true)
        }
      } catch (e: unknown) {
        if (!cancelled) showNotification('error', e instanceof Error ? e.message : 'Không tải được đơn đặt hàng')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [showNotification])
  useRealtimeRefetch(DATHANG_TOPIC, DATA_EVENT, () => { void fetchOrders(true) }, true, 0, undefined, 30000)

  // Số đơn hiển thị tự động khi không sửa đơn nháp & chưa gõ số đơn tùy chỉnh.
  const autoSoDon = useMemo(() => genSoDonForDate(form.ngay_dat, orders), [form.ngay_dat, orders])
  const effectiveSoDon = editingDraftId
    ? form.so_don_hang
    : (!form.so_don_hang || /^PO-\d{6}-\d{3}$/.test(form.so_don_hang) ? autoSoDon : form.so_don_hang)

  const addToCart = (ma_hang: string, qtyStr: string) => {
    const qty = parseInt(qtyStr, 10) || 0
    if (qty <= 0) return showNotification('error', 'Nhập số lượng lớn hơn 0')
    const { pendingQty } = getPendingInfo(ma_hang)
    setActiveLines(prev => {
      const existing = prev.find(l => l.ma_hang === ma_hang)
      if (existing) return prev.map(l => l.ma_hang === ma_hang ? { ...l, sl_dat: String((Number(l.sl_dat) || 0) + qty) } : l)
      return [...prev, { ma_hang, sl_dat: String(qty) }]
    })
    setLeftQuantities(prev => ({ ...prev, [ma_hang]: '' }))
    if (pendingQty > 0) showNotification('error', `Lưu ý: Mã này vẫn còn ${pendingQty} cái đang chờ về từ đơn đã đặt. Đã thêm ${qty} cái vào giỏ.`)
    else showNotification('success', 'Đã nhặt vật tư vào giỏ hàng.')
  }

  const filteredOrders = useMemo(() => {
    const of = orderFilters
    const tokens = normVi(of.maHang.trim()).split(/\s+/).filter(Boolean)
    return orders.filter(o => {
      if (of.trangThai === 'con_thieu' && o.hoan_thanh) return false
      else if (of.trangThai === 'nhap' && o.da_dat) return false
      else if (of.trangThai === 'da_dat' && (!o.da_dat || o.hoan_thanh)) return false
      else if (of.trangThai === 'hoan_thanh' && !o.hoan_thanh) return false
      if (of.ncc && o.nha_cung_cap !== of.ncc) return false
      if (tokens.length) {
        const linesHay = (o.soct_dat_hang_ct || []).map(l => `${l.ma_hang} ${l.soct_kho_hang?.ten_hang || ''} ${l.soct_kho_hang?.model || ''}`).join(' ')
        const hay = normVi(`${o.so_don_hang || ''} ${o.nha_cung_cap || ''} ${o.ghi_chu || ''} ${linesHay}`)
        if (!tokens.every(t => hay.includes(t))) return false
      }
      if (of.hvTu || of.hvDen) {
        const receipts = (o.soct_dat_hang_ct || []).flatMap(l => l.soct_hang_ve_dot || [])
        if (!receipts.some(h => (!of.hvTu || h.ngay_nhan >= of.hvTu) && (!of.hvDen || h.ngay_nhan <= of.hvDen))) return false
      }
      return true
    })
  }, [orders, orderFilters])

  const qLineTokens = useMemo(() => normVi(orderFilters.maHang.trim()).split(/\s+/).filter(Boolean), [orderFilters.maHang])
  const dhPaged = usePaged(filteredOrders, 'dat-hang-orders')

  const updLine = (i: number, f: 'ma_hang' | 'sl_dat', v: string) =>
    setActiveLines(p => p.map((l, idx) => (idx === i ? { ...l, [f]: v } : l)))
  const rmLine = (i: number) => setActiveLines(p => p.filter((_, idx) => idx !== i))

  const ORDER_XLSX_HEADERS = ['Số đơn', 'Ngày đặt', 'Nhà cung cấp', 'Mã hàng', 'Tên hàng', 'Model', 'SL đặt', 'Ghi chú']
  const orderLineRow = (o: DatHangOrder, l: DatHangCtRow) => [
    o.so_don_hang || '', fmtDate(o.ngay_dat), o.nha_cung_cap || '',
    l.ma_hang, l.soct_kho_hang?.ten_hang || '', l.soct_kho_hang?.model || '', l.sl_dat, o.ghi_chu || '',
  ]

  const REPORT_XLSX_HEADERS = ['Số đơn', 'Ngày đặt', 'Nhà cung cấp', 'Mã hàng', 'Tên hàng', 'Model', 'SL đặt', 'Ghi chú', 'Đã nhận', 'Còn thiếu', 'Các đợt hàng về']
  const reportLineRow = (o: DatHangOrder, l: DatHangCtRow) => {
    const nhan = daNhanOf(l)
    const receipts = (l.soct_hang_ve_dot || [])
      .map(h => `${fmtDate(h.ngay_nhan)}: ${h.so_luong_nhan}${h.ma_hang && h.ma_hang !== l.ma_hang ? ` (mã ${h.ma_hang})` : ''}`)
      .join(', ')
    return [
      o.so_don_hang || '', fmtDate(o.ngay_dat), o.nha_cung_cap || '',
      l.ma_hang, l.soct_kho_hang?.ten_hang || '', l.soct_kho_hang?.model || '',
      l.sl_dat, o.ghi_chu || '', nhan, Math.max(0, l.sl_dat - nhan), receipts || '—',
    ]
  }

  const exportSingleOrderExcel = (o: DatHangOrder) => {
    const rows = (o.soct_dat_hang_ct || []).map(l => orderLineRow(o, l))
    exportRowsToExcel(`Don-hang-${o.so_don_hang || 'nhap'}`, ORDER_XLSX_HEADERS, rows)
  }

  const exportPendingItemsExcel = () => {
    const pendingLines: unknown[][] = []
    for (const o of orders) {
      if (!o.da_dat || o.hoan_thanh) continue
      for (const l of o.soct_dat_hang_ct || []) {
        if (l.sl_dat - daNhanOf(l) > 0) pendingLines.push(reportLineRow(o, l))
      }
    }
    if (pendingLines.length === 0) return showNotification('error', 'Không có vật tư nào đang chờ về từ đơn đã đặt.')
    exportRowsToExcel('Danh-sach-hang-cho-ve', REPORT_XLSX_HEADERS, pendingLines)
  }

  const exportOrdersExcel = () => {
    const rows: unknown[][] = []
    for (const o of filteredOrders) {
      for (const l of o.soct_dat_hang_ct || []) rows.push(reportLineRow(o, l))
    }
    if (rows.length === 0) return showNotification('error', 'Không có dòng đơn hàng nào để xuất.')
    exportRowsToExcel('dat-hang', REPORT_XLSX_HEADERS, rows)
  }

  const handleCreate = async (isDaDat: boolean) => {
    if (!isDaDat && editingDraftId && !draftDirty.isDirty) return
    if (!form.nha_cung_cap.trim()) return showNotification('error', 'Vui lòng chọn hoặc nhập Nhà cung cấp')
    const valid = activeLines.filter(l => l.ma_hang && parseInt(l.sl_dat, 10) > 0)
    if (valid.length === 0) return showNotification('error', 'Thêm ít nhất một dòng hàng hợp lệ')
    setSaving(true)
    try {
      const payload = { ...form, so_don_hang: effectiveSoDon, da_dat: isDaDat, lines: valid }
      const res = editingDraftId
        ? await fetch('/api/admin/dat-hang', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, id: editingDraftId }) })
        : await fetch('/api/admin/dat-hang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      if (res.ok) {
        const resJson = await res.json()
        showNotification('success', editingDraftId ? 'Đã cập nhật đơn hàng!' : 'Đã tạo đơn đặt hàng thành công.')
        const createdOrder: DatHangOrder = resJson.data || { id: '', ...payload, hoan_thanh: false, soct_dat_hang_ct: [] }
        setForm({ ngay_dat: todayIsoVN(), nha_cung_cap: '', so_don_hang: '', ghi_chu: '', da_dat: false })
        if (editingDraftId) {
          setEditingDraftId(null)
          setDraftLines([])
          draftDirty.setBaseline(null)
        } else {
          setLines([])
        }
        onUpdateSuccess()
        void fetchOrders(true)
        setExcelSuccessModal({ isOpen: true, order: createdOrder })
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Lưu đơn hàng thất bại')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSaving(false)
    }
  }

  const toggleDaDat = async (o: DatHangOrder) => {
    if (o.da_dat && orderReceivedOf(o) > 0) {
      return showNotification('error', 'Đơn đã nhận hàng — không thể chuyển về Nháp.')
    }
    const res = await fetch('/api/admin/dat-hang', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: o.id, da_dat: !o.da_dat }),
    })
    if (res.ok) {
      onUpdateSuccess()
      void fetchOrders(true)
    } else {
      const j = await res.json().catch(() => ({}))
      showNotification('error', j.error || 'Cập nhật không thành công')
    }
  }

  const handleDeleteOrder = async (o: DatHangOrder) => {
    const recv = orderReceivedOf(o)
    const msg = recv > 0
      ? `Xóa đơn "${o.so_don_hang || 'Nháp'}"?\nĐơn này đã nhận tổng ${recv} đơn vị — xóa sẽ TRỪ ${recv} khỏi tồn kho.\nHành động này không thể hoàn tác.`
      : `Xóa đơn "${o.so_don_hang || 'Nháp'}" (${o.nha_cung_cap || 'Chưa có NCC'})?\nHành động này không thể hoàn tác.`
    if (!(await confirm(msg, { confirmLabel: 'Xóa đơn', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/dat-hang?id=${encodeURIComponent(o.id)}`, { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', recv > 0 ? `Đã xóa đơn (hoàn tồn kho -${recv}).` : 'Đã xóa đơn đặt hàng.')
        if (editingDraftId === o.id) {
          setEditingDraftId(null)
          setDraftLines([])
        }
        onUpdateSuccess()
        void fetchOrders(true)
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Xóa đơn không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    }
  }

  const handleDeleteLine = async (line: DatHangCtRow) => {
    const nhan = daNhanOf(line)
    const msg = nhan > 0
      ? `Xóa mục "${line.ma_hang}" khỏi đơn đặt hàng?\nMục này đã nhận ${nhan} — xóa sẽ TRỪ ${nhan} khỏi tồn kho.\nHành động này không thể hoàn tác.`
      : `Xóa mục "${line.ma_hang}" (đặt ${line.sl_dat}) khỏi đơn đặt hàng?`
    if (!(await confirm(msg, { confirmLabel: 'Xóa mục', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/dat-hang?line_id=${encodeURIComponent(line.id)}`, { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', nhan > 0 ? `Đã xóa mục ${line.ma_hang} (hoàn tồn kho -${nhan}).` : `Đã xóa mục ${line.ma_hang}.`)
        onUpdateSuccess()
        void fetchOrders(true)
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Xóa mục hàng thất bại.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    }
  }

  const saveReceipt = async () => {
    if (!receiving || !(parseInt(receiving.so_luong_nhan, 10) > 0)) {
      return showNotification('error', 'Nhập số lượng nhận lớn hơn 0')
    }
    setSavingReceipt(true)
    try {
      const res = await fetch('/api/admin/hang-ve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_dat_hang_ct: receiving.ctId,
          ngay_nhan: receiving.ngay_nhan,
          so_luong_nhan: receiving.so_luong_nhan,
          ma_hang: receiving.ma_hang,
        }),
      })
      if (res.ok) {
        showNotification('success', 'Đã ghi hàng về (tồn kho tự cộng).')
        setReceiving(null)
        onUpdateSuccess()
        void fetchOrders(true)
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Ghi hàng về thất bại')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSavingReceipt(false)
    }
  }

  const deleteReceipt = async (id: string, qty?: number, maHang?: string) => {
    if (qty && qty > 0) {
      if (!(await confirm(`Xóa đợt hàng về này sẽ TRỪ ${qty}${maHang ? ` (${maHang})` : ''} khỏi tồn kho.\nChỉ làm khi ghi NHẦM (hàng thực chưa về). Tiếp tục?`, { confirmLabel: 'Xóa đợt', danger: true }))) return
    }
    const res = await fetch(`/api/admin/hang-ve?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (res.ok) {
      showNotification('success', 'Đã xóa đợt hàng về (trừ tồn tương ứng).')
      onUpdateSuccess()
      void fetchOrders(true)
    } else {
      const err = await res.json().catch(() => ({}))
      showNotification('error', err.error || 'Xóa đợt hàng về không thành công')
    }
  }

  const startEditDraft = (o: DatHangOrder) => {
    const initForm = {
      ngay_dat: o.ngay_dat || todayIsoVN(),
      nha_cung_cap: o.nha_cung_cap || '',
      so_don_hang: o.so_don_hang || '',
      ghi_chu: o.ghi_chu || '',
      da_dat: false,
    }
    const initLines = (o.soct_dat_hang_ct || []).map(l => ({ ma_hang: l.ma_hang, sl_dat: String(l.sl_dat) }))
    setEditingDraftId(o.id)
    setForm(initForm)
    setDraftLines(initLines)
    draftDirty.setBaseline(buildDraftSnap(initForm, initLines))
    setTab('tao_don')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const cancelEditDraft = async () => {
    if (draftDirty.isDirty) {
      const ok = await confirm(
        'Đơn nháp đang chỉnh sửa có thay đổi chưa lưu.\n\nBạn chắc chắn muốn hủy chỉnh sửa và bỏ các thay đổi này?',
        { confirmLabel: 'Bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    setEditingDraftId(null)
    setDraftLines([])
    draftDirty.setBaseline(null)
    setForm({ ngay_dat: todayIsoVN(), nha_cung_cap: '', so_don_hang: '', ghi_chu: '', da_dat: false })
  }

  const orderStats = useMemo(() => {
    let daDat = 0
    let done = 0
    let thieu = 0
    for (const o of filteredOrders) {
      if (o.da_dat) daDat++
      if (o.hoan_thanh) done++
      if (o.da_dat && !o.hoan_thanh) {
        for (const l of o.soct_dat_hang_ct || []) thieu += Math.max(0, (Number(l.sl_dat) || 0) - daNhanOf(l))
      }
    }
    return { total: filteredOrders.length, daDat, done, thieu }
  }, [filteredOrders])

  const sortedLeftInventory = useMemo(() => {
    const searchTokens = normVi(leftSearch.trim()).split(/\s+/).filter(Boolean)
    const modelTokens = normVi(leftModel.trim()).split(/\s+/).filter(Boolean)
    const filtered = inventory.filter(item => {
      if (item.ngung_su_dung) return false
      if (searchTokens.length) {
        const hay = normVi(`${item.ma_hang || ''} ${item.ten_hang || ''} ${item.ma_thay_the || ''}`)
        if (!searchTokens.every(t => hay.includes(t))) return false
      }
      if (modelTokens.length) {
        const mHay = normVi(String(item.model || ''))
        if (!modelTokens.every(t => mHay.includes(t))) return false
      }
      if (leftHang && String(item.hang || '').trim().toLowerCase() !== leftHang.trim().toLowerCase()) return false
      if (leftLowStock && (Number(item.ton_kho) || 0) > 0) return false
      if (leftUnderWarn && !getUnderWarnInfo(item).isUnder) return false
      return true
    })
    filtered.sort((a, b) => {
      let cmp = 0
      if (leftSortField === 'vattu') {
        cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (leftSortField === 'model') {
        const mA = String(a.model || '').trim()
        const mB = String(b.model || '').trim()
        if (!mA && mB) return 1
        if (mA && !mB) return -1
        cmp = mA.localeCompare(mB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (leftSortField === 'ton_kho') {
        const kdA = (Number(a.ton_kho) || 0) - (committed[a.ma_hang] || 0)
        const kdB = (Number(b.ton_kho) || 0) - (committed[b.ma_hang] || 0)
        cmp = kdA - kdB
      } else if (leftSortField === 'cho_ve') {
        cmp = getPendingInfo(a.ma_hang).pendingQty - getPendingInfo(b.ma_hang).pendingQty
      }
      if (cmp === 0) cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''))
      return leftSortAsc ? cmp : -cmp
    })
    return filtered
  }, [inventory, leftSearch, leftModel, leftHang, leftLowStock, leftUnderWarn, leftSortField, leftSortAsc, committed, getUnderWarnInfo, getPendingInfo])

  const leftPaged = usePaged(sortedLeftInventory, 'dh-rasoat')

  const exportLeftInventory = () => {
    if (sortedLeftInventory.length === 0) {
      showNotification('error', 'Không có vật tư nào trong danh sách để xuất.')
      return
    }
    const headers = ['Mã hàng', 'Tên hàng', 'Model', 'Hãng', 'Tồn kho', 'Có sẵn', 'Chờ về', 'Ngưỡng đặt']
    const rows = sortedLeftInventory.map(it => {
      const giu = committed[it.ma_hang] || 0
      const coSan = (Number(it.ton_kho) || 0) - giu
      const choVe = getPendingInfo(it.ma_hang).pendingQty
      return [it.ma_hang, it.ten_hang || '', it.model || '', it.hang || '', Number(it.ton_kho) || 0, coSan, choVe || 0, it.nguong_dat ?? '']
    })
    const tag = leftHang ? `-${leftHang}` : ''
    exportRowsToExcel(`Ra-soat-kho${tag}`, headers, rows)
  }

  const handleAddAllUnderWarnToCart = () => {
    const allUnder = sortedLeftInventory.filter(item => getUnderWarnInfo(item).isUnder)
    const targets = allUnder.filter(item => getUnderWarnInfo(item).canDat > 0)
    if (targets.length === 0) {
      showNotification('success', 'Các mặt hàng dưới ngưỡng hiện đều đã đủ số lượng chờ về.')
      return
    }
    const skipped = allUnder.length - targets.length
    setActiveLines(prev => {
      const copy = [...prev]
      for (const it of targets) {
        const qty = getUnderWarnInfo(it).canDat
        const idx = copy.findIndex(l => l.ma_hang === it.ma_hang)
        if (idx >= 0) copy[idx] = { ...copy[idx], sl_dat: String((Number(copy[idx].sl_dat) || 0) + qty) }
        else copy.push({ ma_hang: it.ma_hang, sl_dat: String(qty) })
      }
      return copy
    })
    const skipNote = skipped > 0 ? ` (bỏ qua ${skipped} món đã đủ hàng chờ về)` : ''
    showNotification('success', `Đã nhặt ${targets.length} món cần đặt thêm vào giỏ hàng${skipNote}.`)
  }

  const draftCount = useMemo(() => orders.filter(o => !o.da_dat).length, [orders])

  return (
    <div className="space-y-4">
      {confirmNode}

      {/* Thanh tab: Tạo đơn · Đơn hàng (underline chuẩn v2). Bản tra cứu (readOnly) ẩn — vào thẳng Đơn hàng. */}
      {!readOnly && (
        <div className="sticky top-0 z-20 bg-slate-200 -mx-2 px-2 flex gap-1 border-b border-slate-200">
          {([['tao_don', 'Tạo đơn'], ['danh_sach', 'Đơn hàng']] as const).map(([k, label]) => {
            const on = tab === k
            const showDraftBadge = k === 'danh_sach' && draftCount > 0
            return (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 inline-flex items-center gap-1.5 ${on ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {label}
                {showDraftBadge && (
                  <span
                    className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white t3 font-semibold"
                    title={`${draftCount} đơn còn ở trạng thái Nháp`}
                  >
                    {draftCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {tab === 'tao_don' && !readOnly && (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-3">
          {/* BÊN TRÁI: RÀ SOÁT TỒN KHO & CHỌN VẬT TƯ (3/5) */}
          <div className="lg:col-span-3 border border-slate-200 rounded-xl bg-white overflow-hidden flex flex-col shadow-xs">
            <div className="bg-slate-50 p-4 border-b border-slate-200 space-y-2.5">
              <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                <Search className="w-4 h-4 text-slate-500" /> Rà soát kho &amp; Chọn vật tư đặt hàng
              </h3>
              <div className="flex flex-wrap gap-2 items-center">
                <SearchInput value={leftSearch} onChange={setLeftSearch} placeholder="Gõ mã / tên vật tư…" className="w-48" />
                <SearchInput value={leftModel} onChange={setLeftModel} placeholder="Tìm / gõ model…" className="w-40" />
                <select
                  value={leftHang}
                  onChange={e => setLeftHang(e.target.value)}
                  className="h-9 px-2.5 w-36 rounded-md border border-slate-300 text-xs bg-white outline-none focus:ring-1 focus:ring-blue-500"
                >
                  <option value="">Hãng: Tất cả</option>
                  {hangOptions.map(h => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none h-8">
                  <input
                    type="checkbox"
                    checked={leftLowStock}
                    onChange={e => setLeftLowStock(e.target.checked)}
                    className="w-3.5 h-3.5 accent-blue-600"
                  />
                  Hết hàng (≤ 0)
                </label>
                <label
                  className={`flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none h-8 px-2.5 rounded border transition-colors ${
                    leftUnderWarn
                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                      : 'bg-rose-50/70 text-rose-700 border-rose-200 hover:bg-rose-100/70'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={leftUnderWarn}
                    onChange={e => setLeftUnderWarn(e.target.checked)}
                    className="w-3.5 h-3.5 accent-rose-600"
                  />
                  <Bell className="w-3.5 h-3.5" />
                  <span>Dưới ngưỡng ({underWarnItems.length})</span>
                </label>
                <ClearFilters
                  show={!!leftSearch || !!leftModel || !!leftHang || leftLowStock || leftUnderWarn}
                  onClear={() => { setLeftSearch(''); setLeftModel(''); setLeftHang(''); setLeftLowStock(false); setLeftUnderWarn(false) }}
                />
                <button
                  type="button"
                  onClick={exportLeftInventory}
                  title="Xuất Excel đúng danh sách đang hiển thị để đối chiếu"
                  className="ml-auto shrink-0 h-8 px-2.5 rounded-md border border-slate-300 text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-400 text-xs inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Xuất DS ({sortedLeftInventory.length})
                </button>
              </div>
              {leftUnderWarn && (
                <div className="bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="text-rose-800">
                    Đang hiển thị <span className="font-semibold">{sortedLeftInventory.length}</span> mặt hàng dưới ngưỡng cảnh báo tồn.
                  </div>
                  {sortedLeftInventory.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleAddAllUnderWarnToCart}
                      className="h-7 text-xs bg-rose-600 hover:bg-rose-700 text-white gap-1 shrink-0"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" /> Nhặt tất cả ({sortedLeftInventory.length})
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* Thanh phân trang gọn cho bảng rà soát kho */}
            <div className="px-3 py-2 bg-white border-b border-slate-100 flex items-center justify-between gap-2 t2 text-slate-500">
              <span>
                Hiển thị {sortedLeftInventory.length === 0 ? 0 : (leftPaged.page - 1) * leftPaged.perPage + 1}–{Math.min(leftPaged.page * leftPaged.perPage, sortedLeftInventory.length)} / {sortedLeftInventory.length} vật tư
              </span>
              {leftPaged.pageCount > 1 && (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={leftPaged.page <= 1}
                    onClick={() => leftPaged.setPage(leftPaged.page - 1)}
                    className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                  >
                    ‹ Trước
                  </button>
                  <span>Trang {leftPaged.page}/{leftPaged.pageCount}</span>
                  <button
                    type="button"
                    disabled={leftPaged.page >= leftPaged.pageCount}
                    onClick={() => leftPaged.setPage(leftPaged.page + 1)}
                    className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Sau ›
                  </button>
                </div>
              )}
            </div>

            <div className="overflow-x-auto max-h-[680px] overflow-y-auto">
              <table className="dh-rasoat w-full text-left text-xs text-slate-600 min-w-[540px]">
                <thead className="bg-slate-50 text-slate-500 font-semibold uppercase sticky top-0 border-b border-slate-200 z-10 select-none">
                  <tr>
                    <th onClick={() => handleLeftSort('vattu')} className={`px-3 py-2 min-w-[180px] cursor-pointer transition-colors ${leftSortField === 'vattu' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`}>
                      <div className="inline-flex items-center gap-1"><span>Vật tư</span>{leftSortField === 'vattu' && (leftSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
                    </th>
                    <th onClick={() => handleLeftSort('model')} className={`px-3 py-2 text-center w-32 max-w-[150px] cursor-pointer transition-colors ${leftSortField === 'model' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`}>
                      <div className="inline-flex items-center justify-center gap-1"><span>Model</span>{leftSortField === 'model' && (leftSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
                    </th>
                    <th onClick={() => handleLeftSort('ton_kho')} className={`px-3 py-2 text-center w-20 cursor-pointer transition-colors ${leftSortField === 'ton_kho' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`}>
                      <div className="inline-flex items-center justify-center gap-1"><span>Tồn / Khả dụng</span>{leftSortField === 'ton_kho' && (leftSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
                    </th>
                    <th onClick={() => handleLeftSort('cho_ve')} className={`px-3 py-2 text-center w-16 cursor-pointer transition-colors ${leftSortField === 'cho_ve' ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`}>
                      <div className="inline-flex items-center justify-center gap-1"><span>Chờ về</span>{leftSortField === 'cho_ve' && (leftSortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div>
                    </th>
                    <th className="px-3 py-2 text-center w-20 min-w-[70px]">SL đặt</th>
                    <th className="px-2 py-2 text-center w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedLeftInventory.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400 italic">Không tìm thấy vật tư khớp bộ lọc.</td></tr>
                  ) : leftPaged.pageItems.map(item => {
                    const tempQty = leftQuantities[item.ma_hang] || ''
                    const ton = Number(item.ton_kho) || 0
                    const isOut = ton <= 0
                    const { pendingQty, draftQty, tooltip } = getPendingInfo(item.ma_hang)
                    const underInfo = getUnderWarnInfo(item)
                    const effectiveQty = tempQty ? parseInt(tempQty, 10) : (underInfo.isUnder ? underInfo.canDat : 0)
                    const giu = committed[item.ma_hang] || 0
                    const kd = ton - giu
                    const g = groupByMa.get(item.ma_hang)
                    const mem = (g && g.ma_hang === item.ma_hang) ? (g.members || []) : []
                    return (
                      <tr key={item.ma_hang} className={`hover:bg-slate-50/80 transition-colors ${underInfo.isUnder ? 'bg-rose-50/30' : ''}`}>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono t2 font-bold text-slate-800">{item.ma_hang}</span>
                            {underInfo.isUnder && (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded t3 font-normal bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap"
                                title={`Tồn${underInfo.tonNhom !== ton ? ' (gộp nhóm tương đương)' : ''}: ${underInfo.tonNhom} / Ngưỡng: ${underInfo.nguong}${underInfo.choVeNhom > 0 ? ` · Chờ về: ${underInfo.choVeNhom}` : ''} → Cần đặt thêm: ${underInfo.canDat}`}
                              >
                                <Bell className="w-2.5 h-2.5" /> Thiếu {underInfo.thieu}
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 leading-snug">{item.ten_hang}</div>
                          {item.ma_thay_the && (
                            <div className="t3 text-blue-600 font-mono leading-tight mt-0.5" title={`Mã tương đương: ${item.ma_thay_the}`}>
                              ≡ {item.ma_thay_the}
                            </div>
                          )}
                          {mem.length > 0 && (
                            <div
                              className="t3 text-slate-400 font-mono leading-tight mt-0.5"
                              title={`Gộp tồn với mã cũ: ${mem.map(x => `${x.ma_hang} (tồn ${x.ton_kho})`).join(', ')}`}
                            >
                              ≡ +{mem.length} mã cũ
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center t2 text-slate-500 leading-tight w-32 max-w-[150px] break-words whitespace-normal">
                          {item.model || '—'}
                        </td>
                        <td
                          className={`px-3 py-2 text-center leading-tight ${isOut ? 'bg-red-50/40' : ''}`}
                          title={giu > 0 ? `Tồn ${ton}, đang giữ ${giu} ở phiếu chưa hoàn thành → Khả dụng ${kd}` : undefined}
                        >
                          <span className={isOut ? 'text-red-600' : 'text-slate-700'}>{ton.toLocaleString('vi-VN')}</span>
                          {giu > 0 && (
                            <span className={`block t3 ${kd <= 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                              Khả dụng {kd.toLocaleString('vi-VN')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center" title={tooltip || undefined}>
                          {pendingQty > 0 ? (
                            <span className="inline-block t2 font-normal text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 cursor-help">
                              {pendingQty}
                            </span>
                          ) : draftQty > 0 ? (
                            <span className="inline-block t3 text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 cursor-help">
                              nháp {draftQty}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            type="text"
                            inputMode="numeric"
                            placeholder={underInfo.isUnder ? (underInfo.canDat > 0 ? `Đặt ${underInfo.canDat}` : 'Đủ chờ') : 'SL'}
                            className={`h-7 text-xs bg-white text-center w-full min-w-[60px] ${underInfo.isUnder && underInfo.canDat > 0 && !tempQty ? 'placeholder:text-rose-500 border-rose-300' : ''}`}
                            value={tempQty}
                            onChange={e => {
                              const val = e.target.value.replace(/\D/g, '')
                              setLeftQuantities({ ...leftQuantities, [item.ma_hang]: val })
                            }}
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => addToCart(item.ma_hang, String(effectiveQty))}
                            disabled={effectiveQty <= 0}
                            aria-label={`Nhặt ${item.ma_hang} vào giỏ`}
                            className={`h-7 w-7 rounded-md text-white disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed inline-flex items-center justify-center transition ${
                              underInfo.isUnder && underInfo.canDat > 0 ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
                            }`}
                            title={effectiveQty > 0 ? (tempQty ? `Nhặt ${effectiveQty} vào giỏ` : `Nhặt số cần đặt thêm (${effectiveQty}) vào giỏ`) : (underInfo.isUnder ? 'Đã đủ hàng chờ về — gõ SL nếu vẫn muốn đặt thêm' : 'Nhập SL để nhặt')}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* BÊN PHẢI: GIỎ HÀNG & THÔNG TIN ĐƠN (2/5) */}
          <div className="lg:col-span-2 border border-slate-200 rounded-xl p-4 bg-white flex flex-col shadow-xs gap-3.5">
            <div className="space-y-3 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-800">
                  {editingDraftId ? 'Chỉnh sửa đơn nháp' : 'Giỏ hàng đặt'}
                </h3>
                {editingDraftId && (
                  <button type="button" onClick={cancelEditDraft} className="t2 text-red-600 hover:underline">
                    Hủy sửa (về giỏ chính)
                  </button>
                )}
              </div>

              {editingDraftId && (
                <div className="t2 text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1.5 rounded">
                  Đang sửa đơn nháp <span className="font-mono font-medium">{form.so_don_hang || '—'}</span> (giỏ hàng chung của bạn vẫn được giữ nguyên).
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-[155px_1fr] gap-2.5">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Ngày đặt</label>
                  <DateField value={form.ngay_dat} onChange={v => setForm({ ...form, ngay_dat: v })} heightClass="h-9" className="w-full" />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Số đơn hàng</label>
                  <Input
                    placeholder="PO-YYMMDD-NNN"
                    value={effectiveSoDon}
                    onChange={e => setForm({ ...form, so_don_hang: e.target.value })}
                    className="bg-white h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">
                    Nhà cung cấp <span className="text-red-500">*</span>
                  </label>
                  <Input
                    list="dh-ncc-list"
                    placeholder="Chọn / gõ nhà cung cấp"
                    value={form.nha_cung_cap}
                    onChange={e => setForm({ ...form, nha_cung_cap: e.target.value })}
                    className="bg-white h-9 text-xs"
                  />
                  <datalist id="dh-ncc-list">{nhaCungCapOptions.map(o => <option key={o} value={o} />)}</datalist>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Ghi chú đơn hàng</label>
                  <Input
                    placeholder="Ghi chú giao hàng / đơn đặt (tùy chọn)…"
                    value={form.ghi_chu}
                    onChange={e => setForm({ ...form, ghi_chu: e.target.value })}
                    className="bg-white h-9 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* BẢNG GIỎ HÀNG */}
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col flex-1 min-h-[220px]">
              <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex justify-between items-center shrink-0">
                <h4 className="t2 font-semibold text-slate-600 uppercase">Danh sách đã chọn ({activeLines.length})</h4>
                {activeLines.length > 0 && (
                  <button type="button" onClick={() => setActiveLines([])} className="t3 text-red-600 hover:underline">
                    Xóa hết
                  </button>
                )}
              </div>
              <div className="p-2.5 space-y-1.5 flex-1 overflow-y-auto">
                {activeLines.length === 0 ? (
                  <div className="text-center text-slate-400 py-6 text-xs italic">
                    Chưa nhặt vật tư nào. Nhập số lượng bên trái rồi bấm dấu +.
                  </div>
                ) : activeLines.map((l, i) => {
                  const item = inventory.find(inv => inv.ma_hang === l.ma_hang)
                  return (
                    <div key={l.ma_hang} className="flex gap-2 items-center justify-between bg-slate-50/60 p-2 rounded border border-slate-100">
                      <div className="flex-1 min-w-0 pr-1">
                        <div className="font-mono t2 font-bold text-slate-800">{l.ma_hang}</div>
                        <div className="t3 text-slate-500 truncate" title={item?.ten_hang || ''}>{item?.ten_hang || '—'}</div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Input
                          type="number"
                          min="1"
                          className="h-7 w-16 text-xs bg-white text-center"
                          value={l.sl_dat}
                          onChange={e => updLine(i, 'sl_dat', e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => rmLine(i)}
                          aria-label={`Bỏ ${l.ma_hang}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="Bỏ dòng này"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-200 shrink-0">
              <Button
                type="button"
                onClick={() => handleCreate(false)}
                disabled={saving || activeLines.length === 0 || (Boolean(editingDraftId) && !draftDirty.isDirty)}
                variant="outline"
                className="w-1/2 h-9 gap-1.5 text-xs border-blue-200 text-blue-700 hover:bg-blue-50"
              >
                <Save className="w-3.5 h-3.5" /> {saving ? 'Đang lưu…' : editingDraftId ? 'Lưu đè nháp' : 'Lưu đơn nháp'}
              </Button>
              <Button
                type="button"
                onClick={() => handleCreate(true)}
                disabled={saving || activeLines.length === 0}
                className="w-1/2 h-9 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Send className="w-3.5 h-3.5" /> {saving ? 'Đang gửi…' : editingDraftId ? 'Chốt & Đặt NCC' : 'Chốt đơn & Đặt'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {tab === 'danh_sach' && (
        <>
          {!readOnly && (
            <StatRow>
              <StatCard label="Đơn hàng" value={orderStats.total.toLocaleString('vi-VN')} sub={`trên ${orders.length.toLocaleString('vi-VN')} đã tải`} icon={ShoppingCart} tone="blue" />
              <StatCard label="Đã đặt NCC" value={orderStats.daDat.toLocaleString('vi-VN')} sub={`${(orderStats.total - orderStats.daDat).toLocaleString('vi-VN')} còn nháp`} icon={CheckCircle2} tone="indigo" />
              <StatCard label="Đủ hàng" value={orderStats.done.toLocaleString('vi-VN')} sub="đã nhận đủ" icon={Package} tone="emerald" />
              <StatCard label="Còn thiếu" value={orderStats.thieu.toLocaleString('vi-VN')} sub="đơn đã đặt chưa về" icon={AlertTriangle} tone="amber" />
            </StatRow>
          )}

          {/* Gợi ý MÃ THỰC NHẬN khi ghi hàng về giao thay thế */}
          <datalist id="dathang-ma-thuc">
            {inventory.map(it => <option key={it.ma_hang} value={it.ma_hang}>{it.ten_hang || ''}</option>)}
          </datalist>

          <ListFrame
            unit="đơn"
            paged={dhPaged}
            variant="cards"
            aboveTable={
              olderCount > 0 && !allLoaded ? (
                <div className="flex items-center justify-between gap-2 flex-wrap rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 t2 text-slate-600">
                  <span>Đang hiển thị toàn bộ đơn chưa xong và đơn đã hoàn thành trong 90 ngày gần nhất (còn {olderCount} đơn cũ hơn).</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loadingOlder}
                    onClick={() => void fetchOrders(false, true)}
                    className="h-7 px-2.5 text-xs gap-1.5"
                  >
                    <History className="w-3.5 h-3.5" /> {loadingOlder ? 'Đang tải…' : `Tải toàn bộ lịch sử (+${olderCount})`}
                  </Button>
                </div>
              ) : undefined
            }
            toolbar={
              <div className="flex flex-wrap items-center gap-2 w-full">
                <SearchInput
                  value={orderFilters.maHang}
                  onChange={v => setOrderFilters({ ...orderFilters, maHang: v })}
                  placeholder="Tìm số đơn, mã hàng, tên, ghi chú…"
                  className="w-full sm:w-60"
                />
                <select
                  value={orderFilters.ncc}
                  onChange={e => setOrderFilters({ ...orderFilters, ncc: e.target.value })}
                  className="h-9 px-2.5 rounded-md border border-slate-300 text-xs bg-white outline-none"
                >
                  <option value="">NCC: Tất cả</option>
                  {nhaCungCapOptions.map(n => <option key={n} value={n}>{n}</option>)}
                </select>
                <select
                  value={orderFilters.trangThai}
                  onChange={e => setOrderFilters({ ...orderFilters, trangThai: e.target.value })}
                  className="h-9 px-2.5 rounded-md border border-slate-300 text-xs bg-white outline-none"
                >
                  <option value="con_thieu">Còn thiếu</option>
                  <option value="all">Tất cả trạng thái</option>
                  <option value="nhap">Nháp</option>
                  <option value="da_dat">Đã đặt (đang về)</option>
                  <option value="hoan_thanh">Đã nhận đủ</option>
                </select>
                <DateRangeField
                  label="Hàng về"
                  from={orderFilters.hvTu}
                  to={orderFilters.hvDen}
                  onFrom={v => {
                    setOrderFilters({ ...orderFilters, hvTu: v })
                    if (!allLoaded && olderCount > 0 && v && v < cutoff90DaysVN()) {
                      void fetchOrders(false, true)
                    }
                  }}
                  onTo={v => setOrderFilters({ ...orderFilters, hvDen: v })}
                />
                <ClearFilters
                  show={!!orderFilters.maHang || !!orderFilters.ncc || orderFilters.trangThai !== defTrangThai || !!orderFilters.hvTu || !!orderFilters.hvDen}
                  onClear={() => setOrderFilters({ maHang: '', ncc: '', trangThai: defTrangThai, hvTu: '', hvDen: '' })}
                />
                <div className="ml-auto flex items-center gap-2">
                  {!readOnly && (
                    <Button variant="outline" onClick={exportPendingItemsExcel} className="gap-1.5 h-9 text-xs">
                      <AlertTriangle className="w-3.5 h-3.5" /> Xuất hàng chưa về
                    </Button>
                  )}
                  <Button variant="outline" onClick={exportOrdersExcel} className="gap-1.5 h-9 text-xs">
                    <Download className="w-3.5 h-3.5" /> Xuất DS đơn hàng
                  </Button>
                </div>
              </div>
            }
          >
            {loading && orders.length === 0 ? (
              <BoxLoading label="Đang tải đơn đặt hàng…" />
            ) : orders.length === 0 ? (
              <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-xs">Chưa có đơn đặt hàng nào.</div>
            ) : filteredOrders.length === 0 ? (
              <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-xs">Không có đơn khớp bộ lọc.</div>
            ) : dhPaged.pageItems.map(o => {
              const recvOrder = orderReceivedOf(o)
              const canDeleteOrder = !readOnly && !(recvOrder > 0 && currentUserRole !== 'admin')
              return (
                <div
                  key={o.id}
                  className={`bg-white rounded-lg border p-4 space-y-3 border-slate-200 ${o.hoan_thanh ? 'opacity-85' : ''} ${!o.da_dat ? 'border-l-[3px] border-l-amber-400' : ''}`}
                >
                  <div className={`flex justify-between items-start gap-3 flex-wrap ${!o.da_dat ? '-mx-4 -mt-4 px-4 py-3 bg-amber-50 rounded-t-lg' : ''}`}>
                    <div>
                      <div className={`t1 ${!o.da_dat ? 'text-amber-900' : 'text-slate-800'}`}>
                        {o.nha_cung_cap || 'Chưa có NCC'}
                        {o.so_don_hang && <span className={`ml-1.5 font-mono ${!o.da_dat ? 'text-amber-700' : 'text-slate-500'}`}>· {o.so_don_hang}</span>}
                      </div>
                      <div className={`t2 ${!o.da_dat ? 'text-amber-700' : 'text-slate-400'}`}>Ngày đặt {fmtDate(o.ngay_dat)}</div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {readOnly ? (
                        <span className={`whitespace-nowrap px-2 py-0.5 rounded-full t2 font-normal border ${o.da_dat ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                          {o.da_dat ? 'Đã đặt' : 'Nháp'}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleDaDat(o)}
                          title={o.da_dat ? 'Bấm để chuyển về Nháp (chỉ khi chưa nhận hàng)' : 'Bấm để đánh dấu Đã đặt NCC'}
                          className={`whitespace-nowrap px-2 py-0.5 rounded-full t2 font-normal border transition ${o.da_dat ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}
                        >
                          {o.da_dat ? 'Đã đặt' : 'Nháp'}
                        </button>
                      )}
                      {o.hoan_thanh && (
                        <span className="whitespace-nowrap px-2 py-0.5 rounded-full t2 font-normal border bg-emerald-50 text-emerald-700 border-emerald-200">
                          Đã đủ hàng
                        </span>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => exportSingleOrderExcel(o)}
                          title="Xuất Excel đơn (gửi NCC)"
                          aria-label="Xuất Excel đơn"
                          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!o.da_dat && !readOnly && (
                        <button
                          type="button"
                          onClick={() => startEditDraft(o)}
                          title="Sửa đơn nháp"
                          aria-label="Sửa đơn nháp"
                          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200 transition"
                        >
                          <PenSquare className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDeleteOrder && (
                        <button
                          type="button"
                          onClick={() => handleDeleteOrder(o)}
                          title={recvOrder > 0 ? `Xóa đơn (trừ ${recvOrder} khỏi tồn kho)` : 'Xóa đơn'}
                          aria-label="Xóa đơn"
                          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="border border-slate-100 rounded-md overflow-x-auto">
                    <table className="w-full text-left text-xs text-slate-600">
                      <thead className="bg-slate-50 text-slate-500 uppercase border-b border-slate-100">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Mã hàng</th>
                          <th className="px-3 py-2 font-semibold">Model</th>
                          <th className="px-3 py-2 font-semibold text-center">Đặt</th>
                          <th className="px-3 py-2 font-semibold text-center">Đã nhận</th>
                          <th className="px-3 py-2 font-semibold text-center">Còn thiếu</th>
                          <th className="px-3 py-2 font-semibold">Đợt hàng về</th>
                          {!readOnly && <th className="px-3 py-2 font-semibold text-center w-20">Thao tác</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(o.soct_dat_hang_ct || []).map(line => {
                          const nhan = daNhanOf(line)
                          const thieu = Math.max(0, line.sl_dat - nhan)
                          const isDone = thieu === 0
                          const editing = receiving && receiving.ctId === line.id
                          const lineHay = normVi(`${line.ma_hang} ${line.soct_kho_hang?.ten_hang || ''}`)
                          const hit = qLineTokens.length > 0 && qLineTokens.every(t => lineHay.includes(t))
                          const canReceive = !readOnly && currentUserRole === 'admin' && o.da_dat && !line.hoan_thanh && !editing
                          const canDeleteLine = !readOnly && !(nhan > 0 && currentUserRole !== 'admin')
                          const rowCls = hit
                            ? (isDone ? 'bg-emerald-100 ring-1 ring-inset ring-emerald-300' : 'bg-amber-100 ring-1 ring-inset ring-amber-300')
                            : line.hoan_thanh ? 'bg-emerald-50/40' : editing ? 'bg-blue-50/40' : ''
                          const codeCls = hit ? (isDone ? 'text-emerald-900' : 'text-amber-900') : 'text-slate-800'
                          const nameCls = hit ? (isDone ? 'text-emerald-800' : 'text-amber-800') : 'text-slate-500'
                          return (
                            <Fragment key={line.id}>
                              <tr className={rowCls}>
                                <td className="px-3 py-2">
                                  <span className={`font-mono t2 font-bold ${codeCls}`}>{line.ma_hang}</span>
                                  {line.soct_kho_hang?.ten_hang && (
                                    <span className={`ml-1.5 ${nameCls}`}>{line.soct_kho_hang.ten_hang}</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-slate-500">{line.soct_kho_hang?.model || '—'}</td>
                                <td className="px-3 py-2 text-center text-slate-700">{line.sl_dat}</td>
                                <td className="px-3 py-2 text-center text-emerald-700">{nhan}</td>
                                <td className={`px-3 py-2 text-center ${thieu > 0 ? 'text-amber-700' : ''}`}>
                                  {thieu > 0 ? thieu : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-700">
                                      Đủ
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-wrap gap-1">
                                    {(line.soct_hang_ve_dot || []).map(h => {
                                      const maThuc = h.ma_hang && h.ma_hang !== line.ma_hang ? h.ma_hang : null
                                      return (
                                        <span
                                          key={h.id}
                                          className={`inline-flex items-center gap-1 border rounded px-1.5 py-0.5 t2 ${maThuc ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-slate-200'}`}
                                          title={maThuc ? `Giao thay thế bằng mã ${maThuc}` : undefined}
                                        >
                                          {fmtDate(h.ngay_nhan)}: <span className="font-medium text-slate-800">{h.so_luong_nhan}</span>
                                          {maThuc && <span className="t3 text-amber-700">→ {maThuc}</span>}
                                          {!readOnly && currentUserRole === 'admin' && (
                                            <button
                                              type="button"
                                              onClick={() => deleteReceipt(h.id, h.so_luong_nhan, h.ma_hang || line.ma_hang)}
                                              aria-label="Xóa đợt hàng về"
                                              className="text-slate-400 hover:text-red-600 ml-0.5"
                                              title="Xóa đợt này (trừ tồn)"
                                            >
                                              <X className="w-3 h-3" />
                                            </button>
                                          )}
                                        </span>
                                      )
                                    })}
                                  </div>
                                </td>
                                {!readOnly && (
                                  <td className="px-3 py-2 whitespace-nowrap text-center">
                                    <div className="inline-flex items-center justify-center gap-1.5">
                                      {canReceive && (
                                        <button
                                          type="button"
                                          onClick={() => setReceiving({
                                            ctId: line.id,
                                            ngay_nhan: todayIsoVN(),
                                            so_luong_nhan: String(Math.max(1, thieu)),
                                            ma_dat: line.ma_hang,
                                            ma_hang: line.ma_hang,
                                          })}
                                          title="Ghi hàng về (tự cộng tồn kho)"
                                          aria-label="Ghi hàng về"
                                          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 transition"
                                        >
                                          <PackagePlus className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      {canDeleteLine && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteLine(line)}
                                          title={nhan > 0 ? `Xóa mục (hoàn tồn -${nhan})` : 'Xóa mục hàng'}
                                          aria-label="Xóa mục hàng"
                                          className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                )}
                              </tr>
                              {editing && (
                                <tr className="bg-blue-50/40">
                                  <td colSpan={readOnly ? 6 : 7} className="px-3 pb-3 pt-1">
                                    <div className="rounded-md border border-blue-200 bg-blue-50/60 px-3 py-2.5">
                                      <div className="flex flex-wrap items-end justify-end gap-3">
                                        <div className="flex flex-col gap-0.5">
                                          <label className="t3 font-medium text-slate-600 uppercase">Ngày nhận</label>
                                          <DateField value={receiving.ngay_nhan} onChange={v => setReceiving({ ...receiving, ngay_nhan: v })} heightClass="h-8" className="w-36" />
                                        </div>
                                        <div className="flex flex-col gap-0.5">
                                          <label className="t3 font-medium text-slate-600 uppercase">SL nhận</label>
                                          <Input
                                            type="number"
                                            min="1"
                                            placeholder="Số lượng"
                                            value={receiving.so_luong_nhan}
                                            onChange={e => setReceiving({ ...receiving, so_luong_nhan: e.target.value })}
                                            className="h-8 bg-white w-24 text-center text-xs"
                                          />
                                        </div>
                                        <div className="flex flex-col gap-0.5">
                                          <label className="t3 font-medium text-slate-600 uppercase">Mã thực nhận</label>
                                          <Input
                                            list="dathang-ma-thuc"
                                            value={receiving.ma_hang}
                                            onChange={e => setReceiving({ ...receiving, ma_hang: e.target.value.trim().toUpperCase() })}
                                            className={`h-8 bg-white w-44 font-mono text-xs ${receiving.ma_hang !== receiving.ma_dat ? 'border-amber-400' : ''}`}
                                            title="Mặc định = mã đã đặt; đổi nếu NCC giao mã khác"
                                          />
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <Button onClick={saveReceipt} disabled={savingReceipt} className="h-8 text-xs px-4 bg-emerald-600 hover:bg-emerald-700">
                                            {savingReceipt ? 'Đang lưu…' : 'Lưu'}
                                          </Button>
                                          <Button variant="outline" onClick={() => setReceiving(null)} disabled={savingReceipt} className="h-8 text-xs px-3">
                                            Hủy
                                          </Button>
                                        </div>
                                      </div>
                                      {receiving.ma_hang !== receiving.ma_dat && (
                                        <div className="mt-2 flex items-center gap-1 t3 text-amber-700">
                                          <AlertTriangle className="w-3.5 h-3.5" /> Giao thay thế — mã đã đặt là <span className="font-mono">{receiving.ma_dat}</span>
                                        </div>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {o.ghi_chu && <div className="t2 text-slate-500 italic">Ghi chú: {o.ghi_chu}</div>}
                </div>
              )
            })}
          </ListFrame>
        </>
      )}

      {excelSuccessModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-6 space-y-4">
              <div className="mx-auto w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6 text-emerald-600" />
              </div>
              <div className="text-center space-y-1">
                <h3 className="text-base font-bold text-slate-800">Lưu thành công!</h3>
                <p className="text-xs text-slate-500">
                  Đơn đặt hàng <span className="font-mono font-medium text-slate-700">{excelSuccessModal.order.so_don_hang || 'nháp'}</span> đã được ghi nhận.
                </p>
              </div>
            </div>
            <div className="bg-slate-50 p-4 flex flex-col gap-2 border-t border-slate-100">
              <Button onClick={() => { exportSingleOrderExcel(excelSuccessModal.order); setExcelSuccessModal(null) }} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white gap-2 text-xs">
                <Download className="w-4 h-4" /> Xuất đơn (gửi NCC) ngay
              </Button>
              <Button variant="outline" onClick={() => { setTab('danh_sach'); setExcelSuccessModal(null) }} className="w-full border-blue-200 text-blue-700 hover:bg-blue-50 gap-2 text-xs">
                <ShoppingCart className="w-4 h-4" /> Xem danh sách đơn hàng
              </Button>
              <Button variant="outline" onClick={() => setExcelSuccessModal(null)} className="w-full text-slate-500 hover:text-slate-700 text-xs">
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
