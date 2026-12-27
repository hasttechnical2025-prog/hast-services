'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import DateField from '@/components/DateField'
import {
  usePaged,
  ListFrame,
  SearchInput,
  ClearFilters,
  fmtDate,
  fmtMoney,
  fmtMoneyDec,
  parseDecMoney,
  normVi,
  useDirtyState,
} from '@/ui'
import { normDirtyText } from '@/lib/dirty-state'
import {
  Send,
  X,
  RefreshCw,
  Save,
  ChevronUp,
  ChevronDown,
  SlidersHorizontal,
  Eye,
  AlertTriangle,
  Loader2,
} from 'lucide-react'
import { fmtThang } from '@/lib/bao-tri'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import {
  VALID_PHI_BT_VATS,
  buildPhiBtInvoiceLines,
  defaultDvtForKieu,
  isTheoMayEligible,
  ttExactMay,
  type PhiBtKieu,
  type PhiBtVatRate,
} from '@/lib/phi-bao-tri'
import { BAOTRI_TOPIC, DATA_EVENT, JOBS_TOPIC } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { useSession } from '@/features/_shell/SessionProvider'
import { resolveDefaultVat } from '@/lib/vat-config'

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

interface PhiBtBilledInfo {
  report: string
  thanh_tien: number
  tien_vat: number
  sau_vat: number
  vat_rates: number[]
  so_hoa_don: string | null
  trang_thai_hd: string | null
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
  billed: PhiBtBilledInfo | null
  mays: PhiBtMay[]
}

type SortField = 'khach' | 'so_hddv' | 'ky' | 'so_may' | 'so_bt' | 'thanh_tien'

const thangOf = (m: PhiBtMay) => {
  if (m.so_thang_bt != null) {
    const t = Math.trunc(Number(m.so_thang_bt))
    return Number.isFinite(t) ? Math.min(24, Math.max(0, t)) : m.thang_hieu_luc
  }
  return m.thang_hieu_luc
}

const tongOf = (c: PhiBtContract) =>
  Math.round(c.mays.reduce((s, m) => s + ttExactMay(m.don_gia_bt, thangOf(m)), 0))

function SortTh({
  label,
  field,
  activeField,
  asc,
  onSort,
  align = 'left',
}: {
  label: string
  field: SortField
  activeField: SortField
  asc: boolean
  onSort: (f: SortField) => void
  align?: 'left' | 'center' | 'right'
}) {
  const active = activeField === field
  const alignCls = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
  const justifyCls = align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'
  return (
    <th
      onClick={() => onSort(field)}
      className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap ${alignCls}`}
    >
      <span className={`inline-flex items-center gap-1 ${justifyCls}`}>
        {label}
        {active &&
          (asc ? (
            <ChevronUp className="w-3.5 h-3.5 text-blue-600" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-blue-600" />
          ))}
      </span>
    </th>
  )
}

function DonGiaInput({
  value,
  onChange,
  heightClass = 'h-8',
}: {
  value: number | null
  onChange: (n: number | null) => void
  heightClass?: string
}) {
  const [editing, setEditing] = useState(false)
  const [raw, setRaw] = useState('')
  return (
    <Input
      value={editing ? raw : value != null ? fmtMoneyDec(value, INVOICE_MAX_DECIMALS) : ''}
      inputMode="decimal"
      placeholder="0"
      title={`Đơn giá/máy/năm (chưa VAT) — nhập được số lẻ tối đa ${INVOICE_MAX_DECIMALS} chữ số thập phân`}
      className={`${heightClass} bg-white text-right text-xs font-mono`}
      onFocus={() => {
        setRaw(value != null ? String(value).replace('.', ',') : '')
        setEditing(true)
      }}
      onChange={e => setRaw(e.target.value.replace(/[^\d.,]/g, ''))}
      onBlur={() => {
        setEditing(false)
        const parsed = parseDecMoney(raw)
        onChange(parsed == null ? null : roundDec(parsed, INVOICE_MAX_DECIMALS))
      }}
    />
  )
}

function SoThangCell({
  value,
  auto,
  onChange,
}: {
  value: number | null
  auto: number
  onChange: (n: number | null) => void
}) {
  const manual = value != null
  return (
    <div className="flex items-center justify-center gap-1">
      <Input
        value={manual ? String(value) : ''}
        placeholder={String(auto)}
        inputMode="numeric"
        className={`h-8 bg-white text-center text-xs ${
          manual ? 'w-14 text-blue-600 font-medium border-blue-300' : 'w-[68px] text-slate-400'
        }`}
        title={
          manual
            ? 'Ép tay — bấm ↺ để về tự tính'
            : 'Trống = tự tính theo kỳ HĐ & lịch tạm dừng; gõ số để ép tay (0..24)'
        }
        onChange={e => {
          const d = e.target.value.replace(/[^\d]/g, '')
          onChange(d ? Math.min(24, Number(d)) : null)
        }}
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

export default function PhiBaoTriModule({
  showNotification,
}: {
  showNotification: (t: 'success' | 'error', m: string) => void
}) {
  const { config } = useSession()
  const [contracts, setContracts] = useState<PhiBtContract[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [billFilter, setBillFilter] = useState<'unbilled' | 'billed' | 'all'>('unbilled')
  const [kyFilter, setKyFilter] = useState<'all' | 'hieu_luc' | 'ket_thuc'>('all')
  const [sortField, setSortField] = useState<SortField>('ky')
  const [sortAsc, setSortAsc] = useState(true)

  // Modal cấu hình giá (chưa đẩy) hoặc xem chi tiết chỉ đọc (đã đẩy Kanban)
  const [editHd, setEditHd] = useState<{
    id: string
    ten_khach: string
    ngay_bat_dau: string
    ngay_ket_thuc: string
    tam_hoan_tu_thang?: string | null
    tam_hoan_den_thang?: string | null
    so_hddv: string
    ngay_ky_hddv: string
    mays: PhiBtMay[]
    readOnly: boolean
    billed: PhiBtBilledInfo | null
  } | null>(null)
  const [bulkPrice, setBulkPrice] = useState<number | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)

  // Modal Đẩy Kanban (4 dạng dòng hóa đơn chuẩn + chọn VAT + xem trước dòng)
  const [billModal, setBillModal] = useState<{
    hd: PhiBtContract
    kieu: PhiBtKieu
    vat: PhiBtVatRate
    ten_dong: string
    tien_to: string
    dvt: string
    tcSl: string
    tcDonGia: string
    theoMayOk: boolean
    soMay: number
  } | null>(null)
  const [pushing, setPushing] = useState(false)

  const load = useCallback(
    async (quiet = false) => {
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
    },
    [showNotification]
  )

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void load(false)
    })
    return () => {
      active = false
    }
  }, [load])

  useRealtimeRefetch([JOBS_TOPIC, BAOTRI_TOPIC], DATA_EVENT, () => {
    void load(true)
  }, true, 0, undefined, 30000)

  const counts = useMemo(() => {
    let unbilled = 0
    let billed = 0
    let hieuLuc = 0
    let ketThuc = 0
    for (const c of contracts) {
      if (c.billed) billed++
      else unbilled++
      if (c.trang_thai === 'ket_thuc') ketThuc++
      else hieuLuc++
    }
    return { total: contracts.length, unbilled, billed, hieuLuc, ketThuc }
  }, [contracts])

  const filtered = useMemo(() => {
    const tokens = normVi(q.trim()).split(/\s+/).filter(Boolean)
    const list = contracts.filter(c => {
      if (billFilter === 'unbilled' && c.billed) return false
      if (billFilter === 'billed' && !c.billed) return false
      if (kyFilter !== 'all' && c.trang_thai !== kyFilter) return false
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
      else if (sortField === 'so_hddv')
        cmp = (a.so_hddv || 'zzz').localeCompare(b.so_hddv || 'zzz', 'vi', { numeric: true })
      else if (sortField === 'ky') cmp = a.ngay_ket_thuc.localeCompare(b.ngay_ket_thuc)
      else if (sortField === 'so_may') cmp = a.mays.length - b.mays.length
      else if (sortField === 'so_bt') {
        const rA = a.so_theo_hd > 0 ? a.so_da_lam / a.so_theo_hd : -1
        const rB = b.so_theo_hd > 0 ? b.so_da_lam / b.so_theo_hd : -1
        cmp = rA - rB || a.so_da_lam - b.so_da_lam
      } else if (sortField === 'thanh_tien') cmp = ttA - ttB
      if (cmp === 0) cmp = a.ten_khach.localeCompare(b.ten_khach, 'vi')
      return cmp * dir
    })
    return list
  }, [contracts, q, billFilter, kyFilter, sortField, sortAsc])

  const paged = usePaged(filtered, 'phibt-hd')

  const hasCustomFilter = q.trim() !== '' || billFilter !== 'unbilled' || kyFilter !== 'all'
  const clearAllFilters = () => {
    setQ('')
    setBillFilter('unbilled')
    setKyFilter('all')
  }

  const handleSort = (f: SortField) => {
    if (sortField === f) setSortAsc(p => !p)
    else {
      setSortField(f)
      setSortAsc(f === 'thanh_tien' || f === 'so_may' || f === 'so_bt' ? false : true)
    }
  }

  const editPricingDraft = useMemo(
    () =>
      editHd && !editHd.readOnly
        ? {
            so_hddv: normDirtyText(editHd.so_hddv),
            ngay_ky_hddv: normDirtyText(editHd.ngay_ky_hddv),
            mays: editHd.mays.map((m) => ({
              id: m.id,
              don_gia_bt: m.don_gia_bt ?? null,
              so_thang_bt: m.so_thang_bt ?? null,
            })),
          }
        : null,
    [editHd],
  )
  const editPricingDirty = useDirtyState(editPricingDraft)

  const openContractModal = (c: PhiBtContract, readOnly: boolean) => {
    setBulkPrice(null)
    const nextHd = {
      id: c.id,
      ten_khach: c.ten_khach,
      ngay_bat_dau: c.ngay_bat_dau,
      ngay_ket_thuc: c.ngay_ket_thuc,
      tam_hoan_tu_thang: c.tam_hoan_tu_thang,
      tam_hoan_den_thang: c.tam_hoan_den_thang,
      so_hddv: c.so_hddv || '',
      ngay_ky_hddv: c.ngay_ky_hddv || '',
      mays: c.mays.map(m => ({ ...m })),
      readOnly,
      billed: c.billed,
    }
    setEditHd(nextHd)
    editPricingDirty.setBaseline(
      readOnly
        ? null
        : {
            so_hddv: normDirtyText(nextHd.so_hddv),
            ngay_ky_hddv: normDirtyText(nextHd.ngay_ky_hddv),
            mays: nextHd.mays.map((m) => ({
              id: m.id,
              don_gia_bt: m.don_gia_bt ?? null,
              so_thang_bt: m.so_thang_bt ?? null,
            })),
          },
    )
  }

  const saveEditPricing = async () => {
    if (!editHd || editHd.readOnly || !editPricingDirty.isDirty) return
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
      showNotification('error', 'Cần bấm Cấu hình giá & Số HĐ để điền Số HĐDV trước khi đẩy Kanban.')
      return
    }
    const pricedInputs = c.mays
      .filter(m => Number(m.don_gia_bt) > 0)
      .map(m => ({
        ma_may: m.ma_may,
        model: m.model,
        don_gia_bt: m.don_gia_bt,
        so_thang: thangOf(m),
      }))
    const theoMayOk = isTheoMayEligible(pricedInputs)
    const tong = tongOf(c)
    const tu = fmtDate(c.ngay_bat_dau)
    const den = fmtDate(c.ngay_ket_thuc)
    const kyKy = c.ngay_ky_hddv ? ` ký ngày ${fmtDate(c.ngay_ky_hddv)}` : ''
    const ten_dong = `Phí dịch vụ kỹ thuật tổng hợp máy photocopy từ ${tu} đến ${den} theo hợp đồng số ${c.so_hddv}${kyKy}`
    const tien_to = `Phí dịch vụ kỹ thuật tổng hợp từ ${tu} đến ${den} theo HĐ ${c.so_hddv}${kyKy} - máy`
    const kieu: PhiBtKieu = pricedInputs.length === 0 ? 'tuy_chinh' : theoMayOk ? 'theo_may' : 'gop'
    const sysVat = resolveDefaultVat(config)
    const defaultVat: PhiBtVatRate = (VALID_PHI_BT_VATS as readonly number[]).includes(sysVat)
      ? (sysVat as PhiBtVatRate)
      : 8
    setBillModal({
      hd: c,
      kieu,
      vat: defaultVat,
      ten_dong,
      tien_to,
      dvt: defaultDvtForKieu(kieu),
      tcSl: '1',
      tcDonGia: tong > 0 ? String(tong) : '',
      theoMayOk,
      soMay: pricedInputs.length,
    })
  }

  const billPreview = useMemo(() => {
    if (!billModal) return null
    const pricedInputs = billModal.hd.mays
      .filter(m => Number(m.don_gia_bt) > 0)
      .map(m => ({
        ma_may: m.ma_may,
        model: m.model,
        don_gia_bt: m.don_gia_bt,
        so_thang: thangOf(m),
      }))
    return buildPhiBtInvoiceLines({
      kieu: billModal.kieu,
      pricedMays: pricedInputs,
      vat: billModal.vat,
      ten_dong: billModal.ten_dong,
      tien_to: billModal.tien_to,
      dvt: billModal.dvt,
      tcSl: parseDecMoney(billModal.tcSl) ?? 0,
      tcDonGia: parseDecMoney(billModal.tcDonGia) ?? 0,
    })
  }, [billModal])

  const billCanSubmit = useMemo(() => {
    if (!billModal) return false
    if (!billModal.dvt.trim()) return false
    if (billModal.kieu === 'moi_may') {
      if (!billModal.tien_to.trim()) return false
    } else if (!billModal.ten_dong.trim()) {
      return false
    }
    if (billModal.kieu === 'tuy_chinh') {
      const sl = parseDecMoney(billModal.tcSl) ?? 0
      const dg = parseDecMoney(billModal.tcDonGia) ?? 0
      if (sl <= 0 || dg <= 0) return false
    }
    return true
  }, [billModal])

  const doPushKanban = async () => {
    if (!billModal || !billCanSubmit) return
    setPushing(true)
    try {
      const payload: Record<string, unknown> = {
        hdbt_id: billModal.hd.id,
        kieu: billModal.kieu,
        vat: billModal.vat,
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
      showNotification(
        'success',
        `Đã đẩy HĐ ${billModal.hd.so_hddv} sang Kanban (sau VAT ${fmtMoney(j.tong_sau_vat ?? j.thanh_tien)} đ).`
      )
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
      <ListFrame
        paged={filtered.length > 0 ? paged : undefined}
        unit="hợp đồng"
        aboveTable={
          <div className="rounded-lg bg-blue-50 border border-blue-200 text-blue-800 t2 px-3 py-2">
            ℹ️ Danh sách đọc trực tiếp từ <span className="font-medium">Hợp đồng Bảo trì (HĐBT)</span> (tự loại trừ MF miễn phí) — mỗi dòng là 1 kỳ hợp đồng. Bấm <span className="font-medium">Cấu hình giá &amp; Số HĐ</span> để nhập Số HĐDV, Ngày ký, Đơn giá &amp; Số tháng, rồi bấm <span className="font-medium">Đẩy Kanban</span>.
          </div>
        }
        toolbar={
          <div className="flex items-center gap-2 flex-wrap w-full">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Tìm khách cụm / số HĐDV / mã máy…"
              className="w-full sm:w-72"
            />
            <select
              value={billFilter}
              onChange={e => setBillFilter(e.target.value as typeof billFilter)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="unbilled">Chưa lên hóa đơn ({counts.unbilled})</option>
              <option value="billed">Đã lên hóa đơn ({counts.billed})</option>
              <option value="all">Tất cả trạng thái ({counts.total})</option>
            </select>
            <select
              value={kyFilter}
              onChange={e => setKyFilter(e.target.value as typeof kyFilter)}
              className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="all">Tất cả kỳ ({counts.total})</option>
              <option value="hieu_luc">Đang hiệu lực ({counts.hieuLuc})</option>
              <option value="ket_thuc">Kỳ cũ ({counts.ketThuc})</option>
            </select>
            <ClearFilters show={hasCustomFilter} onClear={clearAllFilters} />
            <Button
              variant="outline"
              onClick={() => load(false)}
              disabled={loading}
              className="h-9 px-3 gap-1.5 text-xs ml-auto"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
            </Button>
          </div>
        }
      >
        <table className="w-full text-left text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 font-semibold uppercase border-b border-slate-200 select-none">
            <tr>
              <SortTh label="Số HĐDV" field="so_hddv" activeField={sortField} asc={sortAsc} onSort={handleSort} />
              <SortTh label="Khách cụm" field="khach" activeField={sortField} asc={sortAsc} onSort={handleSort} />
              <SortTh label="Kỳ hợp đồng" field="ky" activeField={sortField} asc={sortAsc} onSort={handleSort} />
              <SortTh
                label="Máy"
                field="so_may"
                activeField={sortField}
                asc={sortAsc}
                onSort={handleSort}
                align="center"
              />
              <SortTh
                label="Sổ bảo trì"
                field="so_bt"
                activeField={sortField}
                asc={sortAsc}
                onSort={handleSort}
                align="center"
              />
              <SortTh
                label="Thành tiền (trước VAT)"
                field="thanh_tien"
                activeField={sortField}
                asc={sortAsc}
                onSort={handleSort}
                align="right"
              />
              <th className="px-3 py-2.5 text-center whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && contracts.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400">
                  Đang tải danh sách hợp đồng…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-slate-400 italic">
                  Không có hợp đồng HĐBT nào khớp bộ lọc.
                </td>
              </tr>
            ) : (
              paged.pageItems.map(c => {
                const tt = c.billed ? c.billed.thanh_tien : tongOf(c)
                const thieuThang = c.mays.filter(m => thangOf(m) < c.so_thang_ky).length
                const duSo = c.so_theo_hd > 0 && c.so_da_lam >= c.so_theo_hd
                const needSo = !c.so_hddv.trim() // chưa có Số HĐDV -> chưa đẩy Kanban được (số in lên dòng hóa đơn)
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {c.so_hddv ? (
                        <span className="font-mono t2 font-bold text-slate-800">{c.so_hddv}</span>
                      ) : (
                        <span className="italic text-amber-600">Chưa nhập số</span>
                      )}
                      {c.ngay_ky_hddv && <div className="t2 text-slate-400">Ký {fmtDate(c.ngay_ky_hddv)}</div>}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="text-slate-800 font-normal">{c.ten_khach}</div>
                      {c.ma_khach_cum && <div className="t2 text-slate-400 font-mono">Cụm {c.ma_khach_cum}</div>}
                    </td>
                    <td className="px-3 py-2.5 font-mono whitespace-nowrap text-slate-700">
                      <div>
                        {fmtDate(c.ngay_bat_dau)} → {fmtDate(c.ngay_ket_thuc)}
                      </div>
                      {c.trang_thai === 'ket_thuc' && <span className="font-sans t3 text-slate-400">kỳ cũ</span>}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="text-slate-800">{c.mays.length}</div>
                      {thieuThang > 0 && <div className="t3 text-amber-700">{thieuThang} máy lẻ tháng</div>}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full t2 font-normal border ${
                          duSo
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {c.so_da_lam} / {c.so_theo_hd} lượt
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                      {tt > 0 ? (
                        <div>
                          <span className="text-slate-800">{fmtMoney(tt)} đ</span>
                          {c.billed && c.billed.sau_vat > tt && (
                            <div className="font-sans t3 text-slate-400">
                              Sau VAT: {fmtMoney(c.billed.sau_vat)} đ
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300 font-sans italic">Chưa có giá</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {c.billed ? (
                          <>
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {c.billed.so_hoa_don
                                ? `Đã xuất HĐ · ${c.billed.so_hoa_don}`
                                : c.billed.trang_thai_hd || 'Đã đẩy Kanban'}
                            </span>
                            <button
                              type="button"
                              onClick={() => openContractModal(c, true)}
                              title="Xem chi tiết hợp đồng & giá đã lưu"
                              aria-label="Xem chi tiết hợp đồng & giá đã lưu"
                              className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200 transition"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openContractModal(c, false)}
                              title="Cấu hình giá & Số HĐ"
                              aria-label="Cấu hình giá & Số HĐ"
                              className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200 transition"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openBillModal(c)}
                              title={needSo ? 'Chưa có Số HĐDV — nhập số trước khi đẩy Kanban (số sẽ in trên dòng hóa đơn)' : 'Đẩy Kanban'}
                              aria-label={needSo ? 'Chưa có Số HĐDV — nhập số trước khi đẩy Kanban' : 'Đẩy Kanban'}
                              className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition ${
                                needSo
                                  ? 'bg-amber-50 text-amber-600 border-amber-200 hover:bg-amber-100'
                                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border-emerald-200'
                              }`}
                            >
                              {needSo ? <AlertTriangle className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListFrame>

      {/* MODAL CẤU HÌNH GIÁ (OFFICE) / XEM CHI TIẾT CHỈ ĐỌC (ĐÃ ĐẨY KANBAN) */}
      {editHd && (
        <div className="fixed inset-0 z-[75] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-800">
                  {editHd.readOnly ? 'Chi tiết phí bảo trì' : 'Cấu hình phí bảo trì'} — {editHd.ten_khach}
                </h3>
                <p className="t2 text-slate-500">
                  Kỳ HĐ: {fmtDate(editHd.ngay_bat_dau)} → {fmtDate(editHd.ngay_ket_thuc)}
                </p>
              </div>
              <button
                onClick={() => setEditHd(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              {editHd.readOnly && editHd.billed && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-emerald-900">
                  <div className="space-y-0.5">
                    <div className="font-medium">
                      {editHd.billed.so_hoa_don
                        ? `Đã xuất hóa đơn số ${editHd.billed.so_hoa_don}`
                        : editHd.billed.trang_thai_hd || 'Đã đẩy sang Kanban Hóa đơn'}
                    </div>
                    <div className="t2 text-emerald-700">
                      Mã phiếu: <span className="font-mono font-bold">{editHd.billed.report}</span>
                      {editHd.billed.vat_rates.length > 0 && (
                        <> · VAT {editHd.billed.vat_rates.map(v => `${v}%`).join(', ')}</>
                      )}
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="t2 text-emerald-700">
                      Trước VAT: {fmtMoney(editHd.billed.thanh_tien)} đ · VAT: {fmtMoney(editHd.billed.tien_vat)} đ
                    </div>
                    <div className="text-sm font-bold text-emerald-900">
                      Sau VAT: {fmtMoney(editHd.billed.sau_vat)} đ
                    </div>
                  </div>
                </div>
              )}

              {editHd.tam_hoan_tu_thang && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    Hợp đồng đang có lịch <span className="font-medium">tạm hoãn cụm</span> từ{' '}
                    <span className="font-mono font-semibold">{fmtThang(editHd.tam_hoan_tu_thang)}</span>
                    {editHd.tam_hoan_den_thang
                      ? ` đến ${fmtThang(editHd.tam_hoan_den_thang)}`
                      : ' đến cuối kỳ'}
                    , nên số tháng hiệu lực tự tính của các máy sẽ nhỏ hơn 12.
                  </div>
                </div>
              )}

              {editHd.readOnly ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <div className="t3 uppercase text-slate-400">Số HĐDV</div>
                    <div className="font-mono t2 font-bold text-slate-800 mt-0.5">{editHd.so_hddv || '—'}</div>
                  </div>
                  <div>
                    <div className="t3 uppercase text-slate-400">Ngày ký HĐDV</div>
                    <div className="text-slate-800 mt-0.5">
                      {editHd.ngay_ky_hddv ? fmtDate(editHd.ngay_ky_hddv) : '—'}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Số HĐDV</label>
                    <Input
                      value={editHd.so_hddv}
                      onChange={e => setEditHd(prev => (prev ? { ...prev, so_hddv: e.target.value } : prev))}
                      placeholder="VD: 125/2026/HĐBT"
                      className="h-9 bg-white font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Ngày ký HĐDV</label>
                    <DateField
                      value={editHd.ngay_ky_hddv}
                      onChange={v => setEditHd(prev => (prev ? { ...prev, ngay_ky_hddv: v } : prev))}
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
                        onClick={() =>
                          setEditHd(prev =>
                            prev ? { ...prev, mays: prev.mays.map(m => ({ ...m, don_gia_bt: bulkPrice })) } : prev
                          )
                        }
                      >
                        Áp tất
                      </Button>
                    </div>
                  </div>
                </div>
              )}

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
                        m.tam_dung_tu_thang
                          ? `Dừng ${fmtThang(m.tam_dung_tu_thang)}${
                              m.tam_dung_den_thang ? `→${fmtThang(m.tam_dung_den_thang)}` : ''
                            }`
                          : '',
                        m.ghi_chu_bao_tri || '',
                      ].filter(Boolean)
                      return (
                        <tr key={m.id}>
                          <td className="px-3 py-2 font-mono t2 font-medium text-slate-800 whitespace-nowrap">
                            {m.ma_may}
                          </td>
                          <td className="px-3 py-2">
                            <div className="text-slate-700">{m.model || '—'}</div>
                            {noteParts.length > 0 && <div className="t2 text-slate-400">{noteParts.join(' · ')}</div>}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {editHd.readOnly ? (
                              <span className="font-mono text-slate-800">
                                {thangOf(m)}
                                {m.so_thang_bt != null && (
                                  <span className="font-sans t3 text-blue-600 ml-1">(ép tay)</span>
                                )}
                              </span>
                            ) : (
                              <SoThangCell
                                value={m.so_thang_bt}
                                auto={m.thang_hieu_luc}
                                onChange={n =>
                                  setEditHd(prev =>
                                    prev
                                      ? { ...prev, mays: prev.mays.map((x, i) => (i === idx ? { ...x, so_thang_bt: n } : x)) }
                                      : prev
                                  )
                                }
                              />
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">
                            {editHd.readOnly ? (
                              <span className="text-slate-800">
                                {m.don_gia_bt != null ? `${fmtMoneyDec(m.don_gia_bt, INVOICE_MAX_DECIMALS)} đ` : '—'}
                              </span>
                            ) : (
                              <DonGiaInput
                                value={m.don_gia_bt}
                                onChange={n =>
                                  setEditHd(prev =>
                                    prev
                                      ? { ...prev, mays: prev.mays.map((x, i) => (i === idx ? { ...x, don_gia_bt: n } : x)) }
                                      : prev
                                  )
                                }
                              />
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-800 whitespace-nowrap">
                            {fmtMoney(Math.round(ttExactMay(m.don_gia_bt, thangOf(m))))} đ
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="text-right text-sm font-semibold text-blue-700">
                Tổng cấu hình (trước VAT):{' '}
                {fmtMoney(Math.round(editHd.mays.reduce((s, m) => s + ttExactMay(m.don_gia_bt, thangOf(m)), 0)))} đ
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              {editHd.readOnly ? (
                <Button variant="outline" onClick={() => setEditHd(null)} className="h-9 text-xs">
                  Đóng
                </Button>
              ) : (
                <>
                  <Button variant="outline" onClick={() => setEditHd(null)} disabled={savingEdit} className="h-9 text-xs">
                    Hủy
                  </Button>
                  <Button onClick={saveEditPricing} disabled={savingEdit || !editPricingDirty.isDirty} className="h-9 px-4 text-xs gap-1.5">
                    {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>{savingEdit ? 'Đang lưu…' : 'Lưu cấu hình phí'}</span>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL ĐẨY KANBAN */}
      {billModal && billPreview && (
        <div className="fixed inset-0 z-[80] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-800">Đẩy phí bảo trì sang Kanban</h3>
                <p className="t2 text-slate-500">
                  <span className="text-slate-700">{billModal.hd.ten_khach}</span> · HĐ{' '}
                  <span className="font-mono font-medium text-slate-700">{billModal.hd.so_hddv}</span> (
                  {fmtDate(billModal.hd.ngay_bat_dau)} → {fmtDate(billModal.hd.ngay_ket_thuc)})
                </p>
              </div>
              <button
                onClick={() => setBillModal(null)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-xs flex-1">
              <div className="space-y-1">
                <label className="block font-medium text-slate-600">Kiểu lập dòng hóa đơn</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      ['theo_may', 'Theo máy', !billModal.theoMayOk],
                      ['gop', 'Gộp cả kỳ', billModal.soMay === 0],
                      ['moi_may', 'Mỗi máy 1 dòng', billModal.soMay === 0],
                      ['tuy_chinh', 'Tùy chỉnh', false],
                    ] as const
                  ).map(([k, lbl, dis]) => (
                    <button
                      key={k}
                      type="button"
                      disabled={dis}
                      onClick={() =>
                        setBillModal(b => (b ? { ...b, kieu: k, dvt: defaultDvtForKieu(k) } : b))
                      }
                      className={`h-8 rounded-md border text-xs font-medium transition disabled:opacity-40 ${
                        billModal.kieu === k
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              {billModal.kieu === 'moi_may' ? (
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">
                    Tiền tố tên dòng (sẽ tự ghép + model từng máy)
                  </label>
                  <textarea
                    rows={2}
                    value={billModal.tien_to}
                    onChange={e => setBillModal(b => (b ? { ...b, tien_to: e.target.value } : b))}
                    className="w-full rounded-md border border-slate-300 p-2 text-xs"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600">Nội dung dòng dịch vụ trên hóa đơn</label>
                  <textarea
                    rows={3}
                    value={billModal.ten_dong}
                    onChange={e => setBillModal(b => (b ? { ...b, ten_dong: e.target.value } : b))}
                    className="w-full rounded-md border border-slate-300 p-2 text-xs"
                  />
                </div>
              )}

              {billModal.kieu === 'tuy_chinh' ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">ĐVT</label>
                    <Input
                      value={billModal.dvt}
                      onChange={e => setBillModal(b => (b ? { ...b, dvt: e.target.value } : b))}
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Số lượng</label>
                    <Input
                      value={billModal.tcSl}
                      inputMode="decimal"
                      onChange={e =>
                        setBillModal(b => (b ? { ...b, tcSl: e.target.value.replace(/[^\d.,]/g, '') } : b))
                      }
                      className="h-8 text-xs bg-white text-right font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Đơn giá (trước VAT)</label>
                    <Input
                      value={billModal.tcDonGia}
                      inputMode="decimal"
                      onChange={e =>
                        setBillModal(b => (b ? { ...b, tcDonGia: e.target.value.replace(/[^\d.,]/g, '') } : b))
                      }
                      className="h-8 text-xs bg-white text-right font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Thuế VAT</label>
                    <select
                      value={billModal.vat}
                      onChange={e =>
                        setBillModal(b => (b ? { ...b, vat: Number(e.target.value) as PhiBtVatRate } : b))
                      }
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700"
                    >
                      {VALID_PHI_BT_VATS.map(v => (
                        <option key={v} value={v}>
                          {v}%
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Đơn vị tính (ĐVT)</label>
                    <Input
                      value={billModal.dvt}
                      onChange={e => setBillModal(b => (b ? { ...b, dvt: e.target.value } : b))}
                      className="h-8 text-xs bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-medium text-slate-600">Thuế VAT</label>
                    <select
                      value={billModal.vat}
                      onChange={e =>
                        setBillModal(b => (b ? { ...b, vat: Number(e.target.value) as PhiBtVatRate } : b))
                      }
                      className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700"
                    >
                      {VALID_PHI_BT_VATS.map(v => (
                        <option key={v} value={v}>
                          {v}%
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* XEM TRƯỚC DÒNG HÓA ĐƠN */}
              {billModal.kieu === 'moi_may' && billPreview.lines.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="bg-slate-50 px-3 py-1.5 border-b border-slate-200 t2 font-medium text-slate-600">
                    Xem trước {billPreview.lines.length} dòng hóa đơn
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                    {billPreview.lines.map((ln, idx) => (
                      <div key={idx} className="px-3 py-1.5 flex items-center justify-between gap-3">
                        <div className="text-slate-700 truncate" title={ln.ten_hang_hd}>
                          <span className="text-slate-400 mr-1.5">{idx + 1}.</span>
                          {ln.ten_hang_hd}
                        </div>
                        <div className="font-mono text-slate-800 whitespace-nowrap shrink-0">
                          {fmtMoney(ln.thanh_tien)} đ
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 space-y-1.5">
                {billPreview.lines.length === 1 && (
                  <div className="t2 text-slate-500 flex items-center justify-between">
                    <span>Quy cách dòng</span>
                    <span className="font-mono text-slate-700">
                      {fmtMoneyDec(billPreview.lines[0].so_luong, INVOICE_MAX_DECIMALS)} {billPreview.lines[0].don_vi_tinh} ×{' '}
                      {fmtMoneyDec(billPreview.lines[0].don_gia, INVOICE_MAX_DECIMALS)} đ
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-600">
                  <span>Tiền hàng trước VAT</span>
                  <span className="font-mono text-slate-800">{fmtMoney(billPreview.truocVat)} đ</span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Thuế GTGT ({billModal.vat}%)</span>
                  <span className="font-mono text-slate-800">{fmtMoney(billPreview.tienVat)} đ</span>
                </div>
                <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between">
                  <span className="font-semibold text-slate-700">Tổng thanh toán (sau VAT)</span>
                  <span className="text-sm font-bold text-blue-700 font-mono">{fmtMoney(billPreview.sauVat)} đ</span>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <Button variant="outline" onClick={() => setBillModal(null)} disabled={pushing} className="h-9 text-xs">
                Hủy
              </Button>
              <Button
                onClick={doPushKanban}
                disabled={pushing || !billCanSubmit}
                className="h-9 px-4 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700"
              >
                <Send className="w-4 h-4" /> {pushing ? 'Đang đẩy…' : 'Xác nhận đẩy Kanban'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
