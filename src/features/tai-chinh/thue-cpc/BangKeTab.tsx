'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePaged, ListFrame, SearchInput, ClearFilters } from '@/ui'
import { useConfirm } from '@/components/ConfirmDialog'
import { tinhBangKeGop } from '@/lib/thue-cpc'
import { useSession } from '@/features/_shell/SessionProvider'
import { resolveThueCpcVat } from '@/lib/vat-config'
import { Eye, Download, Send, Trash2, RefreshCw, Check, Layers, Plus } from 'lucide-react'
import {
  Notify,
  KhachHangBillingRow,
  KhungRow,
  CounterRowItem,
  BangKeListItem,
  BangKeDetailData,
  SortTh,
  SearchSelect,
  money,
  fmtInt,
  fmtPrice,
  normStr,
  cmpStr,
} from './types'

type SortField = 'doi_tuong' | 'loai' | 'truoc_vat' | 'vat' | 'sau_vat' | 'so_hd'
type LoaiFilter = 'all' | 'rieng' | 'gop'
type StatusFilter = 'all' | 'chua_day' | 'da_day' | 'da_hd'

function bkStatusInfo(b: BangKeListItem): { key: 'chua_day' | 'da_day' | 'da_hd'; label: string; cls: string } {
  if (!b.id_cong_viec) {
    return { key: 'chua_day', label: 'Chưa đẩy', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
  }
  const p = b.soct_cong_viec
  if (p?.so_hoa_don || p?.trang_thai_hd === 'Đã lên hóa đơn' || p?.trang_thai_hd === 'Đã thanh toán') {
    return { key: 'da_hd', label: p.trang_thai_hd === 'Đã thanh toán' ? 'Đã thanh toán' : 'Đã lên HĐ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
  }
  return { key: 'da_day', label: p?.trang_thai_hd || 'Đã đẩy KT', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
}

export default function BangKeTab({
  showNotification,
  thang,
  refreshVer = 0,
}: {
  showNotification: Notify
  thang: string
  refreshVer?: number
}) {
  const { confirm, confirmNode } = useConfirm()
  const { config } = useSession()
  const [list, setList] = useState<BangKeListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [mays, setMays] = useState<KhachHangBillingRow[]>([])
  const [khung, setKhung] = useState<KhungRow[]>([])
  const [counterRows, setCounterRows] = useState<CounterRowItem[]>([])

  const [loai, setLoai] = useState<'rieng' | 'gop'>('rieng')
  const [target, setTarget] = useState('')
  const [soHd, setSoHd] = useState('')
  const [manualVat, setManualVat] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyKhungId, setBusyKhungId] = useState<string | null>(null)
  const [pushingId, setPushingId] = useState<string | null>(null)
  const [chanTrang, setChanTrang] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [loaiFilter, setLoaiFilter] = useState<LoaiFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sortField, setSortField] = useState<SortField>('doi_tuong')
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const [bkRes, cRes] = await Promise.all([
        fetch(`/api/admin/thue-cpc/bang-ke?thang_nam=${thang}`).then(r => r.json()),
        fetch(`/api/admin/thue-cpc/counter?thang_nam=${thang}`).then(r => (r.ok ? r.json() : { data: { rows: [] } })),
      ])
      setList(bkRes.data || [])
      setCounterRows(cRes.data?.rows || [])
    } catch {
      showNotification('error', 'Không tải được danh sách bảng kê')
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thang])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void loadList()
    })
    return () => {
      active = false
    }
  }, [loadList])

  const firstRef = useRef(true)
  useEffect(() => {
    if (firstRef.current) {
      firstRef.current = false
      return
    }
    loadList()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshVer])

  useEffect(() => {
    Promise.all([
      fetch('/api/admin/thue-cpc/khach-hang').then(r => r.json()),
      fetch('/api/admin/thue-cpc/hop-dong-khung').then(r => r.json()),
    ])
      .then(([a, b]) => {
        setMays(a.data || [])
        setKhung(b.data || [])
      })
      .catch(() => {})
  }, [])

  const exportUrl = (id: string) => `/api/admin/thue-cpc/bang-ke/export?id=${id}&chan_trang=${chanTrang ? '1' : '0'}`

  // Tạo bảng kê (có xử lý Option 3.A trùng kỳ chưa đẩy -> hỏi xác nhận thay thế)
  const submitCreate = async (payload: { loai: 'rieng' | 'gop'; id_khach_hang?: string; id_hop_dong_khung?: string; so_hoa_don_ke_toan?: string; vat_rate?: number; replace?: boolean }): Promise<string | null> => {
    const res = await fetch('/api/admin/thue-cpc/bang-ke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thang_nam: thang, ...payload }),
    })
    const j = await res.json().catch(() => ({}))
    if (res.status === 409 && j.code === 'DUPLICATE_UNPUSHED' && !payload.replace) {
      const ok = await confirm(
        j.error || `Kỳ ${thang} đã có bảng kê (chưa đẩy Kanban). Xác nhận cập nhật thay thế bảng kê cũ?`,
        { confirmLabel: 'Thay thế', danger: false }
      )
      if (!ok) return null
      return submitCreate({ ...payload, replace: true })
    }
    if (!res.ok) throw new Error(j.error || 'Lỗi tạo bảng kê')
    showNotification('success', `Đã lưu bảng kê — Tổng sau VAT: ${money(j.data.tong_sau_vat)} đ`)
    await loadList()
    return j.data.id as string
  }

  const targetDefaultVat = useMemo(() => {
    if (!target) return resolveThueCpcVat(null, config, thang)
    if (loai === 'rieng') {
      const m = mays.find(x => x.id === target)
      return resolveThueCpcVat(m?.vat_thue_cpc, config, thang)
    }
    const k = khung.find(x => x.id === target)
    return resolveThueCpcVat(k?.vat_thue_cpc, config, thang)
  }, [target, loai, mays, khung, config, thang])

  const createManual = async () => {
    if (!target) {
      showNotification('error', loai === 'rieng' ? 'Chọn khách hàng' : 'Chọn hợp đồng khung')
      return
    }
    let vatOverride: number | undefined
    if (manualVat.trim() !== '') {
      const parsed = parseFloat(manualVat.trim().replace(',', '.'))
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        showNotification('error', 'Thuế suất VAT phải trong khoảng 0–100%')
        return
      }
      vatOverride = parsed
    }
    setCreating(true)
    try {
      const id = await submitCreate({
        loai,
        id_khach_hang: loai === 'rieng' ? target : undefined,
        id_hop_dong_khung: loai === 'gop' ? target : undefined,
        so_hoa_don_ke_toan: soHd,
        ...(vatOverride !== undefined ? { vat_rate: vatOverride } : {}),
      })
      if (id) {
        setTarget('')
        setSoHd('')
        setManualVat('')
      }
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi tạo bảng kê')
    } finally {
      setCreating(false)
    }
  }

  const pushBangKeToKanban = async (b: BangKeListItem) => {
    const ten = b.loai === 'gop' ? b.soct_thue_cpc_hop_dong_khung?.ten_hop_dong || 'HĐ khung' : b.soct_khach_hang?.ten_khach_hang || 'Khách hàng'
    const ok = await confirm(
      `Đẩy bảng kê "${ten}" kỳ ${thang} sang Kanban cho kế toán lên hóa đơn?\n\nTrước VAT: ${money(b.tong_truoc_vat)} đ · VAT ${b.vat_rate}% · Sau VAT: ${money(b.tong_sau_vat)} đ`,
      { confirmLabel: 'Đẩy Kanban', danger: false }
    )
    if (!ok) return
    setPushingId(b.id)
    try {
      const res = await fetch('/api/admin/thue-cpc/bang-ke/day-kanban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: b.id }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        showNotification('success', `Đã đẩy "${ten}" sang Kanban cho kế toán.`)
        loadList()
      } else {
        showNotification('error', j.error || 'Lỗi đẩy Kanban')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setPushingId(null)
    }
  }

  const deleteBangKe = async (b: BangKeListItem) => {
    const ten = b.loai === 'gop' ? b.soct_thue_cpc_hop_dong_khung?.ten_hop_dong || '' : b.soct_khach_hang?.ten_khach_hang || ''
    const ok = await confirm(
      `Xóa bảng kê "${ten}" kỳ ${thang}?${b.id_cong_viec ? '\n\nLưu ý: Phiếu đang chờ ở Kanban (nếu chưa bàn giao kế toán) cũng sẽ bị thu hồi.' : ''}`,
      { confirmLabel: 'Xóa', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/admin/thue-cpc/bang-ke?id=${b.id}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Lỗi xóa')
      showNotification('success', 'Đã xóa bảng kê.')
      loadList()
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi xóa')
    }
  }

  // Tổng hợp tiến độ & ước tính từng Hợp đồng khung cho kỳ đang chọn
  const khungCards = useMemo(() => {
    const bkByKhung = new Map<string, BangKeListItem>()
    for (const b of list) {
      if (b.loai === 'gop' && b.id_hop_dong_khung) {
        const cur = bkByKhung.get(b.id_hop_dong_khung)
        if (!cur || (!cur.id_cong_viec && b.id_cong_viec)) bkByKhung.set(b.id_hop_dong_khung, b)
      }
    }
    return khung.map(k => {
      const kRows = counterRows.filter(r => r.id_hop_dong_khung === k.id)
      const totalMachines = kRows.length || k.mays?.length || 0
      const enteredMachines = kRows.filter(r => r.so_bw != null || r.so_mau != null).length
      const effVat = resolveThueCpcVat(k.vat_thue_cpc, config, thang)
      const calc = tinhBangKeGop(
        kRows.map(r => ({
          so_bw_dau_ky: r.so_bw_truoc,
          so_bw_cuoi_ky: r.so_bw,
          so_mau_dau_ky: r.so_mau_truoc,
          so_mau_cuoi_ky: r.so_mau,
          phi_thue_thang: r.phi_thue_thang,
        })),
        k,
        effVat
      )
      return { khung: k, totalMachines, enteredMachines, calc, effVat, bk: bkByKhung.get(k.id) || null }
    })
  }, [khung, counterRows, list, config, thang])

  const khungQuickAction = async (
    k: KhungRow,
    existingBk: BangKeListItem | null,
    action: 'create' | 'export' | 'push',
    estSauVat: number
  ) => {
    if (action === 'export' && existingBk?.id_cong_viec) {
      const a = document.createElement('a')
      a.href = exportUrl(existingBk.id)
      a.click()
      return
    }
    if (action === 'push') {
      const ok = await confirm(
        `Lập/cập nhật bảng kê HĐ khung "${k.ten_hop_dong}" kỳ ${thang} và đẩy sang Kanban?\n\nƯớc tính sau VAT: ${money(estSauVat)} đ`,
        { confirmLabel: 'Đẩy Kanban', danger: false }
      )
      if (!ok) return
    }
    setBusyKhungId(k.id)
    try {
      const bkId = await submitCreate({ loai: 'gop', id_hop_dong_khung: k.id, replace: action !== 'create' || !!existingBk })
      if (!bkId) return
      if (action === 'export') {
        const a = document.createElement('a')
        a.href = exportUrl(bkId)
        a.click()
      } else if (action === 'push') {
        const res = await fetch('/api/admin/thue-cpc/bang-ke/day-kanban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: bkId }),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || 'Lỗi đẩy Kanban')
        showNotification('success', `Đã đẩy HĐ khung "${k.ten_hop_dong}" sang Kanban.`)
        loadList()
      }
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi xử lý HĐ khung')
    } finally {
      setBusyKhungId(null)
    }
  }

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else {
      setSortField(field)
      setSortAsc(field === 'truoc_vat' || field === 'sau_vat' || field === 'vat' ? false : true)
    }
  }

  const filteredList = useMemo(() => {
    const q = normStr(search).trim()
    return list.filter(b => {
      if (loaiFilter !== 'all' && b.loai !== loaiFilter) return false
      if (statusFilter !== 'all' && bkStatusInfo(b).key !== statusFilter) return false
      if (q) {
        const text = [
          b.soct_thue_cpc_hop_dong_khung?.ten_hop_dong,
          b.soct_khach_hang?.ten_khach_hang,
          b.soct_khach_hang?.ma_may,
          b.soct_cong_viec?.so_hoa_don,
          b.so_hoa_don_ke_toan,
        ].join(' ')
        if (!normStr(text).includes(q)) return false
      }
      return true
    })
  }, [list, search, loaiFilter, statusFilter])

  const sortedList = useMemo(() => {
    const arr = [...filteredList]
    arr.sort((a, b) => {
      let cmp = 0
      const nameA = a.loai === 'gop' ? a.soct_thue_cpc_hop_dong_khung?.ten_hop_dong || '' : a.soct_khach_hang?.ten_khach_hang || ''
      const nameB = b.loai === 'gop' ? b.soct_thue_cpc_hop_dong_khung?.ten_hop_dong || '' : b.soct_khach_hang?.ten_khach_hang || ''
      if (sortField === 'doi_tuong') cmp = cmpStr(nameA, nameB)
      else if (sortField === 'loai') cmp = cmpStr(a.loai, b.loai)
      else if (sortField === 'truoc_vat') cmp = (Number(a.tong_truoc_vat) || 0) - (Number(b.tong_truoc_vat) || 0)
      else if (sortField === 'vat') cmp = (Number(a.vat_rate) || 0) - (Number(b.vat_rate) || 0)
      else if (sortField === 'sau_vat') cmp = (Number(a.tong_sau_vat) || 0) - (Number(b.tong_sau_vat) || 0)
      else if (sortField === 'so_hd') {
        const hdA = a.soct_cong_viec?.so_hoa_don || a.so_hoa_don_ke_toan || ''
        const hdB = b.soct_cong_viec?.so_hoa_don || b.so_hoa_don_ke_toan || ''
        cmp = cmpStr(hdA, hdB)
      }
      if (cmp === 0) cmp = cmpStr(nameA, nameB)
      if (cmp === 0) cmp = cmpStr(a.id, b.id)
      return sortAsc ? cmp : -cmp
    })
    return arr
  }, [filteredList, sortField, sortAsc])

  const paged = usePaged(sortedList, 'thuecpc-bangke')
  const hasFilters = search.trim() !== '' || loaiFilter !== 'all' || statusFilter !== 'all'

  return (
    <div className="space-y-4">
      {/* KHỐI 1: LẬP BẢNG KÊ THỦ CÔNG (Kỳ áp dụng đặt chung trên thanh tab của module) */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
        <p className="text-xs font-semibold text-slate-500 uppercase">Lập bảng kê thủ công — kỳ {thang}</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Loại</span>
            <select
              value={loai}
              onChange={e => {
                setLoai(e.target.value as 'rieng' | 'gop')
                setTarget('')
              }}
              className="h-9 mt-1 w-36 rounded-md border border-slate-200 text-xs px-2 bg-white block"
            >
              <option value="rieng">Riêng (1 máy)</option>
              <option value="gop">Gộp (HĐ khung)</option>
            </select>
          </label>
          <div className="flex-1 min-w-[240px]">
            <span className="text-xs font-medium text-slate-500">{loai === 'rieng' ? 'Khách hàng / máy' : 'Hợp đồng khung'}</span>
            <div className="mt-1">
              <SearchSelect
                value={target}
                onChange={setTarget}
                placeholder={loai === 'rieng' ? 'Tìm khách / mã máy / vị trí…' : 'Tìm hợp đồng khung…'}
                options={
                  loai === 'rieng'
                    ? mays.map(m => ({
                        value: m.id,
                        label: `${m.ten_khach_hang}${m.ma_may ? ` (${m.ma_may})` : ''}${m.serial ? ` · SN ${m.serial}` : ''}${m.vi_tri_dat_may ? ` · ${m.vi_tri_dat_may}` : ''}`,
                      }))
                    : khung.map(k => ({ value: k.id, label: k.ten_hop_dong }))
                }
              />
            </div>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">VAT (%)</span>
            <Input
              type="number"
              step="any"
              min={0}
              max={100}
              value={manualVat}
              onChange={e => setManualVat(e.target.value)}
              className="h-9 mt-1 w-24 text-center"
              placeholder={`${targetDefaultVat}%`}
              title={`Để trống dùng mặc định (${targetDefaultVat}%) · Nhập số để đổi riêng cho bảng kê này`}
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Số HĐ (tùy chọn)</span>
            <Input value={soHd} onChange={e => setSoHd(e.target.value)} className="h-9 mt-1 w-36" placeholder="Để trống nếu đẩy KT" />
          </label>
          <Button onClick={createManual} disabled={creating} className="h-9 bg-blue-600 hover:bg-blue-700 gap-1.5 text-xs">
            <Plus className="w-3.5 h-3.5" />
            {creating ? 'Đang tính…' : 'Lập bảng kê'}
          </Button>
        </div>
      </div>

      {/* KHỐI 2: DANH SÁCH BẢNG KÊ */}
      <ListFrame
        paged={loading ? undefined : paged}
        unit="bảng kê"
        toolbar={
          <div className="flex items-center gap-2 flex-wrap">
            <SearchInput value={search} onChange={setSearch} placeholder="Tìm khách / HĐ khung / mã máy / số HĐ…" className="w-60" />
            <select
              value={loaiFilter}
              onChange={e => setLoaiFilter(e.target.value as LoaiFilter)}
              className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
            >
              <option value="all">Loại: Tất cả</option>
              <option value="rieng">Riêng</option>
              <option value="gop">Gộp (HĐ khung)</option>
            </select>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as StatusFilter)}
              className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
            >
              <option value="all">Trạng thái: Tất cả</option>
              <option value="chua_day">Chưa đẩy Kanban</option>
              <option value="da_day">Đã đẩy KT</option>
              <option value="da_hd">Đã lên HĐ</option>
            </select>
            <ClearFilters
              show={hasFilters}
              onClear={() => {
                setSearch('')
                setLoaiFilter('all')
                setStatusFilter('all')
              }}
            />
            <div className="ml-auto flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                <input type="checkbox" checked={chanTrang} onChange={e => setChanTrang(e.target.checked)} className="w-3.5 h-3.5 accent-blue-600" />
                Chữ ký Word
              </label>
              <Button variant="outline" onClick={loadList} className="h-9 w-9 p-0 shrink-0" title="Tải lại" aria-label="Tải lại">
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        }
      >
        {loading ? (
          <div className="text-sm text-slate-400 py-8 text-center">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
            Đang tải danh sách...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 t2 uppercase border-b border-slate-200">
                <tr>
                  <SortTh field="doi_tuong" label="Đối tượng" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <SortTh field="loai" label="Loại" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <SortTh field="truoc_vat" label="Trước VAT" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                  <SortTh field="vat" label="VAT" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
                  <SortTh field="sau_vat" label="Sau VAT" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                  <SortTh field="so_hd" label="Trạng thái / Số HĐ" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedList.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                      Chưa có bảng kê nào cho kỳ {thang}.
                    </td>
                  </tr>
                )}
                {paged.pageItems.map(b => {
                  const st = bkStatusInfo(b)
                  const ten = b.loai === 'gop' ? b.soct_thue_cpc_hop_dong_khung?.ten_hop_dong || '—' : b.soct_khach_hang?.ten_khach_hang || '—'
                  return (
                    <tr key={b.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-normal">
                        <div className="t1 text-slate-800">{ten}</div>
                        {b.loai === 'rieng' && b.soct_khach_hang?.ma_may && (
                          <div className="font-mono t2 font-bold text-slate-600">{b.soct_khach_hang.ma_may}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-normal">
                        <span
                          className={`t3 px-2 py-0.5 rounded-full border font-semibold ${
                            b.loai === 'gop' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {b.loai === 'gop' ? 'Gộp' : 'Riêng'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-normal text-slate-700">{money(b.tong_truoc_vat)}</td>
                      <td className="px-3 py-2 text-center font-normal text-slate-600">{b.vat_rate}%</td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-800">{money(b.tong_sau_vat)}</td>
                      <td className="px-3 py-2 font-normal">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`t3 px-2 py-0.5 rounded-full border font-semibold ${st.cls}`}>{st.label}</span>
                          {b.soct_cong_viec?.so_hoa_don ? (
                            <span className="font-mono t2 font-bold text-emerald-700" title="Đồng bộ từ Kanban Hóa đơn">
                              {b.soct_cong_viec.so_hoa_don}
                            </span>
                          ) : b.so_hoa_don_ke_toan ? (
                            <span className="font-mono t2 font-bold text-slate-600">{b.so_hoa_don_ke_toan}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailId(b.id)}
                            title="Xem chi tiết bảng kê"
                            aria-label="Xem chi tiết bảng kê"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 inline-flex items-center justify-center transition"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <a
                            href={exportUrl(b.id)}
                            title="Tải Word (.docx)"
                            aria-label="Tải Word bảng kê"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 inline-flex items-center justify-center transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                          {b.id_cong_viec ? (
                            <span
                              className="w-7 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-600 inline-flex items-center justify-center"
                              title="Đã đẩy sang Kanban"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => pushBangKeToKanban(b)}
                              disabled={pushingId === b.id}
                              title="Đẩy sang Kanban cho kế toán lên hóa đơn"
                              aria-label="Đẩy sang Kanban"
                              className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 inline-flex items-center justify-center transition disabled:opacity-40"
                            >
                              {pushingId === b.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Send className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteBangKe(b)}
                            title="Xóa bảng kê"
                            aria-label="Xóa bảng kê"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 inline-flex items-center justify-center transition"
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
          </div>
        )}
      </ListFrame>

      {/* KHỐI 3: HỢP ĐỒNG KHUNG KỲ NÀY (tham chiếu/thao tác nhanh bảng kê gộp) — đặt cuối trang */}
      {khungCards.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-violet-600" />
            <h3 className="text-sm font-semibold text-slate-800">Hợp đồng khung kỳ {thang}</h3>
            <span className="t3 text-slate-400">({khungCards.length} hợp đồng)</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {khungCards.map(({ khung: k, totalMachines, enteredMachines, calc, effVat, bk }) => {
              const st = bk ? bkStatusInfo(bk) : { key: 'none', label: 'Chưa lập BK', cls: 'bg-slate-50 text-slate-500 border-slate-200' }
              const isBusy = busyKhungId === k.id
              const daDay = !!bk?.id_cong_viec
              const fullEntered = totalMachines > 0 && enteredMachines >= totalMachines
              return (
                <div key={k.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50/40 flex flex-col justify-between gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-slate-800 truncate" title={k.ten_hop_dong}>
                        {k.ten_hop_dong}
                      </div>
                      <div className="t3 text-slate-500 mt-0.5">
                        Counter:{' '}
                        <span className={fullEntered ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                          {enteredMachines}/{totalMachines} máy
                        </span>{' '}
                        · VAT {effVat}%{k.vat_thue_cpc == null ? ' (mặc định)' : ''}
                      </div>
                    </div>
                    <span className={`t3 font-semibold px-2 py-0.5 rounded-full border shrink-0 ${st.cls}`}>{st.label}</span>
                  </div>
                  <div className="flex items-end justify-between gap-2 pt-1 border-t border-slate-100">
                    <div>
                      <div className="t3 text-slate-400">{bk ? 'Tổng bảng kê (sau VAT)' : 'Ước tính (sau VAT)'}</div>
                      <div className="text-sm font-bold text-blue-700">{money(bk ? bk.tong_sau_vat : calc.tongSauVat)} đ</div>
                    </div>
                    <div className="flex items-center gap-1">
                      {!daDay && (
                        <button
                          type="button"
                          onClick={() => khungQuickAction(k, bk, 'create', calc.tongSauVat)}
                          disabled={isBusy || totalMachines === 0}
                          title={bk ? 'Cập nhật lại bảng kê theo counter mới nhất' : 'Lập bảng kê gộp cho HĐ khung'}
                          className="h-7 px-2.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-40"
                        >
                          {bk ? 'Cập nhật BK' : 'Lập BK'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => khungQuickAction(k, bk, 'export', calc.tongSauVat)}
                        disabled={isBusy || totalMachines === 0}
                        title="Tải Word bảng kê gộp (.docx)"
                        aria-label="Tải Word bảng kê gộp"
                        className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 inline-flex items-center justify-center disabled:opacity-40"
                      >
                        {isBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      </button>
                      {daDay ? (
                        <span
                          className="w-7 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-600 inline-flex items-center justify-center"
                          title="Đã đẩy sang Kanban"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => khungQuickAction(k, bk, 'push', calc.tongSauVat)}
                          disabled={isBusy || totalMachines === 0}
                          title="Đẩy sang Kanban cho kế toán lên hóa đơn"
                          aria-label="Đẩy HĐ khung sang Kanban"
                          className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 inline-flex items-center justify-center disabled:opacity-40"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {detailId && <BangKeDetailModal id={detailId} onClose={() => setDetailId(null)} showNotification={showNotification} onChanged={loadList} />}
      {confirmNode}
    </div>
  )
}

function BangKeDetailModal({
  id,
  onClose,
  showNotification,
  onChanged,
}: {
  id: string
  onClose: () => void
  showNotification: Notify
  onChanged: () => void
}) {
  const [bk, setBk] = useState<BangKeDetailData | null>(null)
  const [soHd, setSoHd] = useState('')
  const [vatInput, setVatInput] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetch(`/api/admin/thue-cpc/bang-ke?id=${id}`)
      .then(r => r.json())
      .then(j => {
        setBk(j.data || null)
        setSoHd(j.data?.soct_cong_viec?.so_hoa_don || j.data?.so_hoa_don_ke_toan || '')
        setVatInput(j.data?.vat_rate != null ? String(j.data.vat_rate) : '')
      })
      .catch(() => {})
  }, [id])

  const parsedVat = useMemo(() => {
    const n = parseFloat(vatInput.trim().replace(',', '.'))
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
  }, [vatInput])

  const previewVat = !bk?.id_cong_viec && parsedVat !== null ? parsedVat : (bk?.vat_rate ?? 0)
  const previewSauVat = bk ? Math.round((Number(bk.tong_truoc_vat) || 0) * (1 + previewVat / 100)) : 0
  const isDetailDirty = Boolean(
    bk &&
      !bk.id_cong_viec &&
      (soHd.trim() !== (bk.so_hoa_don_ke_toan || '').trim() ||
        (parsedVat !== null && Math.abs(parsedVat - Number(bk.vat_rate)) > 1e-6)),
  )

  const saveDetail = async () => {
    if (!bk || bk.id_cong_viec) return
    if (parsedVat === null) {
      showNotification('error', 'Thuế suất VAT phải trong khoảng 0–100%')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/admin/thue-cpc/bang-ke', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, so_hoa_don_ke_toan: soHd, vat_rate: parsedVat }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Lỗi')
      setBk(prev =>
        prev
          ? {
              ...prev,
              so_hoa_don_ke_toan: j.data?.so_hoa_don_ke_toan ?? (soHd.trim() || null),
              vat_rate: j.data?.vat_rate ?? parsedVat,
              tong_sau_vat: j.data?.tong_sau_vat ?? previewSauVat,
            }
          : prev,
      )
      showNotification('success', 'Đã lưu thay đổi bảng kê.')
      onChanged()
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi lưu bảng kê')
    } finally {
      setSaving(false)
    }
  }

  const gopCalc = useMemo(() => {
    if (!bk || bk.loai !== 'gop') return null
    return tinhBangKeGop(
      (bk.ct || []).map(c => ({
        so_bw_dau_ky: c.so_bw_dau_ky,
        so_bw_cuoi_ky: c.so_bw_cuoi_ky,
        so_mau_dau_ky: c.so_mau_dau_ky,
        so_mau_cuoi_ky: c.so_mau_cuoi_ky,
        phi_thue_thang: c.soct_khach_hang?.phi_thue_thang,
      })),
      bk.soct_thue_cpc_hop_dong_khung || {},
      bk.vat_rate
    )
  }, [bk])

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start justify-center overflow-y-auto p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl my-8">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-semibold text-slate-800">Chi tiết bảng kê {bk?.thang_nam || ''}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl leading-none" title="Đóng">
            ✕
          </button>
        </div>
        {!bk ? (
          <div className="p-6 text-center text-sm text-slate-400">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
            Đang tải bảng kê...
          </div>
        ) : (
          <div className="p-5 space-y-4">
            <div className="text-sm text-slate-600 flex items-center gap-2 flex-wrap">
              <span>
                Đối tượng: <b>{bk.loai === 'gop' ? bk.soct_thue_cpc_hop_dong_khung?.ten_hop_dong : bk.soct_khach_hang?.ten_khach_hang}</b>
              </span>
              <span>·</span>
              <span>Loại: {bk.loai === 'gop' ? 'Gộp (Hợp đồng khung)' : 'Riêng (1 máy)'}</span>
            </div>

            {bk.loai === 'gop' ? (
              <>
                <div className="overflow-x-auto border border-slate-100 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="px-2.5 py-2 text-left">Máy</th>
                        <th className="px-2.5 py-2 text-right">Đen ĐK</th>
                        <th className="px-2.5 py-2 text-right">Đen CK</th>
                        <th className="px-2.5 py-2 text-right">Đen sử dụng</th>
                        <th className="px-2.5 py-2 text-right">Màu ĐK</th>
                        <th className="px-2.5 py-2 text-right">Màu CK</th>
                        <th className="px-2.5 py-2 text-right">Màu sử dụng</th>
                        <th className="px-2.5 py-2 text-right">Phí thuê thêm</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(bk.ct || []).map(c => (
                        <tr key={c.id}>
                          <td className="px-2.5 py-1.5">
                            <span className="font-mono t2 font-bold text-slate-700">{c.soct_khach_hang?.ma_may || '—'}</span>
                            <span className="text-slate-500 ml-1.5">{c.soct_khach_hang?.model || c.soct_khach_hang?.ten_khach_hang}</span>
                          </td>
                          <td className="px-2.5 py-1.5 text-right">{fmtInt(c.so_bw_dau_ky)}</td>
                          <td className="px-2.5 py-1.5 text-right">{fmtInt(c.so_bw_cuoi_ky)}</td>
                          <td className="px-2.5 py-1.5 text-right font-semibold text-slate-700">
                            {fmtInt(Math.max((c.so_bw_cuoi_ky || 0) - (c.so_bw_dau_ky || 0), 0))}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">{fmtInt(c.so_mau_dau_ky)}</td>
                          <td className="px-2.5 py-1.5 text-right">{fmtInt(c.so_mau_cuoi_ky)}</td>
                          <td className="px-2.5 py-1.5 text-right font-semibold text-slate-700">
                            {fmtInt(Math.max((c.so_mau_cuoi_ky || 0) - (c.so_mau_dau_ky || 0), 0))}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">{fmtPrice(c.soct_khach_hang?.phi_thue_thang)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {gopCalc && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5">
                    <div className="font-semibold text-slate-700 uppercase t3 mb-1">Chi tiết tính tiền cấp Hợp đồng khung</div>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-1.5">
                      <div>Phí cơ bản: <b>{fmtPrice(gopCalc.phiCoBan)} đ</b></div>
                      <div>Phí máy thêm: <b>{fmtPrice(gopCalc.phiMayThem)} đ</b></div>
                      <div>Card reader: <b>{fmtPrice(gopCalc.cardReader)} đ</b></div>
                      <div>
                        Đen: {fmtInt(gopCalc.sumBw)} − MP {fmtInt(gopCalc.mpBw)} = <b>{fmtInt(gopCalc.tpBw)}</b> × {fmtPrice(gopCalc.dgBw)} = <b>{money(gopCalc.ttBw)} đ</b>
                      </div>
                      <div>
                        Màu: {fmtInt(gopCalc.sumMau)} − MP {fmtInt(gopCalc.mpMau)} = <b>{fmtInt(gopCalc.tpMau)}</b> × {fmtPrice(gopCalc.dgMau)} = <b>{money(gopCalc.ttMau)} đ</b>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="overflow-x-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Máy</th>
                      <th className="px-2 py-1.5 text-right">Đen ĐK</th>
                      <th className="px-2 py-1.5 text-right">Đen CK</th>
                      <th className="px-2 py-1.5 text-right">Đen tính phí</th>
                      <th className="px-2 py-1.5 text-right">Màu ĐK</th>
                      <th className="px-2 py-1.5 text-right">Màu CK</th>
                      <th className="px-2 py-1.5 text-right">Màu tính phí</th>
                      <th className="px-2 py-1.5 text-right">Tiền in</th>
                      <th className="px-2 py-1.5 text-right">Phí thuê</th>
                      <th className="px-2 py-1.5 text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(bk.ct || []).map(c => (
                      <tr key={c.id}>
                        <td className="px-2 py-1.5">
                          <div>{c.soct_khach_hang?.ten_khach_hang}</div>
                          {c.soct_khach_hang?.ma_may && <div className="font-mono t2 font-bold text-slate-600">{c.soct_khach_hang.ma_may}</div>}
                        </td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_bw_dau_ky)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_bw_cuoi_ky)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_bw_tinh_phi)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_mau_dau_ky)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_mau_cuoi_ky)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtInt(c.so_mau_tinh_phi)}</td>
                        <td className="px-2 py-1.5 text-right">{money(c.tien_ban_in)}</td>
                        <td className="px-2 py-1.5 text-right">{money(c.phi_thue_co_dinh)}</td>
                        <td className="px-2 py-1.5 text-right font-medium">{money(c.thanh_tien)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end gap-6 text-sm">
              <div>Tổng trước VAT: <b>{money(bk.tong_truoc_vat)} đ</b></div>
              <div>VAT: <b>{previewVat}%</b></div>
              <div>Tổng sau VAT: <b className="text-blue-700">{money(previewSauVat)} đ</b></div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              {bk.id_cong_viec ? (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <span>
                    Trạng thái Kanban: <b>{bk.soct_cong_viec?.trang_thai_hd || 'Đã đẩy'}</b>
                    {bk.soct_cong_viec?.so_hoa_don && (
                      <>
                        {' '}· Số HĐ: <span className="font-mono t2 font-bold text-emerald-700">{bk.soct_cong_viec.so_hoa_don}</span>
                      </>
                    )}
                  </span>
                  <span className="t3 text-slate-400">Số hóa đơn đồng bộ tự động từ Kanban</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="block">
                    <span className="text-xs font-medium text-slate-500">Thuế VAT (%) riêng bảng kê này</span>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      max={100}
                      value={vatInput}
                      onChange={e => setVatInput(e.target.value)}
                      className="h-9 mt-1 w-28 text-center"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-slate-500">Số hóa đơn GTGT (nhập tay nếu không qua Kanban)</span>
                    <Input value={soHd} onChange={e => setSoHd(e.target.value)} className="h-9 mt-1 w-56" />
                  </label>
                  <Button onClick={saveDetail} disabled={saving || !isDetailDirty} variant="outline" className="h-9">
                    {saving ? 'Đang lưu…' : 'Lưu thay đổi'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
