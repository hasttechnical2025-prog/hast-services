export interface CustomerRef {
  id: string
  ma_may?: string | null
  ten_khach_hang?: string | null
  model?: string | null
  serial?: string | null
  dia_chi?: string | null
  vi_tri_dat_may?: string | null
  loai_hd?: string | null
  ma_khach_cum?: string | null
  ngay_het_han_hdbt?: string | null
  ngay_ky_hddv?: string | null
  so_hddv?: string | null
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  tam_hoan_cum_tu_thang?: string | null
  tam_hoan_cum_den_thang?: string | null
  ghi_chu_bao_tri?: string | null
  soct_khach_cum?: {
    ma_khach_hang?: string | null
    ten_khach_hang?: string | null
    dia_chi?: string | null
  } | null
}

export interface HdbtMayItem {
  id: string
  id_khach_hang: string
  ma_may: string
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  ghi_chu_bao_tri?: string | null
  don_gia_bt?: number | null
  so_thang_bt?: number | null
  soct_khach_hang?: CustomerRef | CustomerRef[] | null
}

export interface HdbtContract {
  id: string
  ma_khach_cum?: string | null
  ten_khach_hien_thi?: string | null
  loai_hd: 'HĐBT' | 'MF'
  so_hddv?: string | null
  ngay_ky_hddv?: string | null
  ngay_bat_dau: string
  ngay_ket_thuc: string
  tam_hoan_tu_thang?: string | null
  tam_hoan_den_thang?: string | null
  ghi_chu?: string | null
  trang_thai: 'hieu_luc' | 'ket_thuc'
  ky_truoc_id?: string | null
  soct_khach_cum?: {
    ma_khach_hang?: string | null
    ten_khach_hang?: string | null
    dia_chi?: string | null
  } | {
    ma_khach_hang?: string | null
    ten_khach_hang?: string | null
    dia_chi?: string | null
  }[] | null
  soct_hdbt_may?: HdbtMayItem[] | null
}

export interface BaoTriRecord {
  id: string
  ma_may: string
  thang_nam: string
  ngay?: string | null
  ktv_id?: string | null
  ghi_chu?: string | null
  counter?: number | null
}

export interface ClusterOption {
  ma_khach_hang: string
  ten_khach_hang: string
  dia_chi?: string | null
  so_may?: number
}

export function getContractName(hd: HdbtContract): string {
  const cum = Array.isArray(hd.soct_khach_cum) ? hd.soct_khach_cum[0] : hd.soct_khach_cum
  if (cum?.ten_khach_hang) return cum.ten_khach_hang
  if (hd.ten_khach_hien_thi) return hd.ten_khach_hien_thi
  const firstMay = hd.soct_hdbt_may?.[0]
  const kh = firstMay?.soct_khach_hang
  const khObj = Array.isArray(kh) ? kh[0] : kh
  return khObj?.ten_khach_hang || hd.ma_khach_cum || '(chưa rõ khách)'
}

export function unwrapKhach(m: HdbtMayItem): CustomerRef | null {
  if (!m.soct_khach_hang) return null
  return Array.isArray(m.soct_khach_hang) ? (m.soct_khach_hang[0] || null) : m.soct_khach_hang
}
