// API Báo cáo sửa chữa (gửi khách) — route /api/admin/bao-cao-khach.

export interface BaoCaoVatTu {
  ma_hang: string
  so_luong: number
  ten_hang_hd?: string | null
  da_tra?: boolean | null
  soct_kho_hang?: { ten_hang?: string | null } | null
}

export interface BaoCaoKhachHang {
  ten_khach_hang?: string | null
  model?: string | null
  vi_tri_dat_may?: string | null
  dia_chi?: string | null
}

export interface BaoCaoCongViec {
  id: string
  ngay?: string | null
  ma_may?: string | null
  loai_cong_viec?: string | null
  ket_qua?: string | null
  ngay_hen?: string | null
  soct_khach_hang?: BaoCaoKhachHang | null
  soct_chi_tiet_vat_tu?: BaoCaoVatTu[] | null
}

export interface BaoCaoRow {
  id: string
  noi_dung?: string | null
  noi_dung_gui?: string | null
  trang_thai: 'cho_gui' | 'da_gui'
  da_gui_luc?: string | null
  created_at?: string | null
  nguoi_tao_u?: { full_name?: string | null } | null
  nguoi_gui_u?: { full_name?: string | null } | null
  soct_cong_viec?: BaoCaoCongViec | null
}

export interface BaoCaoListResult {
  data: BaoCaoRow[]
  choGuiCount: number
}

export async function listBaoCao(
  trang_thai: 'cho_gui' | 'da_gui',
  opts?: { days?: number | 'all' }
): Promise<BaoCaoListResult> {
  const sp = new URLSearchParams({ trang_thai })
  if (trang_thai === 'da_gui' && opts?.days !== undefined) {
    sp.set('days', String(opts.days))
  }
  const res = await fetch(`/api/admin/bao-cao-khach?${sp.toString()}`)
  if (res.status === 401) throw new Error('UNAUTH')
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi tải danh sách')
  const data: BaoCaoRow[] = j.data || []
  return { data, choGuiCount: typeof j.cho_gui_count === 'number' ? j.cho_gui_count : (trang_thai === 'cho_gui' ? data.length : 0) }
}

export async function markBaoCao(id: string, action: 'da_gui' | 'cho_gui', noi_dung_gui?: string): Promise<void> {
  const body: Record<string, unknown> = { id, action }
  if (action === 'da_gui' && typeof noi_dung_gui === 'string' && noi_dung_gui.trim()) {
    body.noi_dung_gui = noi_dung_gui
  }
  const res = await fetch('/api/admin/bao-cao-khach', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const j = await res.json().catch(() => ({}))
    throw new Error(j.error || 'Lỗi cập nhật')
  }
}

export async function deleteBaoCao(id: string): Promise<void> {
  const res = await fetch(`/api/admin/bao-cao-khach?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok) {
    const j = await res.json().catch(() => ({}))
    throw new Error(j.error || 'Lỗi xóa báo cáo')
  }
}
