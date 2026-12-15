"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import DateField from "@/components/DateField"
import CollapsibleTools from "@/components/CollapsibleTools"
import { usePaged, ListFrame, SearchInput } from "@/ui"
import { Landmark, Send, X, RefreshCw, Save, ChevronUp, ChevronDown, Info, RotateCcw, AlertTriangle } from "lucide-react"
import { demThangHieuLuc } from "@/lib/bao-tri"

type May = {
  id: string
  ten_khach_hang: string
  ma_may: string | null
  model: string | null
  loai_hd: string | null
  ma_khach_cum: string | null
  vi_tri_dat_may?: string | null
  ngay_het_han_hdbt: string | null
  so_hddv: string | null
  ngay_ky_hddv: string | null
  don_gia_bt: number | null
  so_thang_bt: number | null
  // Lịch bảo trì — dùng để TỰ SUY số tháng khi so_thang_bt = null.
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  tam_hoan_cum_tu_thang?: string | null
  tam_hoan_cum_den_thang?: string | null
  soct_khach_cum?: { ma_khach_hang?: string; ten_khach_hang?: string } | null
}
type Group = { so_hddv: string; mays: May[]; donGias: Set<number>; ngayKy: string | null; hetHan: string | null }

const fmtVnd = (x: any) => (Math.round(Number(x) || 0)).toLocaleString('vi-VN')
// Đơn giá phí BT chưa VAT có thể LẺ (vd 1.666.666,667 = 1.800.000 ÷ 1,08). Hiển thị tối đa 3 số lẻ.
const fmtVndDec = (x: any) => { const n = Number(x); return Number.isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: 3 }) : '' }
// Phân tích số người dùng gõ, cho phép thập phân (chấm hoặc phẩy) + ngăn nghìn.
const parseDec = (s: string): number | null => {
  let t = String(s).replace(/[^\d.,]/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')   // kiểu VN: chấm=nghìn, phẩy=lẻ
  else { const p = t.split('.'); if (p.length > 2) t = p.join('') }  // nhiều dấu chấm = ngăn nghìn → bỏ
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
// Kỳ phí BT = 12 tháng kể từ THÁNG KÝ HĐ. 'YYYY-MM' của ngày ký, '' nếu thiếu.
const startKy = (m: May) => { const s = String(m.ngay_ky_hddv || '').slice(0, 7); return /^\d{4}-\d{2}$/.test(s) ? s : '' }
// Số tháng TỰ SUY theo lịch (bắt đầu/tạm dừng) cho kỳ của HĐ. Thiếu ngày ký -> 12.
const autoThangOf = (m: May) => { const sk = startKy(m); return sk ? demThangHieuLuc(m, sk) : 12 }
// Số tháng tính phí/máy: so_thang_bt là SỐ -> ÉP TAY (chặn 0..12); NULL -> TỰ SUY theo lịch.
const thangOf = (m: May) => {
  if (m.so_thang_bt != null) { const t = Math.trunc(Number(m.so_thang_bt)); return Number.isFinite(t) ? Math.min(12, Math.max(0, t)) : 12 }
  return autoThangOf(m)
}
// Thành tiền từng máy = đơn giá × số tháng / 12. ttExactOf giữ thập phân; ttOf làm tròn (hiển thị số nguyên).
const ttExactOf = (m: May) => (Number(m.don_gia_bt) || 0) * thangOf(m) / 12
const ttOf = (m: May) => Math.round(ttExactOf(m))
// TỔNG phí BT của 1 HĐ = LÀM TRÒN tổng thành tiền chính xác từng máy (khớp office: Σ số lẻ rồi mới làm tròn,
// không làm tròn từng máy rồi cộng — tránh lệch vài đồng khi đơn giá lẻ).
const tongOf = (g: Group) => Math.round(g.mays.reduce((s, m) => s + ttExactOf(m), 0))
const fmtDate = (s?: string | null) => { if (!s) return ''; const p = String(s).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : '' }
const digits = (s: string) => s.replace(/[^\d]/g, '')
const sanitize = (s: string) => String(s || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)

// Ô nhập đơn giá/máy/năm (chưa VAT) — CHO PHÉP THẬP PHÂN. Khi focus hiện số thô để gõ tự do (vd 1666666.667),
// khi rời ô hiện định dạng nghìn + số lẻ. Không chặn phẩy/chấm như các ô số nguyên khác.
function DonGiaInput({ value, onChange }: { value: number | null; onChange: (n: number | null) => void }) {
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState('')
  return (
    <Input
      value={editing ? raw : (value != null ? fmtVndDec(value) : '')}
      inputMode="decimal"
      placeholder="0"
      title="Đơn giá/máy/năm (chưa VAT) — nhập được số lẻ, vd 1666666.667"
      className="h-8 bg-white text-right"
      onFocus={() => { setRaw(value != null ? String(value) : ''); setEditing(true) }}
      onChange={e => setRaw(e.target.value.replace(/[^\d.,]/g, ''))}
      onBlur={() => { setEditing(false); onChange(parseDec(raw)) }}
    />
  )
}

// Ô "Số tháng" (1 dòng, cao bằng các cột khác): để trống = TỰ TÍNH theo lịch (số xám = placeholder);
// nhập số = ÉP TAY (số xanh + nút ↺ xóa về tự tính). Chỉ nhận số nguyên 0..12.
function SoThangCell({ value, auto, onChange }: { value: number | null; auto: number; onChange: (n: number | null) => void }) {
  const manual = value != null
  return (
    <div className="flex items-center justify-center gap-1">
      <Input
        value={manual ? String(value) : ''}
        placeholder={String(auto)}
        inputMode="numeric"
        className={`h-8 bg-white text-center ${manual ? 'w-14 text-blue-600 font-semibold border-blue-300' : 'w-[72px] text-slate-400'}`}
        title={manual ? 'Ép tay — bấm ↺ để về tự tính' : 'Trống = tự tính theo lịch; gõ số để ép tay (0..12)'}
        onChange={e => { const d = e.target.value.replace(/[^\d]/g, ''); onChange(d ? Math.min(12, Number(d)) : null) }}
      />
      {manual && (
        <button type="button" onClick={() => onChange(null)} title="Về tự tính theo lịch"
          className="h-7 w-7 shrink-0 flex items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-slate-600 hover:bg-slate-50 transition-colors">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}

export default function PhiBaoTriModule({ showNotification, v2Layout = false }: { showNotification: (t: 'success' | 'error', m: string) => void, v2Layout?: boolean }) {
  const [rows, setRows] = useState<May[]>([])
  const [billed, setBilled] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [nam, setNam] = useState(String(new Date().getFullYear()))
  const [bill, setBill] = useState<{ so_hddv: string; ten_dong: string; tien_to: string; soMay: number; donGia: number; khach: string; diaChi: string; lech: boolean; tong: number; kieu: 'theo_may' | 'gop' | 'moi_may' | 'tuy_chinh'; dvt: string; tcSl: string; tcDonGia: string; theoMayOk: boolean; thieuThang: number; rows: { ma_may: string; model: string; donGia: number; thang: number; tt: number }[] } | null>(null)
  const [pushing, setPushing] = useState(false)
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  // Hộp thoại "Đặt lại" cấu hình phí BT năm cũ (xóa trắng để office nhập lại).
  const [resetDlg, setResetDlg] = useState<null | { so_hddv: boolean; ngay_ky: boolean; don_gia: boolean; so_thang: boolean; het_han: boolean; txt: string }>(null)
  const [resetting, setResetting] = useState(false)
  const [sortFieldGroup, setSortFieldGroup] = useState<string>("so_hddv")
  const [sortAscGroup, setSortAscGroup] = useState<boolean>(true)
  const [sortFieldMay, setSortFieldMay] = useState<string>("ngay_het_han")
  const [sortAscMay, setSortAscMay] = useState<boolean>(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/phi-bao-tri'); const j = await res.json()
      if (res.ok) { setRows(j.data || []); setBilled(new Set(j.billed || [])) }
      else showNotification('error', j.error || 'Lỗi tải dữ liệu')
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setLoading(false) }
  }, [showNotification])
  useEffect(() => { load() }, [load])

  const khName = (m: May) => m.soct_khach_cum?.ten_khach_hang || m.ten_khach_hang || '—'
  const setLocal = (id: string, field: keyof May, value: any) => {
    setRows(rs => rs.map(r => r.id === id ? { ...r, [field]: value } : r))
    setDirty(d => { const n = new Set(d); n.add(id); return n })
  }

  // LƯU HÀNG LOẠT các dòng đang sửa (nút "Lưu" tường minh).
  const doSave = async () => {
    if (dirty.size === 0) return
    setSaving(true)
    try {
      const items = ([...dirty].map(id => rows.find(r => r.id === id)).filter(Boolean) as May[])
        .map(r => ({ id: r.id, so_hddv: r.so_hddv, ngay_ky_hddv: r.ngay_ky_hddv, don_gia_bt: r.don_gia_bt, so_thang_bt: r.so_thang_bt }))
      const res = await fetch('/api/admin/phi-bao-tri', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
      const j = await res.json()
      if (res.ok) { setDirty(new Set()); showNotification('success', `Đã lưu ${j.saved} dòng cấu hình.`) }
      else showNotification('error', j.error || 'Lỗi lưu')
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setSaving(false) }
  }


  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    const base = s ? rows.filter(m => `${khName(m)} ${m.ma_may || ''} ${m.model || ''} ${m.so_hddv || ''}`.toLowerCase().includes(s)) : rows
    // Xếp: (1) SẮP HẾT HẠN HĐBT gần nhất lên đầu (ngay_het_han_hdbt tăng dần, trống xuống cuối)
    //      → (2) cụm/khách → (3) mã máy. Ưu tiên nhập liệu cho máy sắp hết hạn.
    const exp = (m: May) => String(m.ngay_het_han_hdbt || '').slice(0, 10)
    return [...base].sort((a, b) => {
      const ea = exp(a), eb = exp(b)
      if (ea !== eb) { if (!ea) return 1; if (!eb) return -1; return ea.localeCompare(eb) }
      return khName(a).localeCompare(khName(b), 'vi') || String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi')
    })
  }, [rows, q]) // eslint-disable-line react-hooks/exhaustive-deps

  // Gom theo Số HĐDV (chỉ HĐ có đơn giá > 0) cho phần hóa đơn.
  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Group>()
    for (const r of rows) {
      const hd = (r.so_hddv || '').trim()
      if (!hd || !(Number(r.don_gia_bt) > 0)) continue
      if (!m.has(hd)) m.set(hd, { so_hddv: hd, mays: [], donGias: new Set(), ngayKy: r.ngay_ky_hddv, hetHan: r.ngay_het_han_hdbt })
      const g = m.get(hd)!
      g.mays.push(r); g.donGias.add(Number(r.don_gia_bt))
      if (r.ngay_ky_hddv && !g.ngayKy) g.ngayKy = r.ngay_ky_hddv
      if (r.ngay_het_han_hdbt && !g.hetHan) g.hetHan = r.ngay_het_han_hdbt
    }
    return [...m.values()]
  }, [rows])

  const handleSortGroup = (field: string) => {
    if (sortFieldGroup === field) {
      setSortAscGroup(prev => !prev)
    } else {
      setSortFieldGroup(field)
      setSortAscGroup(field === 'so_may' || field === 'don_gia' || field === 'thanh_tien' ? false : true)
    }
  }

  const sortedGroups = useMemo(() => {
    const list = [...groups]
    list.sort((a, b) => {
      let cmp = 0
      const donGiaA = [...a.donGias][0] || 0
      const donGiaB = [...b.donGias][0] || 0
      const thanhTienA = tongOf(a)
      const thanhTienB = tongOf(b)
      const khachA = khName(a.mays[0])
      const khachB = khName(b.mays[0])

      if (sortFieldGroup === 'so_hddv') {
        cmp = a.so_hddv.localeCompare(b.so_hddv, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldGroup === 'khach') {
        cmp = khachA.localeCompare(khachB, 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldGroup === 'so_may') {
        cmp = a.mays.length - b.mays.length
      } else if (sortFieldGroup === 'don_gia') {
        cmp = donGiaA - donGiaB
      } else if (sortFieldGroup === 'thanh_tien') {
        cmp = thanhTienA - thanhTienB
      } else if (sortFieldGroup === 'ky_hd') {
        const kyA = a.hetHan || a.ngayKy || ''
        const kyB = b.hetHan || b.ngayKy || ''
        cmp = kyA.localeCompare(kyB)
      }
      if (cmp === 0) cmp = a.so_hddv.localeCompare(b.so_hddv, 'vi', { numeric: true, sensitivity: 'base' })
      return sortAscGroup ? cmp : -cmp
    })
    return list
  }, [groups, sortFieldGroup, sortAscGroup])

  const handleSortMay = (field: string) => {
    if (sortFieldMay === field) {
      setSortAscMay(prev => !prev)
    } else {
      setSortFieldMay(field)
      setSortAscMay(field === 'don_gia_bt' || field === 'ngay_het_han' || field === 'ngay_ky' ? false : true)
    }
  }

  const sortedMays = useMemo(() => {
    const s = q.trim().toLowerCase()
    const base = s ? rows.filter(m => `${khName(m)} ${m.ma_may || ''} ${m.model || ''} ${m.so_hddv || ''}`.toLowerCase().includes(s)) : rows
    const list = [...base]
    list.sort((a, b) => {
      let cmp = 0
      if (sortFieldMay === 'khach') {
        cmp = khName(a).localeCompare(khName(b), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldMay === 'ma_may') {
        cmp = String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldMay === 'model') {
        cmp = String(a.model || '').localeCompare(String(b.model || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldMay === 'loai_hd') {
        cmp = String(a.loai_hd || '').localeCompare(String(b.loai_hd || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldMay === 'ngay_het_han') {
        const ea = String(a.ngay_het_han_hdbt || '').slice(0, 10)
        const eb = String(b.ngay_het_han_hdbt || '').slice(0, 10)
        if (ea !== eb) {
          if (!ea) return 1
          if (!eb) return -1
          cmp = ea.localeCompare(eb)
        }
      } else if (sortFieldMay === 'so_hddv') {
        cmp = String(a.so_hddv || '').localeCompare(String(b.so_hddv || ''), 'vi', { numeric: true, sensitivity: 'base' })
      } else if (sortFieldMay === 'ngay_ky') {
        const ka = String(a.ngay_ky_hddv || '').slice(0, 10)
        const kb = String(b.ngay_ky_hddv || '').slice(0, 10)
        cmp = ka.localeCompare(kb)
      } else if (sortFieldMay === 'don_gia_bt') {
        cmp = (Number(a.don_gia_bt) || 0) - (Number(b.don_gia_bt) || 0)
      }
      if (cmp === 0) cmp = khName(a).localeCompare(khName(b), 'vi') || String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi')
      if (cmp === 0) cmp = String(a.id).localeCompare(String(b.id))
      return sortAscMay ? cmp : -cmp
    })
    return list
  }, [rows, q, sortFieldMay, sortAscMay])
  const mayPaged = usePaged(sortedMays, 'phibt-may')

  // Kỳ thanh toán = TỪ ngày ký HĐ ĐẾN ngày hết hạn HĐ (dịch vụ đã thực hiện xong mới thu — không phải
  // thu trước cho kỳ mới). Lấy trực tiếp từ dữ liệu máy, không tự cuốn năm.
  const kyOf = (g: Group) => ({ tu: fmtDate(g.ngayKy), den: fmtDate(g.hetHan) })
  const defaultTenDong = (g: Group) => {
    const { tu, den } = kyOf(g)
    const kyTxt = (tu && den) ? ` từ ${tu} đến ${den}` : ''
    const kyKy = g.ngayKy ? ` ký ngày ${fmtDate(g.ngayKy)}` : ''
    return `Phí dịch vụ kỹ thuật tổng hợp máy photocopy${kyTxt} theo hợp đồng số ${g.so_hddv}${kyKy}`
  }
  const reportOf = (hd: string) => `PBT-${nam}-${sanitize(hd)}`

  const openBill = (g: Group) => {
    const addrs = [...new Set(g.mays.map(m => (m.vi_tri_dat_may || '').trim()).filter(Boolean))]
    const diaChi = addrs.length === 0 ? '' : addrs.length === 1 ? addrs[0] : `${addrs.length} vị trí máy`
    const lech = g.donGias.size > 1
    const allFull = g.mays.every(m => thangOf(m) === 12)
    const theoMayOk = !lech && allFull // "Theo máy" chỉ khi đồng giá VÀ mọi máy đủ 12 tháng
    const thieuThang = g.mays.filter(m => thangOf(m) < 12).length
    const brk = g.mays.map(m => ({ ma_may: m.ma_may || '—', model: String(m.model || '').trim(), donGia: Number(m.don_gia_bt) || 0, thang: thangOf(m), tt: ttExactOf(m) }))
    // Mặc định: đủ điều kiện "Theo máy" -> Theo máy (ĐVT Máy); ngược lại -> "Gộp cả kỳ" (ĐVT Năm).
    setBill({
      so_hddv: g.so_hddv, ten_dong: defaultTenDong(g), tien_to: 'Phí dịch vụ bảo trì máy photocopy', soMay: g.mays.length,
      donGia: Number([...g.donGias][0] || 0), khach: khName(g.mays[0]), diaChi,
      lech, tong: tongOf(g), kieu: theoMayOk ? 'theo_may' : 'gop', dvt: theoMayOk ? 'Máy' : 'Năm',
      tcSl: '', tcDonGia: '',
      theoMayOk, thieuThang, rows: brk,
    })
  }
  // Đổi kiểu dòng: cập nhật ĐVT mặc định theo kiểu (giữ ĐVT lạ nếu staff đã sửa tay cho dạng gộp/tùy chỉnh).
  const setKieu = (k: 'theo_may' | 'gop' | 'moi_may' | 'tuy_chinh') => setBill(b => !b ? b : ({
    ...b, kieu: k,
    dvt: (k === 'theo_may' || k === 'moi_may') ? 'Máy'
      : k === 'tuy_chinh' ? (b.dvt && !['Máy', 'Năm'].includes(b.dvt) ? b.dvt : 'Lần')
      : (b.dvt && b.dvt !== 'Máy' ? b.dvt : 'Năm'),
  }))
  const doPush = async () => {
    if (!bill) return
    setPushing(true)
    try {
      const payload: any = { so_hddv: bill.so_hddv, nam, ten_dong: bill.ten_dong, tien_to: bill.tien_to, kieu: bill.kieu, dvt: bill.dvt }
      if (bill.kieu === 'tuy_chinh') { payload.so_luong = parseDec(bill.tcSl); payload.don_gia = parseDec(bill.tcDonGia) }
      const res = await fetch('/api/admin/phi-bao-tri/day-kanban', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await res.json()
      if (res.ok) { showNotification('success', `Đã tạo phí BT HĐ ${bill.so_hddv} (${j.so_may} máy, ${fmtVnd(j.thanh_tien)}đ) → Kanban "Chờ xuất HĐ".`); setBill(null); load() }
      else showNotification('error', j.error || 'Lỗi tạo phí bảo trì')
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setPushing(false) }
  }

  // Tổng hiển thị preview: dạng "moi_may" dùng SUM-OF-ROUNDS (khớp cách Trợ thủ/M-invoice cộng từng dòng);
  // các dạng khác giữ round-của-tổng như cũ.
  // Tùy chỉnh: preVat = SL × đơn giá (từ ô nhập). Các dạng khác giữ như cũ.
  const tcPreVat = !bill ? 0 : Math.round((parseDec(bill.tcSl) || 0) * (parseDec(bill.tcDonGia) || 0))
  const billPreVat = !bill ? 0
    : bill.kieu === 'tuy_chinh' ? tcPreVat
    : bill.kieu === 'moi_may' ? bill.rows.reduce((s, r) => s + Math.round(r.tt), 0)
    : bill.tong
  const billSauVat = !bill ? 0
    : bill.kieu === 'tuy_chinh' ? tcPreVat + Math.round(tcPreVat * 0.08)
    : bill.kieu === 'moi_may'
      ? bill.rows.reduce((s, r) => { const n = Math.round(r.tt); return s + n + Math.round(n * 0.08) }, 0)
      : Math.round(bill.tong * 1.08)

  // ===== "Đặt lại" cấu hình phí BT năm cũ =====
  // Chỉ hiện nút khi "Năm lập HĐ" = năm hiện tại (chống bấm nhầm khi xem năm khác).
  const curYear = String(new Date().getFullYear())
  const isCurYear = nam === curYear
  const todayVN = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
  // Máy bị đụng: HĐBT (bỏ MF), có "Hết hạn HĐBT" < hôm nay, VÀ đã nhập ít nhất 1 ô cấu hình (bỏ dòng trống).
  const resetTargets = useMemo(() => rows.filter(m => {
    if (String(m.loai_hd || '').trim() !== 'HĐBT') return false
    const het = String(m.ngay_het_han_hdbt || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(het) || het >= todayVN) return false
    return !!(String(m.so_hddv || '').trim() || m.ngay_ky_hddv || (Number(m.don_gia_bt) || 0) > 0 || m.so_thang_bt != null)
  }), [rows, todayVN])

  const doReset = async () => {
    if (!resetDlg) return
    const cols: string[] = []
    if (resetDlg.so_hddv) cols.push('so_hddv')
    if (resetDlg.ngay_ky) cols.push('ngay_ky_hddv')
    if (resetDlg.don_gia) cols.push('don_gia_bt')
    if (resetDlg.so_thang) cols.push('so_thang_bt')
    if (resetDlg.het_han) cols.push('ngay_het_han_hdbt')
    if (cols.length === 0) { showNotification('error', 'Chọn ít nhất 1 cột để xóa.'); return }
    const ids = resetTargets.map(m => m.id)
    setResetting(true)
    try {
      const res = await fetch('/api/admin/phi-bao-tri/dat-lai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, cols }) })
      const j = await res.json()
      if (res.ok) { showNotification('success', `Đã đặt lại ${j.reset} máy.`); setResetDlg(null); load() }
      else showNotification('error', j.error || 'Lỗi đặt lại')
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setResetting(false) }
  }

  return (
    <div className="space-y-5">
      {!v2Layout && (
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex items-center gap-3">
        <Landmark className="w-6 h-6 text-blue-600 shrink-0" />
        <div className="flex-1">
          <h2 className="text-base font-bold text-slate-800">Phí bảo trì (phí dịch vụ kỹ thuật/năm theo HĐ)</h2>
          <p className="text-xs text-slate-500">Nhập cấu hình theo máy → gom theo <b>Số HĐDV</b> → tạo hóa đơn đẩy Kanban. Chỉ máy HĐBT/MF.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading} title="Tải lại" className="h-9 px-3 gap-1.5 text-xs font-medium"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại</Button>
      </div>
      )}

      {/* ===== Danh sách hóa đơn theo HĐDV — thu gọn được, mặc định GẬP cho mọi role ===== */}
      <CollapsibleTools title={`Hóa đơn phí bảo trì theo hợp đồng (${groups.length})`} storageKey="phibaotri_hoadon_open" defaultOpen={false} icon={<Landmark className="w-4 h-4 text-blue-600 shrink-0" />}>
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3 justify-end">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Năm lập HĐ</label>
            <Input value={nam} onChange={e => setNam(digits(e.target.value).slice(0, 4))} className="bg-white w-24 h-9 text-xs" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase border-b border-slate-200">
              <tr>
                <th onClick={() => handleSortGroup('so_hddv')} className={`px-3 py-2 text-left whitespace-nowrap cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'so_hddv' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Số HĐDV
                    {sortFieldGroup === 'so_hddv' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortGroup('khach')} className={`px-3 py-2 text-left cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'khach' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Khách hàng
                    {sortFieldGroup === 'khach' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortGroup('so_may')} className={`px-2 py-2 text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'so_may' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-center gap-1">
                    Số máy
                    {sortFieldGroup === 'so_may' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortGroup('don_gia')} className={`px-3 py-2 text-right cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'don_gia' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-end gap-1">
                    Đơn giá
                    {sortFieldGroup === 'don_gia' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortGroup('thanh_tien')} className={`px-3 py-2 text-right cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'thanh_tien' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-end gap-1">
                    Thành tiền (chưa VAT)
                    {sortFieldGroup === 'thanh_tien' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortGroup('ky_hd')} className={`px-3 py-2 text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldGroup === 'ky_hd' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-center gap-1">
                    Kỳ HĐ (ký → hết hạn)
                    {sortFieldGroup === 'ky_hd' && (sortAscGroup ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th className="px-2 py-2 text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedGroups.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-400">Chưa có hợp đồng nào đủ điều kiện (cần Số HĐDV + đơn giá &gt; 0). Nhập ở bảng cấu hình bên dưới.</td></tr>
              ) : sortedGroups.map(g => {
                const donGia = [...g.donGias][0]
                const lech = g.donGias.size > 1
                const daLap = billed.has(reportOf(g.so_hddv))
                const { tu, den } = kyOf(g)
                return (
                  <tr key={g.so_hddv} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-mono font-semibold text-slate-700 whitespace-nowrap">{g.so_hddv}</td>
                    <td className="px-3 py-2">{khName(g.mays[0])}</td>
                    <td className="px-2 py-2 text-center font-semibold">{g.mays.length}</td>
                    <td className="px-3 py-2 text-right">{lech ? <span className="text-amber-600 text-xs font-semibold" title="Đơn giá khác nhau giữa các máy — khi lập sẽ gộp thành 1 dòng">nhiều mức</span> : fmtVndDec(donGia)}</td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-800">{fmtVnd(tongOf(g))}</td>
                    <td className="px-3 py-2 text-center text-xs whitespace-nowrap">{tu && den ? `${tu} → ${den}` : <span className="text-slate-400">—</span>}</td>
                    <td className="px-2 py-2 text-center">
                      {daLap ? (
                        <span className="inline-block px-2 py-0.5 rounded-full t2 font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Đã lập {nam}</span>
                      ) : (
                        <Button onClick={() => openBill(g)} disabled={dirty.size > 0} className="h-8 gap-1.5"
                          title={dirty.size > 0 ? 'Lưu cấu hình trước khi tạo hóa đơn' : 'Tạo hóa đơn phí BT → đẩy Kanban'}>
                          <Send className="w-3.5 h-3.5" /> Đẩy Kanban
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      </CollapsibleTools>

      {/* ===== Bảng cấu hình phí BT theo máy (inline edit) — khung chuẩn ListFrame ===== */}
      <ListFrame paged={mayPaged} unit="máy" aboveTable={
        <div className="space-y-1.5">
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            Cột <b>Số tháng</b>: để trống = <span className="text-slate-400 font-medium">tự tính theo lịch</span> (mốc lắp / tạm dừng), gõ số = <span className="text-blue-600 font-medium">ép tay</span>; bấm <RefreshCw className="w-3 h-3 inline -mt-0.5" /> để về tự tính.
          </div>
          {dirty.size > 0 && (
            <div className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-1.5">
              ⚠ Còn <b>{dirty.size}</b> dòng chưa lưu (nền xanh) — bấm <b>Lưu</b>. Reload/rời trang khi chưa lưu sẽ mất thay đổi.
            </div>
          )}
        </div>
      } toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="Tìm khách / mã máy / số HĐ..." className="w-full sm:w-72" />
          {isCurYear && (
            <Button variant="outline" onClick={() => setResetDlg({ so_hddv: true, ngay_ky: true, don_gia: true, so_thang: true, het_han: false, txt: '' })}
              disabled={resetTargets.length === 0 || dirty.size > 0}
              title={dirty.size > 0 ? 'Lưu thay đổi trước khi đặt lại' : resetTargets.length === 0 ? 'Không có HĐ nào hết hạn trước hôm nay' : 'Đặt lại cấu hình các HĐ đã hết hạn'}
              className="h-9 text-xs font-semibold px-3 gap-1.5 ml-auto border-rose-300 text-rose-600 hover:bg-rose-50">
              <RotateCcw className="w-4 h-4" /> Đặt lại{resetTargets.length > 0 ? ` (${resetTargets.length})` : ''}
            </Button>
          )}
          <Button onClick={doSave} disabled={saving || dirty.size === 0} className={`h-9 text-xs font-semibold px-4 gap-1.5 ${isCurYear ? '' : 'ml-auto'}`}>
            <Save className="w-4 h-4" /> {saving ? 'Đang lưu…' : dirty.size > 0 ? `Lưu (${dirty.size})` : 'Đã lưu'}
          </Button>
          {v2Layout && <Button variant="outline" onClick={load} disabled={loading} title="Tải lại" className="h-9 px-3 gap-1.5 text-xs font-medium"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại</Button>}
        </div>
      }>
          <table className="w-full text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase border-b border-slate-200">
              <tr>
                <th onClick={() => handleSortMay('khach')} className={`px-3 py-2 text-left cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'khach' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Khách hàng
                    {sortFieldMay === 'khach' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('ma_may')} className={`px-2 py-2 text-left cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'ma_may' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Mã máy
                    {sortFieldMay === 'ma_may' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('model')} className={`px-2 py-2 text-left cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'model' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Model
                    {sortFieldMay === 'model' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('loai_hd')} className={`px-2 py-2 text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'loai_hd' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-center gap-1">
                    Loại HĐ
                    {sortFieldMay === 'loai_hd' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('ngay_het_han')} className={`px-2 py-2 text-center cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'ngay_het_han' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-center gap-1">
                    Hết hạn HĐBT
                    {sortFieldMay === 'ngay_het_han' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('so_hddv')} className={`px-3 py-2 text-left w-40 cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'so_hddv' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Số HĐDV
                    {sortFieldMay === 'so_hddv' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('ngay_ky')} className={`px-3 py-2 text-left w-36 cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'ngay_ky' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center gap-1">
                    Ngày ký HĐ
                    {sortFieldMay === 'ngay_ky' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th onClick={() => handleSortMay('don_gia_bt')} className={`px-3 py-2 text-right w-32 cursor-pointer select-none transition-colors hover:bg-slate-100 ${sortFieldMay === 'don_gia_bt' ? 'text-blue-600 font-bold bg-blue-50/60' : ''}`}>
                  <div className="flex items-center justify-end gap-1">
                    Đơn giá phí BT
                    {sortFieldMay === 'don_gia_bt' && (sortAscMay ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
                  </div>
                </th>
                <th className="px-3 py-2 text-center w-32" title="Trống = tự tính theo lịch bảo trì (mốc lắp / tạm dừng), kỳ 12 tháng kể từ ngày ký HĐ. Gõ số = ép tay (0..12); bấm ↺ để về tự tính.">
                  <span className="inline-flex items-center gap-1 justify-center">Số tháng <Info className="w-3 h-3 text-slate-400" /></span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && sortedMays.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-6 text-center text-sm text-slate-400"><RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />Đang tải phí bảo trì...</td></tr>
              ) : sortedMays.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-6 text-center text-slate-400">Không có máy HĐBT/MF.</td></tr>
              ) : mayPaged.pageItems.map(m => {
                // Máy MF (miễn phí) — kỳ này khách KHÔNG phải thanh toán: khóa 3 ô cấu hình + tô màu.
                const isMF = String(m.loai_hd || '').trim().toUpperCase() === 'MF'
                return (
                <tr key={m.id} className={isMF ? 'bg-amber-50' : (dirty.has(m.id) ? 'bg-blue-50/70' : 'hover:bg-slate-50')}>
                  <td className="px-3 py-1.5">{khName(m)}{m.soct_khach_cum ? <span className="ml-1 text-[10px] text-violet-600">(cụm)</span> : ''}</td>
                  <td className="px-2 py-1.5 font-mono text-xs">{m.ma_may}</td>
                  <td className="px-2 py-1.5 text-xs">{m.model}</td>
                  <td className="px-2 py-1.5 text-center text-xs">
                    <span className={`px-1.5 py-0.5 rounded t2 font-semibold border ${isMF ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>{m.loai_hd}</span>
                  </td>
                  <td className="px-2 py-1.5 text-center text-xs whitespace-nowrap">{fmtDate(m.ngay_het_han_hdbt) || '—'}</td>
                  {isMF ? (
                    <td colSpan={4} className="px-3 py-1.5 text-center text-xs font-medium text-amber-700 italic">MF - không thu phí bảo trì</td>
                  ) : (<>
                    <td className="px-3 py-1.5">
                      <Input value={m.so_hddv || ''} onChange={e => setLocal(m.id, 'so_hddv', e.target.value)}
                        className="h-8 bg-white" placeholder="VD: 310325/HĐDV-ST" />
                    </td>
                    <td className="px-3 py-1.5">
                      <DateField value={m.ngay_ky_hddv ? String(m.ngay_ky_hddv).slice(0, 10) : ''} heightClass="h-8" className="w-36"
                        onChange={v => setLocal(m.id, 'ngay_ky_hddv', v)} />
                    </td>
                    <td className="px-3 py-1.5">
                      <DonGiaInput value={m.don_gia_bt} onChange={n => setLocal(m.id, 'don_gia_bt', n)} />
                    </td>
                    <td className="px-3 py-1.5">
                      <SoThangCell value={m.so_thang_bt} auto={autoThangOf(m)} onChange={n => setLocal(m.id, 'so_thang_bt', n)} />
                    </td>
                  </>)}
                </tr>
                )
              })}
            </tbody>
          </table>
      </ListFrame>

      {/* ===== Modal tạo hóa đơn phí BT ===== */}
      {bill && (
        <div className="fixed inset-0 bg-slate-900/50 z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800">Tạo phí bảo trì — HĐ {bill.so_hddv}</h3>
              <button onClick={() => setBill(null)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
            </div>
            <div className="text-sm bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">
              <div className="font-semibold text-slate-800">{bill.khach}</div>
              {bill.diaChi && <div className="text-xs text-slate-500 mt-0.5">📍 {bill.diaChi}</div>}
            </div>
            {/* Chọn dạng dòng hóa đơn — "Theo máy" chỉ bật khi đồng giá. */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600">Dạng dòng hóa đơn</label>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setKieu('theo_may')} disabled={!bill.theoMayOk}
                  title={!bill.theoMayOk ? 'Đơn giá lệch hoặc có máy không đủ 12 tháng — không lập được dạng Theo máy' : ''}
                  className={`rounded-md border px-3 py-2 text-xs font-semibold text-left transition-colors ${bill.kieu === 'theo_may' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'} ${!bill.theoMayOk ? 'opacity-40 cursor-not-allowed' : ''}`}>
                  Theo máy
                  <span className="block font-normal text-[11px] text-slate-500 mt-0.5">ĐVT “Máy” · SL = số máy</span>
                </button>
                <button type="button" onClick={() => setKieu('gop')}
                  className={`rounded-md border px-3 py-2 text-xs font-semibold text-left transition-colors ${bill.kieu === 'gop' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  Gộp cả kỳ
                  <span className="block font-normal text-[11px] text-slate-500 mt-0.5">ĐVT “{bill.kieu === 'gop' ? bill.dvt : 'Năm'}” · SL = 1 · đơn giá = tổng</span>
                </button>
                <button type="button" onClick={() => setKieu('moi_may')}
                  title="Mỗi máy 1 dòng hóa đơn — tên dòng ghép từ tiền tố + model của máy"
                  className={`rounded-md border px-3 py-2 text-xs font-semibold text-left transition-colors ${bill.kieu === 'moi_may' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  Mỗi máy 1 dòng
                  <span className="block font-normal text-[11px] text-slate-500 mt-0.5">ĐVT “Máy” · {bill.soMay} dòng theo model</span>
                </button>
                <button type="button" onClick={() => setKieu('tuy_chinh')}
                  title="1 dòng nhập tay: ĐVT / SL / đơn giá tự do (vd Lần × 4 × 90.000). Dùng cho ca lạ không theo đơn giá máy."
                  className={`rounded-md border px-3 py-2 text-xs font-semibold text-left transition-colors ${bill.kieu === 'tuy_chinh' ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                  Tùy chỉnh
                  <span className="block font-normal text-[11px] text-slate-500 mt-0.5">ĐVT / SL / đơn giá nhập tay</span>
                </button>
              </div>
              {!bill.theoMayOk && <div className="text-[11px] text-amber-600">{bill.lech ? 'Đơn giá các máy khác nhau' : ''}{bill.lech && bill.thieuThang > 0 ? ' · ' : ''}{bill.thieuThang > 0 ? `${bill.thieuThang} máy không đủ 12 tháng` : ''} → chỉ lập được dạng <b>Gộp cả kỳ</b>.</div>}
            </div>

            <div className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3">
              {bill.kieu === 'theo_may' ? (
                <><span className="font-semibold">{bill.soMay}</span> máy × <span className="font-semibold">{fmtVndDec(bill.donGia)}</span> đ &nbsp;=&nbsp; </>
              ) : bill.kieu === 'moi_may' ? (
                <>Mỗi máy 1 dòng · <span className="font-semibold">{bill.soMay}</span> dòng{bill.lech ? ' (nhiều mức giá)' : ''}{bill.thieuThang > 0 ? ` · ${bill.thieuThang} máy < 12 tháng` : ''} &nbsp;=&nbsp; </>
              ) : bill.kieu === 'tuy_chinh' ? (
                <>Tùy chỉnh · <span className="font-semibold">{bill.tcSl || '0'}</span> {bill.dvt || '—'} × <span className="font-semibold">{bill.tcDonGia ? fmtVndDec(parseDec(bill.tcDonGia)) : '0'}</span> đ &nbsp;=&nbsp; </>
              ) : (
                <>Gộp <span className="font-semibold">{bill.soMay}</span> máy{bill.lech ? ' (nhiều mức giá)' : ''}{bill.thieuThang > 0 ? ` · ${bill.thieuThang} máy < 12 tháng` : ''} &nbsp;=&nbsp; </>
              )}
              <b className="text-slate-800">{fmtVnd(billPreVat)}</b> đ (chưa VAT) · VAT 8% → <b className="text-slate-800">{fmtVnd(billSauVat)}</b> đ · Năm lập: <b>{nam}</b>
            </div>

            {/* Bảng xem trước từng máy — soát khớp số office trước khi đẩy. ẨN với dạng "Tùy chỉnh" (độc lập với máy). */}
            {bill.kieu !== 'tuy_chinh' && (<>
            <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 sticky top-0">
                  <tr><th className="px-2 py-1 text-left font-semibold">Mã máy</th><th className="px-2 py-1 text-left font-semibold">Model</th><th className="px-2 py-1 text-right font-semibold">Đơn giá/năm</th><th className="px-2 py-1 text-center font-semibold">Tháng</th><th className="px-2 py-1 text-right font-semibold">Thành tiền</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bill.rows.map((r, i) => (
                    <tr key={i} className={r.thang < 12 ? 'bg-amber-50' : ''}>
                      <td className="px-2 py-1 font-mono">{r.ma_may}</td>
                      <td className={`px-2 py-1 ${r.model ? 'text-slate-600' : 'text-amber-600'}`} title={bill.kieu === 'moi_may' && !r.model ? 'Máy chưa có model — dòng HĐ sẽ dùng mã máy' : ''}>{r.model || (bill.kieu === 'moi_may' ? `(mã ${r.ma_may})` : '—')}</td>
                      <td className="px-2 py-1 text-right">{fmtVndDec(r.donGia)}</td>
                      <td className={`px-2 py-1 text-center font-semibold ${r.thang < 12 ? 'text-amber-700' : 'text-slate-500'}`}>{r.thang}</td>
                      <td className="px-2 py-1 text-right font-medium text-slate-700">{fmtVndDec(r.tt)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 font-bold text-slate-800 sticky bottom-0"><tr><td className="px-2 py-1" colSpan={4}>TỔNG (chưa VAT)</td><td className="px-2 py-1 text-right">{fmtVnd(billPreVat)}</td></tr></tfoot>
              </table>
            </div>
            <p className="text-[11px] text-slate-500 -mt-1">Cột <b>Tháng</b> tự tính theo lịch bảo trì (mốc lắp / tạm dừng), kỳ 12 tháng kể từ ngày ký HĐ. Muốn khác, nhập đè ở cột <b>Số tháng</b> bảng cấu hình.{bill.thieuThang > 0 ? ` Đang có ${bill.thieuThang} máy < 12 tháng (nền vàng) — soát lại trước khi đẩy.` : ''}</p>
            </>)}

            {bill.kieu === 'gop' && (
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">ĐVT dòng gộp</label>
                <Input value={bill.dvt} onChange={e => setBill({ ...bill, dvt: e.target.value })} className="h-8 bg-white w-32" placeholder="Năm" />
              </div>
            )}

            {bill.kieu === 'tuy_chinh' && (
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">ĐVT</label>
                  <Input value={bill.dvt} onChange={e => setBill({ ...bill, dvt: e.target.value })} className="h-9 bg-white" placeholder="Lần" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Số lượng</label>
                  <Input value={bill.tcSl} onChange={e => setBill({ ...bill, tcSl: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" className="h-9 bg-white text-right" placeholder="4" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Đơn giá (chưa VAT)</label>
                  <Input value={bill.tcDonGia} onChange={e => setBill({ ...bill, tcDonGia: e.target.value.replace(/[^\d.,]/g, '') })} inputMode="decimal" className="h-9 bg-white text-right" placeholder="90.000" />
                </div>
              </div>
            )}

            {bill.kieu === 'moi_may' ? (
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Tiền tố dòng dịch vụ (ghép với model từng máy)</label>
                <Input value={bill.tien_to} onChange={e => setBill({ ...bill, tien_to: e.target.value })}
                  className="h-9 bg-white text-sm" placeholder="Phí dịch vụ bảo trì máy photocopy" />
                <p className="text-[11px] text-slate-500">Mỗi dòng HĐ = “<b>{bill.tien_to.trim() || 'Phí dịch vụ bảo trì máy photocopy'}</b> + model”. VD: <span className="italic">{(bill.tien_to.trim() || 'Phí dịch vụ bảo trì máy photocopy')} {bill.rows.find(r => r.model)?.model || bill.rows[0]?.ma_may || ''}</span></p>
              </div>
            ) : (
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Nội dung dòng dịch vụ (sửa tự do)</label>
                <textarea value={bill.ten_dong} onChange={e => setBill({ ...bill, ten_dong: e.target.value })} rows={3}
                  className="w-full p-2.5 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-blue-400 outline-none" />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setBill(null)} disabled={pushing} className="h-9">Hủy</Button>
              <Button onClick={doPush} disabled={pushing || (
                bill.kieu === 'moi_may' ? !bill.tien_to.trim()
                : bill.kieu === 'tuy_chinh' ? (!bill.ten_dong.trim() || !bill.dvt.trim() || !((parseDec(bill.tcSl) || 0) > 0) || !((parseDec(bill.tcDonGia) || 0) > 0))
                : !bill.ten_dong.trim()
              )} className="h-9 gap-1.5"><Send className="w-4 h-4" /> {pushing ? 'Đang đẩy…' : 'Đẩy Kanban'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Modal "Đặt lại" cấu hình phí BT năm cũ ===== */}
      {resetDlg && (() => {
        const n = resetTargets.length
        const cols = [
          ['so_hddv', 'Số HĐDV'], ['ngay_ky', 'Ngày ký HĐ'], ['don_gia', 'Đơn giá phí BT'], ['so_thang', 'Số tháng'],
        ] as [keyof typeof resetDlg, string][]
        const anyCol = resetDlg.so_hddv || resetDlg.ngay_ky || resetDlg.don_gia || resetDlg.so_thang || resetDlg.het_han
        const okText = resetDlg.txt.trim() === String(n)
        return (
          <div className="fixed inset-0 bg-slate-900/50 z-[80] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-3" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-rose-700 flex items-center gap-2"><AlertTriangle className="w-5 h-5" /> Đặt lại cấu hình phí BT</h3>
                <button onClick={() => setResetDlg(null)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
              </div>
              <div className="text-sm bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-rose-800">
                Sẽ đặt lại <b>{n}</b> máy có <b>Hết hạn HĐBT trước hôm nay</b> ({fmtDate(todayVN)}). Đã bỏ qua máy MF và máy chưa nhập cấu hình. <b>Không hoàn tác được.</b>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600">Xóa trắng cột nào?</label>
                <div className="grid grid-cols-2 gap-1.5">
                  {cols.map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={!!resetDlg[k]} onChange={e => setResetDlg({ ...resetDlg, [k]: e.target.checked })} className="w-4 h-4 accent-rose-600" />
                      {label}
                    </label>
                  ))}
                </div>
                <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer mt-1 pt-1.5 border-t border-slate-100">
                  <input type="checkbox" checked={resetDlg.het_han} onChange={e => setResetDlg({ ...resetDlg, het_han: e.target.checked })} className="w-4 h-4 accent-rose-600 mt-0.5" />
                  <span>Hết hạn HĐBT <span className="text-[11px] text-amber-600">(admin nhập ở Khách hàng — mặc định KHÔNG xóa)</span></span>
                </label>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Gõ số <b className="text-rose-600">{n}</b> để xác nhận</label>
                <Input value={resetDlg.txt} onChange={e => setResetDlg({ ...resetDlg, txt: e.target.value })} inputMode="numeric"
                  placeholder={`Gõ ${n}`} className="h-9 bg-white" />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" onClick={() => setResetDlg(null)} disabled={resetting} className="h-9">Hủy</Button>
                <Button onClick={doReset} disabled={resetting || !anyCol || !okText || n === 0}
                  className="h-9 gap-1.5 bg-rose-600 hover:bg-rose-700 text-white">
                  <RotateCcw className="w-4 h-4" /> {resetting ? 'Đang đặt lại…' : `Đặt lại ${n} máy`}
                </Button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
