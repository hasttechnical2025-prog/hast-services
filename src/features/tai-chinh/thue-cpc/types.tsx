'use client'

import { useState } from 'react'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import { fmtMoneyDec, parseDecMoney } from '@/ui/format'
import { Input } from '@/components/ui/input'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { CounterStatus } from '@/lib/thue-cpc'

export type Notify = (type: 'success' | 'error', message: string) => void

export type KhachCumJoin = {
  dia_chi?: string | null
  ma_so_thue?: string | null
  email_ke_toan?: string | null
}

export type KhachHangBillingRow = {
  id: string
  ten_khach_hang: string
  ma_may?: string | null
  model?: string | null
  loai_hd?: string | null
  dia_chi?: string | null
  ma_so_thue?: string | null
  email_ke_toan?: string | null
  serial?: string | null
  vi_tri_dat_may?: string | null
  nguoi_lien_he?: string | null
  email?: string | null
  ngay_lap_may?: string | null
  ngay_het_han_hdbt?: string | null
  nv_kinh_doanh?: string | null
  trach_nhiem_ky_thuat?: string | null
  ten_doi_tac_ky_thuat?: string | null
  ngay_chot_so?: string | null
  chot_so_ngay?: number | null
  chot_so_cuoi_thang?: boolean | null
  kieu_ky?: string | null
  ten_may_hd?: string | null
  may_mau?: boolean | null
  counter_online?: boolean | null
  id_hop_dong_khung?: string | null
  phi_thue_thang?: number | null
  don_gia_bw?: number | null
  don_gia_mau?: number | null
  dinh_muc_mien_phi_bw?: number | null
  dinh_muc_mien_phi_mau?: number | null
  cam_ket_toi_thieu_bw?: number | null
  cam_ket_toi_thieu_mau?: number | null
  vat_thue_cpc?: number | null
  soct_khach_cum?: KhachCumJoin | null
}

export type KhungRow = {
  id: string
  ten_hop_dong: string
  phi_co_ban: number
  vat_thue_cpc: number | null
  don_gia_bw?: number | null
  don_gia_mau?: number | null
  mien_phi_bw?: number | null
  mien_phi_mau?: number | null
  card_reader?: number | null
  ten_dv_thue_may?: string | null
  ten_dv_dau_doc?: string | null
  ghi_chu?: string | null
  mays?: { id: string; ten_khach_hang: string; ma_may?: string | null; model?: string | null }[]
}

export type CounterRowItem = KhachHangBillingRow & {
  so_bw: number | null
  so_mau: number | null
  ghi_chu: string
  so_bw_truoc: number | null
  so_mau_truoc: number | null
}

export type BangKeListItem = {
  id: string
  thang_nam: string
  loai: 'rieng' | 'gop'
  id_khach_hang?: string | null
  id_hop_dong_khung?: string | null
  tong_truoc_vat: number
  vat_rate: number
  tong_sau_vat: number
  so_hoa_don_ke_toan?: string | null
  id_cong_viec?: string | null
  created_at?: string | null
  soct_khach_hang?: { ten_khach_hang?: string | null; ma_may?: string | null } | null
  soct_thue_cpc_hop_dong_khung?: { ten_hop_dong?: string | null } | null
  soct_cong_viec?: { trang_thai_hd?: string | null; so_hoa_don?: string | null } | null
}

export type BangKeCtItem = {
  id: string
  id_khach_hang: string
  so_bw_dau_ky: number | null
  so_bw_cuoi_ky: number | null
  so_mau_dau_ky: number | null
  so_mau_cuoi_ky: number | null
  so_bw_tinh_phi: number | null
  so_mau_tinh_phi: number | null
  tien_ban_in: number | null
  phi_thue_co_dinh: number | null
  thanh_tien: number | null
  soct_khach_hang?: {
    ten_khach_hang?: string | null
    ma_may?: string | null
    model?: string | null
    phi_thue_thang?: number | null
    don_gia_bw?: number | null
    don_gia_mau?: number | null
  } | null
}

export type BangKeDetailData = BangKeListItem & {
  soct_thue_cpc_hop_dong_khung?: {
    ten_hop_dong?: string | null
    phi_co_ban?: number | null
    vat_thue_cpc?: number | null
    don_gia_bw?: number | null
    don_gia_mau?: number | null
    mien_phi_bw?: number | null
    mien_phi_mau?: number | null
    card_reader?: number | null
  } | null
  ct: BangKeCtItem[]
}

export type GsPreviewItem = {
  ma: string
  ten?: string
  so_bw?: number | null
  so_mau?: number | null
  cell?: string
}

export type GsPreviewData = {
  willFill: GsPreviewItem[]
  skipHave: GsPreviewItem[]
  empty: GsPreviewItem[]
  unmatched: GsPreviewItem[]
}

export const money = (v: unknown) => Math.round(Number(v) || 0).toLocaleString('vi-VN')

export const fmtPrice = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return '0'
  return n.toLocaleString('vi-VN', { maximumFractionDigits: INVOICE_MAX_DECIMALS })
}

export const fmtInt = (v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : (Number(v) || 0).toLocaleString('vi-VN')

export const vnTodayStr = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)

export const normStr = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()

export const cmpStr = (a: unknown, b: unknown) =>
  String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true, sensitivity: 'base' })

export const loaiHdBadgeCls = (loai: string | null | undefined) =>
  loai === 'Máy CPC'
    ? 'bg-amber-50 text-amber-700 border-amber-200'
    : loai === 'Máy thuê'
      ? 'bg-violet-50 text-violet-700 border-violet-200'
      : 'bg-slate-100 text-slate-600 border-slate-200'

export const chotLabelShort = (r: { chot_so_cuoi_thang?: boolean | null; chot_so_ngay?: number | null }) =>
  r.chot_so_cuoi_thang ? 'Cuối tháng' : r.chot_so_ngay ? `Ngày ${r.chot_so_ngay}` : '—'

export const STATUS_BADGE: Record<CounterStatus, { label: (d: number) => string; cls: string }> = {
  done: { label: () => 'Đã lấy', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  overdue: { label: d => `Quá hạn ${d} ngày`, cls: 'bg-red-50 text-red-700 border-red-200' },
  due_soon: { label: d => (d === 0 ? 'Hôm nay' : `Còn ${d} ngày`), cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  not_yet: { label: d => `Còn ${d} ngày`, cls: 'bg-slate-50 text-slate-500 border-slate-200' },
  no_date: { label: () => 'Chưa đặt ngày chốt', cls: 'bg-slate-50 text-slate-400 border-slate-200' },
}

export const STATUS_RANK: Record<CounterStatus, number> = {
  overdue: 0,
  due_soon: 1,
  not_yet: 2,
  no_date: 3,
  done: 4,
}

export function SortTh<T extends string>({
  field,
  label,
  sortField,
  sortAsc,
  onSort,
  align = 'left',
  className = '',
}: {
  field: T
  label: string
  sortField: T
  sortAsc: boolean
  onSort: (f: T) => void
  align?: 'left' | 'center' | 'right'
  className?: string
}) {
  const active = sortField === field
  const alignCls = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
  const justifyCls = align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : ''
  return (
    <th
      onClick={() => onSort(field)}
      className={`px-3 py-2 ${alignCls} cursor-pointer select-none transition-colors hover:bg-slate-100 ${
        active ? 'text-blue-600 font-bold bg-blue-50/60' : ''
      } ${className}`}
    >
      <div className={`flex items-center gap-1 ${justifyCls}`}>
        {label}
        {active &&
          (sortAsc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />)}
      </div>
    </th>
  )
}

// Ô nhập số có phân tách hàng nghìn (#.###). Khi allowDecimal=true hỗ trợ nhập số thập phân (tối đa 3 chữ số).
export function NumInput({
  value,
  onChange,
  className,
  placeholder,
  disabled,
  title,
  allowDecimal = false,
}: {
  value: string | number | null | undefined
  onChange: (raw: string) => void
  className?: string
  placeholder?: string
  disabled?: boolean
  title?: string
  allowDecimal?: boolean
}) {
  const [focused, setFocused] = useState(false)
  const [rawDec, setRawDec] = useState('')
  if (allowDecimal) {
    const canon = value === null || value === undefined ? '' : String(value)
    return (
      <Input
        inputMode="decimal"
        placeholder={placeholder}
        title={title}
        disabled={disabled}
        value={focused ? rawDec : fmtMoneyDec(canon, INVOICE_MAX_DECIMALS)}
        onFocus={() => {
          const n = Number(canon)
          setRawDec(canon === '' || !Number.isFinite(n) ? '' : String(roundDec(n, INVOICE_MAX_DECIMALS)).replace('.', ','))
          setFocused(true)
        }}
        onChange={e => {
          const r = e.target.value.replace(/[^\d.,]/g, '')
          setRawDec(r)
          const parsed = parseDecMoney(r)
          onChange(parsed === null ? '' : String(roundDec(parsed, INVOICE_MAX_DECIMALS)))
        }}
        onBlur={() => setFocused(false)}
        className={className}
      />
    )
  }
  const raw = (value === null || value === undefined ? '' : String(value)).replace(/\D/g, '')
  const disp = raw ? Number(raw).toLocaleString('vi-VN') : ''
  return (
    <Input
      inputMode="numeric"
      placeholder={placeholder}
      title={title}
      disabled={disabled}
      value={disp}
      onChange={e => onChange(e.target.value.replace(/\D/g, ''))}
      className={className}
    />
  )
}

// Combobox tìm kiếm (fuzzy, bỏ dấu)
export function SearchSelect({
  options,
  value,
  onChange,
  placeholder,
}: {
  options: { value: string; label: string }[]
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const sel = options.find(o => o.value === value)
  const filtered = q ? options.filter(o => normStr(o.label).includes(normStr(q))) : options
  return (
    <div className="relative">
      <Input
        value={open ? q : sel?.label || ''}
        placeholder={placeholder || 'Tìm & chọn…'}
        onChange={e => {
          setQ(e.target.value)
          if (!open) setOpen(true)
        }}
        onFocus={() => {
          setQ('')
          setOpen(true)
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="h-9"
      />
      {open && (
        <div className="absolute z-20 mt-1 w-full max-h-60 overflow-auto bg-white border border-slate-200 rounded-lg shadow-lg text-sm">
          {filtered.length === 0 && <div className="px-3 py-2 text-slate-400">Không tìm thấy</div>}
          {filtered.slice(0, 100).map(o => (
            <div
              key={o.value}
              onMouseDown={() => {
                onChange(o.value)
                setOpen(false)
              }}
              className={`px-3 py-1.5 cursor-pointer hover:bg-blue-50 ${o.value === value ? 'bg-blue-50 font-medium' : ''}`}
            >
              {o.label}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
