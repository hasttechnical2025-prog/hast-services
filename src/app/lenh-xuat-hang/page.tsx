"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import DateField from "@/components/DateField"
import { useConfirm } from "@/components/ConfirmDialog"
import ThuTienPanel from "@/components/ThuTienPanel"
import { Badge, ClearFilters, MoneyInput, SearchInput, compareVi, fmtMoneyDec, parseDecMoney, useDirtyState } from "@/ui"
import { normDirtyText } from "@/lib/dirty-state"
import { INVOICE_MAX_DECIMALS, roundDec } from "@/lib/invoice-math"
import { resolveDefaultVat, vnTodayIso } from "@/lib/vat-config"
import { supabase } from "@/lib/supabase"
import { Plus, FileText, PenSquare, Trash2, X, Save, RefreshCw, LogOut, Package, Boxes, Send, List, LayoutGrid, Clock, FileDown, Users, KeyRound, Monitor, Download, ChevronUp, ChevronDown, Loader2 } from "lucide-react"

// Bỏ dấu + gộp khoảng trắng + lowercase (tìm kiếm kiểu Google: không dấu, không phân biệt hoa/thường).
const norm = (s: any) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim()
// Nhận diện ĐIỆN THOẠI (chặn trang Lệnh xuất — bắt buộc dùng PC). Không chặn khi thu nhỏ cửa sổ PC.
const isPhoneDevice = () => { if (typeof navigator === 'undefined') return false; return /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(navigator.userAgent || '') }

type KhachKD = {
  id: string; ten_khach_hang: string; dia_chi: string | null; ma_so_thue: string | null
  email_nhan_hd: string | null; so_hop_dong: string | null; ghi_chu: string | null
  nguoi_tao_id: string | null; nguon_cum_ma: string | null
  nguoi_tao?: { full_name: string } | null
}
type KhachCaps = { isAdmin: boolean; isManager: boolean; phamVi: string; quyen: string; canCreate: boolean; myId: string }
type KhachCum = { ma_khach_hang: string; ten_khach_hang: string; dia_chi: string | null; ma_so_thue: string | null; email_ke_toan: string | null }

// Lọc khách theo nhiều từ khóa (AND, không cần đúng thứ tự) trên tên + MST + địa chỉ; ưu tiên tên bắt đầu bằng từ khóa.
function filterKhach(list: KhachKD[], kw: string): KhachKD[] {
  const toks = norm(kw).split(' ').filter(Boolean)
  if (!toks.length) return list
  const scored = list.map(k => {
    const hay = norm([k.ten_khach_hang, k.ma_so_thue, k.dia_chi].filter(Boolean).join(' '))
    const ok = toks.every(t => hay.includes(t))
    if (!ok) return null
    const starts = norm(k.ten_khach_hang).startsWith(toks[0]) ? 0 : 1
    return { k, starts }
  }).filter(Boolean) as { k: KhachKD; starts: number }[]
  return scored.sort((a, b) => a.starts - b.starts || a.k.ten_khach_hang.localeCompare(b.k.ten_khach_hang)).map(x => x.k)
}
const canEditKhach = (r: KhachKD, caps: KhachCaps | null) => {
  if (!caps) return false
  if (caps.isAdmin) return true
  if (caps.isManager) return caps.phamVi === 'rieng' ? r.nguoi_tao_id === caps.myId : true
  if (caps.quyen === 'chi_sale_admin') return false
  return r.nguoi_tao_id === caps.myId
}

type HangHoa = { ma_hang: string; ten_hang: string; dvt: string | null; don_gia_niem_yet: number | null; hang: string | null; model: string | null; ghi_chu: string | null }

// Combobox tra DANH MỤC MÁY (chọn mã -> tự điền tên + đơn giá niêm yết); vẫn cho gõ tự do mã ngoài danh mục.
function MayCombo({ value, catalog, onChangeMa, onPick, inputClass }: {
  value: string; catalog: HangHoa[]
  onChangeMa: (ma: string) => void
  onPick: (it: HangHoa) => void
  inputClass?: string
}) {
  const [open, setOpen] = useState(false)
  const [kw, setKw] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [])
  // Dropdown dùng FIXED bám ô input -> không bị modal/overflow cắt. [[ui-dropdown-overflow-gotcha]]
  const place = () => { const r = boxRef.current?.getBoundingClientRect(); if (r) setPos({ top: r.bottom + 2, left: r.left, width: Math.max(r.width, 300) }) }
  const matches = useMemo(() => {
    const s = (kw || value).trim().toLowerCase()
    const list = Array.isArray(catalog) ? catalog : []
    if (!s) return list.slice(0, 30)
    return list.filter(it => String(it.ma_hang || '').toLowerCase().includes(s) || String(it.ten_hang || '').toLowerCase().includes(s)).slice(0, 30)
  }, [kw, value, catalog])
  return (
    <div ref={boxRef} className="relative">
      <Input value={value}
        onChange={e => { const v = e.target.value.toUpperCase(); onChangeMa(v); setKw(v); place(); setOpen(true) }}
        onFocus={() => { place(); setOpen(true) }} placeholder="Mã" className={`h-7 text-xs font-mono uppercase ${inputClass || ''}`} />
      {open && pos && matches.length > 0 && (
        <div className="fixed z-[80] max-h-56 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg text-xs" style={{ top: pos.top, left: pos.left, width: pos.width }}>
          {matches.map((it, i) => (
            <button key={i} type="button"
              onMouseDown={(e) => { e.preventDefault(); onPick(it); setOpen(false); setKw('') }}
              className="w-full text-left px-2 py-1.5 hover:bg-slate-100 flex items-center gap-2">
              <span className="font-mono font-semibold text-slate-800 shrink-0">{it.ma_hang}</span>
              <span className="text-slate-500 truncate">{it.ten_hang}</span>
              <span className="ml-auto text-[10px] text-slate-400 shrink-0">{Math.round(Number(it.don_gia_niem_yet) || 0).toLocaleString('vi-VN')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

type Line = { stt?: number; ma_hang: string; ten_hang: string; dvt: string; so_luong: number | string; don_gia: number | string; vat: number | string; ghi_chu?: string }
type Lenh = {
  id: string; so_lenh: string | null; ngay: string; ten_khach_hang: string; dia_chi: string | null; ma_so_thue: string | null
  email_nhan_hd?: string | null; id_kh_kinh_doanh?: string | null
  so_hop_dong: string | null
  nguoi_kinh_doanh_id: string | null; ghi_chu: string | null; trang_thai_hd: string
  so_hoa_don: string | null; ngay_xuat_hd: string | null; ly_do_tra?: string | null
  tren_kanban?: boolean
  da_thu?: number; cho_duyet?: number
  nguoi_kd?: { full_name: string } | null
  nguoi_bg?: { full_name: string } | null
  soct_lenh_xuat_ct?: Line[]
}

const fmtVnd = (n: any) => Math.round(Number(n) || 0).toLocaleString('vi-VN')
const fmtDate = (s?: string | null) => { if (!s) return ''; const p = String(s).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : '' }

const TT_LABEL: Record<string, { label: string; cls: string }> = {
  'Chờ xuất HĐ': { label: 'Chờ bàn giao', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  'Đang xử lý HĐ': { label: 'Đã bàn giao KT', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  'Đã lên hóa đơn': { label: 'Đã lên HĐ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  'Đã thanh toán': { label: 'Đã thanh toán', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
}

const emptyLine = (defaultVat = 8): Line => ({ ma_hang: '', ten_hang: '', dvt: 'Cái', so_luong: 1, don_gia: '', vat: defaultVat, ghi_chu: '' })

// Quản lý Danh mục Máy & Hàng hóa. Thêm/sửa/xóa chỉ khi isManager (sale_admin/admin); còn lại chỉ xem.
function CatalogManager({ catalog, setCatalog, isManager, hangOptions, onClose, onChanged, notify, inline = false }: {
  catalog: HangHoa[]; setCatalog: React.Dispatch<React.SetStateAction<HangHoa[]>>; isManager: boolean; hangOptions: string[]; onClose?: () => void; onChanged: () => void
  notify: (t: 'success' | 'error', m: string) => void; inline?: boolean
}) {
  const { confirm, confirmNode } = useConfirm()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const emptyF = { ma_hang: '', ten_hang: '', dvt: 'Cái', don_gia_niem_yet: '', hang: '' }
  const [f, setF] = useState(emptyF)
  const normCatalogSnap = (v: typeof emptyF) => {
    const rawGia = normDirtyText(v.don_gia_niem_yet)
    const parsedGia = rawGia ? parseDecMoney(rawGia) : 0
    return {
      ma_hang: normDirtyText(v.ma_hang).toUpperCase(),
      ten_hang: normDirtyText(v.ten_hang),
      dvt: normDirtyText(v.dvt) || 'Cái',
      don_gia_niem_yet: parsedGia != null && Number.isFinite(parsedGia) ? roundDec(parsedGia, INVOICE_MAX_DECIMALS) : rawGia,
      hang: normDirtyText(v.hang),
    }
  }
  const editDirty = useDirtyState(f, { normalize: normCatalogSnap })
  // Nhập hàng loạt (dán từ Excel) — có bước KIỂM TRA trước khi nhập
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [importing, setImporting] = useState(false)
  type PRow = { ma_hang: string; ten_hang: string; dvt: string; don_gia_niem_yet: number; status: 'ok' | 'err' | 'overwrite'; note: string }
  const [preview, setPreview] = useState<PRow[] | null>(null)
  const setBulk = (v: string) => { setBulkText(v); setPreview(null) }   // sửa nội dung -> phải kiểm tra lại
  const [sortField, setSortField] = useState('ma_hang')
  const [sortAsc, setSortAsc] = useState(true)
  const handleSort = (f: string) => { if (sortField === f) setSortAsc(p => !p); else { setSortField(f); setSortAsc(true) } }
  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase()
    if (!kw) return catalog
    return catalog.filter(c => [c.ma_hang, c.ten_hang, c.hang, c.model].filter(Boolean).join(' ').toLowerCase().includes(kw))
  }, [catalog, q])
  const list = useMemo(() => {
    const cmp = (a: any, b: any) => String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })
    const arr = [...filtered]
    arr.sort((a, b) => {
      let c = 0
      if (sortField === 'don_gia_niem_yet') c = (Number(a.don_gia_niem_yet) || 0) - (Number(b.don_gia_niem_yet) || 0)
      else if (sortField === 'ten_hang') c = cmp(a.ten_hang, b.ten_hang)
      else if (sortField === 'dvt') c = cmp(a.dvt, b.dvt)
      else if (sortField === 'hang') c = cmp(a.hang, b.hang)
      else c = cmp(a.ma_hang, b.ma_hang)
      if (c === 0) c = cmp(a.ma_hang, b.ma_hang)
      return sortAsc ? c : -c
    })
    return arr
  }, [filtered, sortField, sortAsc])
  const sortTh = (field: string, label: string, extra = '') => (
    <th onClick={() => handleSort(field)} className={`px-2.5 py-2 cursor-pointer select-none transition-colors hover:bg-slate-100 ${extra} ${sortField === field ? 'text-blue-600 bg-blue-50/60' : ''}`}>
      <span className={`inline-flex items-center gap-1 ${extra.includes('text-right') ? 'justify-end' : extra.includes('text-center') ? 'justify-center' : ''}`}>{label}{sortField === field && (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
    </th>
  )
  const reset = () => { setF(emptyF); setEditing(false); editDirty.setBaseline(null) }
  const pick = (c: HangHoa) => {
    const initial = { ma_hang: c.ma_hang, ten_hang: c.ten_hang, dvt: c.dvt || 'Cái', don_gia_niem_yet: c.don_gia_niem_yet != null ? String(c.don_gia_niem_yet) : '', hang: c.hang || '' }
    setEditing(true)
    setF(initial)
    editDirty.setBaseline(initial)
  }

  // Bóc tách dòng dán: "Mã ⇥ Tên ⇥ ĐVT ⇥ Đơn giá" (tab, hoặc nhiều dấu cách/; , ) + gắn trạng thái.
  const parseRows = (text: string): PRow[] => {
    const existing = new Set(catalog.map(c => String(c.ma_hang || '').toUpperCase()))
    const seen = new Set<string>()
    return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const c = l.split('\t').length > 1 ? l.split('\t') : l.split(/\s{2,}|;|,(?=\s)/)
      const ma = (c[0] || '').trim().toUpperCase()
      const ten = (c[1] || '').trim()
      const dvt = (c[2] || '').trim() || 'Cái'
      const parsedGia = parseDecMoney(String(c[3] || ''))
      const gia = parsedGia != null && parsedGia >= 0 ? roundDec(parsedGia, INVOICE_MAX_DECIMALS) : 0
      let status: PRow['status'] = 'ok'; let note = ''
      if (!ma || !ten) { status = 'err'; note = !ma ? 'Thiếu mã' : 'Thiếu tên' }
      else if (seen.has(ma)) { status = 'err'; note = 'Trùng mã trong danh sách dán' }
      else if (existing.has(ma)) { status = 'overwrite'; note = 'Đã có — sẽ ghi đè' }
      if (ma) seen.add(ma)
      return { ma_hang: ma, ten_hang: ten, dvt, don_gia_niem_yet: gia, status, note }
    })
  }
  const doCheck = () => {
    const rows = parseRows(bulkText)
    if (rows.length === 0) { notify('error', 'Chưa có dòng nào để kiểm tra'); return }
    setPreview(rows)
  }
  const doImport = async () => {
    const rows = (preview || []).filter(r => r.status !== 'err')
    if (rows.length === 0) { notify('error', 'Không có dòng hợp lệ để nhập'); return }
    setImporting(true)
    try {
      const res = await fetch('/api/admin/hang-hoa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: rows }) })
      const j = await res.json()
      if (res.ok) { notify('success', `Đã nhập ${j.count} mã`); setBulkText(''); setPreview(null); setBulkOpen(false); onChanged() }
      else notify('error', j.error || 'Lỗi import')
    } catch { notify('error', 'Lỗi kết nối') } finally { setImporting(false) }
  }
  const save = async () => {
    if (editing && !editDirty.isDirty) return
    if (!f.ma_hang.trim()) { notify('error', 'Nhập mã hàng'); return }
    if (!f.ten_hang.trim()) { notify('error', 'Nhập tên hàng'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/admin/hang-hoa', { method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
      const j = await res.json()
      if (res.ok) {
        // Cập nhật CỤC BỘ (không refetch toàn danh mục -> phản hồi tức thì, không "treo")
        const item: HangHoa = { ma_hang: f.ma_hang.trim().toUpperCase(), ten_hang: f.ten_hang.trim(), dvt: (f.dvt || '').trim() || 'Cái', don_gia_niem_yet: Number(f.don_gia_niem_yet) || 0, hang: (f.hang || '').trim() || null, model: null, ghi_chu: null }
        setCatalog(prev => editing ? prev.map(c => c.ma_hang === item.ma_hang ? { ...c, ...item, model: c.model, ghi_chu: c.ghi_chu } : c) : [...prev, item].sort((a, b) => String(a.ma_hang).localeCompare(String(b.ma_hang))))
        notify('success', editing ? 'Đã cập nhật mã' : 'Đã thêm mã'); reset()
      }
      else notify('error', j.error || 'Lỗi lưu')
    } catch { notify('error', 'Lỗi kết nối') } finally { setBusy(false) }
  }
  const del = async (ma: string) => {
    if (!(await confirm(`Xóa mã ${ma} khỏi danh mục?`))) return
    try {
      const res = await fetch(`/api/admin/hang-hoa?ma=${encodeURIComponent(ma)}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) { setCatalog(prev => prev.filter(c => c.ma_hang !== ma)); notify('success', 'Đã xóa mã') } else notify('error', j.error || 'Lỗi xóa')
    } catch { notify('error', 'Lỗi kết nối') }
  }
  const body = (
    <>
        <div className={inline ? 'space-y-4 text-xs' : 'p-5 overflow-y-auto space-y-4 flex-1 text-xs'}>
          {isManager && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-500 uppercase">{bulkOpen ? 'Nhập hàng loạt' : (editing ? 'Sửa mã' : 'Thêm mã')}</span>
                <button type="button" onClick={() => setBulkOpen(v => !v)} className="text-[11px] font-semibold text-blue-600 hover:underline">
                  {bulkOpen ? '— Đóng nhập hàng loạt' : '+ Nhập hàng loạt (dán từ Excel)'}
                </button>
              </div>

              {bulkOpen ? (
                <div className="bg-slate-50/80 p-3 rounded-lg border border-slate-200 space-y-2">
                  <p className="text-[11px] text-slate-500">Dán từ Excel, mỗi dòng: <b>Mã hàng ⇥ Tên hàng ⇥ ĐVT ⇥ Đơn giá</b> (ĐVT/Đơn giá bỏ trống cũng được). Bấm <b>Kiểm tra</b> trước, rồi <b>Nhập</b>. Trùng mã sẽ ghi đè.</p>
                  <textarea value={bulkText} onChange={e => setBulk(e.target.value)} rows={7}
                    placeholder={"1102RJ3AX.0G0\tMáy photo TASKalfa 5002i\tCái\t0\nTC10106.1G0\tMáy DC-V 3060CP\tCái\t0"}
                    className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-200" />
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="outline" onClick={doCheck} className="h-8 text-xs">Kiểm tra</Button>
                    <Button onClick={doImport} disabled={importing || !preview || preview.every(r => r.status === 'err')} className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white">{importing ? 'Đang nhập...' : 'Nhập danh sách'}</Button>
                  </div>

                  {preview && (() => {
                    const ok = preview.filter(r => r.status === 'ok').length
                    const ow = preview.filter(r => r.status === 'overwrite').length
                    const er = preview.filter(r => r.status === 'err').length
                    return (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap gap-2">
                          <Badge tone="emerald">Mới hợp lệ: {ok}</Badge>
                          <Badge tone="amber">Ghi đè: {ow}</Badge>
                          <Badge tone="rose">Lỗi (bỏ qua): {er}</Badge>
                        </div>
                        <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                          <table className="w-full text-left text-[11px] text-slate-600">
                            <thead className="bg-slate-100 text-slate-500 uppercase sticky top-0"><tr><th className="px-2 py-1">Mã</th><th className="px-2 py-1">Tên</th><th className="px-2 py-1 text-center">ĐVT</th><th className="px-2 py-1 text-right">Đơn giá</th><th className="px-2 py-1">Trạng thái</th></tr></thead>
                            <tbody className="divide-y divide-slate-100">
                              {preview.map((r, i) => (
                                <tr key={i} className={r.status === 'err' ? 'bg-rose-50/40' : r.status === 'overwrite' ? 'bg-amber-50/40' : ''}>
                                  <td className="px-2 py-1 font-mono font-semibold text-slate-800">{r.ma_hang || <span className="text-rose-500 italic">(trống)</span>}</td>
                                  <td className="px-2 py-1">{r.ten_hang || <span className="text-rose-500 italic">(trống)</span>}</td>
                                  <td className="px-2 py-1 text-center">{r.dvt}</td>
                                  <td className="px-2 py-1 text-right">{r.don_gia_niem_yet.toLocaleString('vi-VN')}</td>
                                  <td className="px-2 py-1">
                                    {r.status === 'ok' && <span className="text-emerald-600">✓ Mới</span>}
                                    {r.status === 'overwrite' && <span className="text-amber-600">↻ {r.note}</span>}
                                    {r.status === 'err' && <span className="text-rose-600">✕ {r.note}</span>}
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
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 bg-slate-50/80 p-3 rounded-lg border border-slate-200">
                  <div className="sm:col-span-3">
                    <label className="block text-slate-600 font-semibold mb-1">Mã hàng *</label>
                    <Input value={f.ma_hang} disabled={editing} onChange={e => setF({ ...f, ma_hang: e.target.value.toUpperCase() })} className="h-8 font-mono uppercase bg-white disabled:opacity-60" />
                  </div>
                  <div className="sm:col-span-7">
                    <label className="block text-slate-600 font-semibold mb-1">Tên hàng *</label>
                    <Input value={f.ten_hang} onChange={e => setF({ ...f, ten_hang: e.target.value })} className="h-8 bg-white" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-600 font-semibold mb-1">ĐVT</label>
                    <Input value={f.dvt} onChange={e => setF({ ...f, dvt: e.target.value })} className="h-8 bg-white text-center px-1" />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-slate-600 font-semibold mb-1">Hãng</label>
                    <select value={f.hang} onChange={e => setF({ ...f, hang: e.target.value })} className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200">
                      <option value="">— Chọn hãng —</option>
                      {f.hang && !hangOptions.includes(f.hang) && <option value={f.hang}>{f.hang}</option>}
                      {hangOptions.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-slate-600 font-semibold mb-1">Đơn giá niêm yết</label>
                    <MoneyInput value={f.don_gia_niem_yet} maxDecimals={INVOICE_MAX_DECIMALS} onChange={val => setF({ ...f, don_gia_niem_yet: val })} placeholder="0" className="h-8 text-xs text-right bg-white" />
                  </div>
                  <div className="sm:col-span-5 flex items-end gap-2">
                    <Button onClick={save} disabled={busy || (editing && !editDirty.isDirty)} className="h-8 flex-1 text-xs gap-1.5">
                      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{busy ? 'Đang lưu…' : editing ? 'Lưu' : 'Thêm'}</span>
                    </Button>
                    {editing && <Button variant="outline" onClick={reset} className="h-8 text-xs">Hủy</Button>}
                  </div>
                </div>
              )}
            </div>
          )}
          <SearchInput value={q} onChange={setQ} placeholder="Tìm mã / tên / hãng / model…" className="max-w-sm" />
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 text-[10.5px] font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>{sortTh('ma_hang', 'Mã')}{sortTh('ten_hang', 'Tên')}{sortTh('dvt', 'ĐVT', 'text-center')}{sortTh('don_gia_niem_yet', 'Đơn giá niêm yết', 'text-right')}{sortTh('hang', 'Hãng')}{isManager && <th className="px-2.5 py-2 text-center">Thao tác</th>}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.length === 0 ? (
                  <tr><td colSpan={isManager ? 6 : 5} className="px-4 py-6 text-center text-slate-400">Chưa có mã nào.</td></tr>
                ) : list.map(c => (
                  <tr key={c.ma_hang} className="hover:bg-slate-50">
                    <td className="px-2.5 py-1.5 font-mono font-medium text-slate-800">{c.ma_hang}</td>
                    <td className="px-2.5 py-1.5 font-medium text-slate-700">{c.ten_hang}</td>
                    <td className="px-2.5 py-1.5 text-center">{c.dvt || '—'}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtMoneyDec(Number(c.don_gia_niem_yet) || 0, INVOICE_MAX_DECIMALS)}</td>
                    <td className="px-2.5 py-1.5 text-[11px] text-slate-500">{c.hang || '—'}</td>
                    {isManager && <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                      <button onClick={() => pick(c)} title="Sửa" className="p-1 rounded text-amber-600 hover:bg-amber-50"><PenSquare className="w-4 h-4" /></button>
                      <button onClick={() => del(c.ma_hang)} title="Xóa" className="p-1 rounded text-rose-600 hover:bg-rose-50 ml-1"><Trash2 className="w-4 h-4" /></button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!isManager && <p className="text-[11px] text-slate-400">Chỉ quản lý kinh doanh được thêm/sửa danh mục.</p>}
        </div>
      {confirmNode}
    </>
  )
  if (inline) return body
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-[60] flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl my-6 flex flex-col max-h-[92vh] overflow-hidden border border-slate-200">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2"><Boxes className="w-5 h-5 text-blue-600" />Danh mục Máy &amp; Hàng hóa</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-5 h-5" /></button>
        </div>
        {body}
      </div>
    </div>
  )
}

// Bảng Kanban 4 cột (đọc-để-theo-dõi) trên trang KD. Dựng client-side từ list ĐÃ scope (NV=của mình,
// sale_admin=tất cả) — KHÔNG gọi endpoint ?kanban=1 (đó là bàn kế toán admin/kthc). sale_admin có nút
// "Bàn giao" ở cột 1; các cột 2/3/4 thuần theo dõi (kế toán thao tác bên /admin). Kéo-thả KHÔNG mở ở đây.
const KD_COLS: { key: string; title: string; head: string; dot: string }[] = [
  { key: 'Chờ xuất HĐ', title: '1. Chờ bàn giao', head: 'bg-slate-50 text-slate-600', dot: 'bg-slate-400' },
  { key: 'Đang xử lý HĐ', title: '2. Đã bàn giao KT', head: 'bg-amber-50 text-amber-700', dot: 'bg-amber-400' },
  { key: 'Đã lên hóa đơn', title: '3. Đã lên hóa đơn', head: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-400' },
  { key: 'Đã thanh toán', title: '4. Đã thanh toán', head: 'bg-indigo-50 text-indigo-700', dot: 'bg-indigo-400' },
]
function KanbanBoard({ rows, isManager, onOpen, onHandoverDrop }: { rows: Lenh[]; isManager: boolean; onOpen: (r: Lenh) => void; onHandoverDrop: (id: string) => void }) {
  const tong = (r: Lenh) => (r.soct_lenh_xuat_ct || []).reduce((s, l) => s + (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0), 0)
  const onKanban = rows.filter(r => r.tren_kanban)   // Kanban CHỈ hiện lệnh đã đẩy (Nháp nằm ở Danh sách)
  // Kéo nhanh: CHỈ sale_admin, CHỈ chiều cột 1 -> cột 2 (bàn giao); mọi chiều khác kế toán làm ở /admin.
  const isDropCol = (key: string) => key === 'Đang xử lý HĐ'
  const handleDrop = (e: React.DragEvent, key: string) => {
    e.preventDefault()
    if (!isManager || !isDropCol(key)) return
    try {
      const d = JSON.parse(e.dataTransfer.getData('text/plain') || '{}')
      if (d.state === 'Chờ xuất HĐ' && d.id) onHandoverDrop(d.id)
    } catch { /* bỏ qua drop lỗi */ }
  }
  return (
    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
      {KD_COLS.map(col => {
        const cards = onKanban.filter(r => (r.trang_thai_hd || 'Chờ xuất HĐ') === col.key)
        const canDrop = isManager && isDropCol(col.key)
        return (
          <div key={col.key} className="border border-slate-200 rounded-xl bg-white flex flex-col shadow-sm">
            <div className={`p-3 rounded-t-xl flex items-center gap-2 ${col.head}`}>
              <span className={`w-2 h-2 rounded-full ${col.dot}`} />
              <h3 className="text-xs font-semibold uppercase tracking-wider">{col.title.slice(3)}</h3>
              <span className="ml-auto text-xs font-semibold opacity-70">{cards.length}</span>
            </div>
            <div
              onDragOver={canDrop ? (e => e.preventDefault()) : undefined}
              onDrop={canDrop ? (e => handleDrop(e, col.key)) : undefined}
              className={`flex-1 p-2.5 space-y-2.5 bg-slate-50 min-h-[420px] max-h-[640px] overflow-y-auto rounded-b-xl ${canDrop ? 'transition-colors' : ''}`}>
              {cards.length === 0 ? (
                <div className="text-center py-10 text-[11px] text-slate-400 italic">{canDrop ? 'Kéo lệnh vào đây để bàn giao' : 'Trống'}</div>
              ) : cards.map(r => {
                const isCol1 = r.trang_thai_hd === 'Chờ xuất HĐ'
                const canDrag = isManager && isCol1
                return (
                  <div key={r.id} onClick={() => onOpen(r)}
                    draggable={canDrag}
                    onDragStart={canDrag ? (e => e.dataTransfer.setData('text/plain', JSON.stringify({ id: r.id, state: r.trang_thai_hd }))) : undefined}
                    className="bg-white border border-slate-200 rounded-lg p-2.5 shadow-xs hover:shadow-sm hover:bg-slate-50/60 transition cursor-pointer">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-mono font-medium text-slate-500">{r.so_lenh || '—'}</span>
                      <span className="text-[11px] text-slate-400 flex items-center gap-0.5"><Clock className="w-3 h-3" />{fmtDate(r.ngay)}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-800 leading-tight">{r.ten_khach_hang}</div>
                    {r.so_hop_dong && <div className="text-[11px] text-slate-400">HĐ: <span className="font-mono">{r.so_hop_dong}</span></div>}
                    {isManager && <div className="text-[11px] text-slate-500 mt-0.5">NV: {r.nguoi_kd?.full_name || '—'}</div>}
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">{(r.soct_lenh_xuat_ct || []).length} dòng</span>
                      <span className="text-sm font-semibold text-slate-800 tabular-nums">{fmtVnd(tong(r))} đ</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {r.so_hoa_don && <Badge tone="emerald" className="font-mono">HĐ {r.so_hoa_don}</Badge>}
                      {isCol1 && r.ly_do_tra && <Badge tone="rose" title={r.ly_do_tra}>⚠ KT trả lại</Badge>}
                      {!!r.da_thu && <Badge tone="emerald">Đã thu {fmtVnd(r.da_thu)}</Badge>}
                      {!!r.cho_duyet && <Badge tone="amber">Chờ duyệt {fmtVnd(r.cho_duyet)}</Badge>}
                    </div>
                    {isCol1 && r.ly_do_tra && <div className="mt-1 text-[11px] text-rose-600 leading-snug">{r.ly_do_tra}</div>}
                    {canDrag && <div className="mt-1.5 pt-1.5 border-t border-dashed border-slate-100 text-[10px] text-slate-400 flex items-center gap-1">⠿ Kéo sang cột 2 để bàn giao · bấm để xem</div>}
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// Modal chọn khách CỤM kỹ thuật (dùng chung cho "Lấy từ khách Kỹ thuật").
function CumModal({ onPick, onClose, notify }: { onPick: (c: KhachCum) => void; onClose: () => void; notify: (t: 'success' | 'error', m: string) => void }) {
  const [cum, setCum] = useState<KhachCum[] | null>(null)
  const [kw, setKw] = useState('')
  useEffect(() => {
    fetch('/api/admin/kh-kinh-doanh?cum=1').then(r => r.ok ? r.json() : { data: [] }).then(j => setCum(j.data || [])).catch(() => { notify('error', 'Lỗi tải khách kỹ thuật'); setCum([]) })
  }, [notify])
  const matches = useMemo(() => {
    const t = norm(kw).split(' ').filter(Boolean); const l = cum || []
    if (!t.length) return l.slice(0, 60)
    return l.filter(c => { const h = norm([c.ten_khach_hang, c.ma_so_thue, c.dia_chi].filter(Boolean).join(' ')); return t.every(x => h.includes(x)) }).slice(0, 60)
  }, [cum, kw])
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-[80] flex items-center justify-center p-3">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl my-6 flex flex-col max-h-[85vh] overflow-hidden border border-slate-200" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <h3 className="text-base font-semibold text-slate-800">Lấy từ khách Kỹ thuật (cụm)</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
          <SearchInput value={kw} onChange={setKw} placeholder="Tìm tên khách / MST / địa chỉ…" className="w-full" />
          {cum === null ? <p className="text-center text-slate-400 py-6">Đang tải…</p> : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 text-[11px] font-semibold uppercase border-b border-slate-200"><tr><th className="px-2.5 py-2">Tên khách</th><th className="px-2.5 py-2">MST</th><th className="px-2.5 py-2">Địa chỉ</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {matches.length === 0 ? <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-400">Không có cụm khớp.</td></tr>
                    : matches.map(c => (
                      <tr key={c.ma_khach_hang} className="hover:bg-blue-50/60 cursor-pointer" onClick={() => onPick(c)}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-800">{c.ten_khach_hang}</td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px]">{c.ma_so_thue || '—'}</td>
                        <td className="px-2.5 py-1.5 text-[11px] text-slate-500 truncate max-w-[260px]">{c.dia_chi || '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// Picker chọn khách KD cho FORM TẠO LỆNH: tìm kiểu Google + thêm nhanh + lấy từ kỹ thuật (tự tạo & chọn).
function KhachPicker({ khList, caps, notify, onReload, onPick, onClose }: {
  khList: KhachKD[]; caps: KhachCaps | null; notify: (t: 'success' | 'error', m: string) => void
  onReload: () => void; onPick: (k: KhachKD) => void; onClose: () => void
}) {
  const [kw, setKw] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [showCum, setShowCum] = useState(false)
  const [busy, setBusy] = useState(false)
  const [nf, setNf] = useState({ ten_khach_hang: '', dia_chi: '', ma_so_thue: '', email_nhan_hd: '', so_hop_dong: '' })
  const matches = useMemo(() => filterKhach(khList, kw).slice(0, 60), [khList, kw])
  const createPick = async (payload: any) => {
    setBusy(true)
    try {
      const r = await fetch('/api/admin/kh-kinh-doanh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await r.json()
      if (!r.ok) { notify('error', j.error || 'Lỗi lưu khách'); return null }
      notify('success', 'Đã thêm khách'); onReload(); return j.data as KhachKD
    } catch { notify('error', 'Lỗi kết nối'); return null } finally { setBusy(false) }
  }
  const pickCum = async (c: KhachCum) => {
    setShowCum(false)
    const mst = (c.ma_so_thue || '').trim()
    if (mst) { const ex = khList.find(k => (k.ma_so_thue || '').trim() === mst); if (ex) { notify('success', 'Khách này đã có — đã chọn bản hiện có.'); onPick(ex); onClose(); return } }
    const created = await createPick({ ten_khach_hang: c.ten_khach_hang, dia_chi: c.dia_chi || '', ma_so_thue: mst, email_nhan_hd: c.email_ke_toan || '', nguon_cum_ma: c.ma_khach_hang })
    if (created) { onPick(created); onClose() }
  }
  const saveNew = async () => {
    if (!nf.ten_khach_hang.trim()) { notify('error', 'Nhập tên khách'); return }
    const created = await createPick({ ...nf })
    if (created) { onPick(created); onClose() }
  }
  return (
    <div className="fixed inset-0 bg-slate-900/60 z-[75] flex items-center justify-center p-3">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl my-6 flex flex-col max-h-[88vh] overflow-hidden border border-slate-200" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2"><Users className="w-5 h-5 text-blue-600" />Chọn khách hàng</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <SearchInput value={kw} onChange={setKw} placeholder="Tìm tên / MST / địa chỉ…" className="flex-1 min-w-[200px]" />
            {caps?.canCreate && <Button variant="outline" onClick={() => setShowNew(v => !v)} className="h-9 text-xs gap-1"><Plus className="w-4 h-4" /> Khách mới</Button>}
            {caps?.canCreate && <Button variant="outline" onClick={() => setShowCum(true)} className="h-9 text-xs gap-1"><Download className="w-4 h-4" /> Lấy từ khách Kỹ thuật</Button>}
          </div>
          {showNew && caps?.canCreate && (
            <div className="bg-slate-50/80 p-3 rounded-lg border border-slate-200 grid grid-cols-2 gap-2">
              <div className="col-span-2"><label className="block text-slate-600 font-semibold mb-1">Tên khách <span className="text-rose-500">*</span></label><Input value={nf.ten_khach_hang} onChange={e => setNf({ ...nf, ten_khach_hang: e.target.value })} className="h-8 bg-white" /></div>
              <div className="col-span-2"><label className="block text-slate-600 font-semibold mb-1">Địa chỉ</label><Input value={nf.dia_chi} onChange={e => setNf({ ...nf, dia_chi: e.target.value })} className="h-8 bg-white" /></div>
              <div><label className="block text-slate-600 font-semibold mb-1">MST</label><Input value={nf.ma_so_thue} onChange={e => setNf({ ...nf, ma_so_thue: e.target.value })} className="h-8 font-mono bg-white" /></div>
              <div><label className="block text-slate-600 font-semibold mb-1">Email nhận HĐ</label><Input value={nf.email_nhan_hd} onChange={e => setNf({ ...nf, email_nhan_hd: e.target.value })} className="h-8 bg-white" /></div>
              <div className="col-span-2 flex justify-end"><Button onClick={saveNew} disabled={busy} className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white">{busy ? 'Đang lưu…' : 'Lưu & chọn'}</Button></div>
            </div>
          )}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 text-[11px] font-semibold uppercase border-b border-slate-200"><tr><th className="px-2.5 py-2">Tên khách</th><th className="px-2.5 py-2">MST</th><th className="px-2.5 py-2">Địa chỉ</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {matches.length === 0 ? <tr><td colSpan={3} className="px-4 py-6 text-center text-slate-400">Không có khách khớp.</td></tr>
                  : matches.map(k => (
                    <tr key={k.id} className="hover:bg-blue-50/60 cursor-pointer" onClick={() => { onPick(k); onClose() }}>
                      <td className="px-2.5 py-1.5 font-medium text-slate-800">{k.ten_khach_hang}</td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px]">{k.ma_so_thue || '—'}</td>
                      <td className="px-2.5 py-1.5 text-[11px] text-slate-500 truncate max-w-[260px]">{k.dia_chi || '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {showCum && <CumModal notify={notify} onClose={() => setShowCum(false)} onPick={pickCum} />}
    </div>
  )
}

// Tab Danh mục › Khách hàng: quản lý CRUD + soft-delete + lấy từ kỹ thuật (prefill để duyệt rồi lưu).
function KhachManager({ khList, caps, notify, onReload }: { khList: KhachKD[]; caps: KhachCaps | null; notify: (t: 'success' | 'error', m: string) => void; onReload: () => void }) {
  const { confirm, confirmNode } = useConfirm()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showCum, setShowCum] = useState(false)
  const emptyF = { ten_khach_hang: '', dia_chi: '', ma_so_thue: '', email_nhan_hd: '', so_hop_dong: '', ghi_chu: '' }
  const [f, setF] = useState(emptyF)
  const khachDirty = useDirtyState(f)
  const reset = () => { setF(emptyF); setEditing(null); khachDirty.setBaseline(null) }
  const [sortField, setSortField] = useState('ten')
  const [sortAsc, setSortAsc] = useState(true)
  const handleSort = (f: string) => { if (sortField === f) setSortAsc(p => !p); else { setSortField(f); setSortAsc(true) } }
  const filtered = useMemo(() => filterKhach(khList, q), [khList, q])
  const list = useMemo(() => {
    const cmp = (a: any, b: any) => String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })
    const arr = [...filtered]
    arr.sort((a, b) => {
      let c = 0
      if (sortField === 'ten') c = cmp(a.ten_khach_hang, b.ten_khach_hang)
      else if (sortField === 'mst') c = cmp(a.ma_so_thue, b.ma_so_thue)
      else if (sortField === 'dia_chi') c = cmp(a.dia_chi, b.dia_chi)
      else if (sortField === 'email') c = cmp(a.email_nhan_hd, b.email_nhan_hd)
      else if (sortField === 'nv') c = cmp(a.nguoi_tao?.full_name, b.nguoi_tao?.full_name)
      if (c === 0) c = cmp(a.ten_khach_hang, b.ten_khach_hang)
      return sortAsc ? c : -c
    })
    return arr
  }, [filtered, sortField, sortAsc])
  const sortTh = (field: string, label: string, extra = '') => (
    <th onClick={() => handleSort(field)} className={`px-2.5 py-2 cursor-pointer select-none transition-colors hover:bg-slate-100 ${extra} ${sortField === field ? 'text-blue-600 bg-blue-50/60' : ''}`}>
      <span className="inline-flex items-center gap-1">{label}{sortField === field && (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
    </th>
  )
  const pick = (k: KhachKD) => {
    const initial = { ten_khach_hang: k.ten_khach_hang, dia_chi: k.dia_chi || '', ma_so_thue: k.ma_so_thue || '', email_nhan_hd: k.email_nhan_hd || '', so_hop_dong: k.so_hop_dong || '', ghi_chu: k.ghi_chu || '' }
    setEditing(k.id)
    setF(initial)
    khachDirty.setBaseline(initial)
  }
  const save = async () => {
    if (editing && !khachDirty.isDirty) return
    if (!f.ten_khach_hang.trim()) { notify('error', 'Nhập tên khách'); return }
    setBusy(true)
    try {
      const r = await fetch('/api/admin/kh-kinh-doanh', { method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editing ? { id: editing, ...f } : f) })
      const j = await r.json()
      if (!r.ok) { notify('error', j.error || 'Lỗi lưu'); return }
      notify('success', editing ? 'Đã cập nhật khách' : 'Đã thêm khách'); reset(); onReload()
    } catch { notify('error', 'Lỗi kết nối') } finally { setBusy(false) }
  }
  const hide = async (k: KhachKD) => {
    if (!(await confirm(`Ẩn khách "${k.ten_khach_hang}" khỏi danh mục? (lệnh cũ vẫn giữ thông tin)`, { confirmLabel: 'Ẩn khách' }))) return
    try {
      const r = await fetch(`/api/admin/kh-kinh-doanh?id=${k.id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok) { notify('error', j.error || 'Lỗi ẩn'); return }
      notify('success', 'Đã ẩn khách'); if (editing === k.id) reset(); onReload()
    } catch { notify('error', 'Lỗi kết nối') }
  }
  return (
    <div className="space-y-4 text-xs">
      {caps?.canCreate && (
        <div className="bg-slate-50/80 p-3 rounded-lg border border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-500 uppercase">{editing ? 'Sửa khách' : 'Thêm khách'}</span>
            <Button variant="outline" onClick={() => setShowCum(true)} className="h-7 text-[11px] gap-1"><Download className="w-3.5 h-3.5" /> Lấy từ khách Kỹ thuật</Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5"><label className="block text-slate-600 font-semibold mb-1">Tên khách *</label><Input value={f.ten_khach_hang} onChange={e => setF({ ...f, ten_khach_hang: e.target.value })} className="h-8 bg-white" /></div>
            <div className="sm:col-span-4"><label className="block text-slate-600 font-semibold mb-1">MST</label><Input value={f.ma_so_thue} onChange={e => setF({ ...f, ma_so_thue: e.target.value })} className="h-8 font-mono bg-white" /></div>
            <div className="sm:col-span-3"><label className="block text-slate-600 font-semibold mb-1">Số HĐ</label><Input value={f.so_hop_dong} onChange={e => setF({ ...f, so_hop_dong: e.target.value })} className="h-8 bg-white" /></div>
            <div className="sm:col-span-7"><label className="block text-slate-600 font-semibold mb-1">Địa chỉ</label><Input value={f.dia_chi} onChange={e => setF({ ...f, dia_chi: e.target.value })} className="h-8 bg-white" /></div>
            <div className="sm:col-span-5"><label className="block text-slate-600 font-semibold mb-1">Email nhận HĐ</label><Input value={f.email_nhan_hd} onChange={e => setF({ ...f, email_nhan_hd: e.target.value })} className="h-8 bg-white" /></div>
            <div className="sm:col-span-12 flex items-center gap-2 justify-end">
              {editing && <Button variant="outline" onClick={reset} className="h-8 text-xs">Hủy</Button>}
              <Button onClick={save} disabled={busy || (Boolean(editing) && !khachDirty.isDirty)} className="h-8 text-xs gap-1.5">
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busy ? 'Đang lưu…' : (editing ? 'Lưu' : 'Thêm khách')}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
      <SearchInput value={q} onChange={setQ} placeholder="Tìm tên / MST / địa chỉ…" className="max-w-sm" />
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 text-[10.5px] font-semibold uppercase tracking-wider border-b border-slate-200"><tr>{sortTh('ten', 'Tên khách')}{sortTh('mst', 'MST')}{sortTh('dia_chi', 'Địa chỉ')}{sortTh('email', 'Email')}{caps?.isManager && sortTh('nv', 'NV tạo')}<th className="px-2.5 py-2 text-center">Thao tác</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {list.length === 0 ? <tr><td colSpan={caps?.isManager ? 6 : 5} className="px-4 py-6 text-center text-slate-400">Chưa có khách nào.</td></tr>
              : list.map(k => (
                <tr key={k.id} className="hover:bg-slate-50">
                  <td className="px-2.5 py-1.5 font-medium text-slate-800">
                    <span>{k.ten_khach_hang}</span>
                    {k.nguon_cum_ma && <Badge tone="violet" className="ml-1.5" title="Lấy từ khách kỹ thuật">KT</Badge>}
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-[11px]">{k.ma_so_thue || '—'}</td>
                  <td className="px-2.5 py-1.5 text-[11px] text-slate-500 truncate max-w-[220px]">{k.dia_chi || '—'}</td>
                  <td className="px-2.5 py-1.5 text-[11px] text-slate-500">{k.email_nhan_hd || '—'}</td>
                  {caps?.isManager && <td className="px-2.5 py-1.5 text-[11px] text-slate-500">{k.nguoi_tao?.full_name || '—'}</td>}
                  <td className="px-2.5 py-1.5 text-center whitespace-nowrap">
                    {canEditKhach(k, caps) ? (
                      <>
                        <button onClick={() => pick(k)} title="Sửa" className="p-1 rounded text-amber-600 hover:bg-amber-50"><PenSquare className="w-4 h-4" /></button>
                        <button onClick={() => hide(k)} title="Ẩn" className="p-1 rounded text-rose-600 hover:bg-rose-50 ml-1"><Trash2 className="w-4 h-4" /></button>
                      </>
                    ) : <span className="text-[10px] text-slate-300">—</span>}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {!caps?.canCreate && <p className="text-[11px] text-slate-400">Chỉ quản lý kinh doanh được thêm/sửa khách. Bạn vẫn chọn được khách khi tạo lệnh.</p>}
      {showCum && <CumModal notify={notify} onClose={() => setShowCum(false)} onPick={(c) => { setShowCum(false); setEditing(null); setF({ ten_khach_hang: c.ten_khach_hang, dia_chi: c.dia_chi || '', ma_so_thue: c.ma_so_thue || '', email_nhan_hd: c.email_ke_toan || '', so_hop_dong: '', ghi_chu: '' }); notify('success', 'Đã điền từ khách kỹ thuật — kiểm tra rồi bấm Thêm khách.') }} />}
      {confirmNode}
    </div>
  )
}

// Tab Hệ thống: đổi mật khẩu (giống kỹ thuật). Đổi xong -> server xóa phiên -> về "/".
function ChangePwTab({ notify }: { notify: (t: 'success' | 'error', m: string) => void }) {
  const [oldPw, setOldPw] = useState(''); const [np, setNp] = useState(''); const [np2, setNp2] = useState(''); const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!oldPw || !np) return notify('error', 'Nhập đủ mật khẩu cũ và mới')
    if (np.length < 6) return notify('error', 'Mật khẩu mới tối thiểu 6 ký tự')
    if (np !== np2) return notify('error', 'Xác nhận mật khẩu mới không khớp')
    setBusy(true)
    try {
      const r = await fetch('/api/auth/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ old_password: oldPw, new_password: np }) })
      const j = await r.json()
      if (!r.ok) { notify('error', j.error || 'Đổi mật khẩu thất bại'); return }
      notify('success', 'Đã đổi mật khẩu. Đăng nhập lại…')
      setTimeout(() => { window.location.href = '/' }, 1500)
    } catch { notify('error', 'Lỗi kết nối') } finally { setBusy(false) }
  }
  const cls = "w-full h-10 px-3 rounded-md border border-slate-200 text-sm outline-none focus:ring-2 focus:ring-blue-500"
  return (
    <div className="max-w-sm space-y-3">
      <h3 className="text-sm font-semibold text-slate-700 flex items-center gap-2"><KeyRound className="w-4 h-4 text-blue-600" /> Đổi mật khẩu</h3>
      <input type="password" placeholder="Mật khẩu hiện tại" value={oldPw} onChange={e => setOldPw(e.target.value)} className={cls} />
      <input type="password" placeholder="Mật khẩu mới (≥ 6 ký tự)" value={np} onChange={e => setNp(e.target.value)} className={cls} />
      <input type="password" placeholder="Nhập lại mật khẩu mới" value={np2} onChange={e => setNp2(e.target.value)} className={cls} />
      <Button onClick={save} disabled={busy} className="h-10 px-4 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold">{busy ? 'Đang lưu…' : 'Đổi mật khẩu'}</Button>
      <p className="text-[11px] text-slate-400">Đổi xong sẽ đăng xuất để đăng nhập lại.</p>
    </div>
  )
}

export default function LenhXuatHangPage() {
  const { confirm, confirmNode } = useConfirm()
  const [me, setMe] = useState<{ id?: string; full_name: string; role: string } | null>(null)
  const [appCfg, setAppCfg] = useState<Record<string, string>>({})
  const [authErr, setAuthErr] = useState(false)       // đã đăng nhập nhưng SAI vai trò
  const [needLogin, setNeedLogin] = useState(false)   // chưa đăng nhập -> hiện form
  const [loginForm, setLoginForm] = useState({ username: '', password: '' })
  const [loginLoading, setLoginLoading] = useState(false)
  const [rows, setRows] = useState<Lenh[]>([])
  const [isManager, setIsManager] = useState(false)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [sortField, setSortField] = useState<'ngay' | 'khach' | 'nv' | 'so_dong' | 'tong' | 'trang_thai'>('ngay')
  const [sortAsc, setSortAsc] = useState(false)
  const [tab, setTab] = useState<'lenh' | 'danhmuc' | 'kanban' | 'hethong'>('lenh')
  const [dmSub, setDmSub] = useState<'khach' | 'may'>('khach')
  const [isMobile, setIsMobile] = useState(false)
  // Danh mục khách KD
  const [khList, setKhList] = useState<KhachKD[]>([])
  const [khCaps, setKhCaps] = useState<KhachCaps | null>(null)
  const [showKhachPicker, setShowKhachPicker] = useState(false)
  const [note, setNote] = useState<{ t: 'success' | 'error'; m: string } | null>(null)
  const notify = (t: 'success' | 'error', m: string) => { setNote({ t, m }); setTimeout(() => setNote(null), 3500) }

  // Modal
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({ so_lenh: '', ngay: new Date().toISOString().slice(0, 10), ten_khach_hang: '', dia_chi: '', ma_so_thue: '', email_nhan_hd: '', so_hop_dong: '', ghi_chu: '', id_kh_kinh_doanh: '' })
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()])
  const [delTarget, setDelTarget] = useState<Lenh | null>(null)
  const [handoverTarget, setHandoverTarget] = useState<Lenh | null>(null) // sale_admin bàn giao lệnh cho kế toán
  const [handing, setHanding] = useState(false)
  const [pushTarget, setPushTarget] = useState<Lenh | null>(null)   // đẩy lệnh Nháp lên Kanban
  const [recallTarget, setRecallTarget] = useState<Lenh | null>(null) // sale_admin thu hồi lệnh về Nháp
  const [detail, setDetail] = useState<Lenh | null>(null)           // modal xem chi tiết read-only (Kanban)
  const [acting, setActing] = useState(false)

  // Danh mục máy & hàng hóa (vlookup dòng hàng) + màn quản lý
  const [catalog, setCatalog] = useState<HangHoa[]>([])
  const [hangOptions, setHangOptions] = useState<string[]>([])
  const loadCatalog = useCallback(() => {
    fetch('/api/admin/hang-hoa').then(r => r.ok ? r.json() : { data: [] }).then(j => setCatalog(j.data || [])).catch(() => {})
    fetch('/api/admin/danh-muc?nhom=hang').then(r => r.ok ? r.json() : { data: [] })
      .then(j => setHangOptions((j.data || []).filter((d: any) => d.active).sort((a: any, b: any) => (a.thu_tu || 0) - (b.thu_tu || 0)).map((d: any) => d.gia_tri)))
      .catch(() => {})
  }, [])

  const loadKhach = useCallback(() => {
    fetch('/api/admin/kh-kinh-doanh').then(r => r.ok ? r.json() : { data: [] }).then(j => { setKhList(j.data || []); if (j.caps) setKhCaps(j.caps) }).catch(() => {})
  }, [])

  // Chặn điện thoại (bắt buộc dùng PC để tạo tài khoản/thao tác lệnh xuất).
  useEffect(() => { setIsMobile(isPhoneDevice()) }, [])

  useEffect(() => {
    fetch('/api/auth/me').then(r => r.ok ? r.json() : Promise.reject()).then(j => {
      const u = j.data
      if (!u) { setNeedLogin(true); return }                                   // chưa đăng nhập -> form
      if (!['kinh_doanh', 'admin'].includes(u.role)) { setAuthErr(true); return } // sai vai trò
      setMe(u)
    }).catch(() => setNeedLogin(true))   // 401 = chưa đăng nhập
  }, [])

  // Đăng nhập ngay trên trang KD (dùng chung endpoint /api/admin/login — set cookie httpOnly).
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginLoading(true)
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(loginForm) })
      const j = await res.json()
      if (!res.ok) { notify('error', j.error || 'Đăng nhập thất bại'); return }
      const u = j.data
      if (!u || !['kinh_doanh', 'admin'].includes(u.role)) {
        notify('error', 'Tài khoản này không thuộc phòng Kinh doanh.'); return
      }
      setLoginForm({ username: '', password: '' })
      setNeedLogin(false); setAuthErr(false); setMe(u)
    } catch { notify('error', 'Lỗi kết nối') } finally { setLoginLoading(false) }
  }

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat')
      const j = await res.json()
      if (res.ok) { setRows(j.data || []); setIsManager(!!j.isManager) }
      else notify('error', j.error || 'Lỗi tải danh sách')
    } catch { notify('error', 'Lỗi kết nối') } finally { setLoading(false) }
  }, [])
  useEffect(() => {
    if (!me) return
    load()
    loadCatalog()
    loadKhach()
    fetch('/api/admin/cau-hinh')
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j?.data) setAppCfg(j.data) })
      .catch(() => {})
  }, [me, load, loadCatalog, loadKhach])

  // Realtime: kthc lên HĐ / thu tiền / trả lại lệnh -> bàn Kanban KD tự cập nhật (topic riêng soct_lenhxuat).
  useEffect(() => {
    if (!me) return
    const ch = supabase.channel('soct_lenhxuat').on('broadcast', { event: 'changed' }, () => { load() }).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me, load])

  const filtered = useMemo(() => {
    const kw = norm(q)
    if (!kw) return rows
    return rows.filter(r => norm([r.so_lenh, r.ten_khach_hang, r.so_hop_dong, r.so_hoa_don, r.nguoi_kd?.full_name].filter(Boolean).join(' ')).includes(kw))
  }, [rows, q])

  const cardTong = (r: Lenh) => (r.soct_lenh_xuat_ct || []).reduce((s, l) => s + (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0), 0)

  const handleLenhSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc(p => !p)
    else { setSortField(field); setSortAsc(field === 'ngay' || field === 'tong' ? false : true) }
  }

  const sortedRows = useMemo(() => {
    const arr = [...filtered]
    arr.sort((a, b) => {
      let c = 0
      if (sortField === 'ngay') c = String(a.ngay || '').localeCompare(String(b.ngay || '')) || String(a.so_lenh || '').localeCompare(String(b.so_lenh || ''))
      else if (sortField === 'khach') c = compareVi(a.ten_khach_hang || '', b.ten_khach_hang || '')
      else if (sortField === 'nv') c = compareVi(a.nguoi_kd?.full_name || '', b.nguoi_kd?.full_name || '')
      else if (sortField === 'so_dong') c = (a.soct_lenh_xuat_ct?.length || 0) - (b.soct_lenh_xuat_ct?.length || 0)
      else if (sortField === 'tong') c = cardTong(a) - cardTong(b)
      else if (sortField === 'trang_thai') {
        const la = !a.tren_kanban ? '0-Nháp' : `1-${a.trang_thai_hd || ''}`
        const lb = !b.tren_kanban ? '0-Nháp' : `1-${b.trang_thai_hd || ''}`
        c = compareVi(la, lb)
      }
      if (c === 0) c = String(b.ngay || '').localeCompare(String(a.ngay || ''))
      return sortAsc ? c : -c
    })
    return arr
  }, [filtered, sortField, sortAsc])

  const lenhSortTh = (field: typeof sortField, label: string, align = 'text-left') => (
    <th
      onClick={() => handleLenhSort(field)}
      className={`px-3 py-2.5 cursor-pointer select-none transition-colors hover:bg-slate-100 whitespace-nowrap ${align} ${sortField === field ? 'text-blue-600 bg-blue-50/60' : ''}`}
    >
      <span className={`inline-flex items-center gap-1 ${align === 'text-right' ? 'justify-end' : align === 'text-center' ? 'justify-center' : ''}`}>
        {label}
        {sortField === field && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
      </span>
    </th>
  )

  const lineTotal = (l: Line) => (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0)
  const formTong = lines.reduce((s, l) => s + lineTotal(l), 0)

  const buildLenhSnap = (f: typeof form, list: Line[]) => ({
    ngay: normDirtyText(f.ngay),
    ten_khach_hang: normDirtyText(f.ten_khach_hang),
    dia_chi: normDirtyText(f.dia_chi),
    ma_so_thue: normDirtyText(f.ma_so_thue),
    email_nhan_hd: normDirtyText(f.email_nhan_hd),
    so_hop_dong: normDirtyText(f.so_hop_dong),
    ghi_chu: normDirtyText(f.ghi_chu),
    id_kh_kinh_doanh: normDirtyText(f.id_kh_kinh_doanh),
    lines: list
      .filter((l) => normDirtyText(l.ma_hang) || normDirtyText(l.ten_hang))
      .map((l) => ({
        ma_hang: normDirtyText(l.ma_hang).toUpperCase(),
        ten_hang: normDirtyText(l.ten_hang),
        dvt: normDirtyText(l.dvt) || 'Cái',
        so_luong: String(l.so_luong ?? '').trim(),
        don_gia: String(l.don_gia ?? '').trim(),
        vat: String(l.vat ?? '').trim(),
        ghi_chu: normDirtyText(l.ghi_chu),
      })),
  })
  const lenhSnap = useMemo(() => buildLenhSnap(form, lines), [form, lines])
  const lenhDirty = useDirtyState(lenhSnap)

  // Xin số lệnh gợi ý (YYMMDD-xx) theo ngày lập -> điền vào ô (readonly). Server cấp lại lúc lưu.
  const fetchNextLenh = (ngay: string) => {
    fetch(`/api/admin/lenh-xuat?next_lenh=${encodeURIComponent(ngay || '')}`)
      .then(r => r.ok ? r.json() : null).then(j => { if (j?.next_so_lenh) setForm(f => ({ ...f, so_lenh: j.next_so_lenh })) }).catch(() => {})
  }
  const openCreate = () => {
    setEditingId(null)
    const ngay = vnTodayIso()
    const defVat = resolveDefaultVat(appCfg, ngay)
    const initForm = { so_lenh: '…', ngay, ten_khach_hang: '', dia_chi: '', ma_so_thue: '', email_nhan_hd: '', so_hop_dong: '', ghi_chu: '', id_kh_kinh_doanh: '' }
    const initLines = [emptyLine(defVat), emptyLine(defVat)]
    setForm(initForm)
    setLines(initLines)
    lenhDirty.setBaseline(buildLenhSnap(initForm, initLines))
    setOpen(true)
    fetchNextLenh(ngay)
  }
  const openEdit = async (r: Lenh) => {
    setEditingId(r.id)
    const ngay = r.ngay ? r.ngay.slice(0, 10) : vnTodayIso()
    const defVat = resolveDefaultVat(appCfg, ngay)
    const initForm = { so_lenh: r.so_lenh || '', ngay, ten_khach_hang: r.ten_khach_hang || '', dia_chi: r.dia_chi || '', ma_so_thue: r.ma_so_thue || '', email_nhan_hd: r.email_nhan_hd || '', so_hop_dong: r.so_hop_dong || '', ghi_chu: r.ghi_chu || '', id_kh_kinh_doanh: r.id_kh_kinh_doanh || '' }
    setForm(initForm)
    let list: Line[] = [emptyLine(defVat), emptyLine(defVat)]
    try {
      const res = await fetch(`/api/admin/lenh-xuat?id=${r.id}`)
      const j = await res.json()
      const ct: Line[] = (res.ok && j.data?.soct_lenh_xuat_ct) ? j.data.soct_lenh_xuat_ct : []
      list = ct.map(c => ({ ma_hang: c.ma_hang || '', ten_hang: c.ten_hang || '', dvt: c.dvt || 'Cái', so_luong: c.so_luong ?? '', don_gia: c.don_gia ?? '', vat: c.vat ?? defVat, ghi_chu: (c as any).ghi_chu || '' }))
      while (list.length < 2) list.push(emptyLine(defVat))
    } catch { list = [emptyLine(defVat), emptyLine(defVat)] }
    setLines(list)
    lenhDirty.setBaseline(buildLenhSnap(initForm, list))
    setOpen(true)
  }
  const requestCloseLenhModal = async () => {
    if (submitting) return
    if (lenhDirty.isDirty) {
      const ok = await confirm(
        'Lệnh xuất hàng đang có thay đổi chưa lưu.\n\nBạn chắc chắn muốn đóng và bỏ các nội dung vừa chỉnh sửa?',
        { confirmLabel: 'Đóng bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    setOpen(false)
  }
  const updLine = (i: number, k: keyof Line, v: any) => setLines(prev => { const n = [...prev]; n[i] = { ...n[i], [k]: v }; return n })
  const addLine = () => setLines(prev => [...prev, emptyLine(resolveDefaultVat(appCfg, form.ngay))])
  const rmLine = (i: number) => setLines(prev => prev.filter((_, idx) => idx !== i))

  const save = async () => {
    if (editingId && !lenhDirty.isDirty) return
    if (!form.ten_khach_hang.trim()) { notify('error', 'Vui lòng nhập tên khách hàng'); return }
    setSubmitting(true)
    try {
      const payload = { ...(editingId ? { id: editingId } : {}), ...form, lines }
      const res = await fetch('/api/admin/lenh-xuat', { method: editingId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await res.json()
      if (res.ok) { notify('success', editingId ? 'Đã cập nhật lệnh' : 'Đã tạo lệnh xuất hàng'); setOpen(false); load() }
      else notify('error', j.error || 'Lỗi lưu lệnh')
    } catch { notify('error', 'Lỗi kết nối') } finally { setSubmitting(false) }
  }

  const doDelete = async () => {
    if (!delTarget) return
    try {
      const res = await fetch(`/api/admin/lenh-xuat?id=${delTarget.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) { notify('success', 'Đã xóa lệnh'); setDelTarget(null); load() }
      else notify('error', j.error || 'Lỗi xóa')
    } catch { notify('error', 'Lỗi kết nối') }
  }

  // Bàn giao lệnh cho kế toán (cột 1 -> 2). CHỈ sale_admin (server gate lại). Sau bàn giao khóa sửa.
  const doHandover = async () => {
    if (!handoverTarget) return
    setHanding(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat?kanban=1', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: handoverTarget.id, trang_thai_hd: 'Đang xử lý HĐ' }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { notify('success', 'Đã bàn giao lệnh cho kế toán.'); setHandoverTarget(null); setDetail(null); load() }
      else notify('error', j.error || 'Lỗi bàn giao')
    } catch { notify('error', 'Lỗi kết nối') } finally { setHanding(false) }
  }

  // Đẩy lệnh Nháp lên Kanban (khóa sửa/xóa sau đó). NV đẩy lệnh của mình; sale_admin đẩy bất kỳ.
  const doPush = async () => {
    if (!pushTarget) return
    setActing(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat?push=1', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pushTarget.id }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { notify('success', 'Đã đẩy lệnh lên Kanban.'); setPushTarget(null); load() }
      else notify('error', j.error || 'Lỗi đẩy lệnh')
    } catch { notify('error', 'Lỗi kết nối') } finally { setActing(false) }
  }

  // Thu hồi lệnh về Nháp (CHỈ sale_admin) — mở khóa cho kinh doanh sửa. Chỉ khi lệnh còn ở cột 1.
  const doRecall = async () => {
    if (!recallTarget) return
    setActing(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat?recall=1', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: recallTarget.id }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { notify('success', 'Đã thu hồi lệnh về Nháp.'); setRecallTarget(null); setDetail(null); load() }
      else notify('error', j.error || 'Lỗi thu hồi')
    } catch { notify('error', 'Lỗi kết nối') } finally { setActing(false) }
  }

  // In lệnh xuất (.docx) — tải file về máy.
  const doPrint = async (r: Lenh) => {
    try {
      const res = await fetch(`/api/admin/lenh-xuat/print?id=${r.id}`)
      if (!res.ok) { const j = await res.json().catch(() => ({})); notify('error', j.error || 'Lỗi in lệnh'); return }
      const blob = await res.blob()
      const cd = res.headers.get('Content-Disposition') || ''
      const fname = decodeURIComponent((cd.match(/filename="?([^"]+)"?/) || [])[1] || `LenhXuat-${r.so_lenh || r.id}.docx`)
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = fname; a.click(); URL.revokeObjectURL(url)
      notify('success', 'Đã xuất file lệnh xuất.')
    } catch { notify('error', 'Lỗi kết nối') }
  }

  const logout = async () => { try { await fetch('/api/auth/logout', { method: 'POST' }) } catch {} ; window.location.href = '/' }

  // CHẶN điện thoại — Lệnh xuất hàng bắt buộc dùng máy tính (PC).
  if (isMobile) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="text-center space-y-3 max-w-xs">
        <Monitor className="w-12 h-12 text-blue-600 mx-auto" />
        <p className="text-slate-800 font-bold text-lg">Vui lòng dùng máy tính (PC)</p>
        <p className="text-sm text-slate-500">Trang <b>Lệnh xuất hàng</b> chỉ hoạt động trên máy tính, không hỗ trợ điện thoại.</p>
        <Button onClick={() => window.location.href = '/'} variant="outline" className="mt-1">Về trang chủ</Button>
      </div>
    </div>
  )

  // Chưa đăng nhập -> form đăng nhập ngay tại trang KD.
  // data-allow-enter: NGOẠI LỆ có chủ đích (giống form /admin) — Enter = đăng nhập ở CHÍNH form này (xem AGENTS.md).
  if (needLogin) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      {note && <div className={`fixed top-4 right-4 z-[120] px-4 py-2.5 rounded-lg text-sm font-medium shadow-lg border ${note.t === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>{note.m}</div>}
      <form onSubmit={handleLogin} data-allow-enter className="bg-white p-8 rounded-xl shadow-md border border-slate-200 w-full max-w-sm space-y-5">
        <div className="text-center space-y-1">
          <img src="/logo.png" alt="Logo" className="h-16 w-auto object-contain mx-auto mb-3" />
          <h1 className="text-xl font-bold text-slate-800">Lệnh xuất hàng</h1>
          <p className="text-xs text-slate-400">Đăng nhập tài khoản Kinh doanh để tiếp tục</p>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Tên đăng nhập</label>
          <Input required placeholder="Nhập tên đăng nhập" value={loginForm.username} onChange={e => setLoginForm({ ...loginForm, username: e.target.value })} />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Mật khẩu</label>
          <Input required type="password" placeholder="Nhập mật khẩu" value={loginForm.password} onChange={e => setLoginForm({ ...loginForm, password: e.target.value })} />
        </div>
        <Button type="submit" disabled={loginLoading} className="w-full h-11 font-semibold bg-blue-600 hover:bg-blue-700 text-white">{loginLoading ? 'Đang xác thực...' : 'Đăng nhập'}</Button>
        <button type="button" onClick={() => window.location.href = '/'} className="w-full text-xs text-slate-400 hover:text-slate-600">Về trang chọn vai trò</button>
      </form>
    </div>
  )

  if (authErr) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="text-center space-y-2">
        <p className="text-slate-700 font-semibold">Không có quyền truy cập Lệnh xuất hàng</p>
        <p className="text-sm text-slate-500">Trang này dành cho phòng Kinh doanh.</p>
        <Button onClick={() => window.location.href = '/'} className="mt-2">Về trang chọn vai trò</Button>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <header className="flex items-center justify-between bg-white p-4 rounded-xl shadow-sm border border-slate-200 gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Package className="w-6 h-6 text-blue-600" />
            <div>
              <h1 className="text-lg font-semibold text-slate-800">Lệnh xuất hàng</h1>
              <p className="text-xs text-slate-400">Phòng Kinh doanh{me ? ` · ${me.full_name}${isManager ? ' (Quản lý)' : ''}` : ''}</p>
            </div>
          </div>
          {/* THANH TAB (trong header, giống trang kỹ thuật) */}
          <div className="flex items-center gap-1 flex-wrap">
            {([['lenh', 'Lệnh xuất', List], ['danhmuc', 'Danh mục', Boxes], ['kanban', 'Kanban hóa đơn', LayoutGrid], ['hethong', 'Hệ thống', KeyRound]] as const).map(([k, label, Icon]) => {
              const active = tab === k
              const cls = active
                ? (k === 'kanban' ? 'bg-rose-600 text-white' : 'bg-blue-600 text-white')
                : (k === 'kanban' ? 'text-rose-600 hover:bg-rose-50' : 'text-slate-500 hover:bg-slate-100')
              return (
                <button key={k} onClick={() => setTab(k)} className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold transition ${cls}`}>
                  <Icon className="w-4 h-4" /> {label}
                </button>
              )
            })}
          </div>
          <button onClick={logout} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600"><LogOut className="w-4 h-4" /> Đăng xuất</button>
        </header>

        {note && <div className={`fixed top-4 right-4 z-[120] px-4 py-2.5 rounded-lg text-sm font-medium shadow-lg border ${note.t === 'success' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>{note.m}</div>}

        {tab === 'lenh' && (<>
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-3 border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-1 min-w-[220px]">
              <SearchInput value={q} onChange={setQ} placeholder="Tìm khách, số lệnh, số HĐ…" className="flex-1 max-w-sm" />
              <ClearFilters show={Boolean(q.trim())} onClear={() => setQ('')} />
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={load} className="h-8 w-8 p-0" title="Làm mới"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></Button>
              <Button onClick={openCreate} className="h-8 gap-1.5"><Plus className="w-3.5 h-3.5" /> Tạo lệnh</Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 text-[10.5px] font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  {lenhSortTh('ngay', 'Ngày')}
                  {lenhSortTh('khach', 'Khách hàng')}
                  {isManager && lenhSortTh('nv', 'NV kinh doanh')}
                  {lenhSortTh('so_dong', 'Số dòng', 'text-center')}
                  {lenhSortTh('tong', 'Tổng (chưa VAT)', 'text-right')}
                  {lenhSortTh('trang_thai', 'Trạng thái', 'text-center')}
                  <th className="px-3 py-2.5 text-center">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={isManager ? 7 : 6} className="px-4 py-8 text-center text-slate-400"><RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />Đang tải…</td></tr>
                ) : sortedRows.length === 0 ? (
                  <tr><td colSpan={isManager ? 7 : 6} className="px-4 py-8 text-center text-slate-400">Chưa có lệnh xuất hàng nào.</td></tr>
                ) : sortedRows.map(r => {
                  const tt = TT_LABEL[r.trang_thai_hd] || TT_LABEL['Chờ xuất HĐ']
                  const editable = !r.tren_kanban   // NHÁP: chưa đẩy Kanban -> sửa/xóa/đẩy được
                  return (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{fmtDate(r.ngay)}{r.so_lenh ? <div className="text-[11px] text-slate-400 font-mono">{r.so_lenh}</div> : null}</td>
                      <td className="px-3 py-2.5"><div className="font-medium text-slate-800">{r.ten_khach_hang}</div>{r.so_hop_dong && <div className="text-[11px] text-slate-500">HĐ: <span className="font-mono">{r.so_hop_dong}</span></div>}{r.dia_chi && <div className="text-[11px] text-slate-400">{r.dia_chi}</div>}</td>
                      {isManager && <td className="px-3 py-2.5">{r.nguoi_kd?.full_name || <span className="text-slate-300">—</span>}</td>}
                      <td className="px-3 py-2.5 text-center tabular-nums">{(r.soct_lenh_xuat_ct || []).length}</td>
                      <td className="px-3 py-2.5 text-right font-medium text-slate-800 tabular-nums">{fmtVnd(cardTong(r))} đ</td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        {editable
                          ? <Badge tone="slate">Nháp</Badge>
                          : <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${tt.cls}`}>{tt.label}</span>}
                        {r.so_hoa_don && <div className="text-[11px] text-emerald-600 font-mono mt-0.5">HĐ {r.so_hoa_don}</div>}
                        {editable && r.ly_do_tra && <div className="text-[11px] text-rose-600 mt-0.5 max-w-[180px] whitespace-normal" title={r.ly_do_tra}>⚠ KT trả lại: {r.ly_do_tra}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <button onClick={() => doPrint(r)} title="Xuất Word (.docx)" className="p-1 rounded text-sky-600 hover:bg-sky-50"><FileDown className="w-4 h-4" /></button>
                          {editable ? (
                            <>
                              <button onClick={() => openEdit(r)} title="Sửa lệnh" className="p-1 rounded text-amber-600 hover:bg-amber-50"><PenSquare className="w-4 h-4" /></button>
                              <button onClick={() => setDelTarget(r)} title="Xóa lệnh" className="p-1 rounded text-rose-600 hover:bg-rose-50"><Trash2 className="w-4 h-4" /></button>
                              <button onClick={() => setPushTarget(r)} title="Đẩy lên Kanban" className="p-1 rounded text-blue-600 hover:bg-blue-50"><Send className="w-4 h-4" /></button>
                            </>
                          ) : <span className="text-[11px] text-slate-400 italic">đã lên Kanban</span>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
        </>)}

        {tab === 'danhmuc' && (
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button onClick={() => setDmSub('khach')} className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition ${dmSub === 'khach' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}><Users className="w-3.5 h-3.5" /> Danh mục khách hàng</button>
              <button onClick={() => setDmSub('may')} className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition ${dmSub === 'may' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}><Boxes className="w-3.5 h-3.5" /> Danh mục máy</button>
            </div>
            {dmSub === 'khach'
              ? <KhachManager khList={khList} caps={khCaps} notify={notify} onReload={loadKhach} />
              : <CatalogManager catalog={catalog} setCatalog={setCatalog} isManager={isManager} hangOptions={hangOptions} onChanged={loadCatalog} notify={notify} inline />}
          </div>
        )}

        {tab === 'kanban' && (
          <KanbanBoard rows={filtered} isManager={isManager} onOpen={setDetail} onHandoverDrop={(id) => { const r = filtered.find(x => x.id === id); if (r) setHandoverTarget(r) }} />
        )}

        {tab === 'hethong' && (
          <div className="bg-white rounded-xl border border-slate-200 p-5"><ChangePwTab notify={notify} /></div>
        )}
      </div>

      {/* Modal tạo/sửa */}
      {open && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl my-6 flex flex-col max-h-[92vh] overflow-hidden border border-slate-200">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2"><FileText className="w-5 h-5 text-blue-600" />{editingId ? 'Sửa lệnh xuất hàng' : 'Tạo lệnh xuất hàng'}</h3>
              <button onClick={requestCloseLenhModal} disabled={submitting} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              <div className="flex flex-col sm:flex-row gap-3 bg-slate-50/80 p-3.5 rounded-lg border border-slate-200">
                {/* Cột trái: thông tin khách */}
                <div className="flex-1 space-y-3 min-w-0">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-slate-600 font-semibold">Tên khách hàng <span className="text-rose-500">*</span></label>
                      <Button type="button" variant="outline" onClick={() => setShowKhachPicker(true)} className="h-6 text-[11px] px-2 gap-1 text-blue-700 border-blue-200 hover:bg-blue-50"><Users className="w-3.5 h-3.5" /> Chọn khách</Button>
                    </div>
                    <Input value={form.ten_khach_hang} onChange={e => setForm({ ...form, ten_khach_hang: e.target.value, id_kh_kinh_doanh: '' })} placeholder="Chọn khách hoặc gõ tên..." className="h-8 bg-white" />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Địa chỉ</label>
                    <Input value={form.dia_chi} onChange={e => setForm({ ...form, dia_chi: e.target.value })} placeholder="Địa chỉ xuất hóa đơn..." className="h-8 bg-white" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-600 font-semibold mb-1">Mã số thuế</label>
                      <Input value={form.ma_so_thue} onChange={e => setForm({ ...form, ma_so_thue: e.target.value })} placeholder="MST..." className="h-8 font-mono bg-white" />
                    </div>
                    <div>
                      <label className="block text-slate-600 font-semibold mb-1">Email nhận HĐ</label>
                      <Input value={form.email_nhan_hd} onChange={e => setForm({ ...form, email_nhan_hd: e.target.value })} placeholder="email@..." className="h-8 bg-white" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Ghi chú</label>
                    <Input value={form.ghi_chu} onChange={e => setForm({ ...form, ghi_chu: e.target.value })} placeholder="..." className="h-8 bg-white" />
                  </div>
                </div>
                {/* Cột phải: chứng từ */}
                <div className="w-full sm:w-52 shrink-0 space-y-3 sm:border-l sm:border-slate-200 sm:pl-3">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Ngày lập</label>
                    <DateField value={form.ngay} onChange={v => { setForm(f => ({ ...f, ngay: v })); if (!editingId) fetchNextLenh(v) }} heightClass="h-8" className="w-full" />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Số lệnh <span className="text-rose-500">*</span></label>
                    <Input value={form.so_lenh} readOnly title="Số lệnh do hệ thống tự cấp (YYMMDD-xx)" className="h-8 bg-slate-100 font-mono font-bold text-blue-700 cursor-not-allowed" />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Số hợp đồng</label>
                    <Input value={form.so_hop_dong} onChange={e => setForm({ ...form, so_hop_dong: e.target.value })} placeholder="VD: 260922/KH-ST" className="h-8 bg-white" />
                  </div>
                </div>
              </div>

              <div className="border border-blue-200 rounded-lg p-3 bg-blue-50/20 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-blue-900 uppercase text-xs">Danh sách hàng ({lines.length} dòng)</span>
                  <Button type="button" variant="outline" onClick={addLine} className="h-7 text-[11px] px-2 text-blue-700 border-blue-200 hover:bg-blue-100/50"><Plus className="w-3.5 h-3.5 mr-1" /> Thêm dòng</Button>
                </div>
                <div className="overflow-hidden rounded-md border border-blue-200 bg-white">
                  <table className="w-full table-fixed border-collapse text-xs">
                    <colgroup>
                      <col className="w-[15%]" /><col /><col className="w-[8%]" /><col className="w-[7%]" />
                      <col className="w-[16%]" /><col className="w-[7%]" /><col className="w-[20%]" />
                    </colgroup>
                    <thead>
                      <tr className="bg-blue-50 text-[10px] font-semibold uppercase text-blue-700/80 [&>th]:px-2 [&>th]:py-1.5 [&>th]:border-r [&>th]:border-blue-100 [&>th:last-child]:border-r-0">
                        <th className="text-left">Mã hàng</th><th className="text-left">Tên hàng</th><th className="text-center">ĐVT</th>
                        <th className="text-center">SL</th><th className="text-right">Đơn giá</th><th className="text-center">VAT%</th>
                        <th className="text-right">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="[&>tr>td]:border-t [&>tr>td]:border-slate-100 [&>tr>td]:border-r [&>tr>td]:border-r-slate-100 [&>tr>td:last-child]:border-r-0 [&>tr>td]:px-1 [&>tr>td]:align-middle">
                      {lines.map((l, i) => (
                        <tr key={i}>
                          <td className="p-0">
                            <MayCombo value={l.ma_hang} catalog={catalog} inputClass="border-transparent bg-transparent shadow-none rounded-none focus-visible:ring-1"
                              onChangeMa={(v) => updLine(i, 'ma_hang', v)}
                              onPick={(it) => setLines(prev => { const n = [...prev]; n[i] = { ...n[i], ma_hang: it.ma_hang, ten_hang: it.ten_hang || '', dvt: it.dvt || 'Cái', don_gia: (n[i].don_gia === '' || n[i].don_gia == null || Number(n[i].don_gia) === 0) ? (Number(it.don_gia_niem_yet) || '') : n[i].don_gia }; return n })} />
                          </td>
                          <td className="p-0"><textarea value={l.ten_hang} onChange={e => updLine(i, 'ten_hang', e.target.value)} placeholder="Tên hàng" rows={2} className="w-full block bg-transparent text-xs px-2 py-1.5 leading-tight resize-none border-0 focus:outline-none focus:ring-1 focus:ring-blue-300 focus:ring-inset" /></td>
                          <td><Input value={l.dvt} onChange={e => updLine(i, 'dvt', e.target.value)} className="h-7 text-xs text-center px-1 border-transparent bg-transparent shadow-none rounded-none focus-visible:ring-1" /></td>
                          <td><Input type="number" value={l.so_luong} onChange={e => updLine(i, 'so_luong', e.target.value)} className="h-7 text-xs text-center px-1 font-bold text-blue-700 border-transparent bg-transparent shadow-none rounded-none focus-visible:ring-1" /></td>
                          <td><MoneyInput value={l.don_gia} maxDecimals={INVOICE_MAX_DECIMALS} onChange={val => updLine(i, 'don_gia', val)} placeholder="0" className="h-7 text-xs text-right border-transparent bg-transparent shadow-none rounded-none focus:ring-1 focus:border-blue-300" /></td>
                          <td><Input type="number" value={l.vat} onChange={e => updLine(i, 'vat', e.target.value)} className="h-7 text-xs text-center px-1 border-transparent bg-transparent shadow-none rounded-none focus-visible:ring-1" /></td>
                          <td>
                            <div className="flex items-center justify-end gap-1.5 pr-1 text-xs font-semibold text-slate-800">
                              <span className="whitespace-nowrap">{fmtVnd(lineTotal(l))}</span>
                              <button type="button" onClick={() => rmLine(i)} className="text-slate-300 hover:text-rose-600 shrink-0" title="Xóa dòng"><X className="w-3.5 h-3.5" /></button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pt-1.5 border-t border-dashed border-blue-100 text-right text-xs">
                  <span className="text-slate-500">Tổng chưa VAT: </span><span className="font-bold text-slate-800">{fmtVnd(formTong)} đ</span>
                </div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
              <Button variant="outline" onClick={requestCloseLenhModal} disabled={submitting} className="h-9 px-4 text-xs">Hủy</Button>
              <Button onClick={save} disabled={submitting || (Boolean(editingId) && !lenhDirty.isDirty)} className="h-9 px-4 text-xs font-semibold gap-1.5">
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-4 h-4" />}
                <span>{submitting ? 'Đang lưu…' : (editingId ? 'Lưu cập nhật' : 'Tạo lệnh')}</span>
              </Button>
            </div>
          </div>
        </div>
      )}


      {showKhachPicker && (
        <KhachPicker khList={khList} caps={khCaps} notify={notify} onReload={loadKhach}
          onPick={(k) => setForm(f => ({ ...f, ten_khach_hang: k.ten_khach_hang, dia_chi: k.dia_chi || '', ma_so_thue: k.ma_so_thue || '', email_nhan_hd: k.email_nhan_hd || '', so_hop_dong: k.so_hop_dong || f.so_hop_dong, id_kh_kinh_doanh: k.id }))}
          onClose={() => setShowKhachPicker(false)} />
      )}

      {/* Xác nhận bàn giao kế toán (sale_admin) — sau bàn giao KHÓA sửa/xóa lệnh */}
      {handoverTarget && (
        <div className="fixed inset-0 bg-slate-900/60 z-[70] flex items-center justify-center p-4" onClick={() => !handing && setHandoverTarget(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4 border border-slate-200" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-800">Bàn giao cho kế toán</h3>
            <p className="text-xs text-slate-500">Bàn giao lệnh của <b>{handoverTarget.ten_khach_hang}</b> ({(handoverTarget.soct_lenh_xuat_ct || []).length} dòng hàng) cho kế toán lên hóa đơn?<br />Sau khi bàn giao sẽ <b>không sửa/xóa</b> được lệnh này nữa.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setHandoverTarget(null)} disabled={handing} className="h-9 text-xs">Hủy</Button>
              <Button onClick={doHandover} disabled={handing} className="h-9 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white gap-1.5"><Send className="w-4 h-4" />{handing ? 'Đang bàn giao…' : 'Bàn giao'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL XEM CHI TIẾT (read-only) — bàn duyệt của sale_admin trước khi bàn giao */}
      {detail && (() => {
        const lines = detail.soct_lenh_xuat_ct || []
        const truocVat = lines.reduce((s, l) => s + (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0), 0)
        const sauVat = Math.round(lines.reduce((s, l) => { const tt = (Number(l.so_luong) || 0) * (Number(l.don_gia) || 0); return s + tt * (1 + (Number(l.vat) || 0) / 100) }, 0))
        const isCol1 = detail.trang_thai_hd === 'Chờ xuất HĐ'
        return (
          <div className="fixed inset-0 bg-slate-900/60 z-[60] flex items-center justify-center p-3 overflow-y-auto" onClick={() => setDetail(null)}>
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl my-6 flex flex-col max-h-[92vh] overflow-hidden border border-slate-200" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-3.5 border-b border-slate-200 bg-blue-50 flex items-center justify-between shrink-0">
                <h3 className="text-base font-semibold text-slate-800">Lệnh xuất {detail.so_lenh || ''}</h3>
                <button onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-5 h-5" /></button>
              </div>
              <div className="p-5 overflow-y-auto space-y-3 flex-1 text-xs">
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <div><span className="text-slate-400">Khách hàng: </span><b className="text-slate-800">{detail.ten_khach_hang}</b></div>
                  <div><span className="text-slate-400">NV kinh doanh: </span><b className="text-slate-700">{detail.nguoi_kd?.full_name || '—'}</b></div>
                  <div><span className="text-slate-400">Ngày lập: </span>{fmtDate(detail.ngay)}</div>
                  <div><span className="text-slate-400">Số hợp đồng: </span>{detail.so_hop_dong || '—'}</div>
                  {detail.ma_so_thue && <div><span className="text-slate-400">MST: </span><span className="font-mono">{detail.ma_so_thue}</span></div>}
                  {detail.nguoi_bg?.full_name && <div><span className="text-slate-400">Người bàn giao: </span><b className="text-slate-700">{detail.nguoi_bg.full_name}</b></div>}
                  {detail.dia_chi && <div className="col-span-2"><span className="text-slate-400">Địa chỉ: </span>{detail.dia_chi}</div>}
                  {detail.so_hoa_don && <div><span className="text-slate-400">Số HĐ: </span><b className="font-mono text-emerald-700">{detail.so_hoa_don}</b></div>}
                  {detail.ngay_xuat_hd && <div><span className="text-slate-400">Ngày xuất HĐ: </span>{fmtDate(detail.ngay_xuat_hd)}</div>}
                </div>
                {isCol1 && detail.ly_do_tra && (
                  <div className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-rose-700"><b>⚠ Kế toán trả lại — cần sửa:</b> {detail.ly_do_tra}</div>
                )}
                <div className="overflow-hidden rounded-md border border-slate-200">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] uppercase text-slate-500 [&>th]:px-2 [&>th]:py-1.5 [&>th]:text-left [&>th]:border-b [&>th]:border-slate-200">
                        <th>Mã</th><th>Tên hàng</th><th className="!text-center">ĐVT</th><th className="!text-center">SL</th><th className="!text-right">Đơn giá</th><th className="!text-center">VAT</th><th className="!text-right">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="[&>tr>td]:px-2 [&>tr>td]:py-1.5 [&>tr>td]:border-t [&>tr>td]:border-slate-100">
                      {lines.map((l, i) => (
                        <tr key={i}>
                          <td className="font-mono">{l.ma_hang || ''}</td>
                          <td>{l.ten_hang || ''}</td>
                          <td className="text-center">{l.dvt || 'Cái'}</td>
                          <td className="text-center font-semibold">{l.so_luong}</td>
                          <td className="text-right">{fmtMoneyDec(l.don_gia, INVOICE_MAX_DECIMALS) || '0'}</td>
                          <td className="text-center">{l.vat}%</td>
                          <td className="text-right font-semibold">{fmtVnd((Number(l.so_luong) || 0) * (Number(l.don_gia) || 0))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex justify-end gap-6 text-xs pt-1">
                  <div><span className="text-slate-400">Trước VAT: </span><b>{fmtVnd(truocVat)} đ</b></div>
                  <div><span className="text-slate-400">Tổng sau VAT: </span><b className="text-slate-800 text-sm">{fmtVnd(sauVat)} đ</b></div>
                </div>
                {/* Thu tiền / đặt cọc — CHỈ khi lệnh đã bàn giao kế toán (từ cột 2 trở đi). NV/sale_admin khai. */}
                {!isCol1 && (
                  <ThuTienPanel lenhId={detail.id} role={me?.role || 'kinh_doanh'} meId={me?.id} canKhai={true} tongSauVat={sauVat} onChanged={load} notify={notify} />
                )}
              </div>
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2 shrink-0 flex-wrap">
                <Button variant="outline" onClick={() => setDetail(null)} className="h-9 text-xs">Đóng</Button>
                <Button variant="outline" onClick={() => doPrint(detail)} className="h-9 text-xs gap-1.5"><FileDown className="w-4 h-4" /> Xuất Word</Button>
                {isManager && isCol1 && (
                  <>
                    <Button variant="outline" onClick={() => setRecallTarget(detail)} className="h-9 text-xs border-amber-200 text-amber-700 hover:bg-amber-50">← Thu hồi (sửa lại)</Button>
                    <Button onClick={() => setHandoverTarget(detail)} className="h-9 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white gap-1.5"><Send className="w-4 h-4" /> Bàn giao kế toán</Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Xác nhận ĐẨY LÊN KANBAN (Nháp -> Chờ bàn giao). Sau khi đẩy khóa sửa/xóa. */}
      {pushTarget && (
        <div className="fixed inset-0 bg-slate-900/60 z-[65] flex items-center justify-center p-4" onClick={() => !acting && setPushTarget(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4 border border-slate-200" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-800">Đẩy lệnh lên Kanban</h3>
            <p className="text-xs text-slate-500">Đẩy lệnh của <b>{pushTarget.ten_khach_hang}</b> ({(pushTarget.soct_lenh_xuat_ct || []).length} dòng hàng) lên Kanban để quản lý duyệt & bàn giao kế toán?<br />Sau khi đẩy sẽ <b>khóa sửa/xóa</b> (muốn sửa lại phải nhờ quản lý Thu hồi).</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPushTarget(null)} disabled={acting} className="h-9 text-xs">Hủy</Button>
              <Button onClick={doPush} disabled={acting} className="h-9 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white gap-1.5"><Send className="w-4 h-4" />{acting ? 'Đang đẩy…' : 'Đẩy lên Kanban'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Xác nhận THU HỒI (Kanban -> Nháp), CHỈ sale_admin */}
      {recallTarget && (
        <div className="fixed inset-0 bg-slate-900/60 z-[65] flex items-center justify-center p-4" onClick={() => !acting && setRecallTarget(null)}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4 border border-slate-200" onClick={e => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-800">Thu hồi lệnh về Nháp</h3>
            <p className="text-xs text-slate-500">Thu hồi lệnh của <b>{recallTarget.ten_khach_hang}</b> khỏi Kanban? Lệnh về Nháp và <b>mở khóa</b> cho kinh doanh sửa lại.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRecallTarget(null)} disabled={acting} className="h-9 text-xs">Hủy</Button>
              <Button onClick={doRecall} disabled={acting} className="h-9 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white">{acting ? 'Đang thu hồi…' : 'Thu hồi'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Xác nhận xóa */}
      {delTarget && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4 border border-slate-200">
            <h3 className="text-base font-semibold text-slate-800">Xác nhận xóa lệnh</h3>
            <p className="text-xs text-slate-500">Xóa lệnh xuất hàng của <b>{delTarget.ten_khach_hang}</b>? Không thể khôi phục.</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDelTarget(null)} className="h-9 text-xs">Hủy</Button>
              <Button onClick={doDelete} variant="destructive" className="h-9 text-xs">Xác nhận xóa</Button>
            </div>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}
