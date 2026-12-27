'use client'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  ClipboardCheck, Plus, Trash2, RefreshCw, Clock, CheckCircle2, Wallet,
  Wrench, FileText, Pencil, RotateCcw, MapPin, History, Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import BaoGiaEditor, { type BaoGiaRow } from '@/components/BaoGiaEditor'
import { useConfirm } from '@/components/ConfirmDialog'
import { MaterialCombobox } from '@/features/giao-viec/MaterialCombobox'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { GIAMDINH_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { todayIsoVN } from '@/lib/bao-tri'
import {
  usePaged, ListFrame, StatCard, StatRow, BoxLoading, SearchInput, ClearFilters,
  fmtDate, normVi, useComboboxKeys, useDirtyState,
} from '@/ui'
import { normDirtyNumber, normDirtyText } from '@/lib/dirty-state'
import { useSession } from '@/features/_shell/SessionProvider'
import { resolveDefaultVat } from '@/lib/vat-config'

interface CustomerItem {
  id?: string
  ma_may?: string
  ten_khach_hang?: string
  dia_chi?: string
  model?: string
  vi_tri_dat_may?: string
}

interface InventoryItem {
  ma_hang: string
  ten_hang?: string
  model?: string
  ton_kho?: number
  ngung_su_dung?: boolean
  ma_thay_the?: string
}

interface GiamDinhVatTu {
  id: string
  ma_hang: string
  so_luong: number
  ghi_chu?: string | null
  trang_thai?: 'cho_thay' | 'da_thay' | 'khong_thay' | null
  ngay_thay?: string | null
  so_report?: string | null
  soct_kho_hang?: {
    ten_hang?: string | null
    model?: string | null
    ton_kho?: number | null
  } | null
}

interface GiamDinhRecord {
  id: string
  ma_may: string
  id_khach_hang?: string | null
  ngay_giam_dinh?: string | null
  ktv_giam_dinh?: string | null
  vi_tri?: string | null
  so_dem?: number | null
  tinh_trang_may?: string | null
  da_bao_gia?: boolean | null
  da_thay?: boolean | null
  ngay_thay?: string | null
  so_report?: string | null
  ghi_chu?: string | null
  soct_khach_hang?: {
    ten_khach_hang?: string | null
    dia_chi?: string | null
    model?: string | null
  } | null
  soct_giam_dinh_vat_tu?: GiamDinhVatTu[]
}

interface SuggestedReport {
  id: string
  ngay?: string | null
  report: string
  loai_cong_viec?: string | null
  ket_qua?: string | null
  soct_chi_tiet_vat_tu?: {
    ma_hang?: string | null
    so_luong?: number | null
    da_tra?: boolean | null
    soct_kho_hang?: { ten_hang?: string | null } | { ten_hang?: string | null }[] | null
  }[]
}

interface GdCounts {
  total: number
  choThay: number
  daThay: number
  chuaBaoGia: number
  daBaoGia: number
}

interface GdFormState {
  ma_may: string
  ngay_giam_dinh: string
  ktv_giam_dinh: string
  vi_tri: string
  so_dem: string
  tinh_trang_may: string
  da_bao_gia: boolean
  ghi_chu: string
}

interface VtDraft {
  ma_hang: string
  so_luong: string
  ghi_chu: string
  trang_thai?: 'cho_thay' | 'da_thay' | 'khong_thay'
  ngay_thay?: string | null
  so_report?: string | null
}

function modelNumber(model: string) {
  const m = (model || '').match(/\d+/)
  return m ? m[0] : ''
}

function matchModelGD(itemModel: string | undefined, custModel: string | undefined) {
  const num = modelNumber(custModel || '')
  if (!num) return true
  return (itemModel || '').includes(num)
}

function makeEmptyForm(): GdFormState {
  return {
    ma_may: '',
    ngay_giam_dinh: todayIsoVN(),
    ktv_giam_dinh: '',
    vi_tri: '',
    so_dem: '',
    tinh_trang_may: '',
    da_bao_gia: false,
    ghi_chu: '',
  }
}

function extractTenHang(embed: { ten_hang?: string | null } | { ten_hang?: string | null }[] | null | undefined): string {
  if (!embed) return ''
  if (Array.isArray(embed)) return embed[0]?.ten_hang || ''
  return embed.ten_hang || ''
}

// Combobox gợi ý Mã máy từ danh sách khách hàng (vẫn cho phép gõ tay tự do nếu chưa có trong danh mục).
function MachineCombobox({
  customers,
  value,
  onChange,
  onPickCustomer,
}: {
  customers: CustomerItem[]
  value: string
  onChange: (val: string) => void
  onPickCustomer: (c: CustomerItem) => void
}) {
  const [open, setOpen] = useState(false)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const updateRect = useCallback(() => {
    if (inputRef.current) setRect(inputRef.current.getBoundingClientRect())
  }, [])

  useEffect(() => {
    if (!open) return
    updateRect()
    window.addEventListener('scroll', updateRect, true)
    window.addEventListener('resize', updateRect)
    return () => {
      window.removeEventListener('scroll', updateRect, true)
      window.removeEventListener('resize', updateRect)
    }
  }, [open, updateRect])

  const results = useMemo(() => {
    const q = normVi(value)
    const list = customers.filter((c) => !!c.ma_may)
    if (!q) return list.slice(0, 20)
    const toks = q.split(/\s+/).filter(Boolean)
    return list
      .filter((c) => {
        const hay = normVi(`${c.ma_may || ''} ${c.ten_khach_hang || ''} ${c.model || ''} ${c.dia_chi || ''}`)
        return toks.every((t) => hay.includes(t))
      })
      .slice(0, 25)
  }, [customers, value])

  const pick = (c: CustomerItem) => {
    onChange(c.ma_may || '')
    onPickCustomer(c)
    setOpen(false)
  }

  const { activeIndex, setActiveIndex, onKeyDown, listRef } = useComboboxKeys({
    open,
    results,
    onSelect: pick,
  })

  return (
    <>
      <Input
        ref={inputRef}
        placeholder="Nhập mã máy hoặc tìm tên khách..."
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
        className="bg-white"
      />
      {open && rect && results.length > 0 && createPortal(
        <div
          ref={listRef}
          style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, width: Math.max(rect.width, 320), zIndex: 100 }}
          className="max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg"
        >
          {results.map((c, idx) => (
            <button
              key={c.id || c.ma_may || idx}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault()
                pick(c)
              }}
              onMouseEnter={() => setActiveIndex(idx)}
              className={`w-full text-left px-3 py-2 text-xs border-b border-slate-100 last:border-b-0 transition ${
                idx === activeIndex ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">{c.ma_may}</span>
                {c.model && <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full shrink-0">{c.model}</span>}
              </div>
              {c.ten_khach_hang && <div className="text-slate-600 truncate mt-0.5">{c.ten_khach_hang}</div>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  )
}

export function GiamDinhTool({
  customers,
  inventory,
  ktvOptions,
  tinhTrangOptions,
  showNotification,
}: {
  customers: CustomerItem[]
  inventory: InventoryItem[]
  ktvOptions: string[]
  tinhTrangOptions: string[]
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const { config } = useSession()
  const defaultVat = useMemo(() => resolveDefaultVat(config), [config])

  const [form, setForm] = useState<GdFormState>(() => makeEmptyForm())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [vatTu, setVatTu] = useState<VtDraft[]>([])
  const [onlyModel, setOnlyModel] = useState(true)
  const [records, setRecords] = useState<GiamDinhRecord[]>([])
  const [counts, setCounts] = useState<GdCounts>({ total: 0, choThay: 0, daThay: 0, chuaBaoGia: 0, daBaoGia: 0 })
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [closing, setClosing] = useState<{
    id: string
    ma_may: string
    so_report: string
    ngay_thay: string
    pendingItems: GiamDinhVatTu[]
    selectedIds: string[]
    cancelRest: boolean
  } | null>(null)
  const [closingSaving, setClosingSaving] = useState(false)
  const [suggestReports, setSuggestReports] = useState<SuggestedReport[]>([])
  const [suggestLoading, setSuggestLoading] = useState(false)

  const [gdFilters, setGdFilters] = useState({ maMay: '', trangThai: 'cho_thay', baoGia: '' })
  const [loadAllHistory, setLoadAllHistory] = useState(false)

  const [quoteGd, setQuoteGd] = useState<GiamDinhRecord | null>(null)
  const [quoteRows, setQuoteRows] = useState<BaoGiaRow[]>([])
  const [quoteKh, setQuoteKh] = useState('')
  const [quoteDiaChi, setQuoteDiaChi] = useState('')
  const [formOpen, setFormOpen] = useState(false)

  const editDraft = useMemo(
    () => ({
      ma_may: normDirtyText(form.ma_may),
      ngay_giam_dinh: normDirtyText(form.ngay_giam_dinh),
      ktv_giam_dinh: normDirtyText(form.ktv_giam_dinh),
      vi_tri: normDirtyText(form.vi_tri),
      so_dem: normDirtyText(form.so_dem),
      tinh_trang_may: normDirtyText(form.tinh_trang_may),
      da_bao_gia: Boolean(form.da_bao_gia),
      ghi_chu: normDirtyText(form.ghi_chu),
      vat_tu: vatTu
        .filter((v) => v.ma_hang.trim())
        .map((v) => ({
          ma_hang: normDirtyText(v.ma_hang),
          so_luong: normDirtyNumber(v.so_luong, 1, { min: 1, integer: true }),
          ghi_chu: normDirtyText(v.ghi_chu),
        })),
    }),
    [form, vatTu],
  )
  const editDirty = useDirtyState(editDraft)

  const openCreateForm = () => {
    const initForm = makeEmptyForm()
    setEditingId(null)
    setForm(initForm)
    setVatTu([])
    editDirty.setBaseline({
      ma_may: normDirtyText(initForm.ma_may),
      ngay_giam_dinh: normDirtyText(initForm.ngay_giam_dinh),
      ktv_giam_dinh: normDirtyText(initForm.ktv_giam_dinh),
      vi_tri: normDirtyText(initForm.vi_tri),
      so_dem: normDirtyText(initForm.so_dem),
      tinh_trang_may: normDirtyText(initForm.tinh_trang_may),
      da_bao_gia: Boolean(initForm.da_bao_gia),
      ghi_chu: normDirtyText(initForm.ghi_chu),
      vat_tu: [],
    })
    setOnlyModel(true)
    setFormOpen(true)
  }

  const requestCloseForm = async () => {
    if (saving) return
    if (editDirty.isDirty) {
      const ok = await confirm(
        'Biên bản giám định đang có thay đổi chưa lưu.\n\nBạn chắc chắn muốn đóng và bỏ các nội dung vừa nhập?',
        { confirmLabel: 'Đóng bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    setFormOpen(false)
  }

  const openEditForm = (r: GiamDinhRecord) => {
    setEditingId(r.id)
    const initialForm = {
      ma_may: r.ma_may || '',
      ngay_giam_dinh: r.ngay_giam_dinh || todayIsoVN(),
      ktv_giam_dinh: r.ktv_giam_dinh || '',
      vi_tri: r.vi_tri || '',
      so_dem: r.so_dem != null ? String(r.so_dem) : '',
      tinh_trang_may: r.tinh_trang_may || '',
      da_bao_gia: !!r.da_bao_gia,
      ghi_chu: r.ghi_chu || '',
    }
    setForm(initialForm)
    const existingVt = (r.soct_giam_dinh_vat_tu || []).map((v) => ({
      ma_hang: v.ma_hang || '',
      so_luong: String(v.so_luong || 1),
      ghi_chu: v.ghi_chu || '',
      trang_thai: (v.trang_thai === 'da_thay' || v.trang_thai === 'khong_thay' ? v.trang_thai : 'cho_thay') as 'cho_thay' | 'da_thay' | 'khong_thay',
      ngay_thay: v.ngay_thay || null,
      so_report: v.so_report || null,
    }))
    setVatTu(existingVt)
    editDirty.setBaseline({
      ma_may: normDirtyText(initialForm.ma_may),
      ngay_giam_dinh: normDirtyText(initialForm.ngay_giam_dinh),
      ktv_giam_dinh: normDirtyText(initialForm.ktv_giam_dinh),
      vi_tri: normDirtyText(initialForm.vi_tri),
      so_dem: normDirtyText(initialForm.so_dem),
      tinh_trang_may: normDirtyText(initialForm.tinh_trang_may),
      da_bao_gia: Boolean(initialForm.da_bao_gia),
      ghi_chu: normDirtyText(initialForm.ghi_chu),
      vat_tu: existingVt
        .filter((v) => v.ma_hang.trim())
        .map((v) => ({
          ma_hang: normDirtyText(v.ma_hang),
          so_luong: normDirtyNumber(v.so_luong, 1, { min: 1, integer: true }),
          ghi_chu: normDirtyText(v.ghi_chu),
        })),
    })
    // Nếu biên bản có vật tư ngoài model máy thì tự tắt lọc model để hiển thị đủ tên hàng
    const cModel = r.soct_khach_hang?.model || customers.find((c) => c.ma_may?.toLowerCase() === (r.ma_may || '').toLowerCase())?.model
    const hasOutOfModel = !!cModel && existingVt.some((v) => {
      const item = inventory.find((i) => i.ma_hang === v.ma_hang)
      return item && !matchModelGD(item.model, cModel)
    })
    setOnlyModel(!hasOutOfModel)
    setFormOpen(true)
  }

  const cust = form.ma_may.trim()
    ? customers.find((c) => c.ma_may && c.ma_may.toLowerCase() === form.ma_may.trim().toLowerCase())
    : undefined

  const custModel = cust?.model || ''
  const filteredInventory = useMemo(() => {
    if (!onlyModel || !custModel) return inventory
    return inventory.filter((i) => matchModelGD(i.model, custModel))
  }, [onlyModel, custModel, inventory])

  const fetchRecords = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const statusParam = gdFilters.trangThai === 'cho_thay'
        ? 'cho_thay'
        : gdFilters.trangThai === 'da_thay'
          ? 'da_thay'
          : 'all'
      const params = new URLSearchParams({ status: statusParam, with_counts: '1' })
      if (statusParam !== 'cho_thay') {
        params.set('days', loadAllHistory ? 'all' : '90')
      }
      const res = await fetch(`/api/admin/giam-dinh?${params.toString()}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không tải được danh sách giám định')
      setRecords(json.data || [])
      if (json.counts) setCounts(json.counts)
    } catch (e: unknown) {
      if (!quiet) showNotification('error', e instanceof Error ? e.message : 'Không tải được danh sách giám định')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [gdFilters.trangThai, loadAllHistory, showNotification])

  useEffect(() => {
    const t = setTimeout(() => { void fetchRecords(false) }, 0)
    return () => clearTimeout(t)
  }, [fetchRecords])

  useRealtimeRefetch(GIAMDINH_TOPIC, DATA_EVENT, () => { void fetchRecords(true) })

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const f = gdFilters
      if (f.maMay) {
        const toks = normVi(f.maMay).split(/\s+/).filter(Boolean)
        const vtText = (r.soct_giam_dinh_vat_tu || [])
          .map((v) => `${v.ma_hang} ${v.soct_kho_hang?.ten_hang || ''}`)
          .join(' ')
        const hay = normVi(
          `${r.ma_may || ''} ${r.soct_khach_hang?.ten_khach_hang || ''} ${r.soct_khach_hang?.dia_chi || ''} ${r.soct_khach_hang?.model || ''} ${r.ktv_giam_dinh || ''} ${r.vi_tri || ''} ${r.tinh_trang_may || ''} ${r.ghi_chu || ''} ${r.so_report || ''} ${vtText}`,
        )
        if (!toks.every((t) => hay.includes(t))) return false
      }
      if (f.trangThai === 'cho_thay' && r.da_thay) return false
      if (f.trangThai === 'da_thay' && !r.da_thay) return false
      if (f.baoGia === 'co' && !r.da_bao_gia) return false
      if (f.baoGia === 'chua' && r.da_bao_gia) return false
      return true
    })
  }, [records, gdFilters])

  const gdFilterActive = !!(gdFilters.maMay || gdFilters.trangThai !== 'cho_thay' || gdFilters.baoGia !== '')
  const gdPaged = usePaged(filteredRecords)

  const loadedDaThayCount = useMemo(() => records.filter((r) => r.da_thay).length, [records])
  const hasMoreHistory = gdFilters.trangThai !== 'cho_thay' && !loadAllHistory && counts.daThay > loadedDaThayCount

  const addVt = () => setVatTu((prev) => [...prev, { ma_hang: '', so_luong: '1', ghi_chu: '' }])
  const updateVt = (i: number, field: 'ma_hang' | 'so_luong' | 'ghi_chu', val: string) => {
    setVatTu((prev) => prev.map((v, idx) => (idx === i ? { ...v, [field]: val } : v)))
  }
  const removeVt = (i: number) => setVatTu((prev) => prev.filter((_, idx) => idx !== i))

  const handleSave = async () => {
    if (editingId && !editDirty.isDirty) return
    if (!form.ma_may.trim()) return showNotification('error', 'Nhập mã máy')
    setSaving(true)
    try {
      const payload = {
        ...form,
        ma_may: form.ma_may.trim(),
        id_khach_hang: cust?.id || null,
        vat_tu: vatTu.filter((v) => v.ma_hang.trim()),
      }
      const res = await fetch('/api/admin/giam-dinh', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingId ? { id: editingId, ...payload } : payload),
      })
      const json = await res.json()
      if (res.ok) {
        showNotification('success', editingId ? 'Đã cập nhật biên bản giám định.' : 'Đã lưu biên bản giám định.')
        setForm(makeEmptyForm())
        setVatTu([])
        setEditingId(null)
        setFormOpen(false)
        void fetchRecords(true)
      } else {
        showNotification('error', json.error || 'Lưu biên bản không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (r: GiamDinhRecord) => {
    const kh = r.soct_khach_hang?.ten_khach_hang ? ` — ${r.soct_khach_hang.ten_khach_hang}` : ''
    const ok = await confirm(
      `Xóa biên bản giám định máy ${r.ma_may}${kh} (ngày ${fmtDate(r.ngay_giam_dinh) || 'không rõ'})?\n\nToàn bộ vật tư đề xuất trong biên bản này cũng sẽ bị xóa vĩnh viễn.`,
      { confirmLabel: 'Xóa biên bản', danger: true },
    )
    if (!ok) return
    setBusyId(r.id)
    try {
      const res = await fetch(`/api/admin/giam-dinh?id=${encodeURIComponent(r.id)}`, { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', `Đã xóa biên bản máy ${r.ma_may}.`)
        void fetchRecords(true)
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Xóa không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const openCloseBar = async (r: GiamDinhRecord) => {
    const pendingItems = (r.soct_giam_dinh_vat_tu || []).filter((v) => (v.trang_thai || 'cho_thay') === 'cho_thay')
    setClosing({
      id: r.id,
      ma_may: r.ma_may,
      so_report: r.so_report || '',
      ngay_thay: r.ngay_thay || todayIsoVN(),
      pendingItems,
      selectedIds: pendingItems.map((v) => v.id),
      cancelRest: false,
    })
    setSuggestReports([])
    setSuggestLoading(true)
    try {
      const res = await fetch(`/api/admin/giam-dinh?suggest_reports=1&ma_may=${encodeURIComponent(r.ma_may)}`)
      const json = await res.json()
      if (res.ok && Array.isArray(json.data)) {
        setSuggestReports(json.data)
      }
    } catch {
      // Bỏ qua nếu không tải được gợi ý — user vẫn nhập tay bình thường
    } finally {
      setSuggestLoading(false)
    }
  }

  const handleClose = async () => {
    if (!closing) return
    if (closing.pendingItems.length > 0 && closing.selectedIds.length === 0) {
      return showNotification('error', 'Chọn ít nhất 1 vật tư đã thay (hoặc dùng nút "Không thay" trên từng món).')
    }
    if (!closing.so_report.trim()) return showNotification('error', 'Nhập số phiếu (report)')
    setClosingSaving(true)
    try {
      const payload =
        closing.pendingItems.length > 0
          ? {
              id: closing.id,
              item_updates: closing.pendingItems
                .filter((v) => closing.selectedIds.includes(v.id) || closing.cancelRest)
                .map((v) =>
                  closing.selectedIds.includes(v.id)
                    ? {
                        id: v.id,
                        trang_thai: 'da_thay',
                        ngay_thay: closing.ngay_thay || todayIsoVN(),
                        so_report: closing.so_report.trim(),
                      }
                    : { id: v.id, trang_thai: 'khong_thay' }
                ),
            }
          : {
              id: closing.id,
              da_thay: true,
              ngay_thay: closing.ngay_thay || todayIsoVN(),
              so_report: closing.so_report.trim(),
            }
      const res = await fetch('/api/admin/giam-dinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok) {
        const s = json.summary
        showNotification(
          'success',
          s && !s.closed
            ? `Đã ghi nhận thay ${s.replaced}/${s.total} vật tư (còn ${s.pending} món chờ thay).`
            : 'Đã đóng biên bản giám định.'
        )
        setClosing(null)
        setSuggestReports([])
        void fetchRecords(true)
      } else {
        showNotification('error', json.error || 'Không đóng được biên bản')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setClosingSaving(false)
    }
  }

  const handleItemStatus = async (r: GiamDinhRecord, v: GiamDinhVatTu, nextStatus: 'khong_thay' | 'cho_thay') => {
    const label = v.soct_kho_hang?.ten_hang || v.ma_hang
    const pendingCount = (r.soct_giam_dinh_vat_tu || []).filter((x) => (x.trang_thai || 'cho_thay') === 'cho_thay').length
    if (nextStatus === 'khong_thay') {
      const willClose = pendingCount <= 1
      const ok = await confirm(
        `Đánh dấu "${v.ma_hang} — ${label}" là Khách không thay?${
          willClose ? '\n\nĐây là vật tư chờ thay cuối cùng — biên bản giám định sẽ tự động đóng lại.' : ''
        }`,
        { confirmLabel: 'Khách không thay', danger: false }
      )
      if (!ok) return
    }
    setBusyId(r.id)
    try {
      const res = await fetch('/api/admin/giam-dinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: r.id,
          item_updates: [{ id: v.id, trang_thai: nextStatus }],
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok) {
        showNotification(
          'success',
          nextStatus === 'khong_thay'
            ? (json.summary?.closed ? 'Đã đánh dấu Khách không thay và đóng biên bản.' : `Đã đánh dấu "${v.ma_hang}" là Khách không thay.`)
            : `Đã mở lại "${v.ma_hang}" về Chờ thay.`
        )
        void fetchRecords(true)
      } else {
        showNotification('error', json.error || 'Cập nhật vật tư không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const handleReopen = async (r: GiamDinhRecord) => {
    const ok = await confirm(
      `Mở lại biên bản giám định máy ${r.ma_may} về trạng thái "Chờ thay"?\n(Số phiếu ${r.so_report || '-'} và ngày thay đã ghi sẽ được gỡ khỏi biên bản này.)`,
      { confirmLabel: 'Mở lại Chờ thay', danger: false },
    )
    if (!ok) return
    setBusyId(r.id)
    try {
      const res = await fetch('/api/admin/giam-dinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: r.id, da_thay: false }),
      })
      if (res.ok) {
        showNotification('success', `Đã mở lại biên bản máy ${r.ma_may}.`)
        void fetchRecords(true)
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Mở lại không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const toggleBaoGia = async (r: GiamDinhRecord) => {
    setBusyId(r.id)
    try {
      const res = await fetch('/api/admin/giam-dinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: r.id, da_bao_gia: !r.da_bao_gia }),
      })
      if (res.ok) {
        void fetchRecords(true)
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Cập nhật không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const openQuote = async (r: GiamDinhRecord) => {
    const allVts = r.soct_giam_dinh_vat_tu || []
    const pendingVts = allVts.filter((v) => (v.trang_thai || 'cho_thay') === 'cho_thay')
    const vts = pendingVts.length > 0 ? pendingVts : allVts
    setQuoteGd(r)
    setQuoteKh(r.soct_khach_hang?.ten_khach_hang || '')
    setQuoteDiaChi(r.soct_khach_hang?.dia_chi || '')
    const base: BaoGiaRow[] = vts.map((v) => ({
      ten: v.soct_kho_hang?.ten_hang || v.ma_hang || '',
      dvt: 'Cái',
      sl: Number(v.so_luong) || 1,
      gia: 0,
      vat: defaultVat,
      gc: v.ghi_chu || '',
    }))
    setQuoteRows(base)
    try {
      const mas = Array.from(new Set(vts.map((v) => v.ma_hang).filter(Boolean)))
      if (mas.length === 0) return
      const res = await fetch(`/api/admin/bao-gia?ma_hang=${encodeURIComponent(mas.join(','))}`)
      const j = await res.json()
      if (!res.ok) return
      const goiY: Record<string, { don_gia: number; vat: number }> = j.data || {}
      setQuoteRows(vts.map((v, i) => {
        const g = goiY[v.ma_hang]
        return g ? { ...base[i], gia: g.don_gia, vat: g.vat } : base[i]
      }))
    } catch {
      // Không có gợi ý thì để 0, nhập tay
    }
  }

  return (
    <div className="space-y-4">
      {confirmNode}

      {formOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-blue-600" />
                {editingId ? 'Sửa biên bản giám định' : 'Lập biên bản giám định'}
              </h3>
              <button type="button" onClick={requestCloseForm} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>

            <div className="overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Mã máy *</label>
                  <MachineCombobox
                    customers={customers}
                    value={form.ma_may}
                    onChange={(v) => setForm((prev) => ({ ...prev, ma_may: v }))}
                    onPickCustomer={(c) => {
                      setForm((prev) => ({
                        ...prev,
                        ma_may: c.ma_may || prev.ma_may,
                        vi_tri: prev.vi_tri.trim() ? prev.vi_tri : (c.vi_tri_dat_may || ''),
                      }))
                    }}
                  />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-semibold text-slate-600">Khách hàng</label>
                  <div className="h-9 flex items-center px-2.5 rounded-md border border-slate-200 bg-slate-100 text-xs text-slate-700 overflow-hidden whitespace-nowrap text-ellipsis">
                    {cust ? cust.ten_khach_hang : <span className="text-slate-400 italic">Chưa khớp mã máy</span>}
                  </div>
                  {cust && (
                    <div className="flex flex-wrap gap-2 text-xs pt-1">
                      {cust.model && <span className="text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-blue-200">Model: <b>{cust.model}</b></span>}
                      {cust.dia_chi && <span className="text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-blue-200 max-w-full truncate" title={cust.dia_chi}>Địa chỉ: <b>{cust.dia_chi}</b></span>}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Ngày giám định</label>
                  <DateField value={form.ngay_giam_dinh} onChange={(v) => setForm({ ...form, ngay_giam_dinh: v })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">KTV giám định</label>
                  <Input list="gd-ktv-list" placeholder="VD: Đức Thể" value={form.ktv_giam_dinh} onChange={(e) => setForm({ ...form, ktv_giam_dinh: e.target.value })} className="bg-white" />
                  <datalist id="gd-ktv-list">{ktvOptions.map((o) => <option key={o} value={o} />)}</datalist>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Vị trí đặt máy</label>
                  <Input placeholder="VD: P.115" value={form.vi_tri} onChange={(e) => setForm({ ...form, vi_tri: e.target.value })} className="bg-white" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Số đếm</label>
                  <Input inputMode="numeric" placeholder="VD: 538000" value={form.so_dem} onChange={(e) => setForm({ ...form, so_dem: e.target.value })} className="bg-white" />
                </div>
                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-semibold text-slate-600">Tình trạng máy</label>
                  <Input list="gd-tt-list" placeholder="VD: Bản in vệt đen, kẹt giấy..." value={form.tinh_trang_may} onChange={(e) => setForm({ ...form, tinh_trang_may: e.target.value })} className="bg-white" />
                  <datalist id="gd-tt-list">{tinhTrangOptions.map((o) => <option key={o} value={o} />)}</datalist>
                </div>
                <div className="space-y-1 md:col-span-3">
                  <label className="text-xs font-semibold text-slate-600">Ghi chú biên bản</label>
                  <Input placeholder="VD: Khách chờ duyệt ngân sách, ưu tiên thay trong tuần..." value={form.ghi_chu} onChange={(e) => setForm({ ...form, ghi_chu: e.target.value })} className="bg-white" />
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex justify-between items-center gap-3 flex-wrap">
                  <h4 className="text-sm font-semibold text-slate-700">Vật tư đề xuất thay</h4>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                      <input type="checkbox" checked={onlyModel} onChange={(e) => setOnlyModel(e.target.checked)} className="w-4 h-4 accent-blue-600" />
                      Chỉ vật tư hợp model
                    </label>
                    <Button type="button" variant="outline" size="sm" onClick={addVt} className="h-8 text-xs gap-1">
                      <Plus className="w-3 h-3" /> Thêm
                    </Button>
                  </div>
                </div>
                <div className="p-4 space-y-2">
                  {vatTu.length === 0 ? (
                    <p className="text-sm text-slate-400 italic text-center py-1">Chưa có vật tư đề xuất.</p>
                  ) : vatTu.map((vt, i) => (
                    <div key={i} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-6">
                        <MaterialCombobox inventory={filteredInventory} value={vt.ma_hang} onChange={(v) => updateVt(i, 'ma_hang', v)} />
                      </div>
                      <div className="sm:col-span-2">
                        <Input
                          type="number"
                          min="1"
                          placeholder="SL"
                          className="h-9 bg-white"
                          value={vt.so_luong}
                          onChange={(e) => updateVt(i, 'so_luong', e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Input
                          placeholder="Ghi chú vật tư..."
                          className="h-9 bg-white text-xs"
                          value={vt.ghi_chu}
                          onChange={(e) => updateVt(i, 'ghi_chu', e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button type="button" onClick={() => removeVt(i)} className="text-slate-400 hover:text-red-500 p-2 shrink-0" title="Xóa dòng">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 flex-wrap">
                <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={form.da_bao_gia} onChange={(e) => setForm({ ...form, da_bao_gia: e.target.checked })} className="w-4 h-4 accent-blue-600" />
                  Đã báo giá
                </label>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" onClick={requestCloseForm} className="h-10">Hủy</Button>
                  <Button onClick={handleSave} disabled={saving || (Boolean(editingId) && !editDirty.isDirty)} className="h-10 gap-2 bg-emerald-600 hover:bg-emerald-700">
                    {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ClipboardCheck className="w-4 h-4" />}
                    {saving ? 'Đang lưu…' : (editingId ? 'Lưu thay đổi' : 'Lưu biên bản')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <StatRow>
          <StatCard
            label="Chờ thay"
            value={counts.choThay.toLocaleString('vi-VN')}
            sub="tổng cần theo dõi"
            tone="amber"
            icon={Clock}
          />
          <StatCard
            label="Chưa báo giá"
            value={counts.chuaBaoGia.toLocaleString('vi-VN')}
            sub="trong số chờ thay"
            tone="indigo"
            icon={ClipboardCheck}
          />
          <StatCard
            label="Đã báo giá"
            value={counts.daBaoGia.toLocaleString('vi-VN')}
            sub="chờ khách duyệt/thay"
            tone="blue"
            icon={Wallet}
          />
          <StatCard
            label="Đã thay"
            value={counts.daThay.toLocaleString('vi-VN')}
            sub="tổng đã xử lý xong"
            tone="emerald"
            icon={CheckCircle2}
          />
        </StatRow>

        <ListFrame
          variant="cards"
          paged={loading ? undefined : gdPaged}
          unit="biên bản"
          toolbar={
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={gdFilters.maMay}
                onChange={(v) => setGdFilters((prev) => ({ ...prev, maMay: v }))}
                placeholder="Lọc mã máy / khách / vật tư / số phiếu..."
                className="w-full sm:w-64"
              />
              <select
                value={gdFilters.trangThai}
                onChange={(e) => setGdFilters((prev) => ({ ...prev, trangThai: e.target.value }))}
                className="h-9 px-2 rounded-md border border-slate-200 text-xs bg-white outline-none"
              >
                <option value="cho_thay">Chờ thay</option>
                <option value="da_thay">Đã thay</option>
                <option value="">Trạng thái: Tất cả</option>
              </select>
              <select
                value={gdFilters.baoGia}
                onChange={(e) => setGdFilters((prev) => ({ ...prev, baoGia: e.target.value }))}
                className="h-9 px-2 rounded-md border border-slate-200 text-xs bg-white outline-none"
              >
                <option value="">Báo giá: Tất cả</option>
                <option value="chua">Chưa báo giá</option>
                <option value="co">Đã báo giá</option>
              </select>
              <ClearFilters
                show={gdFilterActive}
                onClear={() => setGdFilters({ maMay: '', trangThai: 'cho_thay', baoGia: '' })}
              />
              <Button onClick={openCreateForm} className="h-9 gap-1.5 text-xs ml-auto bg-blue-600 hover:bg-blue-700">
                <ClipboardCheck className="w-4 h-4" /> Lập BBGĐ
              </Button>
            </div>
          }
        >
          {hasMoreHistory && (
            <div className="flex items-center justify-between gap-2 flex-wrap bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-600">
              <span className="flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-400" />
                Đang hiển thị lịch sử <b>Đã thay</b> trong 90 ngày gần nhất ({loadedDaThayCount.toLocaleString('vi-VN')} / {counts.daThay.toLocaleString('vi-VN')} biên bản).
              </span>
              <button
                type="button"
                onClick={() => setLoadAllHistory(true)}
                className="text-blue-600 hover:text-blue-800 font-semibold hover:underline"
              >
                Tải toàn bộ lịch sử
              </button>
            </div>
          )}

          {loading && records.length === 0 ? (
            <BoxLoading label="Đang tải giám định..." />
          ) : records.length === 0 ? (
            <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-sm">
              {gdFilters.trangThai === 'cho_thay' ? 'Hiện không có biên bản giám định nào đang chờ thay.' : 'Chưa có biên bản giám định nào.'}
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-sm">
              Không có biên bản khớp bộ lọc.
            </div>
          ) : gdPaged.pageItems.map((r) => {
            const isBusy = busyId === r.id
            const allVts = r.soct_giam_dinh_vat_tu || []
            const pendingVts = allVts.filter((v) => (v.trang_thai || 'cho_thay') === 'cho_thay')
            const replacedVts = allVts.filter((v) => v.trang_thai === 'da_thay')
            const cancelledVts = allVts.filter((v) => v.trang_thai === 'khong_thay')
            const isPartialProgress = !r.da_thay && allVts.length > 0 && pendingVts.length < allVts.length
            const proposedCodes = new Set(pendingVts.map((v) => v.ma_hang))
            return (
              <div key={r.id} className={`bg-white rounded-lg border p-4 space-y-2.5 ${r.da_thay ? 'border-slate-200 opacity-85' : 'border-amber-200'}`}>
                <div className="flex justify-between items-start gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="t1 font-medium text-slate-800">{r.soct_khach_hang?.ten_khach_hang || 'Không rõ khách hàng'}</div>
                    <div className="t2 text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                      <span>Mã máy <span className="font-mono font-semibold text-slate-700">{r.ma_may}</span></span>
                      <span>· {r.soct_khach_hang?.model || '-'}</span>
                      <span>· GĐ {fmtDate(r.ngay_giam_dinh) || '-'}</span>
                      {r.ktv_giam_dinh && <span>· {r.ktv_giam_dinh}</span>}
                      {r.vi_tri && (
                        <span className="inline-flex items-center gap-0.5 text-slate-600">
                          · <MapPin className="w-3 h-3 text-slate-400" /> {r.vi_tri}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <span className={`whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${r.da_bao_gia ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                      {r.da_bao_gia ? 'Đã báo giá' : 'Chưa báo giá'}
                    </span>
                    <span className={`whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                      r.da_thay
                        ? (replacedVts.length === 0 && cancelledVts.length > 0
                            ? 'bg-slate-100 text-slate-600 border-slate-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200')
                        : isPartialProgress
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                    }`}>
                      {r.da_thay
                        ? (cancelledVts.length > 0
                            ? (replacedVts.length > 0
                                ? `Đã đóng (${replacedVts.length} thay · ${cancelledVts.length} không thay)`
                                : 'Đã đóng (Khách không thay)')
                            : `Đã thay${r.so_report ? ` · ${r.so_report}` : ''}${r.ngay_thay ? ` (${fmtDate(r.ngay_thay)})` : ''}`)
                        : isPartialProgress
                          ? `Thay một phần (${allVts.length - pendingVts.length}/${allVts.length})`
                          : 'Chờ thay'}
                    </span>
                  </div>
                </div>

                {(r.tinh_trang_may || r.so_dem) && (
                  <div className="text-xs text-slate-600">
                    {r.tinh_trang_may ? <>Tình trạng: {r.tinh_trang_may}</> : null}
                    {r.tinh_trang_may && r.so_dem ? ' · ' : ''}
                    {r.so_dem ? <>Số đếm: <span className="font-mono">{Number(r.so_dem).toLocaleString('vi-VN')}</span></> : null}
                  </div>
                )}

                {r.ghi_chu && (
                  <div className="text-xs text-slate-500 italic bg-slate-50 border border-slate-100 rounded px-2.5 py-1.5">
                    Ghi chú: {r.ghi_chu}
                  </div>
                )}

                {allVts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {allVts.map((v) => {
                      const st = v.trang_thai || 'cho_thay'
                      const ton = v.soct_kho_hang?.ton_kho
                      const sl = Number(v.so_luong) || 1
                      const hasTon = ton !== null && ton !== undefined
                      const tonTone = !hasTon
                        ? ''
                        : ton <= 0
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : ton < sl
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      const boxCls =
                        st === 'da_thay'
                          ? 'bg-emerald-50/50 border-emerald-200'
                          : st === 'khong_thay'
                            ? 'bg-slate-50 border-slate-200 opacity-75'
                            : 'bg-slate-50 border-slate-200'
                      return (
                        <span key={v.id} className={`inline-flex items-center flex-wrap gap-1.5 text-xs border rounded-lg px-2.5 py-1 ${boxCls}`}>
                          <span className={`font-mono font-medium ${st === 'khong_thay' ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                            {v.ma_hang}
                          </span>
                          {v.soct_kho_hang?.ten_hang && (
                            <span className={st === 'khong_thay' ? 'line-through text-slate-400' : 'text-slate-600'}>
                              {v.soct_kho_hang.ten_hang}
                            </span>
                          )}
                          <span className="text-slate-500 font-semibold">×{sl}</span>
                          {v.ghi_chu && <span className="text-slate-400 italic">({v.ghi_chu})</span>}
                          {st === 'cho_thay' && hasTon && (
                            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${tonTone}`}>
                              {ton <= 0 ? 'Hết hàng' : `Tồn ${ton}`}
                            </span>
                          )}
                          {st === 'da_thay' && (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">
                              ✓ {v.so_report ? `Phiếu ${v.so_report}` : 'Đã thay'}{v.ngay_thay ? ` (${fmtDate(v.ngay_thay)})` : ''}
                            </span>
                          )}
                          {st === 'khong_thay' && (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border bg-slate-100 text-slate-500 border-slate-200">
                              Khách không thay
                            </span>
                          )}
                          {st === 'cho_thay' && !r.da_thay && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleItemStatus(r, v, 'khong_thay')}
                              title="Đánh dấu khách không thay vật tư này"
                              className="text-[11px] text-slate-400 hover:text-rose-600 underline cursor-pointer disabled:opacity-40"
                            >
                              Không thay
                            </button>
                          )}
                          {st !== 'cho_thay' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleItemStatus(r, v, 'cho_thay')}
                              title="Mở lại vật tư này về trạng thái Chờ thay"
                              className="text-[11px] text-blue-600 hover:underline cursor-pointer disabled:opacity-40"
                            >
                              Mở lại
                            </button>
                          )}
                        </span>
                      )
                    })}
                  </div>
                )}

                {closing && closing.id === r.id ? (
                  <div className="border-t border-slate-100 pt-2.5 space-y-2.5">
                    {closing.pendingItems.length > 1 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-500">
                          Chọn vật tư đã thay trong phiếu này ({closing.selectedIds.length}/{closing.pendingItems.length}):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {closing.pendingItems.map((vt) => {
                            const on = closing.selectedIds.includes(vt.id)
                            return (
                              <label
                                key={vt.id}
                                className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg border cursor-pointer transition ${
                                  on ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-white text-slate-600'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={on}
                                  onChange={() =>
                                    setClosing((prev) => {
                                      if (!prev) return null
                                      const next = on
                                        ? prev.selectedIds.filter((x) => x !== vt.id)
                                        : [...prev.selectedIds, vt.id]
                                      return { ...prev, selectedIds: next }
                                    })
                                  }
                                  className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                                />
                                <span className="font-mono font-medium">{vt.ma_hang}</span>
                                <span>{vt.soct_kho_hang?.ten_hang || ''}</span>
                              </label>
                            )
                          })}
                        </div>
                        {closing.selectedIds.length > 0 && closing.selectedIds.length < closing.pendingItems.length && (
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={closing.cancelRest}
                              onChange={(e) => setClosing((prev) => (prev ? { ...prev, cancelRest: e.target.checked } : null))}
                              className="w-3.5 h-3.5 accent-amber-600 cursor-pointer"
                            />
                            <span>Đóng luôn phần còn lại (Khách không thay)</span>
                          </label>
                        )}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <Sparkles className="w-3.5 h-3.5 text-blue-500" />
                        Gợi ý phiếu gần đây của máy <span className="font-mono text-slate-700">{r.ma_may}</span> (bấm để điền nhanh):
                      </div>
                      {suggestLoading ? (
                        <div className="text-xs text-slate-400 italic">Đang tìm phiếu gần đây…</div>
                      ) : suggestReports.length === 0 ? (
                        <div className="text-xs text-slate-400 italic">Chưa có phiếu sửa chữa nào mang số phiếu cho máy này — bạn nhập tay bên dưới.</div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {suggestReports.map((s) => {
                            const activeVt = (s.soct_chi_tiet_vat_tu || []).filter((v) => !v.da_tra && v.ma_hang)
                            const matched = activeVt.some((v) => v.ma_hang && proposedCodes.has(v.ma_hang))
                            const vtSummary = activeVt
                              .slice(0, 2)
                              .map((v) => extractTenHang(v.soct_kho_hang) || v.ma_hang)
                              .join(', ')
                            const selected = closing.so_report.trim() === s.report.trim()
                            return (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setClosing({
                                  ...closing,
                                  so_report: s.report,
                                  ngay_thay: s.ngay || closing.ngay_thay,
                                })}
                                className={`text-left text-xs px-2.5 py-1.5 rounded-md border transition ${
                                  selected
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                    : matched
                                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
                                      : 'bg-slate-50 hover:bg-blue-50 text-slate-700 border-slate-200'
                                }`}
                                title={vtSummary || s.loai_cong_viec || ''}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono font-bold">{s.report}</span>
                                  <span className={selected ? 'text-emerald-100' : 'text-slate-400'}>· {fmtDate(s.ngay)}</span>
                                  {matched && (
                                    <span className={`text-[10px] font-semibold px-1 rounded ${selected ? 'bg-emerald-700 text-white' : 'bg-emerald-200/80 text-emerald-900'}`}>
                                      Khớp VT
                                    </span>
                                  )}
                                </div>
                                {(vtSummary || s.loai_cong_viec) && (
                                  <div className={`text-[11px] truncate max-w-[240px] ${selected ? 'text-emerald-50' : 'text-slate-500'}`}>
                                    {s.loai_cong_viec ? `${s.loai_cong_viec}` : ''}{vtSummary ? ` · ${vtSummary}${activeVt.length > 2 ? ` (+${activeVt.length - 2})` : ''}` : ''}
                                  </div>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-end gap-2 flex-wrap">
                      <div>
                        <label className="text-xs text-slate-500 block mb-1">Số phiếu *</label>
                        <Input
                          value={closing.so_report}
                          onChange={(e) => setClosing({ ...closing, so_report: e.target.value })}
                          className="h-9 bg-white w-36"
                          placeholder="VD: 956807"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-500 block mb-1">Ngày thay</label>
                        <DateField
                          value={closing.ngay_thay}
                          onChange={(v) => setClosing({ ...closing, ngay_thay: v })}
                          heightClass="h-9"
                          className="w-36"
                        />
                      </div>
                      <Button onClick={handleClose} disabled={closingSaving} className="h-9 bg-emerald-600 hover:bg-emerald-700 gap-1.5">
                        {closingSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        Xác nhận đã thay
                      </Button>
                      <Button variant="outline" onClick={() => { setClosing(null); setSuggestReports([]) }} disabled={closingSaving} className="h-9">
                        Hủy
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-end items-center gap-1.5 flex-wrap border-t border-slate-100 pt-2">
                    {(r.soct_giam_dinh_vat_tu || []).length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => openQuote(r)}
                        className="h-8 px-2.5 text-xs gap-1 border-blue-200 text-blue-700 hover:bg-blue-50"
                      >
                        <FileText className="w-3.5 h-3.5" /> Báo giá
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => toggleBaoGia(r)}
                      className={`h-8 px-2.5 text-xs gap-1 ${r.da_bao_gia ? 'text-slate-600 border-slate-200 hover:bg-slate-50' : 'border-blue-200 text-blue-700 hover:bg-blue-50'}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> {r.da_bao_gia ? 'Bỏ đã BG' : 'Đã BG'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => openEditForm(r)}
                      className="h-8 px-2.5 text-xs gap-1 border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Sửa
                    </Button>
                    {!r.da_thay ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => openCloseBar(r)}
                        className="h-8 px-2.5 text-xs gap-1 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                      >
                        <Wrench className="w-3.5 h-3.5" /> Đã thay
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => handleReopen(r)}
                        className="h-8 px-2.5 text-xs gap-1 border-amber-200 text-amber-700 hover:bg-amber-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Mở lại
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => handleDelete(r)}
                      className="h-8 px-2.5 text-xs gap-1 border-rose-200 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Xóa
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </ListFrame>
      </div>

      {quoteGd && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-lg font-semibold text-slate-800">Báo giá vật tư giám định</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Máy <b className="font-mono text-slate-700">{quoteGd.ma_may}</b>
                  {quoteGd.soct_khach_hang?.model ? ` · ${quoteGd.soct_khach_hang.model}` : ''}
                  {quoteGd.ngay_giam_dinh ? ` · giám định ${fmtDate(quoteGd.ngay_giam_dinh)}` : ''}
                  {' · giá gợi ý theo lần bán gần nhất, sửa được'}
                </p>
              </div>
              <button type="button" onClick={() => setQuoteGd(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            <div className="overflow-y-auto">
              <BaoGiaEditor
                rows={quoteRows}
                onRowsChange={setQuoteRows}
                khachHang={quoteKh}
                onKhachHangChange={setQuoteKh}
                diaChi={quoteDiaChi}
                onDiaChiChange={setQuoteDiaChi}
                showNotification={showNotification}
                defaultVat={defaultVat}
                emptyText="Biên bản này chưa có vật tư đề xuất thay."
                onExported={async () => {
                  try {
                    if (!quoteGd.da_bao_gia) {
                      const res = await fetch('/api/admin/giam-dinh', {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: quoteGd.id, da_bao_gia: true }),
                      })
                      if (!res.ok) {
                        showNotification('error', 'Đã xuất báo giá nhưng không tự cập nhật được trạng thái Đã báo giá')
                      }
                    }
                  } catch {
                    showNotification('error', 'Đã xuất báo giá nhưng lỗi kết nối khi cập nhật trạng thái')
                  } finally {
                    setQuoteGd(null)
                    void fetchRecords(true)
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
