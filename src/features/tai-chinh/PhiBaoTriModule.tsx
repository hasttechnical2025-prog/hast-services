'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import DateField from '@/components/DateField'
import { usePaged, ListFrame, SearchInput, StatRow, StatCard, fmtDate, fmtMoney, fmtMoneyDec, parseDecMoney, normVi } from '@/ui'
import { Send, X, RefreshCw, Save, ChevronUp, ChevronDown, SlidersHorizontal, ClipboardCheck, CheckCircle2, Wallet } from 'lucide-react'
import { fmtThang } from '@/lib/bao-tri'

interface PhiBtMay {
  id: string
  id_khach_hang: string
  ma_may: string
  ten_khach_hang: string
  model: string
  vi_tri_dat_may: string
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  ghi_chu_bao_tri?: string | null
  don_gia_bt: number | null
  so_thang_bt: number | null
  thang_hieu_luc: number
  da_lam: number
  theo_hd: number
}

interface PhiBtContract {
  id: string
  ma_khach_cum?: string | null
  ten_khach: string
  dia_chi: string
  loai_hd: string
  so_hddv: string
  ngay_ky_hddv: string
  ngay_bat_dau: string
  ngay_ket_thuc: string
  tam_hoan_tu_thang?: string | null
  tam_hoan_den_thang?: string | null
  ghi_chu: string
  trang_thai: 'hieu_luc' | 'ket_thuc'
  so_thang_ky: number
  so_da_lam: number
  so_theo_hd: number
  so_thieu: number
  billed: { report: string; thanh_tien: number; so_hoa_don: string | null; trang_thai_hd: string | null } | null
  mays: PhiBtMay[]
}

const thangOf = (m: PhiBtMay) => {
  if (m.so_thang_bt != null) {
    const t = Math.trunc(Number(m.so_thang_bt))
    return Number.isFinite(t) ? Math.min(24, Math.max(0, t)) : m.thang_hieu_luc
  }
  return m.thang_hieu_luc
}
const ttExactOf = (m: PhiBtMay) => (Number(m.don_gia_bt) || 0) * thangOf(m) / 12
const tongOf = (c: PhiBtContract) => Math.round(c.mays.reduce((s, m) => s + ttExactOf(m), 0))

function DonGiaInput({ value, onChange, heightClass = 'h-8' }: { value: number | null; onChange: (n: number | null) => void; heightClass?: string }) {
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState('')
  return (
    <Input
      value={editing ? raw : (value != null ? fmtMoneyDec(value, 5) : '')}
      inputMode="decimal"
      placeholder="0"
      title="Đơn giá/máy/năm (chưa VAT) — nhập được số lẻ tối đa 5 chữ số thập phân"
      className={`${heightClass} bg-white text-right text-xs font-mono`}
      onFocus={() => { setRaw(value != null ? String(value) : ''); setEditing(true) }}
      onChange={e => setRaw(e.target.value.replace(/[^\d.,]/g, ''))}
      onBlur={() => { setEditing(false); onChange(parseDecMoney(raw)) }}
    />
  )
}

function SoThangCell({ value, auto, onChange }: { value: number | null; auto: number; onChange: (n: number | null) => void }) {
  const manual = value != null
  return (
    <div className="flex items-center justify-center gap-1">
      <Input
        value={manual ? String(value) : ''}
        placeholder={String(auto)}
        inputMode="numeric"
        className={`h-8 bg-white text-center text-xs ${manual ? 'w-14 text-blue-600 font-medium border-blue-300' : 'w-[68px] text-slate-400'}`}
        title={manual ? 'Ép tay — bấm ↺ để về tự tính' : 'Trống = tự tính theo kỳ HĐ & lịch tạm dừng; gõ số để ép tay (0..24)'}
        onChange={e => { const d = e.target.value.replace(/[^\d]/g, ''); onChange(d ? Math.min(24, Number(d)) : null) }}
      />
      {manual && (
        <button
          type="button"
          onClick={() => onChange(null)}
          title="Về tự tính theo kỳ HĐ"
          aria-label="Về tự tính theo kỳ HĐ"
          className="h-7 w-7 shrink-0 flex items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}

export default function PhiBaoTriModule({ showNotification }: { showNotification: (t: 'success' | 'error', m: string) => void; v2Layout?: boolean }) {
  const [contracts, setContracts] = useState<PhiBtContract[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [billFilter, setBillFilter] = useState<'unbilled' | 'billed' | 'all'>('unbilled')
  const [sortField, setSortField] = useState<'khach' | 'so_hddv' | 'ky' | 'so_may' | 'so_bt' | 'thanh_tien'>('ky')
  const [sortAsc, setSortAsc] = useState(true)

  // Modal chỉnh giá / số HĐDV / số tháng (Office được phép)
  const [editHd, setEditHd] = useState<{
    id: string
    ten_khach: string
    ngay_bat_dau: string
    ngay_ket_thuc: string
    so_hddv: string
    ngay_ky_hddv: string
    mays: PhiBtMay[]
  } | null>(null)
  const [bulkPrice, setBulkPrice] = useState<number | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)

  // Modal Đẩy Kanban (4 dạng dòng hóa đơn chuẩn)
  const [billModal, setBillModal] = useState<{
    hd: PhiBtContract
    kieu: 'theo_may' | 'gop' | 'moi_may' | 'tuy_chinh'
    ten_dong: string
    tien_to: string
    dvt: string
    tcSl: string
    tcDonGia: string
    theoMayOk: boolean
    tong: number
    donGia: number
    soMay: number
  } | null>(null)
  const [pushing, setPushing] = useState(false)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const res = await fetch('/api/admin/phi-bao-tri')
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi tải dữ liệu')
      setContracts(j.data || [])
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    } finally {
      setLoading(false)
    }
  }, [showNotification])

  useEffect(() => {
    const t = setTimeout(() => { void load(false) }, 0)
    return () => clearTimeout(t)
  }, [load])

  const stats = useMemo(() => {
    let unbilled = 0
    let billedCount = 0
    let unbilledTotal = 0
    let billedTotal = 0
    for (const c of contracts) {
      if (c.billed) {
        billedCount++
        billedTotal += c.billed.thanh_tien
      } else {
        unbilled++
        unbilledTotal += tongOf(c)
      }
    }
    return { total: contracts.length, unbilled, billedCount, unbilledTotal, billedTotal }
  }, [contracts])

  const filtered = useMemo(() => {
    const tokens = normVi(q.trim()).split(/\s+/).filter(Boolean)
    const list = contracts.filter(c => {
      if (billFilter === 'unbilled' && c.billed) return false
      if (billFilter === 'billed' && !c.billed) return false
      if (tokens.length) {
        const mayStr = c.mays.map(m => `${m.ma_may} ${m.model}`).join(' ')
        const hay = normVi(`${c.ten_khach} ${c.so_hddv} ${c.ma_khach_cum || ''} ${mayStr}`)
        if (!tokens.every(t => hay.includes(t))) return false
      }
      return true
    })
    const dir = sortAsc ? 1 : -1
    list.sort((a, b) => {
      let cmp = 0
      const ttA = a.billed ? a.billed.thanh_tien : tongOf(a)
      const ttB = b.billed ? b.billed.thanh_tien : tongOf(b)
      if (sortField === 'khach') cmp = a.ten_khach.localeCompare(b.ten_khach, 'vi')
      else if (sortField === 'so_hddv') cmp = (a.so_hddv || 'zzz').localeCompare(b.so_hddv || 'zzz', 'vi', { numeric: true })
      else if (sortField === 'ky') cmp = a.ngay_ket_thuc.localeCompare(b.ngay_ket_thuc)
      else if (sortField === 'so_may') cmp = a.mays.length - b.mays.length
      else if (sortField === 'so_bt') {
        const rA = a.so_theo_hd > 0 ? a.so_da_lam / a.so_theo_hd : -1
        const rB = b.so_theo_hd > 0 ? b.so_da_lam / b.so_theo_hd : -1
        cmp = rA - rB || (a.so_da_lam - b.so_da_lam)
      }
      else if (sortField === 'thanh_tien') cmp = ttA - ttB
      if (cmp === 0) cmp = a.ten_khach.localeCompare(b.ten_khach, 'vi')
      return cmp * dir
    })
    return list
  }, [contracts, q, billFilter, sortField, sortAsc])

  const paged = usePaged(filtered, 'phibt-hd')

  const handleSort = (f: typeof sortField) => {
    if (sortField === f) setSortAsc(p => !p)
    else { setSortField(f); setSortAsc(f === 'thanh_tien' || f === 'so_may' || f === 'so_bt' ? false : true) }
  }

  const openEditPricing = (c: PhiBtContract) => {
    setBulkPrice(null)
    setEditHd({
      id: c.id,
      ten_khach: c.ten_khach,
      ngay_bat_dau: c.ngay_bat_dau,
      ngay_ket_thuc: c.ngay_ket_thuc,
      so_hddv: c.so_hddv || '',
      ngay_ky_hddv: c.ngay_ky_hddv || '',
      mays: c.mays.map(m => ({ ...m })),
    })
  }

  const saveEditPricing = async () => {
    if (!editHd) return
    setSavingEdit(true)
    try {
      const res = await fetch('/api/admin/phi-bao-tri', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hdbt_id: editHd.id,
          so_hddv: editHd.so_hddv.trim() || null,
          ngay_ky_hddv: editHd.ngay_ky_hddv || null,
          items: editHd.mays.map(m => ({ id: m.id, don_gia_bt: m.don_gia_bt, so_thang_bt: m.so_thang_bt })),
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu')
      showNotification('success', `Đã lưu cấu hình phí bảo trì (${j.saved} máy).`)
      setEditHd(null)
      await load(true)
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSavingEdit(false)
    }
  }

  const openBillModal = (c: PhiBtContract) => {
    if (!c.so_hddv.trim()) {
      showNotification('error', 'Cần bấm Cấu hình giá / Số HĐ để điền Số HĐDV trước khi đẩy Kanban.')
      return
    }
    const priced = c.mays.filter(m => Number(m.don_gia_bt) > 0)
    const giaSet = new Set(priced.map(m => Math.round(Number(m.don_gia_bt))))
    const allFull = priced.length > 0 && priced.every(m => thangOf(m) === 12)
    const theoMayOk = priced.length > 0 && giaSet.size === 1 && allFull
    const tong = tongOf(c)
    const tu = fmtDate(c.ngay_bat_dau)
    const den = fmtDate(c.ngay_ket_thuc)
    const kyKy = c.ngay_ky_hddv ? ` ký ngày ${fmtDate(c.ngay_ky_hddv)}` : ''
    const ten_dong = `Phí dịch vụ kỹ thuật tổng hợp máy photocopy từ ${tu} đến ${den} theo hợp đồng số ${c.so_hddv}${kyKy}`
    const tien_to = `Phí dịch vụ kỹ thuật tổng hợp từ ${tu} đến ${den} theo HĐ ${c.so_hddv}${kyKy} - máy`
    const kieu = priced.length === 0 ? 'tuy_chinh' : (theoMayOk ? 'theo_may' : 'gop')
    setBillModal({
      hd: c,
      kieu,
      ten_dong,
      tien_to,
      dvt: kieu === 'theo_may' ? 'Máy' : kieu === 'tuy_chinh' ? 'Lần' : 'Năm',
      tcSl: '1',
      tcDonGia: tong > 0 ? String(tong) : '',
      theoMayOk,
      tong,
      donGia: priced[0]?.don_gia_bt ? Number(priced[0].don_gia_bt) : 0,
      soMay: priced.length,
    })
  }

  const doPushKanban = async () => {
    if (!billModal) return
    setPushing(true)
    try {
      const payload: Record<string, unknown> = {
        hdbt_id: billModal.hd.id,
        kieu: billModal.kieu,
        ten_dong: billModal.ten_dong,
        tien_to: billModal.tien_to,
        dvt: billModal.dvt,
      }
      if (billModal.kieu === 'tuy_chinh') {
        payload.so_luong = parseDecMoney(billModal.tcSl) ?? 0
        payload.don_gia = parseDecMoney(billModal.tcDonGia) ?? 0
      }
      const res = await fetch('/api/admin/phi-bao-tri/day-kanban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi đẩy Kanban')
      showNotification('success', `Đã đẩy HĐ ${billModal.hd.so_hddv} sang Kanban (${fmtMoney(j.thanh_tien)} đ).`)
      setBillModal(null)
      await load(true)
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    } finally {
      setPushing(false)
    }
  }

  return (
    <div className="space-y-4">
      <StatRow>
        <StatCard
          label="Chưa lên hóa đơn"
          value={stats.unbilled}
          sub={stats.unbilledTotal > 0 ? `${fmtMoney(stats.unbilledTotal)} đ` : 'chưa có giá'}
          icon={Wallet}
          tone="amber"
        />
        <StatCard
          label="Đã lên hóa đơn"
          value={stats.billedCount}
          sub={`${fmtMoney(stats.billedTotal)} đ`}
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          label="Tổng kỳ HĐBT"
          value={stats.total}
          sub="tự loại trừ MF miễn phí"
          icon={ClipboardCheck}
          tone="blue"
        />
      </StatRow>

      <ListFrame
        paged={filtered.length > 0 ? paged : undefined}
        unit="hợp đồng"
        aboveTable={
          <div className="rounded-lg bg-blue-50 border border-blue-200 text-blue-800 t2 px-3 py-2">
            ℹ️ Danh sách đọc trực tiếp từ <span className="font-medium">Hợp đồng Bảo trì (HĐBT)</span> — mỗi dòng là 1 kỳ hợp đồng. Bấm <span className="font-medium">Cấu hình giá / Số HĐ</span> để nhập Số HĐDV, Ngày ký, Đơn giá &amp; Số tháng, rồi bấm <span className="font-medium">Đẩy Kanban</span>.
          </div>
        }
        toolbar={
          <div className="flex items-center gap-2 flex-wrap w-full">
            <SearchInput value={q} onChange={setQ} placeholder="Tìm khách cụm / số HĐDV / mã máy…" className="w-full sm:w-72" />
            <select
              value={billFilter}
              onChange={e => setBillFilter(e.target.value as typeof billFilter)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="unbilled">Chưa lên hóa đơn ({stats.unbilled})</option>
              <option value="billed">Đã lên hóa đơn ({stats.billedCount})</option>
              <option value="all">Tất cả ({stats.total})</option>
            </select>
            <Button variant="outline" onClick={() => load(false)} disabled={loading} className="h-9 px-3 gap-1.5 text-xs ml-auto">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
            </Button>
          </div>
        }
      >
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 font-semibold uppercase border-b border-slate-200 select-none">
            <tr>
              <th onClick={() => handleSort('so_hddv')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap">
                <span className="inline-flex items-center gap-1">Số HĐDV {sortField === 'so_hddv' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th onClick={() => handleSort('khach')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100">
                <span className="inline-flex items-center gap-1">Khách cụm {sortField === 'khach' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th onClick={() => handleSort('ky')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap">
                <span className="inline-flex items-center gap-1">Kỳ hợp đồng {sortField === 'ky' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th onClick={() => handleSort('so_may')} className="px-3 py-2.5 text-center cursor-pointer hover:bg-slate-100 whitespace-nowrap">
                <span className="inline-flex items-center gap-1 justify-center">Máy {sortField === 'so_may' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th onClick={() => handleSort('so_bt')} className="px-3 py-2.5 text-center cursor-pointer hover:bg-slate-100 whitespace-nowrap">
                <span className="inline-flex items-center gap-1 justify-center">Sổ bảo trì {sortField === 'so_bt' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th onClick={() => handleSort('thanh_tien')} className="px-3 py-2.5 text-right cursor-pointer hover:bg-slate-100 whitespace-nowrap">
                <span className="inline-flex items-center gap-1 justify-end">Thành tiền (trước VAT) {sortField === 'thanh_tien' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}</span>
              </th>
              <th className="px-3 py-2.5 text-center whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && contracts.length === 0 ? (
              <tr><td colSpan={7} className="py-10 text-center text-slate-400">Đang tải danh sách hợp đồng…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={7} className="py-10 text-center text-slate-400 italic">Không có hợp đồng HĐBT nào khớp bộ lọc.</td></tr>
            ) : paged.pageItems.map(c => {
              const tt = c.billed ? c.billed.thanh_tien : tongOf(c)
              const thieuThang = c.mays.filter(m => thangOf(m) < c.so_thang_ky).length
              const duSo = c.so_theo_hd > 0 && c.so_da_lam >= c.so_theo_hd
              return (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap">
                    {c.so_hddv ? <span className="text-slate-800">{c.so_hddv}</span> : <span className="font-sans italic text-amber-600">Chưa nhập số</span>}
                    {c.ngay_ky_hddv && <div className="font-sans t2 text-slate-400">Ký {fmtDate(c.ngay_ky_hddv)}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-slate-800">{c.ten_khach}</div>
                    {c.ma_khach_cum && <div className="t2 text-slate-400 font-mono">Cụm {c.ma_khach_cum}</div>}
                  </td>
                  <td className="px-3 py-2.5 font-mono whitespace-nowrap text-slate-700">
                    <div>{fmtDate(c.ngay_bat_dau)} → {fmtDate(c.ngay_ket_thuc)}</div>
                    {c.trang_thai === 'ket_thuc' && <span className="font-sans t3 text-slate-400">kỳ cũ</span>}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    <div className="text-slate-800">{c.mays.length}</div>
                    {thieuThang > 0 && <div className="t3 text-amber-700">{thieuThang} máy lẻ tháng</div>}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded-full t2 font-normal border ${duSo ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                      {c.so_da_lam} / {c.so_theo_hd} lượt
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                    {tt > 0 ? <span className="text-slate-800">{fmtMoney(tt)} đ</span> : <span className="text-slate-300 font-sans italic">Chưa có giá</span>}
                  </td>
                  <td className="px-3 py-2.5 text-center whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {c.billed ? (
                        <span className="px-2 py-0.5 rounded-full t2 font-normal bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {c.billed.so_hoa_don ? `Đã xuất HĐ · ${c.billed.so_hoa_don}` : (c.billed.trang_thai_hd || 'Đã đẩy Kanban')}
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditPricing(c)}
                            title="Cấu hình giá & Số HĐ"
                            aria-label="Cấu hình giá & Số HĐ"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200 transition"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openBillModal(c)}
                            title="Đẩy Kanban"
                            aria-label="Đẩy Kanban"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 transition"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </ListFrame>

      {/* MODAL CHỈNH GIÁ / SỐ HĐDV / SỐ THÁNG (OFFICE) */}
      {editHd && (
        <div className="fixed inset-0 z-[75] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-800">Cấu hình phí bảo trì — {editHd.ten_khach}</h3>
                <p className="t2 text-slate-500">Kỳ HĐ: {fmtDate(editHd.ngay_bat_dau)} → {fmtDate(editHd.ngay_ket_thuc)}</p>
              </div>
              <button onClick={() => setEditHd(null)} className="text-slate-400 hover:text-slate-700" aria-label="Đóng"><X className="w-5 h-5" /></button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Số HĐDV</label>
                  <Input
                    value={editHd.so_hddv}
                    onChange={e => setEditHd(prev => prev ? { ...prev, so_hddv: e.target.value } : prev)}
                    placeholder="VD: 125/2026/HĐBT"
                    className="h-9 bg-white font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Ngày ký HĐDV</label>
                  <DateField
                    value={editHd.ngay_ky_hddv}
                    onChange={v => setEditHd(prev => prev ? { ...prev, ngay_ky_hddv: v } : prev)}
                    heightClass="h-9"
                    placeholder="Ngày in trên dòng HĐ"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Áp nhanh 1 đơn giá cho cả HĐ</label>
                  <div className="flex gap-1.5">
                    <DonGiaInput value={bulkPrice} onChange={setBulkPrice} heightClass="h-9" />
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 px-2.5 text-xs shrink-0"
                      disabled={bulkPrice == null}
                      onClick={() => setEditHd(prev => prev ? { ...prev, mays: prev.mays.map(m => ({ ...m, don_gia_bt: bulkPrice })) } : prev)}
                    >
                      Áp tất
                    </Button>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 font-semibold uppercase border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Mã máy</th>
                      <th className="px-3 py-2">Model / Ghi chú</th>
                      <th className="px-3 py-2 text-center w-28">Số tháng</th>
                      <th className="px-3 py-2 text-right w-40">Đơn giá/năm (trước VAT)</th>
                      <th className="px-3 py-2 text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {editHd.mays.map((m, idx) => {
                      const noteParts = [
                        m.bat_dau_tu_thang ? `Lắp ${fmtThang(m.bat_dau_tu_thang)}` : '',
                        m.tam_dung_tu_thang ? `Dừng ${fmtThang(m.tam_dung_tu_thang)}${m.tam_dung_den_thang ? `→${fmtThang(m.tam_dung_den_thang)}` : ''}` : '',
                        m.ghi_chu_bao_tri || '',
                      ].filter(Boolean)
                      return (
                        <tr key={m.id}>
                          <td className="px-3 py-2 font-mono text-slate-800 whitespace-nowrap">{m.ma_may}</td>
                          <td className="px-3 py-2">
                            <div className="text-slate-700">{m.model || '—'}</div>
                            {noteParts.length > 0 && (
                              <div className="t2 text-slate-400">{noteParts.join(' · ')}</div>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <SoThangCell
                              value={m.so_thang_bt}
                              auto={m.thang_hieu_luc}
                              onChange={n => setEditHd(prev => prev ? { ...prev, mays: prev.mays.map((x, i) => (i === idx ? { ...x, so_thang_bt: n } : x)) } : prev)}
                            />
                          </td>
                          <td className="px-3 py-2">
                            <DonGiaInput
                              value={m.don_gia_bt}
                              onChange={n => setEditHd(prev => prev ? { ...prev, mays: prev.mays.map((x, i) => (i === idx ? { ...x, don_gia_bt: n } : x)) } : prev)}
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-800 whitespace-nowrap">
                            {fmtMoney(Math.round(ttExactOf(m)))} đ
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="text-right text-sm font-semibold text-blue-700">
                Tổng cộng (trước VAT): {fmtMoney(Math.round(editHd.mays.reduce((s, m) => s + ttExactOf(m), 0)))} đ
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <Button variant="outline" onClick={() => setEditHd(null)} disabled={savingEdit} className="h-9 text-xs">Hủy</Button>
              <Button onClick={saveEditPricing} disabled={savingEdit} className="h-9 px-4 text-xs gap-1.5">
                <Save className="w-4 h-4" /> {savingEdit ? 'Đang lưu…' : 'Lưu cấu hình phí'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL ĐẨY KANBAN */}
      {billModal && (
        <div className="fixed inset-0 z-[80] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-800">Đẩy phí bảo trì sang Kanban</h3>
                <p className="t2 text-slate-500">
                  <span className="text-slate-700">{billModal.hd.ten_khach}</span> · HĐ <span className="font-mono">{billModal.hd.so_hddv}</span> ({fmtDate(billModal.hd.ngay_bat_dau)} → {fmtDate(billModal.hd.ngay_ket_thuc)})
                </p>
              </div>
              <button onClick={() => setBillModal(null)} className="text-slate-400 hover:text-slate-700" aria-label="Đóng"><X className="w-5 h-5" /></button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="space-y-1">
                <label className="block font-medium text-slate-600">Kiểu lập dòng hóa đơn</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {([
                    ['theo_may', 'Theo máy', !billModal.theoMayOk],
                    ['gop', 'Gộp cả kỳ', billModal.soMay === 0],
                    ['moi_may', 'Mỗi máy 1 dòng', billModal.soMay === 0],
                    ['tuy_chinh', 'Tùy chỉnh', false],
                  ] as const).map(([k, lbl, dis]) => (
                    <button
                      key={k}
                      type="button"
                      disabled={dis}
                      onClick={() => setBillModal(b => b ? { ...b, kieu: k, dvt: k === 'theo_may' ? 'Máy' : k === 'tuy_chinh' ? 'Lần' : 'Năm' } : b)}
                      className={`h-8 rounded-md border text-xs font-medium transition disabled:opacity-40 ${
                        billModal.kieu === k ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {billModal.kieu === 'moi_may' ? (
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Tiền tố tên dòng (sẽ tự ghép + model từng máy)</label>
                  <textarea
                    rows={3}
                    value={billModal.tien_to}
                    onChange={e => setBillModal(b => b ? { ...b, tien_to: e.target.value } : b)}
                    className="w-full rounded-md border border-slate-300 p-2 text-xs"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Nội dung dòng dịch vụ trên hóa đơn</label>
                  <textarea
                    rows={3}
                    value={billModal.ten_dong}
                    onChange={e => setBillModal(b => b ? { ...b, ten_dong: e.target.value } : b)}
                    className="w-full rounded-md border border-slate-300 p-2 text-xs"
                  />
                </div>
              )}

              {billModal.kieu === 'tuy_chinh' ? (
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">ĐVT</label>
                    <Input value={billModal.dvt} onChange={e => setBillModal(b => b ? { ...b, dvt: e.target.value } : b)} className="h-8 text-xs bg-white" />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Số lượng</label>
                    <Input value={billModal.tcSl} onChange={e => setBillModal(b => b ? { ...b, tcSl: e.target.value } : b)} className="h-8 text-xs bg-white text-right font-mono" />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Đơn giá (trước VAT)</label>
                    <Input value={billModal.tcDonGia} onChange={e => setBillModal(b => b ? { ...b, tcDonGia: e.target.value } : b)} className="h-8 text-xs bg-white text-right font-mono" />
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-600">
                    {billModal.kieu === 'theo_may' ? `${billModal.soMay} máy × ${fmtMoneyDec(billModal.donGia, 5)} đ` : `${billModal.soMay} máy · ${billModal.kieu === 'moi_may' ? 'tách dòng từng máy' : 'gộp 1 dòng'}`}
                  </span>
                  <span className="text-sm font-semibold text-blue-700 font-mono">{fmtMoney(billModal.tong)} đ</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <Button variant="outline" onClick={() => setBillModal(null)} disabled={pushing} className="h-9 text-xs">Hủy</Button>
              <Button onClick={doPushKanban} disabled={pushing} className="h-9 px-4 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700">
                <Send className="w-4 h-4" /> {pushing ? 'Đang đẩy…' : 'Xác nhận đẩy Kanban'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
