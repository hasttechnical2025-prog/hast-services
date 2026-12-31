'use client'
import { useState, useEffect, useMemo, useDeferredValue, type ReactNode } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { Users, Plus, ChevronUp, ChevronDown, PenSquare, MapPin, Printer, FileText, ExternalLink, Trash2, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import { ClusterCombobox } from '@/components/ClusterCombobox'
import { useConfirm } from '@/components/ConfirmDialog'
import { hdbtStatus, hdExpiryBucket } from '@/lib/hd-status'
import { LOAI_HD_BAO_TRI, fmtThang, moTaLichBaoTri, todayIsoVN } from '@/lib/bao-tri'
import { usePaged, ListFrame, SearchInput, fmtDate, normVi, useDirtyState } from '@/ui'
import { normDirtyText } from '@/lib/dirty-state'
import { validateVietnamMst } from '@/lib/invoice-math'

export interface CustomerClusterRef {
  ten_khach_hang?: string | null
  ma_so_thue?: string | null
  email_ke_toan?: string | null
}

export interface CustomerItem {
  id: string
  ma_may?: string | null
  serial?: string | null
  ten_khach_hang?: string | null
  dia_chi?: string | null
  vi_tri_dat_may?: string | null
  model?: string | null
  hang?: string | null
  km_mac_dinh?: number | string | null
  loai_hd?: string | null
  ngay_het_han_hdbt?: string | null
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_hoan_cum_tu_thang?: string | null
  ghi_chu_bao_tri?: string | null
  ma_khach_cum?: string | null
  ma_so_thue?: string | null
  email_ke_toan?: string | null
  soct_khach_cum?: CustomerClusterRef | null
}

interface EditingCustomer extends Omit<CustomerItem, 'id'> {
  id?: string
}

interface ClusterLite {
  ma_khach_hang: string
  ten_khach_hang: string
  dia_chi?: string | null
  ma_so_thue?: string | null
  email_ke_toan?: string | null
}

interface ActiveHdbtInfo {
  id: string
  so_hddv?: string | null
  ngay_bat_dau: string
  ngay_ket_thuc: string
  loai_hd: string
  lich?: string | null
}

interface HdbtApiRow {
  id: string
  trang_thai?: string | null
  so_hddv?: string | null
  ngay_bat_dau: string
  ngay_ket_thuc: string
  loai_hd: string
  soct_hdbt_may?: Array<{ id_khach_hang: string; thang_bao_tri?: string | null }> | null
}

const HD_FILTERS = ['all', 'has', 'expiring', 'expired']

const EMPTY_CUSTOMER: EditingCustomer = {
  ten_khach_hang: '',
  ma_may: '',
  serial: '',
  model: '',
  hang: '',
  dia_chi: '',
  vi_tri_dat_may: '',
  km_mac_dinh: '',
  loai_hd: '',
  ngay_het_han_hdbt: '',
  thang_bao_tri: '',
  bat_dau_tu_thang: '',
  tam_dung_tu_thang: '',
  ghi_chu_bao_tri: '',
  ma_khach_cum: '',
  ma_so_thue: '',
  email_ke_toan: '',
  soct_khach_cum: null,
}

function normalizeCustomerForDirty(c: EditingCustomer | null) {
  if (!c) return null
  const loai = normDirtyText(c.loai_hd)
  const isBaoTri = LOAI_HD_BAO_TRI.includes(loai)
  const kmRaw = normDirtyText(c.km_mac_dinh)
  const kmNum = kmRaw === '' ? null : Number(kmRaw)
  return {
    ten_khach_hang: normDirtyText(c.ten_khach_hang),
    ma_may: normDirtyText(c.ma_may),
    serial: normDirtyText(c.serial),
    dia_chi: normDirtyText(c.dia_chi),
    vi_tri_dat_may: normDirtyText(c.vi_tri_dat_may),
    model: normDirtyText(c.model),
    hang: normDirtyText(c.hang),
    loai_hd: loai,
    ma_khach_cum: normDirtyText(c.ma_khach_cum),
    ma_so_thue: normDirtyText(c.ma_so_thue),
    email_ke_toan: normDirtyText(c.email_ke_toan),
    km_mac_dinh: kmNum !== null && Number.isFinite(kmNum) ? kmNum : kmRaw,
    ngay_het_han_hdbt: isBaoTri ? '' : normDirtyText(c.ngay_het_han_hdbt),
  }
}

export function CustomerListTool({
  customers,
  loaiHdOptions,
  hangOptions,
  hdbtCanhBaoThang,
  onUpdateSuccess,
  showNotification,
  isAdmin = false,
  toolbarExtra,
}: {
  customers: CustomerItem[]
  loaiHdOptions: string[]
  hangOptions: string[]
  hdbtCanhBaoThang: number
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
  isAdmin?: boolean
  toolbarExtra?: ReactNode
}) {
  const router = useRouter()
  const { confirm, confirmNode } = useConfirm()

  // Chuông "HĐBT/thuê sắp hết hạn" điều hướng tới đây kèm ?hd=expiring -> mở sẵn bộ lọc; đổi ?hd= khi đang ở trang tự đồng bộ.
  const searchParams = useSearchParams()
  const hdParam = searchParams.get('hd')
  const urlHd = hdParam && HD_FILTERS.includes(hdParam) ? hdParam : 'all'
  const [hdOverride, setHdOverride] = useState<{ param: string | null; value: string } | null>(null)
  const hdFilter = hdOverride && hdOverride.param === hdParam ? hdOverride.value : urlHd
  const setHdFilter = (v: string) => setHdOverride({ param: hdParam, value: v })

  const [search, setSearch] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [editing, setEditing] = useState<EditingCustomer | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const editDirty = useDirtyState(editing, { normalize: normalizeCustomerForDirty })
  // Đổi mã điểm máy có cascade (chuẩn hóa mã tạm -> mã chuẩn), admin-only
  const [renameModal, setRenameModal] = useState<{ old: string; val: string; busy: boolean; result: { tong_dong: number; chi_tiet: { bang: string; so_dong: number }[] } | null } | null>(null)
  const [highlightCust, setHighlightCust] = useState('')
  const [clusters, setClusters] = useState<ClusterLite[]>([])
  const [hdbtCache, setHdbtCache] = useState<{ custId: string; info: ActiveHdbtInfo | null } | null>(null)

  useEffect(() => {
    let ok = true
    fetch('/api/admin/khach-cum?lite=1')
      .then(r => (r.ok ? r.json() : null))
      .then((j: { data?: ClusterLite[] } | null) => { if (ok && j?.data) setClusters(j.data) })
      .catch(() => {})
    return () => { ok = false }
  }, [])

  const editingId = editing?.id || ''
  const editingIsBaoTri = LOAI_HD_BAO_TRI.includes(String(editing?.loai_hd || '').trim())

  // Khi mở modal sửa 1 điểm máy HĐBT/MF -> tra nhanh HĐ đang áp dụng để hiển thị thẻ tóm tắt read-only + nút "Mở HĐ ->".
  useEffect(() => {
    if (!editingId || !editingIsBaoTri) return
    let ok = true
    fetch(`/api/admin/hdbt?id_khach_hang=${encodeURIComponent(editingId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((j: { data?: HdbtApiRow[] } | null) => {
        if (!ok) return
        const list = j?.data || []
        const hd = list.find(x => x.trang_thai === 'hieu_luc') || list[0]
        if (!hd) { setHdbtCache({ custId: editingId, info: null }); return }
        const item = (hd.soct_hdbt_may || []).find(m => m.id_khach_hang === editingId)
        setHdbtCache({
          custId: editingId,
          info: {
            id: hd.id,
            so_hddv: hd.so_hddv,
            ngay_bat_dau: hd.ngay_bat_dau,
            ngay_ket_thuc: hd.ngay_ket_thuc,
            loai_hd: hd.loai_hd,
            lich: item?.thang_bao_tri || null,
          },
        })
      })
      .catch(() => { if (ok) setHdbtCache({ custId: editingId, info: null }) })
    return () => { ok = false }
  }, [editingId, editingIsBaoTri])

  const activeHdbt = editingId && editingIsBaoTri && hdbtCache?.custId === editingId ? hdbtCache.info : null

  const dupCust = editing && (editing.ma_may || '').trim()
    ? customers.find(c => c.ma_may && c.id !== editing.id && c.ma_may.toLowerCase() === (editing.ma_may || '').trim().toLowerCase())
    : undefined
  const dupSerial = editing && (editing.serial || '').trim()
    ? customers.find(c => c.serial && c.id !== editing.id && c.serial.trim().toLowerCase() === (editing.serial || '').trim().toLowerCase())
    : undefined

  const filterLabel = hdFilter === 'all' ? 'Tất cả'
    : hdFilter === 'has' ? 'Có hợp đồng'
    : hdFilter === 'expiring' ? `Sắp hết hạn (${hdbtCanhBaoThang} tháng)`
    : hdFilter === 'expired' ? 'Đã hết hạn'
    : hdFilter.startsWith('hd:') ? hdFilter.slice(3)
    : 'Tất cả'
  const selectFilter = (v: string) => { setHdFilter(v); setFilterOpen(false) }

  // useDeferredValue: ô gõ (local trong SearchInput) luôn mượt; việc LỌC nặng chạy theo giá trị "trễ".
  const deferredSearch = useDeferredValue(search)
  const filtered = useMemo(() => {
    const tokens = normVi(deferredSearch.trim()).split(/\s+/).filter(Boolean)
    const todayIso = todayIsoVN()
    return customers.filter(c => {
      if (tokens.length) {
        const hay = normVi(`${c.ten_khach_hang || ''} ${c.ma_may || ''} ${c.serial || ''} ${c.dia_chi || ''} ${c.vi_tri_dat_may || ''} ${c.model || ''} ${c.loai_hd || ''} ${c.soct_khach_cum?.ten_khach_hang || ''}`)
        if (!tokens.every(tk => hay.includes(tk))) return false
      }
      if (hdFilter === 'all') return true
      if (hdFilter === 'has') return Boolean(String(c.loai_hd || '').trim())
      if (hdFilter.startsWith('hd:')) return c.loai_hd === hdFilter.slice(3)
      if (hdFilter === 'expiring') return hdExpiryBucket(c.loai_hd, c.ngay_het_han_hdbt, hdbtCanhBaoThang, todayIso) === 'expiring'
      if (hdFilter === 'expired') return hdExpiryBucket(c.loai_hd, c.ngay_het_han_hdbt, hdbtCanhBaoThang, todayIso) === 'expired'
      return true
    })
  }, [customers, deferredSearch, hdFilter, hdbtCanhBaoThang])

  // Lưu điểm máy (tạo/sửa), TRẢ VỀ id khi thành công (null nếu lỗi/thiếu dữ liệu).
  // Không tự đóng form / không toast success -> để nơi gọi quyết (Lưu thường, hay Lưu-rồi-nhảy sang Bảo trì).
  const persistCustomer = async (): Promise<string | null> => {
    if (!editing) return null
    const isNew = !editing.id
    if (isNew && (!(editing.ten_khach_hang || '').trim() || !(editing.dia_chi || '').trim())) {
      showNotification('error', 'Cần nhập Tên khách hàng và Địa chỉ.'); return null
    }
    const isBaoTri = LOAI_HD_BAO_TRI.includes(String(editing.loai_hd || '').trim())
    // HĐBT/MF bắt buộc gắn Khách cụm (chuẩn hóa hóa đơn + là điều kiện thêm vào HĐ ở Bảo trì — guard cụm).
    if (isBaoTri && !(editing.ma_khach_cum || '').trim()) {
      showNotification('error', 'Loại HĐ là HĐBT/MF thì bắt buộc chọn Khách cụm (dù chỉ 1 máy/cụm).'); return null
    }
    setSaving(true)
    try {
      const payload: Record<string, unknown> = {
        ten_khach_hang: editing.ten_khach_hang,
        ma_may: editing.ma_may,
        serial: editing.serial,
        dia_chi: editing.dia_chi,
        vi_tri_dat_may: editing.vi_tri_dat_may || null,
        model: editing.model,
        hang: editing.hang,
        loai_hd: editing.loai_hd,
        ma_khach_cum: editing.ma_khach_cum || null,
        ma_so_thue: editing.ma_so_thue || null,
        email_ke_toan: editing.email_ke_toan || null,
      }
      // Máy thuê / CPC vẫn lưu ngày hết hạn ở Điểm máy; máy HĐBT/MF quản lý kỳ tập trung ở Hợp đồng Bảo trì.
      if (!isBaoTri) {
        payload.ngay_het_han_hdbt = editing.ngay_het_han_hdbt || null
      }
      const res = await fetch('/api/admin/khach-hang', {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew ? payload : { id: editing.id, ...payload, km_mac_dinh: editing.km_mac_dinh }),
      })
      if (res.ok) {
        const j = await res.json().catch(() => null) as { data?: { id?: string } } | null
        return j?.data?.id || editing.id || null
      }
      const err = await res.json().catch(() => ({ error: 'Lỗi lưu dữ liệu' })) as { error?: string }
      showNotification('error', err.error || 'Lỗi lưu dữ liệu')
      return null
    } catch { showNotification('error', 'Lỗi kết nối!'); return null }
    finally { setSaving(false) }
  }

  const handleSave = async () => {
    if (!editing) return
    const isNew = !editing.id
    if (!isNew && !editDirty.isDirty) return
    const id = await persistCustomer()
    if (!id) return
    showNotification('success', isNew ? 'Đã tạo khách hàng mới.' : 'Đã cập nhật khách hàng.')
    setEditing(null)
    editDirty.setBaseline(null)
    onUpdateSuccess()
  }

  // Đổi mã điểm máy có CASCADE qua RPC doi_ma_may (đồng bộ ma_may trên mọi bảng soct_*). Admin-only.
  const handleRename = async () => {
    if (!renameModal) return
    const maMoi = renameModal.val.trim()
    if (!maMoi || maMoi === renameModal.old) { showNotification('error', 'Nhập mã mới khác mã cũ.'); return }
    setRenameModal({ ...renameModal, busy: true })
    try {
      const res = await fetch('/api/admin/khach-hang/doi-ma', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old: renameModal.old, new: maMoi }),
      })
      const j = await res.json().catch(() => ({})) as { data?: { tong_dong?: number; chi_tiet?: { bang: string; so_dong: number }[] }; error?: string }
      if (res.ok) {
        setRenameModal({ old: renameModal.old, val: maMoi, busy: false, result: { tong_dong: j.data?.tong_dong ?? 0, chi_tiet: j.data?.chi_tiet ?? [] } })
        setEditing(prev => prev ? { ...prev, ma_may: maMoi } : prev)
        if (editDirty.baseline) editDirty.setBaseline({ ...editDirty.baseline, ma_may: maMoi })
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Không đổi được mã điểm máy')
        setRenameModal({ ...renameModal, busy: false })
      }
    } catch { showNotification('error', 'Lỗi kết nối!'); setRenameModal(r => r ? { ...r, busy: false } : null) }
  }

  const handleDelete = async () => {
    if (!isAdmin || !editing?.id) return
    const label = [editing.ma_may, editing.ten_khach_hang].filter(Boolean).join(' — ') || 'điểm máy này'
    const ok = await confirm(
      `Xóa điểm máy "${label}"? Thao tác chỉ thực hiện được khi máy chưa có lịch sử công việc, hợp đồng bảo trì hoặc bảng kê thuê/CPC.`,
      { confirmLabel: 'Xóa điểm máy', danger: true }
    )
    if (!ok) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/admin/khach-hang?id=${encodeURIComponent(editing.id)}`, { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', 'Đã xóa điểm máy.')
        setEditing(null)
        onUpdateSuccess()
      } else {
        const err = await res.json().catch(() => ({ error: 'Không thể xóa điểm máy.' })) as { error?: string }
        showNotification('error', err.error || 'Không thể xóa điểm máy.')
      }
    } catch { showNotification('error', 'Lỗi kết nối!') }
    finally { setDeleting(false) }
  }

  const [sortField, setSortField] = useState<string>('ten')
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const handleSort = (field: string) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else { setSortField(field); setSortAsc(field === 'het_han' ? false : true) }
  }

  const sortedList = useMemo(() => {
    const list = [...filtered]
    list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'ma_may') cmp = String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'serial') cmp = String(a.serial || '').localeCompare(String(b.serial || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'ten') cmp = String(a.ten_khach_hang || '').localeCompare(String(b.ten_khach_hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'model') cmp = String(a.model || '').localeCompare(String(b.model || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'hang') cmp = String(a.hang || '').localeCompare(String(b.hang || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'km') cmp = (Number(a.km_mac_dinh) || 0) - (Number(b.km_mac_dinh) || 0)
      else if (sortField === 'loai_hd') cmp = String(a.loai_hd || '').localeCompare(String(b.loai_hd || ''), 'vi', { numeric: true, sensitivity: 'base' })
      else if (sortField === 'het_han') cmp = String(a.ngay_het_han_hdbt || '').localeCompare(String(b.ngay_het_han_hdbt || ''))
      else if (sortField === 'lich_bt') cmp = moTaLichBaoTri(a.thang_bao_tri).localeCompare(moTaLichBaoTri(b.thang_bao_tri), 'vi', { numeric: true, sensitivity: 'base' })
      if (cmp === 0) cmp = String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi', { numeric: true, sensitivity: 'base' })
      if (cmp === 0) cmp = String(a.id || '').localeCompare(String(b.id || ''))
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filtered, sortField, sortAsc])

  const paged = usePaged(sortedList)
  const [pendingScroll, setPendingScroll] = useState('')

  const viewRow = (id: string) => {
    setEditing(null)
    setSearch('')
    setHdFilter('all')
    setHighlightCust(id)
    setPendingScroll(id)
  }

  useEffect(() => {
    if (!pendingScroll) return
    const timer = setTimeout(() => {
      const el = document.getElementById('kh-' + pendingScroll)
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' })
        setPendingScroll('')
        return
      }
      const idx = sortedList.findIndex(c => c.id === pendingScroll)
      if (idx >= 0) {
        const target = Math.floor(idx / paged.perPage) + 1
        if (paged.page !== target) paged.setPage(target)
      } else {
        setPendingScroll('')
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [pendingScroll, paged, sortedList])

  const todayIso = todayIsoVN()

  return (
    <div className="space-y-3">
      {confirmNode}

      {/* Modal Đổi mã điểm máy (cascade) — admin-only */}
      {renameModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-base font-semibold text-slate-800">Đổi mã điểm máy (chuẩn hóa)</h3>
              <button onClick={() => setRenameModal(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            {!renameModal.result ? (
              <div className="p-4 space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Mã hiện tại</label>
                  <Input value={renameModal.old} readOnly className="bg-slate-50 font-mono text-slate-600 h-9" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Mã mới (chuẩn) <span className="text-red-500">*</span></label>
                  <Input value={renameModal.val} onChange={e => setRenameModal(r => r ? { ...r, val: e.target.value } : r)} placeholder="VD: mã máy chuẩn hóa" className="bg-white font-mono h-9" />
                </div>
                <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2 leading-relaxed">
                  Giữ nguyên điểm máy, chỉ đổi mã và <b>đồng bộ toàn bộ</b> (phiếu công tác, sổ bảo trì, CSKH, giám định, HĐBT…). Mã mới phải <b>chưa dùng</b> ở điểm máy khác. Nhớ <b>in lại QR / sổ theo dõi</b> vì QR mã hóa theo mã máy.
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setRenameModal(null)} className="h-9 px-3 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50">Hủy</button>
                  <button type="button" disabled={renameModal.busy || !renameModal.val.trim() || renameModal.val.trim() === renameModal.old} onClick={handleRename}
                    className="h-9 px-4 rounded-md bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">
                    {renameModal.busy ? 'Đang đổi…' : 'Đổi mã (cascade)'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 space-y-3">
                <div className="text-sm text-slate-700">
                  Đã đổi <span className="font-mono font-semibold">{renameModal.old}</span> → <span className="font-mono font-semibold text-blue-700">{renameModal.val}</span>,
                  đồng bộ <b>{renameModal.result.tong_dong}</b> dòng.
                </div>
                {renameModal.result.chi_tiet.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 divide-y divide-slate-100 text-xs">
                    {renameModal.result.chi_tiet.map(ct => (
                      <div key={ct.bang} className="flex justify-between px-3 py-1.5">
                        <span className="font-mono text-slate-500">{ct.bang}</span>
                        <span className="font-semibold text-slate-700">{ct.so_dong}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="text-[11px] text-slate-400">Nhớ in lại QR / sổ theo dõi máy nếu máy có sổ in giấy.</div>
                <div className="flex justify-end pt-1">
                  <button type="button" onClick={() => setRenameModal(null)} className="h-9 px-4 rounded-md bg-slate-800 text-white text-xs font-semibold hover:bg-slate-900">Đóng</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ListFrame paged={paged} unit="khách hàng" toolbar={
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex gap-2 w-full sm:w-auto">
            <SearchInput value={search} onChange={setSearch} placeholder="Tìm mã máy, serial, tên KH, địa chỉ, model, HĐ..." className="w-full sm:w-72" />
            <div className="relative shrink-0">
              <button type="button" onClick={() => setFilterOpen(o => !o)} className="h-9 px-3 rounded-md border border-slate-200 text-xs bg-white flex items-center gap-2 min-w-[13rem] justify-between hover:border-slate-300">
                <span className="truncate">{filterLabel}</span>
                <svg className="w-4 h-4 text-slate-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
              </button>
              {filterOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setFilterOpen(false)} />
                  <div className="absolute z-40 mt-1 w-56 bg-white border border-slate-200 rounded-md shadow-lg py-1 text-sm">
                    <button type="button" onClick={() => selectFilter('all')} className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${hdFilter === 'all' ? 'text-blue-700 font-medium' : 'text-slate-700'}`}>Tất cả</button>
                    <button type="button" onClick={() => selectFilter('has')} className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${hdFilter === 'has' ? 'text-blue-700 font-medium' : 'text-slate-700'}`}>Có hợp đồng</button>
                    <button type="button" onClick={() => selectFilter('expiring')} className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${hdFilter === 'expiring' ? 'text-blue-700 font-medium' : 'text-slate-700'}`}>Sắp hết hạn ({hdbtCanhBaoThang} tháng)</button>
                    <button type="button" onClick={() => selectFilter('expired')} className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${hdFilter === 'expired' ? 'text-blue-700 font-medium' : 'text-slate-700'}`}>Đã hết hạn</button>
                    {loaiHdOptions.length > 0 && (
                      <div className="relative group border-t border-slate-100 mt-1 pt-1">
                        <div className="flex items-center justify-between px-3 py-1.5 text-slate-700 hover:bg-slate-50 cursor-default">
                          <span>Theo loại hợp đồng</span>
                          <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" /></svg>
                        </div>
                        <div className="hidden group-hover:block absolute left-full top-0 -mt-1 w-44 bg-white border border-slate-200 rounded-md shadow-lg py-1">
                          {loaiHdOptions.map(v => (
                            <button type="button" key={v} onClick={() => selectFilter(`hd:${v}`)} className={`w-full text-left px-3 py-1.5 hover:bg-slate-50 ${hdFilter === `hd:${v}` ? 'text-blue-700 font-medium' : 'text-slate-700'}`}>{v}</button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                setEditing({ ...EMPTY_CUSTOMER })
                editDirty.setBaseline(null)
              }}
              className="gap-1 bg-blue-600 hover:bg-blue-700 h-9 px-3 text-xs font-semibold whitespace-nowrap"
            >
              <Plus className="w-4 h-4" /> Thêm mới
            </Button>
            {toolbarExtra && <div className="h-6 w-px bg-slate-200" />}
            {toolbarExtra}
          </div>
        </div>
      }>
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide border-b border-slate-200 shadow-sm">
            <tr>
              {<th onClick={() => handleSort('ma_may')} className={`px-4 py-3 font-semibold cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'ma_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center gap-1">Mã máy{sortField === 'ma_may' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('serial')} className={`px-4 py-3 font-semibold cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'serial' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center gap-1">Serial{sortField === 'serial' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('ten')} className={`px-4 py-3 font-semibold cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'ten' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center gap-1">Khách hàng{sortField === 'ten' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('model')} className={`px-4 py-3 font-semibold cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'model' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center gap-1">Model{sortField === 'model' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('hang')} className={`px-4 py-3 font-semibold cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'hang' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center gap-1">Hãng{sortField === 'hang' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('km')} className={`px-4 py-3 font-semibold text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'km' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center justify-center gap-1">KM{sortField === 'km' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('loai_hd')} className={`px-4 py-3 font-semibold text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'loai_hd' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center justify-center gap-1">Loại HĐ{sortField === 'loai_hd' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('het_han')} className={`px-4 py-3 font-semibold text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'het_han' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center justify-center gap-1">Hết hạn hợp đồng{sortField === 'het_han' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th onClick={() => handleSort('lich_bt')} className={`px-4 py-3 font-semibold text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortField === 'lich_bt' ? 'text-blue-600 bg-blue-50/60' : ''}`}><div className="flex items-center justify-center gap-1">Lịch bảo trì{sortField === 'lich_bt' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</div></th>}
              {<th className="px-4 py-3 font-semibold text-center w-20">Thao tác</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {customers.length === 0 ? (
              <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-400">Chưa có khách hàng nào. Nhập dữ liệu ở mục bên dưới.</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-400">Không tìm thấy khách hàng khớp từ khóa.</td></tr>
            ) : paged.pageItems.map((c) => {
              const hd = hdbtStatus(c.ngay_het_han_hdbt, todayIso)
              return (
                <tr key={c.id} id={'kh-' + c.id} className={`transition-colors ${highlightCust === c.id ? 'bg-amber-100' : 'hover:bg-slate-50'}`}>
                  {<td className="px-4 py-3 font-mono font-medium text-slate-700">{c.ma_may || <span className="text-slate-400 italic">—</span>}</td>}
                  {<td className="px-4 py-3 font-mono text-slate-500">{c.serial || <span className="text-slate-400 italic">—</span>}</td>}
                  {(() => {
                    // Hiển thị NƠI ĐẶT MÁY (KTV đến); trống thì rơi về Địa chỉ (hóa đơn).
                    const noiDat = (c.vi_tri_dat_may || '').trim() || c.dia_chi || ''
                    return <td className="px-4 py-3 font-medium text-slate-800">{c.ten_khach_hang}<div className="text-xs text-slate-400 font-normal truncate max-w-xs" title={noiDat}>{noiDat}</div></td>
                  })()}
                  {<td className="px-4 py-3">{c.model || <span className="text-slate-400 italic">—</span>}</td>}
                  {<td className="px-4 py-3">{c.hang || <span className="text-slate-400 italic">—</span>}</td>}
                  {<td className="px-4 py-3 text-center whitespace-nowrap">{c.km_mac_dinh != null ? `${Number(c.km_mac_dinh).toLocaleString('vi-VN')}` : '—'}</td>}
                  {<td className="px-4 py-3 text-center">{c.loai_hd || <span className="text-slate-300">—</span>}</td>}
                  {<td className="px-4 py-3 text-center whitespace-nowrap">
                    {hd ? <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${hd.cls}`} title={hd.note}>{hd.label}</span> : <span className="text-slate-300">—</span>}
                  </td>}
                  {<td className="px-4 py-3 text-center whitespace-nowrap">
                    {!LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim())
                      ? <span className="text-slate-300">—</span>
                      : c.tam_hoan_cum_tu_thang
                        ? <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border bg-amber-50 text-amber-700 border-amber-200" title="Đang tạm hoãn theo hợp đồng cụm">Hoãn HĐ từ {fmtThang(c.tam_hoan_cum_tu_thang)}</span>
                        : c.tam_dung_tu_thang
                          ? <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border bg-slate-100 text-slate-600 border-slate-200" title={c.ghi_chu_bao_tri || ''}>Tạm dừng từ {fmtThang(c.tam_dung_tu_thang)}</span>
                          : <span className="text-xs text-slate-600">
                              {moTaLichBaoTri(c.thang_bao_tri)}
                              {c.bat_dau_tu_thang && <span className="text-slate-400"> · từ {fmtThang(c.bat_dau_tu_thang)}</span>}
                            </span>}
                  </td>}
                  {<td className="px-4 py-3 text-center">
                    <button
                      onClick={() => {
                        const initial: EditingCustomer = { ...c, ngay_het_han_hdbt: c.ngay_het_han_hdbt || '' }
                        setEditing(initial)
                        editDirty.setBaseline(initial)
                      }}
                      className="text-blue-500 hover:text-blue-700 p-1.5 bg-blue-50 hover:bg-blue-100 rounded-md transition"
                    >
                      <PenSquare className="w-4 h-4" />
                    </button>
                  </td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </ListFrame>

      {/* Modal sửa khách hàng */}
      {editing && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center shrink-0">
              <h3 className="text-lg font-semibold text-slate-800">{editing.id ? 'Sửa khách hàng' : 'Thêm khách hàng mới'}</h3>
              <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-5">
              {/* 1. THÔNG TIN KHÁCH HÀNG & CỤM */}
              <section className="space-y-3">
                <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide border-b border-slate-100 pb-1.5 flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-slate-400" /> Khách hàng &amp; Khách cụm</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">
                      Thuộc Khách cụm
                      {LOAI_HD_BAO_TRI.includes(String(editing.loai_hd || '').trim()) && <span className="text-red-500 ml-0.5">*</span>}
                    </label>
                    <ClusterCombobox
                      clusters={clusters}
                      value={editing.ma_khach_cum || ''}
                      invalid={LOAI_HD_BAO_TRI.includes(String(editing.loai_hd || '').trim()) && !(editing.ma_khach_cum || '').trim()}
                      onChange={(ma) => {
                        const found = clusters.find(c => c.ma_khach_hang === ma)
                        const diaChiTrong = !String(editing.dia_chi || '').trim()
                        setEditing({
                          ...editing,
                          ma_khach_cum: ma || null,
                          soct_khach_cum: found ? { ten_khach_hang: found.ten_khach_hang, ma_so_thue: found.ma_so_thue, email_ke_toan: found.email_ke_toan } : null,
                          // Địa chỉ (hóa đơn) theo cụm: chỉ tự điền khi đang TRỐNG (không đè cái đã gõ)
                          ...(found && diaChiTrong && found.dia_chi ? { dia_chi: found.dia_chi } : {}),
                        })
                      }}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Tên điểm máy</label>
                    <Input value={editing.ten_khach_hang || ''} onChange={(e) => setEditing({ ...editing, ten_khach_hang: e.target.value })} className="bg-white h-9" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Địa chỉ <span className="font-normal text-slate-400">(hóa đơn)</span></label>
                    <Input value={editing.dia_chi || ''} onChange={(e) => setEditing({ ...editing, dia_chi: e.target.value })} className="bg-white h-9" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600 flex items-center gap-1"><MapPin className="w-3 h-3 text-blue-500" /> Nơi đặt máy <span className="font-normal text-slate-400">(KTV đến)</span></label>
                    <Input value={editing.vi_tri_dat_may || ''} onChange={(e) => setEditing({ ...editing, vi_tri_dat_may: e.target.value })} placeholder="Để trống nếu trùng địa chỉ" className="bg-white h-9" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(editing.ma_khach_cum && editing.soct_khach_cum) ? (
                    <>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-600">Mã số thuế <span className="font-normal text-slate-400">(theo cụm)</span></label>
                        <Input value={editing.soct_khach_cum.ma_so_thue || ''} readOnly className="bg-slate-50 font-mono text-slate-600 h-9" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-600">Email nhận HĐ <span className="font-normal text-slate-400">(theo cụm)</span></label>
                        <Input value={editing.soct_khach_cum.email_ke_toan || ''} readOnly className="bg-slate-50 text-slate-600 h-9" />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-600">Mã số thuế <span className="font-normal text-slate-400">(hóa đơn)</span></label>
                        {(() => {
                          const mc = validateVietnamMst(editing.ma_so_thue)
                          return (
                            <>
                              <Input
                                value={editing.ma_so_thue || ''}
                                onChange={(e) => setEditing({ ...editing, ma_so_thue: e.target.value })}
                                placeholder="10 số / 10-3 số"
                                className={`bg-white font-mono h-9 ${!mc.ok ? 'border-rose-400 focus:ring-rose-300' : mc.warning ? 'border-amber-400 focus:ring-amber-300' : ''}`}
                              />
                              {!mc.ok && mc.error && <p className="text-[11px] text-rose-600 leading-snug">{mc.error}</p>}
                              {mc.ok && mc.warning && <p className="text-[11px] text-amber-700 leading-snug">{mc.warning}</p>}
                            </>
                          )
                        })()}
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-600">Email nhận HĐ</label>
                        <Input value={editing.email_ke_toan || ''} onChange={(e) => setEditing({ ...editing, email_ke_toan: e.target.value })} placeholder="Email kế toán (tùy chọn)" className="bg-white h-9" />
                      </div>
                    </>
                  )}
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Khoảng cách (km)</label>
                    {editing.id
                      ? <Input type="number" step="0.1" value={editing.km_mac_dinh ?? ''} onChange={(e) => setEditing({ ...editing, km_mac_dinh: e.target.value })} className="bg-white h-9" />
                      : <Input value="Tự tính từ địa chỉ" disabled className="bg-slate-50 text-slate-400 h-9" />}
                  </div>
                </div>
              </section>

              {/* 2. THÔNG TIN MÁY */}
              <section className="space-y-3">
                <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide border-b border-slate-100 pb-1.5 flex items-center gap-1.5"><Printer className="w-3.5 h-3.5 text-slate-400" /> Thông tin máy</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Mã máy</label>
                    {editing.id ? (
                      // Máy ĐÃ có lịch sử: khóa sửa trực tiếp (chỉ đổi ma_may ở 1 bảng sẽ làm mồ côi lịch sử).
                      // Đổi mã phải qua nút "Đổi mã…" -> cascade đồng bộ toàn bộ bảng.
                      <>
                        <div className="flex items-center gap-2">
                          <Input value={editing.ma_may || ''} readOnly className="bg-slate-50 font-mono text-slate-600 h-9 flex-1" />
                          {isAdmin && (
                            <button type="button" onClick={() => setRenameModal({ old: editing.ma_may || '', val: editing.ma_may || '', busy: false, result: null })}
                              className="shrink-0 h-9 px-3 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50">Đổi mã…</button>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400">{isAdmin ? 'Mã đã có lịch sử — dùng “Đổi mã…” để chuẩn hóa (đồng bộ phiếu, bảo trì, CSKH, HĐBT…).' : 'Mã đã có lịch sử — chỉ admin đổi được (để đồng bộ toàn bộ).'}</p>
                      </>
                    ) : (
                      <>
                        <Input value={editing.ma_may || ''} onChange={(e) => setEditing({ ...editing, ma_may: e.target.value })} className={`bg-white h-9 ${dupCust ? 'border-amber-400 focus:ring-amber-400' : ''}`} />
                        {dupCust && (
                          <div className="text-xs text-amber-600 flex items-center gap-1 flex-wrap">
                            ⚠ Trùng mã của: {dupCust.ten_khach_hang}.
                            <button type="button" onClick={() => viewRow(dupCust.id)} className="underline font-medium">Xem dòng</button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Serial máy</label>
                    <Input value={editing.serial || ''} onChange={(e) => setEditing({ ...editing, serial: e.target.value })} className={`bg-white h-9 ${dupSerial ? 'border-amber-400 focus:ring-amber-400' : ''}`} placeholder="Tùy chọn (nên có với máy thuê)" />
                    {dupSerial && (
                      <div className="text-xs text-amber-600 flex items-center gap-1 flex-wrap">
                        ⚠ Trùng serial của: {dupSerial.ten_khach_hang}.
                        <button type="button" onClick={() => viewRow(dupSerial.id)} className="underline font-medium">Xem dòng</button>
                      </div>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Model</label>
                    <Input value={editing.model || ''} onChange={(e) => setEditing({ ...editing, model: e.target.value })} className="bg-white h-9" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Hãng máy</label>
                    <select className="w-full h-9 px-3 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white" value={editing.hang || ''} onChange={(e) => setEditing({ ...editing, hang: e.target.value })}>
                      <option value="">— Không —</option>
                      {hangOptions.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </div>
                </div>
              </section>

              {/* 3. LOẠI HỢP ĐỒNG / DỊCH VỤ (gọn sạch; HĐBT/MF quản lý kỳ tập trung ở Theo dõi máy › Bảo trì) */}
              {(() => {
                const baoTriOn = LOAI_HD_BAO_TRI.includes(String(editing.loai_hd || '').trim())
                return (
                  <section className="rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 space-y-3">
                    <div className="text-xs font-semibold text-blue-700 uppercase tracking-wide border-b border-blue-200 pb-1.5 flex items-center gap-1.5"><FileText className="w-3.5 h-3.5" /> Loại hợp đồng / dịch vụ</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-slate-600">Loại hợp đồng</label>
                        <select className="w-full h-9 px-3 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white" value={editing.loai_hd || ''} onChange={(e) => setEditing({ ...editing, loai_hd: e.target.value })}>
                          <option value="">— Không —</option>
                          {loaiHdOptions.map(v => <option key={v} value={v}>{v}</option>)}
                        </select>
                      </div>
                      {!baoTriOn ? (
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-600">Ngày hết hạn hợp đồng</label>
                          <DateField value={editing.ngay_het_han_hdbt || ''} onChange={(v) => setEditing({ ...editing, ngay_het_han_hdbt: v })} heightClass="h-9" />
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-slate-600">Hợp đồng bảo trì đang áp dụng</label>
                          {activeHdbt ? (
                            <div className="min-h-9 px-2.5 py-1.5 rounded-md border border-blue-200 bg-white flex items-center justify-between gap-2 text-xs">
                              <span className="truncate text-slate-700">
                                <b>{activeHdbt.so_hddv || 'Chờ số HĐ'}</b> · {fmtDate(activeHdbt.ngay_bat_dau)} → {fmtDate(activeHdbt.ngay_ket_thuc)} · {moTaLichBaoTri(activeHdbt.lich)}
                              </span>
                              <button
                                type="button"
                                onClick={() => { setEditing(null); router.push(`/qlkt/theo-doi-may/bao-tri?hdbt=${activeHdbt.id}`) }}
                                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px]"
                              >
                                Mở HĐ <ExternalLink className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <div className="min-h-9 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs text-slate-500">
                              <span>Chưa nằm trong Hợp đồng bảo trì nào</span>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={async () => {
                                  const loai = LOAI_HD_BAO_TRI.includes(String(editing.loai_hd || '').trim())
                                    ? String(editing.loai_hd).trim()
                                    : 'HĐBT'
                                  const maCum = editing.ma_khach_cum || ''
                                  // Lưu-rồi-nhảy: lưu điểm máy trước (có id) để không mất form & deep-link có máy.
                                  const id = await persistCustomer()
                                  if (!id) return // lưu lỗi/thiếu dữ liệu -> ở lại form
                                  onUpdateSuccess()
                                  const params = new URLSearchParams({ create: '1', loai, kh: id })
                                  if (maCum) params.set('cum', maCum)
                                  setEditing(null)
                                  router.push(`/qlkt/theo-doi-may/bao-tri?${params.toString()}`)
                                }}
                                className="shrink-0 text-blue-600 hover:underline font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {saving ? 'Đang lưu…' : 'Lưu & Tạo ở Bảo trì →'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {baoTriOn && (
                      <p className="text-xs text-blue-700">
                        Kỳ hợp đồng (vắt ngang 2 năm), lịch tháng, mốc lắp giữa kỳ và tạm dừng được Admin quản lý tập trung tại <b>Theo dõi máy › Bảo trì › Hợp đồng &amp; Đối chiếu</b>.
                      </p>
                    )}
                  </section>
                )
              })()}
            </div>
            <div className="bg-slate-50 p-4 flex items-center justify-between gap-2 border-t border-slate-100 shrink-0">
              {isAdmin && editing.id ? (
                <Button
                  variant="outline"
                  onClick={handleDelete}
                  disabled={saving || deleting}
                  className="gap-1.5 border-red-300 text-red-600 hover:bg-red-50 hover:border-red-400"
                >
                  <Trash2 className="w-4 h-4" /> {deleting ? 'Đang xóa...' : 'Xóa điểm máy'}
                </Button>
              ) : <span />}
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => setEditing(null)} disabled={saving || deleting}>Hủy</Button>
                <Button
                  onClick={handleSave}
                  disabled={saving || deleting || !!dupCust || !!dupSerial || (Boolean(editing.id) && !editDirty.isDirty)}
                  className="gap-1.5"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{saving ? 'Đang lưu…' : (editing.id ? 'Lưu' : 'Tạo khách hàng')}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
