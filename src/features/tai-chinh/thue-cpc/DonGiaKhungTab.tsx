'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import { usePaged, ListFrame, SearchInput, ClearFilters } from '@/ui'
import { useConfirm } from '@/components/ConfirmDialog'
import { PenSquare, Trash2, FileText, RefreshCw, Mail, MapPin, Plus, AlertCircle, Loader2 } from 'lucide-react'
import { isSameDirtyValue, normDirtyText } from '@/lib/dirty-state'
import { useSession } from '@/features/_shell/SessionProvider'
import { resolveDefaultVat, resolveThueCpcVat } from '@/lib/vat-config'
import {
  Notify,
  KhachHangBillingRow,
  KhungRow,
  SortTh,
  NumInput,
  money,
  fmtPrice,
  normStr,
  cmpStr,
  loaiHdBadgeCls,
} from './types'

type DonGiaSortField = 'khach' | 'ma_may' | 'loai' | 'don_gia_bw' | 'don_gia_mau' | 'phi_thue_thang' | 'vat' | 'nvkd' | 'khung'
type KhungSortField = 'ten_hop_dong' | 'phi_co_ban' | 'don_gia_bw' | 'don_gia_mau' | 'card_reader' | 'vat' | 'so_may'

function missingConfigReasons(r: KhachHangBillingRow): string[] {
  const miss: string[] = []
  if (!r.chot_so_cuoi_thang && !r.chot_so_ngay) miss.push('chưa đặt ngày chốt')
  if (!r.vi_tri_dat_may?.trim()) miss.push('thiếu vị trí đặt máy')
  if (!r.id_hop_dong_khung) {
    const hasAnyPrice = (Number(r.don_gia_bw) || 0) > 0 || (Number(r.don_gia_mau) || 0) > 0 || (Number(r.phi_thue_thang) || 0) > 0
    if (!hasAnyPrice) miss.push('chưa cấu hình đơn giá/phí thuê')
  }
  return miss
}

export default function DonGiaKhungTab({ showNotification }: { showNotification: Notify }) {
  const { confirm, confirmNode } = useConfirm()
  const { config } = useSession()
  const defaultVatNow = useMemo(() => resolveDefaultVat(config), [config])
  const [innerTab, setInnerTab] = useState<'may' | 'khung'>('may')

  const [rows, setRows] = useState<KhachHangBillingRow[]>([])
  const [khung, setKhung] = useState<KhungRow[]>([])
  const [nvkd, setNvkd] = useState<string[]>([])
  const [loading, setLoading] = useState(true)

  // Filter & sort cho Đơn giá từng máy
  const [search, setSearch] = useState('')
  const [loaiFilter, setLoaiFilter] = useState<'all' | 'Máy thuê' | 'Máy CPC'>('all')
  const [modeFilter, setModeFilter] = useState<'all' | 'online' | 'onsite'>('all')
  const [nvFilter, setNvFilter] = useState('all')
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [sortField, setSortField] = useState<DonGiaSortField>('khach')
  const [sortAsc, setSortAsc] = useState<boolean>(true)
  const [editingMay, setEditingMay] = useState<KhachHangBillingRow | null>(null)

  // Filter & sort cho Hợp đồng khung
  const [khungSearch, setKhungSearch] = useState('')
  const [khungSortField, setKhungSortField] = useState<KhungSortField>('ten_hop_dong')
  const [khungSortAsc, setKhungSortAsc] = useState<boolean>(true)
  const [editingKhung, setEditingKhung] = useState<KhungRow | 'new' | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [r1, r2, r3] = await Promise.all([
        fetch('/api/admin/thue-cpc/khach-hang').then(r => r.json()),
        fetch('/api/admin/thue-cpc/hop-dong-khung').then(r => r.json()),
        fetch('/api/admin/danh-muc?nhom=nv_kinh_doanh').then(r => r.json()),
      ])
      setRows(r1.data || [])
      setKhung(r2.data || [])
      setNvkd(((r3.data || []) as { active?: boolean; gia_tri: string }[]).filter(d => d.active).map(d => d.gia_tri))
    } catch {
      showNotification('error', 'Không tải được danh sách máy thuê/CPC')
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void load()
    })
    return () => {
      active = false
    }
  }, [load])

  const khungMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const k of khung) if (k.id) map[k.id] = k.ten_hop_dong || ''
    return map
  }, [khung])

  const nvOptions = useMemo(() => {
    const set = new Set<string>(nvkd)
    for (const r of rows) if (r.nv_kinh_doanh?.trim()) set.add(r.nv_kinh_doanh.trim())
    return [...set].sort((a, b) => a.localeCompare(b, 'vi'))
  }, [nvkd, rows])

  const filteredMays = useMemo(() => {
    const q = normStr(search).trim()
    return rows.filter(r => {
      if (loaiFilter !== 'all' && r.loai_hd !== loaiFilter) return false
      if (modeFilter === 'online' && !r.counter_online) return false
      if (modeFilter === 'onsite' && r.counter_online) return false
      if (nvFilter !== 'all') {
        if (nvFilter === '__none__' && r.nv_kinh_doanh?.trim()) return false
        if (nvFilter !== '__none__' && (r.nv_kinh_doanh || '').trim() !== nvFilter) return false
      }
      if (onlyMissing && missingConfigReasons(r).length === 0) return false
      if (q && !normStr([r.ten_khach_hang, r.ma_may, r.serial, r.model, r.vi_tri_dat_may, r.nv_kinh_doanh].join(' ')).includes(q)) {
        return false
      }
      return true
    })
  }, [rows, search, loaiFilter, modeFilter, nvFilter, onlyMissing])

  const handleSort = (field: DonGiaSortField) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else {
      setSortField(field)
      setSortAsc(field === 'don_gia_bw' || field === 'don_gia_mau' || field === 'phi_thue_thang' || field === 'vat' ? false : true)
    }
  }

  const sortedMays = useMemo(() => {
    const list = [...filteredMays]
    list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'khach') cmp = cmpStr(a.ten_khach_hang, b.ten_khach_hang)
      else if (sortField === 'ma_may') cmp = cmpStr(a.ma_may, b.ma_may)
      else if (sortField === 'loai') cmp = cmpStr(a.loai_hd, b.loai_hd)
      else if (sortField === 'don_gia_bw') cmp = (Number(a.don_gia_bw) || 0) - (Number(b.don_gia_bw) || 0)
      else if (sortField === 'don_gia_mau') cmp = (Number(a.don_gia_mau) || 0) - (Number(b.don_gia_mau) || 0)
      else if (sortField === 'phi_thue_thang') cmp = (Number(a.phi_thue_thang) || 0) - (Number(b.phi_thue_thang) || 0)
      else if (sortField === 'vat') cmp = resolveThueCpcVat(a.vat_thue_cpc, config) - resolveThueCpcVat(b.vat_thue_cpc, config)
      else if (sortField === 'nvkd') cmp = cmpStr(a.nv_kinh_doanh, b.nv_kinh_doanh)
      else if (sortField === 'khung') cmp = cmpStr(khungMap[a.id_hop_dong_khung || ''] || '', khungMap[b.id_hop_dong_khung || ''] || '')
      if (cmp === 0) cmp = cmpStr(a.ma_may, b.ma_may)
      if (cmp === 0) cmp = cmpStr(a.id, b.id)
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filteredMays, sortField, sortAsc, khungMap, config])

  const pagedMays = usePaged(sortedMays, 'thuecpc-dongia')
  const hasMayFilters = search.trim() !== '' || loaiFilter !== 'all' || modeFilter !== 'all' || nvFilter !== 'all' || onlyMissing

  // Hợp đồng khung filter + sort
  const handleKhungSort = (field: KhungSortField) => {
    if (khungSortField === field) setKhungSortAsc(p => !p)
    else {
      setKhungSortField(field)
      setKhungSortAsc(field === 'ten_hop_dong')
    }
  }

  const sortedKhung = useMemo(() => {
    const q = normStr(khungSearch).trim()
    const filtered = khung.filter(k => {
      if (!q) return true
      const mText = (k.mays || []).map(m => `${m.ten_khach_hang} ${m.ma_may || ''}`).join(' ')
      return normStr(`${k.ten_hop_dong} ${k.ghi_chu || ''} ${mText}`).includes(q)
    })
    filtered.sort((a, b) => {
      let cmp = 0
      if (khungSortField === 'ten_hop_dong') cmp = cmpStr(a.ten_hop_dong, b.ten_hop_dong)
      else if (khungSortField === 'phi_co_ban') cmp = (Number(a.phi_co_ban) || 0) - (Number(b.phi_co_ban) || 0)
      else if (khungSortField === 'don_gia_bw') cmp = (Number(a.don_gia_bw) || 0) - (Number(b.don_gia_bw) || 0)
      else if (khungSortField === 'don_gia_mau') cmp = (Number(a.don_gia_mau) || 0) - (Number(b.don_gia_mau) || 0)
      else if (khungSortField === 'card_reader') cmp = (Number(a.card_reader) || 0) - (Number(b.card_reader) || 0)
      else if (khungSortField === 'vat') cmp = resolveThueCpcVat(a.vat_thue_cpc, config) - resolveThueCpcVat(b.vat_thue_cpc, config)
      else if (khungSortField === 'so_may') cmp = (a.mays?.length || 0) - (b.mays?.length || 0)
      if (cmp === 0) cmp = cmpStr(a.ten_hop_dong, b.ten_hop_dong)
      return khungSortAsc ? cmp : -cmp
    })
    return filtered
  }, [khung, khungSearch, khungSortField, khungSortAsc, config])

  const deleteKhung = async (k: KhungRow) => {
    const ok = await confirm(
      `Xóa hợp đồng khung "${k.ten_hop_dong}"?\n\nCác máy đang gán vào khung này (${k.mays?.length || 0} máy) sẽ được bỏ gán (không xóa máy).`,
      { confirmLabel: 'Xóa', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/admin/thue-cpc/hop-dong-khung?id=${k.id}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Lỗi xóa')
      showNotification('success', 'Đã xóa hợp đồng khung.')
      load()
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi xóa')
    }
  }

  return (
    <div className="space-y-3">
      {/* Sub-tab chuyển gọn giữa Đơn giá từng máy & Hợp đồng khung */}
      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
        <button
          type="button"
          onClick={() => setInnerTab('may')}
          className={`px-3.5 py-1.5 rounded-md font-semibold transition ${
            innerTab === 'may' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          Đơn giá từng máy ({rows.length})
        </button>
        <button
          type="button"
          onClick={() => setInnerTab('khung')}
          className={`px-3.5 py-1.5 rounded-md font-semibold transition ${
            innerTab === 'khung' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          Hợp đồng khung ({khung.length})
        </button>
      </div>

      {innerTab === 'may' ? (
        <ListFrame
          paged={loading ? undefined : pagedMays}
          unit="máy"
          toolbar={
            <div className="flex items-center gap-2 flex-wrap">
              <SearchInput value={search} onChange={setSearch} placeholder="Tìm tên khách / mã máy / model / serial…" className="w-60" />
              <select
                value={loaiFilter}
                onChange={e => setLoaiFilter(e.target.value as 'all' | 'Máy thuê' | 'Máy CPC')}
                className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
              >
                <option value="all">Loại: Tất cả</option>
                <option value="Máy thuê">Máy thuê</option>
                <option value="Máy CPC">Máy CPC</option>
              </select>
              <select
                value={modeFilter}
                onChange={e => setModeFilter(e.target.value as 'all' | 'online' | 'onsite')}
                className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
              >
                <option value="all">Lấy số: Tất cả</option>
                <option value="online">Online</option>
                <option value="onsite">Onsite</option>
              </select>
              <select
                value={nvFilter}
                onChange={e => setNvFilter(e.target.value)}
                className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
              >
                <option value="all">NVKD: Tất cả</option>
                <option value="__none__">Chưa gán NVKD</option>
                {nvOptions.map(v => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} className="w-3.5 h-3.5 accent-amber-600" />
                Thiếu cấu hình
              </label>
              <ClearFilters
                show={hasMayFilters}
                onClear={() => {
                  setSearch('')
                  setLoaiFilter('all')
                  setModeFilter('all')
                  setNvFilter('all')
                  setOnlyMissing(false)
                }}
              />
              <Button variant="outline" onClick={load} className="h-9 w-9 p-0 shrink-0 ml-auto" title="Tải lại" aria-label="Tải lại">
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          }
        >
          {loading && rows.length === 0 ? (
            <div className="text-sm text-slate-400 py-8 text-center">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
              Đang tải danh sách...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 t2 uppercase border-b border-slate-200">
                  <tr>
                    <SortTh field="khach" label="Khách hàng" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                    <SortTh field="ma_may" label="Mã máy" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                    <SortTh field="loai" label="Loại" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                    <SortTh field="don_gia_bw" label="Đơn giá Đen" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                    <SortTh field="don_gia_mau" label="Đơn giá Màu" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                    <SortTh field="phi_thue_thang" label="Phí thuê/tháng" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                    <SortTh field="vat" label="VAT" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
                    <SortTh field="nvkd" label="NV Kinh doanh" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                    <SortTh field="khung" label="HĐ khung" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
                    <th className="px-3 py-2 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedMays.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                        Không có máy nào.
                      </td>
                    </tr>
                  )}
                  {pagedMays.pageItems.map(r => {
                    const miss = missingConfigReasons(r)
                    const tenKhung = r.id_hop_dong_khung ? khungMap[r.id_hop_dong_khung] : ''
                    return (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-normal">
                          <div className="flex items-center gap-1.5">
                            <span className="t1 text-slate-800">{r.ten_khach_hang}</span>
                            {miss.length > 0 && (
                              <span title={`Cần bổ sung: ${miss.join(', ')}`} className="text-amber-500 shrink-0">
                                <AlertCircle className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          {r.vi_tri_dat_may && <div className="t3 text-slate-400">{r.vi_tri_dat_may}</div>}
                          {r.counter_online ? (
                            <span className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Mail className="w-3 h-3" />
                              Online
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                              <MapPin className="w-3 h-3" />
                              Onsite
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-normal whitespace-nowrap">
                          <div className="font-mono t2 font-medium text-slate-700">{r.ma_may || '—'}</div>
                          {r.model && <div className="t3 text-slate-400">{r.model}</div>}
                          {r.serial && <div className="t3 font-mono text-slate-400">SN: {r.serial}</div>}
                        </td>
                        <td className="px-3 py-2 w-32 whitespace-nowrap font-normal">
                          <div className="inline-flex flex-col items-start gap-1">
                            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${loaiHdBadgeCls(r.loai_hd)}`}>{r.loai_hd}</span>
                            {r.may_mau !== false ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border bg-rose-50 text-rose-700 border-rose-200">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ background: 'conic-gradient(#06b6d4, #ec4899, #facc15, #111827, #06b6d4)' }}
                                />
                                Màu
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border bg-slate-100 text-slate-600 border-slate-200">
                                <span className="w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0" />
                                Đen trắng
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-normal">{fmtPrice(r.don_gia_bw)}</td>
                        <td className="px-3 py-2 text-right font-normal">
                          {r.may_mau === false ? <span className="text-slate-300">—</span> : fmtPrice(r.don_gia_mau)}
                        </td>
                        <td className="px-3 py-2 text-right font-normal">
                          {r.phi_thue_thang == null ? '—' : fmtPrice(r.phi_thue_thang)}
                        </td>
                        <td className="px-3 py-2 text-center font-normal whitespace-nowrap">
                          {r.vat_thue_cpc == null ? (
                            <span className="text-slate-500 text-xs" title="Tự động theo thuế VAT mặc định hệ thống của từng kỳ bảng kê">
                              Mặc định ({defaultVatNow}%)
                            </span>
                          ) : (
                            `${r.vat_thue_cpc}%`
                          )}
                        </td>
                        <td className="px-3 py-2 font-normal text-slate-600 text-xs">
                          {r.nv_kinh_doanh || <span className="text-slate-300">—</span>}
                        </td>
                        <td className="px-3 py-2 text-center w-16 font-normal">
                          {tenKhung ? (
                            <span title={`Hợp đồng khung: ${tenKhung}`}>
                              <FileText className="w-4 h-4 inline text-indigo-600" />
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setEditingMay(r)}
                            title="Sửa đơn giá & cấu hình máy"
                            aria-label="Sửa đơn giá hợp đồng"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 inline-flex items-center justify-center transition"
                          >
                            <PenSquare className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </ListFrame>
      ) : (
        <ListFrame
          unit="hợp đồng khung"
          toolbar={
            <div className="flex items-center gap-2 flex-wrap">
              <SearchInput value={khungSearch} onChange={setKhungSearch} placeholder="Tìm tên HĐ khung / ghi chú / mã máy…" className="w-64" />
              <div className="ml-auto flex items-center gap-2">
                <Button onClick={() => setEditingKhung('new')} className="h-9 bg-blue-600 hover:bg-blue-700 text-xs gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> Thêm HĐ khung
                </Button>
                <Button variant="outline" onClick={load} className="h-9 w-9 p-0 shrink-0" title="Tải lại" aria-label="Tải lại">
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                </Button>
              </div>
            </div>
          }
        >
          {loading && khung.length === 0 ? (
            <div className="text-sm text-slate-400 py-8 text-center">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
              Đang tải hợp đồng khung...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 t2 uppercase border-b border-slate-200">
                  <tr>
                    <SortTh field="ten_hop_dong" label="Tên hợp đồng khung" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} />
                    <SortTh field="phi_co_ban" label="Phí cơ bản" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} align="right" />
                    <SortTh field="don_gia_bw" label="ĐG Đen / MP" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} align="right" />
                    <SortTh field="don_gia_mau" label="ĐG Màu / MP" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} align="right" />
                    <SortTh field="card_reader" label="Card reader" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} align="right" />
                    <SortTh field="vat" label="VAT" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} align="center" />
                    <SortTh field="so_may" label="Máy trong khung" sortField={khungSortField} sortAsc={khungSortAsc} onSort={handleKhungSort} />
                    <th className="px-3 py-2 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedKhung.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-slate-400">
                        Chưa có hợp đồng khung nào.
                      </td>
                    </tr>
                  )}
                  {sortedKhung.map(k => (
                    <tr key={k.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-normal">
                        <div className="t1 font-medium text-slate-800">{k.ten_hop_dong}</div>
                        {k.ghi_chu && <div className="t3 text-slate-400">{k.ghi_chu}</div>}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-slate-700">{fmtPrice(k.phi_co_ban)}</td>
                      <td className="px-3 py-2 text-right font-normal">
                        <div>{fmtPrice(k.don_gia_bw)} đ</div>
                        <div className="t3 text-slate-400">MP: {money(k.mien_phi_bw)}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-normal">
                        <div>{fmtPrice(k.don_gia_mau)} đ</div>
                        <div className="t3 text-slate-400">MP: {money(k.mien_phi_mau)}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-normal">{fmtPrice(k.card_reader)}</td>
                      <td className="px-3 py-2 text-center font-normal whitespace-nowrap">
                        {k.vat_thue_cpc == null ? (
                          <span className="text-slate-500 text-xs" title="Tự động theo thuế VAT mặc định hệ thống của từng kỳ bảng kê">
                            Mặc định ({defaultVatNow}%)
                          </span>
                        ) : (
                          `${k.vat_thue_cpc}%`
                        )}
                      </td>
                      <td className="px-3 py-2 font-normal">
                        <div className="t2 font-semibold text-slate-700">{k.mays?.length || 0} máy</div>
                        {k.mays && k.mays.length > 0 && (
                          <div className="t3 text-slate-400 max-w-xs truncate" title={k.mays.map(m => `${m.ma_may || ''} ${m.ten_khach_hang}`).join(', ')}>
                            {k.mays.map(m => m.ma_may || m.ten_khach_hang).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingKhung(k)}
                            title="Sửa hợp đồng khung"
                            aria-label="Sửa hợp đồng khung"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 inline-flex items-center justify-center transition"
                          >
                            <PenSquare className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteKhung(k)}
                            title="Xóa hợp đồng khung"
                            aria-label="Xóa hợp đồng khung"
                            className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 inline-flex items-center justify-center transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </ListFrame>
      )}

      {editingMay && (
        <DonGiaModal
          row={editingMay}
          khung={khung}
          nvkd={nvkd}
          onClose={() => setEditingMay(null)}
          onSaved={() => {
            setEditingMay(null)
            load()
          }}
          showNotification={showNotification}
        />
      )}

      {editingKhung && (
        <KhungModal
          khung={editingKhung === 'new' ? null : editingKhung}
          onClose={() => setEditingKhung(null)}
          onSaved={() => {
            setEditingKhung(null)
            load()
          }}
          showNotification={showNotification}
        />
      )}

      {confirmNode}
    </div>
  )
}

function DonGiaModal({
  row,
  khung,
  nvkd,
  onClose,
  onSaved,
  showNotification,
}: {
  row: KhachHangBillingRow
  khung: KhungRow[]
  nvkd: string[]
  onClose: () => void
  onSaved: () => void
  showNotification: Notify
}) {
  const [f, setF] = useState({
    nv_kinh_doanh: row.nv_kinh_doanh ?? '',
    phi_thue_thang: row.phi_thue_thang == null ? '' : String(row.phi_thue_thang),
    don_gia_bw: row.don_gia_bw == null ? '0' : String(row.don_gia_bw),
    don_gia_mau: row.don_gia_mau == null ? '0' : String(row.don_gia_mau),
    dinh_muc_mien_phi_bw: row.dinh_muc_mien_phi_bw == null ? '0' : String(row.dinh_muc_mien_phi_bw),
    dinh_muc_mien_phi_mau: row.dinh_muc_mien_phi_mau == null ? '0' : String(row.dinh_muc_mien_phi_mau),
    cam_ket_toi_thieu_bw: row.cam_ket_toi_thieu_bw == null ? '0' : String(row.cam_ket_toi_thieu_bw),
    cam_ket_toi_thieu_mau: row.cam_ket_toi_thieu_mau == null ? '0' : String(row.cam_ket_toi_thieu_mau),
    vat_thue_cpc: row.vat_thue_cpc == null ? '' : String(row.vat_thue_cpc),
    trach_nhiem_ky_thuat: row.trach_nhiem_ky_thuat ?? 'Nội bộ',
    ten_doi_tac_ky_thuat: row.ten_doi_tac_ky_thuat ?? '',
    ngay_chot_so: row.ngay_chot_so ?? '',
    chot_pick: row.chot_so_cuoi_thang ? 'cuoi' : row.chot_so_ngay ? String(row.chot_so_ngay) : '',
    kieu_ky: row.kieu_ky ?? 'thang',
    ten_may_hd: row.ten_may_hd ?? '',
    vi_tri_dat_may: row.vi_tri_dat_may ?? '',
    nguoi_lien_he: row.nguoi_lien_he ?? '',
    email: row.email ?? '',
    ngay_lap_may: row.ngay_lap_may ?? '',
    ngay_het_han_hdbt: row.ngay_het_han_hdbt ?? '',
    id_hop_dong_khung: row.id_hop_dong_khung ?? '',
    serial: row.serial ?? '',
    may_mau: row.may_mau !== false,
    counter_online: !!row.counter_online,
  })
  const [saving, setSaving] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }))

  const normNum = (raw: string) => {
    const s = raw.trim()
    if (!s) return ''
    const n = Number(s)
    return Number.isFinite(n) ? n : s
  }
  const normalizeDonGia = (v: typeof f) => ({
    nv_kinh_doanh: normDirtyText(v.nv_kinh_doanh),
    phi_thue_thang: normNum(v.phi_thue_thang),
    don_gia_bw: normNum(v.don_gia_bw),
    don_gia_mau: normNum(v.don_gia_mau),
    dinh_muc_mien_phi_bw: normNum(v.dinh_muc_mien_phi_bw),
    dinh_muc_mien_phi_mau: normNum(v.dinh_muc_mien_phi_mau),
    cam_ket_toi_thieu_bw: normNum(v.cam_ket_toi_thieu_bw),
    cam_ket_toi_thieu_mau: normNum(v.cam_ket_toi_thieu_mau),
    vat_thue_cpc: normNum(v.vat_thue_cpc),
    trach_nhiem_ky_thuat: normDirtyText(v.trach_nhiem_ky_thuat),
    ten_doi_tac_ky_thuat: normDirtyText(v.ten_doi_tac_ky_thuat),
    ngay_chot_so: normDirtyText(v.ngay_chot_so),
    chot_pick: normDirtyText(v.chot_pick),
    kieu_ky: normDirtyText(v.kieu_ky),
    ten_may_hd: normDirtyText(v.ten_may_hd),
    vi_tri_dat_may: normDirtyText(v.vi_tri_dat_may),
    nguoi_lien_he: normDirtyText(v.nguoi_lien_he),
    email: normDirtyText(v.email),
    ngay_lap_may: normDirtyText(v.ngay_lap_may),
    ngay_het_han_hdbt: normDirtyText(v.ngay_het_han_hdbt),
    id_hop_dong_khung: normDirtyText(v.id_hop_dong_khung),
    serial: normDirtyText(v.serial),
    may_mau: Boolean(v.may_mau),
    counter_online: Boolean(v.counter_online),
  })
  const [initialSnap] = useState(() => normalizeDonGia(f))
  const isDirty = !isSameDirtyValue(initialSnap, normalizeDonGia(f))

  const save = async () => {
    if (!isDirty) return
    setSaving(true)
    try {
      const chot =
        f.chot_pick === 'cuoi'
          ? { chot_so_ngay: null, chot_so_cuoi_thang: true }
          : f.chot_pick
            ? { chot_so_ngay: parseInt(f.chot_pick, 10), chot_so_cuoi_thang: false }
            : { chot_so_ngay: null, chot_so_cuoi_thang: false }
      const res = await fetch('/api/admin/thue-cpc/khach-hang', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, ...f, ...chot }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu')
      showNotification('success', 'Đã lưu dữ liệu.')
      onSaved()
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSaving(false)
    }
  }

  const nz = (v: string) => Number(v) > 0
  const conflictBw = nz(f.dinh_muc_mien_phi_bw) && nz(f.cam_ket_toi_thieu_bw)
  const conflictMau = f.may_mau && nz(f.dinh_muc_mien_phi_mau) && nz(f.cam_ket_toi_thieu_mau)

  const cum = row.soct_khach_cum || {}
  const diaChiHD = cum.dia_chi || row.dia_chi || ''
  const mstHD = cum.ma_so_thue || row.ma_so_thue || ''
  const emailHD = cum.email_ke_toan || row.email_ke_toan || ''
  const roBox = 'mt-1 min-h-9 px-3 py-2 rounded-md border border-slate-200 bg-slate-50 text-sm text-slate-700 break-words whitespace-pre-wrap'
  const emptyRo = <span className="text-slate-400 italic">— chưa có —</span>

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div>
            <h3 className="font-semibold text-slate-800">{row.ten_khach_hang}</h3>
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              {row.ma_may || '—'} · {row.loai_hd}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl leading-none shrink-0" title="Đóng">
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
          <section>
            <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Thông tin máy · Đơn giá</p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="block lg:col-span-2">
                <span className="text-xs font-medium text-slate-500">Serial máy</span>
                <Input value={f.serial} onChange={e => set('serial', e.target.value)} className="h-9 mt-1" placeholder="Serial thực của máy" />
              </label>
              <label className="block lg:col-span-2">
                <span className="text-xs font-medium text-slate-500">Loại máy</span>
                <select
                  value={f.may_mau ? 'mau' : 'den'}
                  onChange={e => set('may_mau', e.target.value === 'mau')}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="mau">Máy màu</option>
                  <option value="den">Máy đen trắng</option>
                </select>
                <span className="t3 text-slate-400">Đen trắng → khóa ô counter Màu</span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Đơn giá Đen (VNĐ/bản)</span>
                <NumInput allowDecimal value={f.don_gia_bw} onChange={v => set('don_gia_bw', v)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className={`text-xs font-medium ${!f.may_mau ? 'text-slate-300' : 'text-slate-500'}`}>Đơn giá Màu (VNĐ/bản)</span>
                <NumInput
                  allowDecimal
                  value={f.don_gia_mau}
                  onChange={v => set('don_gia_mau', v)}
                  disabled={!f.may_mau}
                  className={`h-9 mt-1 ${!f.may_mau ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Phí thuê / tháng</span>
                <NumInput allowDecimal value={f.phi_thue_thang} onChange={v => set('phi_thue_thang', v)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">VAT (%) — trống = mặc định</span>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  max={100}
                  value={f.vat_thue_cpc}
                  onChange={e => set('vat_thue_cpc', e.target.value)}
                  placeholder="Theo mặc định hệ thống"
                  className="h-9 mt-1"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Định mức miễn phí Đen</span>
                <NumInput value={f.dinh_muc_mien_phi_bw} onChange={v => set('dinh_muc_mien_phi_bw', v)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className={`text-xs font-medium ${!f.may_mau ? 'text-slate-300' : 'text-slate-500'}`}>Định mức miễn phí Màu</span>
                <NumInput
                  value={f.dinh_muc_mien_phi_mau}
                  onChange={v => set('dinh_muc_mien_phi_mau', v)}
                  disabled={!f.may_mau}
                  className={`h-9 mt-1 ${!f.may_mau ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Cam kết tối thiểu Đen</span>
                <NumInput value={f.cam_ket_toi_thieu_bw} onChange={v => set('cam_ket_toi_thieu_bw', v)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className={`text-xs font-medium ${!f.may_mau ? 'text-slate-300' : 'text-slate-500'}`}>Cam kết tối thiểu Màu</span>
                <NumInput
                  value={f.cam_ket_toi_thieu_mau}
                  onChange={v => set('cam_ket_toi_thieu_mau', v)}
                  disabled={!f.may_mau}
                  className={`h-9 mt-1 ${!f.may_mau ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`}
                />
              </label>
            </div>
            {(conflictBw || conflictMau) && (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                ⚠ Loại <b>{[conflictBw ? 'Đen' : '', conflictMau ? 'Màu' : ''].filter(Boolean).join(' và ')}</b> đang có <b>cả</b> Định mức miễn phí <b>và</b> Cam kết tối thiểu — một máy chỉ nên theo <b>một</b> kiểu. (Nếu vẫn lưu, hệ thống ưu tiên <b>Cam kết tối thiểu</b>.)
              </div>
            )}
          </section>

          <section className="border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Cấu hình hợp đồng</p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Trách nhiệm kỹ thuật</span>
                <select
                  value={f.trach_nhiem_ky_thuat}
                  onChange={e => set('trach_nhiem_ky_thuat', e.target.value)}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="Nội bộ">Nội bộ</option>
                  <option value="Đối tác ngoài">Đối tác ngoài</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Tên đối tác KT</span>
                <Input
                  value={f.ten_doi_tac_ky_thuat}
                  onChange={e => set('ten_doi_tac_ky_thuat', e.target.value)}
                  className="h-9 mt-1"
                  placeholder="VD: BVN"
                  disabled={f.trach_nhiem_ky_thuat !== 'Đối tác ngoài'}
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">NV Kinh doanh</span>
                <select
                  value={f.nv_kinh_doanh || ''}
                  onChange={e => set('nv_kinh_doanh', e.target.value)}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="">— Chưa gán —</option>
                  {nvkd.map(v => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                  {f.nv_kinh_doanh && !nvkd.includes(f.nv_kinh_doanh) && (
                    <option value={f.nv_kinh_doanh}>{f.nv_kinh_doanh} (đã ẩn khỏi danh mục)</option>
                  )}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Hợp đồng khung</span>
                <select
                  value={f.id_hop_dong_khung || ''}
                  onChange={e => set('id_hop_dong_khung', e.target.value)}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="">— Không —</option>
                  {khung.map(k => (
                    <option key={k.id} value={k.id}>
                      {k.ten_hop_dong}
                    </option>
                  ))}
                </select>
              </label>
              <div className="block">
                <span className="text-xs font-medium text-slate-500">Ngày chốt số</span>
                <select
                  value={f.chot_pick}
                  onChange={e => set('chot_pick', e.target.value)}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="">— Chưa đặt —</option>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map(d => (
                    <option key={d} value={String(d)}>
                      Ngày {d}
                    </option>
                  ))}
                  <option value="cuoi">Cuối tháng</option>
                </select>
                <label className="flex items-center gap-1.5 mt-1.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={f.counter_online} onChange={e => set('counter_online', e.target.checked)} className="w-3.5 h-3.5 accent-blue-600" />
                  Lấy counter online
                </label>
              </div>
              <label className="block lg:col-span-3">
                <span className="text-xs font-medium text-slate-500">Cách ghi kỳ (dòng thuê máy)</span>
                <select
                  value={f.kieu_ky}
                  onChange={e => set('kieu_ky', e.target.value)}
                  className="h-9 mt-1 w-full rounded-md border border-slate-200 text-sm px-2 bg-white"
                >
                  <option value="thang">Tháng M/YYYY</option>
                  <option value="tu_den">Từ ngày … đến ngày (tự tính theo chốt số)</option>
                </select>
                <span className="t3 text-slate-400">Chọn &quot;Từ ngày…đến ngày&quot; cho khách chốt số giữa tháng — tự nhảy kỳ mỗi tháng.</span>
              </label>
            </div>
          </section>

          <section className="border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Thông tin in bảng kê</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <label className="block col-span-2 md:col-span-4">
                <span className="text-xs font-medium text-slate-500">Tên máy trên hóa đơn</span>
                <Input
                  value={f.ten_may_hd}
                  onChange={e => set('ten_may_hd', e.target.value)}
                  className="h-9 mt-1"
                  placeholder={`Để trống = dùng model (${row.model || 'model máy'}). VD: Konica Minolta bizhub C258`}
                />
              </label>
              <label className="block col-span-2">
                <span className="text-xs font-medium text-slate-500">Vị trí đặt máy</span>
                <Input value={f.vi_tri_dat_may} onChange={e => set('vi_tri_dat_may', e.target.value)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Người liên hệ</span>
                <Input value={f.nguoi_lien_he} onChange={e => set('nguoi_lien_he', e.target.value)} className="h-9 mt-1" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Email liên hệ (in bảng kê)</span>
                <Input value={f.email} onChange={e => set('email', e.target.value)} className="h-9 mt-1" />
              </label>
              <label className="block col-span-2 md:col-span-1">
                <span className="text-xs font-medium text-slate-500">Ngày lắp máy</span>
                <div className="mt-1">
                  <DateField value={f.ngay_lap_may || ''} onChange={v => set('ngay_lap_may', v)} heightClass="h-9" />
                </div>
              </label>
              <label className="block col-span-2 md:col-span-1">
                <span className="text-xs font-medium text-slate-500">Ngày hết hạn hợp đồng</span>
                <div className="mt-1">
                  <DateField value={f.ngay_het_han_hdbt || ''} onChange={v => set('ngay_het_han_hdbt', v)} heightClass="h-9" />
                </div>
              </label>
            </div>
          </section>

          <section className="border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold text-slate-400 uppercase mb-2">Thông tin xuất hóa đơn (chỉ đọc)</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="col-span-2">
                <span className="text-xs font-medium text-slate-500">Địa chỉ xuất hóa đơn</span>
                <div className={roBox}>{diaChiHD || emptyRo}</div>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Mã số thuế</span>
                <div className={`${roBox} font-mono`}>{mstHD || emptyRo}</div>
              </div>
              <div>
                <span className="text-xs font-medium text-slate-500">Email nhận hóa đơn</span>
                <div className={roBox}>{emailHD || emptyRo}</div>
              </div>
            </div>
          </section>
        </div>

        <div className="px-5 py-4 border-t border-slate-100 flex justify-end gap-2 shrink-0">
          <Button variant="outline" onClick={onClose} className="h-9">
            Hủy
          </Button>
          <Button onClick={save} disabled={saving || !isDirty} className="h-9 bg-blue-600 hover:bg-blue-700 gap-1.5">
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{saving ? 'Đang lưu…' : 'Lưu'}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}

function KhungModal({
  khung,
  onClose,
  onSaved,
  showNotification,
}: {
  khung: KhungRow | null
  onClose: () => void
  onSaved: () => void
  showNotification: Notify
}) {
  const [form, setForm] = useState({
    ten_hop_dong: khung?.ten_hop_dong ?? '',
    phi_co_ban: String(khung?.phi_co_ban ?? 0),
    vat_thue_cpc: khung?.vat_thue_cpc == null ? '' : String(khung.vat_thue_cpc),
    don_gia_bw: String(khung?.don_gia_bw ?? 0),
    don_gia_mau: String(khung?.don_gia_mau ?? 0),
    mien_phi_bw: String(khung?.mien_phi_bw ?? 0),
    mien_phi_mau: String(khung?.mien_phi_mau ?? 0),
    card_reader: String(khung?.card_reader ?? 0),
    ten_dv_thue_may: khung?.ten_dv_thue_may ?? '',
    ten_dv_dau_doc: khung?.ten_dv_dau_doc ?? '',
    ghi_chu: khung?.ghi_chu ?? '',
  })
  const [saving, setSaving] = useState(false)

  const normNum = (raw: string) => {
    const s = raw.trim()
    if (!s) return ''
    const n = Number(s)
    return Number.isFinite(n) ? n : s
  }
  const normalizeKhung = (v: typeof form) => ({
    ten_hop_dong: normDirtyText(v.ten_hop_dong),
    phi_co_ban: normNum(v.phi_co_ban),
    vat_thue_cpc: normNum(v.vat_thue_cpc),
    don_gia_bw: normNum(v.don_gia_bw),
    don_gia_mau: normNum(v.don_gia_mau),
    mien_phi_bw: normNum(v.mien_phi_bw),
    mien_phi_mau: normNum(v.mien_phi_mau),
    card_reader: normNum(v.card_reader),
    ten_dv_thue_may: normDirtyText(v.ten_dv_thue_may),
    ten_dv_dau_doc: normDirtyText(v.ten_dv_dau_doc),
    ghi_chu: normDirtyText(v.ghi_chu),
  })
  const [initialKhungSnap] = useState(() => normalizeKhung(form))
  const isKhungDirty = !khung || !isSameDirtyValue(initialKhungSnap, normalizeKhung(form))

  const save = async () => {
    if (khung && !isKhungDirty) return
    if (!form.ten_hop_dong.trim()) {
      showNotification('error', 'Nhập tên hợp đồng khung')
      return
    }
    setSaving(true)
    try {
      const method = khung ? 'PUT' : 'POST'
      const body = khung ? { id: khung.id, ...form } : form
      const res = await fetch('/api/admin/thue-cpc/hop-dong-khung', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu')
      showNotification('success', khung ? 'Đã cập nhật hợp đồng khung.' : 'Đã tạo hợp đồng khung.')
      onSaved()
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
          <h3 className="font-semibold text-slate-800">{khung ? 'Sửa hợp đồng khung' : 'Thêm hợp đồng khung'}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl leading-none" title="Đóng">
            ✕
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          <p className="text-xs text-slate-500">
            Phí cơ bản cố định + phí thuê riêng của máy phát sinh thêm. Gán máy vào khung ở tab <b>Đơn giá từng máy</b>.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <label className="block md:col-span-2">
              <span className="text-xs font-medium text-slate-500">Tên hợp đồng</span>
              <Input
                value={form.ten_hop_dong}
                onChange={e => setForm({ ...form, ten_hop_dong: e.target.value })}
                className="h-9 mt-1"
                placeholder="VD: ĐH Anh Quốc"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Phí cơ bản / tháng</span>
              <NumInput allowDecimal value={form.phi_co_ban} onChange={v => setForm({ ...form, phi_co_ban: v })} className="h-9 mt-1" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">VAT (%) — trống = mặc định</span>
              <Input
                type="number"
                step="any"
                min={0}
                max={100}
                value={form.vat_thue_cpc}
                onChange={e => setForm({ ...form, vat_thue_cpc: e.target.value })}
                placeholder="Theo mặc định hệ thống"
                className="h-9 mt-1"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Đơn giá Đen (VNĐ/bản)</span>
              <NumInput allowDecimal value={form.don_gia_bw} onChange={v => setForm({ ...form, don_gia_bw: v })} className="h-9 mt-1" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Đơn giá Màu (VNĐ/bản)</span>
              <NumInput allowDecimal value={form.don_gia_mau} onChange={v => setForm({ ...form, don_gia_mau: v })} className="h-9 mt-1" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Miễn phí Đen</span>
              <NumInput value={form.mien_phi_bw} onChange={v => setForm({ ...form, mien_phi_bw: v })} className="h-9 mt-1" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Miễn phí Màu</span>
              <NumInput value={form.mien_phi_mau} onChange={v => setForm({ ...form, mien_phi_mau: v })} className="h-9 mt-1" />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Card reader / option</span>
              <NumInput allowDecimal value={form.card_reader} onChange={v => setForm({ ...form, card_reader: v })} className="h-9 mt-1" />
            </label>
            <div className="md:col-span-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Tên DV thuê máy (trên HĐ)</span>
                <Input
                  value={form.ten_dv_thue_may}
                  onChange={e => setForm({ ...form, ten_dv_thue_may: e.target.value })}
                  className="h-9 mt-1"
                  placeholder="Trống = Dịch vụ thuê máy"
                />
                <span className="t3 text-slate-400">KHÔNG gõ tháng — hệ thống tự ghép kỳ.</span>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">Tên DV đầu đọc thẻ (trên HĐ)</span>
                <Input
                  value={form.ten_dv_dau_doc}
                  onChange={e => setForm({ ...form, ten_dv_dau_doc: e.target.value })}
                  className="h-9 mt-1"
                  placeholder="Trống = Dịch vụ đầu đọc thẻ"
                />
                <span className="t3 text-slate-400">Hệ thống tự ghép kỳ vào cuối.</span>
              </label>
            </div>
            <label className="block md:col-span-4">
              <span className="text-xs font-medium text-slate-500">Ghi chú</span>
              <Input value={form.ghi_chu} onChange={e => setForm({ ...form, ghi_chu: e.target.value })} className="h-9 mt-1" />
            </label>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-slate-100 flex justify-end gap-2 shrink-0">
          <Button variant="outline" onClick={onClose} className="h-9">
            Hủy
          </Button>
          <Button onClick={save} disabled={saving || !isKhungDirty} className="h-9 bg-blue-600 hover:bg-blue-700 gap-1.5">
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{saving ? 'Đang lưu…' : khung ? 'Cập nhật' : 'Tạo hợp đồng'}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
