'use client'
import { useState, useEffect, useMemo, useDeferredValue, useRef } from 'react'
import { Package, Boxes, AlertTriangle, Trash2, ChevronUp, ChevronDown, ToggleLeft, ToggleRight, PenSquare, Plus, X, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ConfirmDialog'
import { usePaged, ListFrame, StatCard, StatRow, SearchInput, ClearFilters, normVi, useDirtyState } from '@/ui'
import { normDirtyCodeList, normDirtyText } from '@/lib/dirty-state'

type StockFilter = 'all' | 'in_stock' | 'low' | 'out' | 'negative' | 'committed' | 'cho_ve'

export interface KhoItem {
  ma_hang: string
  ten_hang: string
  model?: string | null
  hang?: string | null
  ton_kho?: number | null
  nguong_dat?: number | null
  ngung_su_dung?: boolean | null
  ma_thay_the?: string | null
}

interface DanhMucOption {
  nhom: string
  gia_tri: string
  active: boolean
}

export function InventoryManagementTool({
  inventory,
  committed = {},
  choVe = {},
  lowStock = 0,
  onUpdateSuccess,
  showNotification,
  danhMuc,
}: {
  inventory: KhoItem[]
  committed?: Record<string, number>
  choVe?: Record<string, number>
  lowStock?: number
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
  danhMuc: DanhMucOption[]
}) {
  const { confirm, confirmNode } = useConfirm()
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'discontinued'>('all')
  const [hangFilter, setHangFilter] = useState<string>('')
  const [stockFilter, setStockFilter] = useState<StockFilter>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [sortField, setSortField] = useState<string>('ma_hang')
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const giuOf = (ma: string) => Number(committed[ma] ?? committed[String(ma || '').toUpperCase()] ?? 0) || 0
  const choVeOf = (ma: string) => Number(choVe[ma] ?? choVe[String(ma || '').toUpperCase()] ?? 0) || 0

  const handleSort = (field: string) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else { setSortField(field); setSortAsc(true) }
  }

  const hangList = useMemo(() => {
    const s = new Set<string>()
    for (const i of inventory) {
      const h = String(i.hang || '').trim()
      if (h) s.add(h)
    }
    return [...s].sort((a, b) => a.localeCompare(b, 'vi'))
  }, [inventory])

  // useDeferredValue: ô gõ mượt, việc lọc nặng chạy theo giá trị "trễ".
  const deferredSearch = useDeferredValue(searchTerm)
  const filteredInventory = useMemo(() => {
    const tokens = normVi(deferredSearch.trim()).split(/\s+/).filter(Boolean)
    return inventory.filter(item => {
      if (statusFilter === 'active' && item.ngung_su_dung) return false
      if (statusFilter === 'discontinued' && !item.ngung_su_dung) return false
      if (hangFilter && String(item.hang || '').trim() !== hangFilter) return false
      const ton = Number(item.ton_kho) || 0
      const giu = giuOf(item.ma_hang)
      const ve = choVeOf(item.ma_hang)
      if (stockFilter === 'in_stock' && ton <= 0) return false
      if (stockFilter === 'low' && !(lowStock > 0 && ton > 0 && ton <= lowStock)) return false
      if (stockFilter === 'out' && ton > 0) return false
      if (stockFilter === 'negative' && ton >= 0) return false
      if (stockFilter === 'committed' && giu <= 0) return false
      if (stockFilter === 'cho_ve' && ve <= 0) return false
      if (tokens.length) {
        const hay = normVi(`${item.ma_hang || ''} ${item.ten_hang || ''} ${item.model || ''} ${item.hang || ''} ${item.ma_thay_the || ''}`)
        if (!tokens.every(t => hay.includes(t))) return false
      }
      return true
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventory, committed, choVe, statusFilter, hangFilter, stockFilter, lowStock, deferredSearch])

  const sortedInventory = useMemo(() => {
    const list = [...filteredInventory]
    list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'ma_hang') cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'ten_hang') cmp = String(a.ten_hang || '').localeCompare(String(b.ten_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'model') {
        const mA = String(a.model || '').trim(), mB = String(b.model || '').trim()
        if (!mA && mB) return 1; if (mA && !mB) return -1
        cmp = mA.localeCompare(mB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'hang') {
        const hA = String(a.hang || '').trim(), hB = String(b.hang || '').trim()
        if (!hA && hB) return 1; if (hA && !hB) return -1
        cmp = hA.localeCompare(hB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortField === 'ton_kho') cmp = (Number(a.ton_kho) || 0) - (Number(b.ton_kho) || 0)
      else if (sortField === 'trang_thai') cmp = (a.ngung_su_dung ? 1 : 0) - (b.ngung_su_dung ? 1 : 0)
      if (cmp === 0) cmp = String(a.ma_hang || '').localeCompare(String(b.ma_hang || ''))
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filteredInventory, sortField, sortAsc])

  const paged = usePaged(sortedInventory, 'ton-kho')
  const [formData, setFormData] = useState({ ma_hang: '', ten_hang: '', model: '', hang: '', ton_kho: '0', ngung_su_dung: false, ma_thay_the: '' })

  const dmOptions = (nhom: string, fallback: string[]) => {
    const items = danhMuc.filter(d => d.nhom === nhom && d.active).map(d => d.gia_tri)
    return items.length > 0 ? items : fallback
  }
  const hangOptions = dmOptions('hang', ['Konica', 'Fuji', 'Epson', 'Khác'])
  const [isEditing, setIsEditing] = useState(false)
  const [loading, setLoading] = useState(false)
  const editDirty = useDirtyState(formData, {
    normalize: (f) => {
      const tonRaw = f.ton_kho.trim()
      const tonNum = tonRaw === '' ? null : Number(tonRaw)
      return {
        ten_hang: normDirtyText(f.ten_hang),
        model: normDirtyText(f.model),
        hang: normDirtyText(f.hang),
        ton_kho: tonNum !== null && Number.isFinite(tonNum) ? Math.trunc(tonNum) : tonRaw,
        ngung_su_dung: Boolean(f.ngung_su_dung),
        ma_thay_the: normDirtyCodeList(f.ma_thay_the, { lowerCase: true, sort: true }),
      }
    },
  })
  const [highlightMH, setHighlightMH] = useState('')
  const pendingScrollRef = useRef('')
  const [formOpen, setFormOpen] = useState(false)

  useEffect(() => {
    const target = pendingScrollRef.current
    if (!target) return
    const el = document.getElementById('inv-' + target)
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      pendingScrollRef.current = ''
    }
  }, [highlightMH, paged.page, sortedInventory])

  const dupItem = !isEditing && formData.ma_hang.trim()
    ? inventory.find(i => String(i.ma_hang || '').toUpperCase() === formData.ma_hang.trim().toUpperCase())
    : undefined

  const resetForm = () => {
    setFormData({ ma_hang: '', ten_hang: '', model: '', hang: '', ton_kho: '0', ngung_su_dung: false, ma_thay_the: '' })
    setIsEditing(false)
    editDirty.setBaseline(null)
  }
  const openAdd = () => { resetForm(); setFormOpen(true) }
  const closeForm = () => { resetForm(); setFormOpen(false) }

  const handleEdit = (item: KhoItem) => {
    const initial = {
      ma_hang: item.ma_hang,
      ten_hang: item.ten_hang,
      model: item.model || '',
      hang: item.hang || '',
      ton_kho: String(item.ton_kho ?? 0),
      ngung_su_dung: !!item.ngung_su_dung,
      ma_thay_the: item.ma_thay_the || '',
    }
    setFormData(initial)
    editDirty.setBaseline(initial)
    setIsEditing(true)
    setHighlightMH(item.ma_hang)
    setFormOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isEditing && !editDirty.isDirty) return
    const tonParsed = parseInt(formData.ton_kho.trim(), 10)
    if (!Number.isFinite(tonParsed)) {
      showNotification('error', 'Số lượng tồn phải là số nguyên hợp lệ.')
      return
    }
    setLoading(true)
    try {
      const payload = { ...formData, ton_kho: tonParsed }
      const res = await fetch('/api/admin/kho-hang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (res.ok) {
        const ma = formData.ma_hang.trim().toUpperCase()
        showNotification('success', isEditing ? 'Cập nhật vật tư thành công!' : 'Thêm vật tư mới thành công!')
        pendingScrollRef.current = ma
        setHighlightMH(ma)
        resetForm()
        setFormOpen(false)
        onUpdateSuccess()
      } else {
        const err = await res.json().catch(() => ({}))
        showNotification('error', err.error || 'Lưu không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setLoading(false)
    }
  }

  const onDeleteItem = async (ma_hang: string) => {
    if (!(await confirm(`Xóa vật tư "${ma_hang}" khỏi kho?\nHành động này không thể hoàn tác.`, { confirmLabel: 'Xóa', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/kho-hang?ma_hang=${encodeURIComponent(ma_hang)}`, { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', 'Đã xóa vật tư.')
        onUpdateSuccess()
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Xóa không thành công')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    }
  }

  // KPI: Sắp hết / Hết hàng chỉ tính trên mã ĐANG DÙNG (mã ngưng sử dụng tồn = 0 không làm nhiễu).
  const stats = useMemo(() => {
    let ton = 0
    let low = 0
    let out = 0
    let neg = 0
    let discontinued = 0
    for (const i of inventory) {
      const t = Number(i.ton_kho) || 0
      ton += t
      if (i.ngung_su_dung) {
        discontinued++
        continue
      }
      if (t < 0) neg++
      if (t <= 0) out++
      else if (lowStock > 0 && t <= lowStock) low++
    }
    return { total: inventory.length, active: inventory.length - discontinued, discontinued, ton, low, out, neg }
  }, [inventory, lowStock])

  const hasFilter = statusFilter !== 'all' || !!hangFilter || stockFilter !== 'all' || !!searchTerm
  const sortCls = (f: string, extra = '') =>
    `px-3 py-2.5 font-semibold cursor-pointer select-none transition-colors ${extra} ${sortField === f ? 'text-blue-600 bg-blue-50/60' : 'hover:bg-slate-100 hover:text-slate-700'}`
  const ind = (f: string) => sortField === f && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)

  return (
    <div className="space-y-4">
      <StatRow>
        <StatCard
          label="Mã hàng"
          value={stats.total.toLocaleString('vi-VN')}
          sub={stats.discontinued > 0 ? `${stats.active.toLocaleString('vi-VN')} đang dùng · ${stats.discontinued} ngưng` : 'đầu mục vật tư'}
          tone="blue"
          icon={Package}
        />
        <StatCard
          label="Tổng tồn"
          value={stats.ton.toLocaleString('vi-VN')}
          sub="đơn vị trong kho"
          tone="indigo"
          icon={Boxes}
        />
        <StatCard
          label="Sắp hết"
          value={stats.low.toLocaleString('vi-VN')}
          sub={lowStock > 0 ? `đang dùng · tồn ≤ ${lowStock.toLocaleString('vi-VN')}` : 'chưa đặt ngưỡng'}
          tone="amber"
          icon={AlertTriangle}
        />
        <StatCard
          label="Hết hàng"
          value={stats.out.toLocaleString('vi-VN')}
          sub={stats.neg > 0 ? `tồn ≤ 0 (${stats.neg} âm)` : 'đang dùng · tồn ≤ 0'}
          tone="rose"
          icon={Trash2}
        />
      </StatRow>

      <ListFrame
        paged={paged}
        unit="mã hàng"
        toolbar={
          <div className="flex items-center justify-between gap-2 flex-wrap w-full">
            <div className="flex items-center gap-2 flex-wrap">
              <SearchInput value={searchTerm} onChange={setSearchTerm} placeholder="Tìm mã, tên, model, mã tương đương…" className="w-56 sm:w-64" />
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'discontinued')}
                className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none"
              >
                <option value="all">Tất cả ({stats.total})</option>
                <option value="active">Đang dùng ({stats.active})</option>
                <option value="discontinued">Ngưng dùng ({stats.discontinued})</option>
              </select>
              <select
                value={hangFilter}
                onChange={e => setHangFilter(e.target.value)}
                className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none"
              >
                <option value="">Tất cả hãng</option>
                {hangList.map(h => <option key={h} value={h}>{h}</option>)}
              </select>
              <select
                value={stockFilter}
                onChange={e => setStockFilter(e.target.value as StockFilter)}
                className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 outline-none"
              >
                <option value="all">Mọi mức tồn</option>
                <option value="in_stock">Còn hàng (&gt; 0)</option>
                {lowStock > 0 && <option value="low">Sắp hết (1..{lowStock})</option>}
                <option value="out">Hết hàng (≤ 0)</option>
                <option value="negative">Tồn âm (&lt; 0)</option>
                <option value="committed">Đang giữ trên phiếu</option>
                <option value="cho_ve">Đang đặt chờ về</option>
              </select>
              <ClearFilters
                show={hasFilter}
                onClear={() => { setStatusFilter('all'); setHangFilter(''); setStockFilter('all'); setSearchTerm('') }}
              />
            </div>

            <div className="flex items-center gap-2">
              <Button onClick={openAdd} className="h-9 gap-1.5 text-xs"><Plus className="w-4 h-4" /> Thêm mới</Button>
            </div>
          </div>
        }
      >
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 uppercase border-b border-slate-200 select-none">
            <tr>
              <th onClick={() => handleSort('ma_hang')} className={sortCls('ma_hang', 'whitespace-nowrap')}>
                <div className="inline-flex items-center gap-1"><span>Mã hàng</span>{ind('ma_hang')}</div>
              </th>
              <th onClick={() => handleSort('ten_hang')} className={sortCls('ten_hang')}>
                <div className="inline-flex items-center gap-1"><span>Tên vật tư</span>{ind('ten_hang')}</div>
              </th>
              <th onClick={() => handleSort('model')} className={sortCls('model')}>
                <div className="inline-flex items-center gap-1"><span>Model</span>{ind('model')}</div>
              </th>
              <th onClick={() => handleSort('hang')} className={sortCls('hang', 'whitespace-nowrap')}>
                <div className="inline-flex items-center gap-1"><span>Hãng</span>{ind('hang')}</div>
              </th>
              <th onClick={() => handleSort('ton_kho')} className={sortCls('ton_kho', 'text-center whitespace-nowrap')}>
                <div className="inline-flex items-center justify-center gap-1"><span>Tồn kho</span>{ind('ton_kho')}</div>
              </th>
              <th onClick={() => handleSort('trang_thai')} className={sortCls('trang_thai', 'text-center whitespace-nowrap')}>
                <div className="inline-flex items-center justify-center gap-1"><span>Trạng thái</span>{ind('trang_thai')}</div>
              </th>
              <th className="px-3 py-2.5 font-semibold text-center whitespace-nowrap w-24">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sortedInventory.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">{inventory.length === 0 ? 'Kho hàng đang trống.' : 'Không tìm thấy vật tư khớp bộ lọc.'}</td></tr>
            ) : paged.pageItems.map((item) => {
              const ton = Number(item.ton_kho) || 0
              const giu = giuOf(item.ma_hang)
              const ve = choVeOf(item.ma_hang)
              const khaDung = ton - giu
              const isLow = ton <= lowStock || (giu > 0 && khaDung <= lowStock)
              const tonTitle = [
                `Tồn kho: ${ton.toLocaleString('vi-VN')}`,
                giu > 0 ? `Đang giữ (phiếu chưa hoàn thành): ${giu.toLocaleString('vi-VN')} → Khả dụng: ${khaDung.toLocaleString('vi-VN')}` : '',
                ve > 0 ? `Chờ về (đơn đã đặt NCC): ${ve.toLocaleString('vi-VN')}` : '',
              ].filter(Boolean).join('\n')
              return (
                <tr key={item.ma_hang} id={'inv-' + item.ma_hang} className={`transition-colors ${highlightMH === item.ma_hang ? 'bg-amber-100' : 'hover:bg-slate-50'} ${item.ngung_su_dung ? 'bg-amber-50/20' : ''}`}>
                  <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                    {item.ma_hang}
                    {item.ma_thay_the && (
                      <div className="t3 text-blue-600 mt-0.5" title={`Mã tương đương: ${item.ma_thay_the}`}>
                        ≡ {item.ma_thay_the}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-800">{item.ten_hang}</td>
                  <td className="px-3 py-2.5 text-slate-600">{item.model || <span className="text-slate-400 italic">Dùng chung</span>}</td>
                  <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{item.hang || <span className="text-slate-400 italic">—</span>}</td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap" title={tonTitle}>
                    <div>
                      <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${isLow ? 'bg-red-50 text-red-600 border-red-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                        {ton.toLocaleString('vi-VN')}
                      </span>
                    </div>
                    {(giu > 0 || ve > 0) && (
                      <div className="mt-1 flex items-center justify-center gap-1 flex-wrap">
                        {giu > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-medium">
                            giữ {giu.toLocaleString('vi-VN')}
                          </span>
                        )}
                        {ve > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-medium">
                            chờ {ve.toLocaleString('vi-VN')}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    {item.ngung_su_dung ? (
                      <span title={item.ma_thay_the ? `Không sử dụng · Mã tương đương: ${item.ma_thay_the}` : 'Không sử dụng'} className="inline-flex items-center justify-center cursor-help text-slate-400 hover:text-slate-600 transition">
                        <ToggleLeft className="w-6 h-6" />
                      </span>
                    ) : (
                      <span title="Đang dùng" className="inline-flex items-center justify-center cursor-help text-emerald-600 hover:text-emerald-700 transition">
                        <ToggleRight className="w-6 h-6" />
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    <div className="inline-flex items-center justify-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleEdit(item)}
                        title="Sửa vật tư"
                        aria-label="Sửa vật tư"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 transition"
                      >
                        <PenSquare className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.ma_hang)}
                        title="Xóa vật tư"
                        aria-label="Xóa vật tư"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </ListFrame>

      {/* Modal Thêm / Sửa vật tư — không click backdrop để đóng */}
      {formOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                <Package className="w-5 h-5 text-blue-600" /> {isEditing ? 'Sửa vật tư' : 'Thêm vật tư mới'}
              </h3>
              <button type="button" onClick={closeForm} aria-label="Đóng" className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="overflow-y-auto p-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Mã hàng *</label>
                  <Input
                    required
                    value={formData.ma_hang}
                    onChange={(e) => setFormData({ ...formData, ma_hang: e.target.value.toUpperCase() })}
                    disabled={isEditing}
                    placeholder="VD: DR017"
                    className={`bg-white h-9 font-mono text-xs ${dupItem ? 'border-amber-400 focus:ring-amber-400' : ''}`}
                  />
                  {dupItem && (
                    <div className="t3 text-amber-600 flex items-center gap-1 flex-wrap mt-1">
                      ⚠ Đã có mã này.
                      <button type="button" onClick={() => handleEdit(dupItem)} className="underline font-medium">Mở sửa</button>
                    </div>
                  )}
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600">Tên hàng / Vật tư *</label>
                  <Input
                    required
                    value={formData.ten_hang}
                    onChange={(e) => setFormData({ ...formData, ten_hang: e.target.value })}
                    placeholder="VD: Trống lấy ảnh DR017"
                    className="bg-white h-9 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Model</label>
                  <Input
                    value={formData.model}
                    onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                    placeholder="VD: PP 7136"
                    className="bg-white h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">Hãng</label>
                  <select
                    value={formData.hang}
                    onChange={(e) => setFormData({ ...formData, hang: e.target.value })}
                    className="w-full h-9 px-3 rounded-md border border-slate-200 text-xs bg-white outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="">-- Chọn hãng --</option>
                    {hangOptions.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-600">SL Tồn *</label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    required
                    value={formData.ton_kho}
                    onChange={(e) => setFormData({ ...formData, ton_kho: e.target.value.replace(/[^\d-]/g, '') })}
                    className="bg-white h-9 text-center font-mono text-xs px-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div className={`space-y-1 ${isEditing ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
                  <label className="block text-xs font-medium text-slate-600">
                    Mã tương đương <span className="font-normal text-slate-400">(nhiều mã cách nhau dấu phẩy)</span>
                  </label>
                  <Input
                    value={formData.ma_thay_the}
                    onChange={(e) => setFormData({ ...formData, ma_thay_the: e.target.value.toUpperCase() })}
                    placeholder="VD: AC79090, TN628"
                    className="bg-white h-9 font-mono text-xs"
                  />
                </div>
                {isEditing && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none h-9">
                    <input
                      type="checkbox"
                      checked={formData.ngung_su_dung}
                      onChange={(e) => setFormData({ ...formData, ngung_su_dung: e.target.checked })}
                      className="w-4 h-4 text-amber-600 rounded border-slate-300 focus:ring-amber-500"
                    />
                    <span className={formData.ngung_su_dung ? 'text-amber-700 font-semibold' : ''}>Ngưng sử dụng (Mã cũ)</span>
                  </label>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={closeForm} className="h-9 text-xs">Hủy</Button>
                <Button type="submit" disabled={loading || (isEditing && !editDirty.isDirty)} className="h-9 text-xs px-4 gap-1.5">
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loading ? 'Đang lưu…' : isEditing ? 'Cập nhật' : 'Thêm mới'}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}
