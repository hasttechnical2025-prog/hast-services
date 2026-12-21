import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const fmtDate = (s: string) => {
  const raw = String(s || '').slice(0, 10)
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  return ''
}

// GET ?tu=YYYY-MM-DD&den=YYYY-MM-DD : danh sách phiếu MIỄN PHÍ (MF) đã HOÀN THÀNH trong khoảng
// ngày phiếu, phục vụ kế toán (kthc) tự đối chiếu phần mềm kế toán. CHỈ admin + kthc.
// MF = mien_phi=true VÀ có ≥1 dòng vật tư (giống badge MF ở Sổ công tác). Cột khớp "Xuất DS giao việc".
interface MfVatTuRow {
  ma_hang: string | null
  so_luong: number | null
  soct_kho_hang?: { ten_hang?: string | null } | null
}

interface MfJobRow {
  id: string
  ngay: string
  report?: string | null
  ma_may?: string | null
  loai_cong_viec?: string | null
  km?: number | null
  ket_qua?: string | null
  ghi_chu?: string | null
  so_luong?: number | null
  soct_khach_hang?: {
    ten_khach_hang?: string | null
    dia_chi?: string | null
    model?: string | null
    vi_tri_dat_may?: string | null
  } | null
  soct_users?: { full_name?: string | null } | null
  soct_chi_tiet_vat_tu?: MfVatTuRow[] | null
}

export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'kthc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const tu = searchParams.get('tu') || ''
    const den = searchParams.get('den') || ''
    if (!tu || !den) return NextResponse.json({ error: 'Thiếu khoảng ngày (tu/den)' }, { status: 400 })
    if (tu > den) return NextResponse.json({ error: 'Từ ngày phải ≤ Đến ngày' }, { status: 400 })

    const data = (await selectAll<unknown>((from, to) => supabaseAdmin
      .from('soct_cong_viec')
      .select(`
        id, ngay, report, ma_may, loai_cong_viec, km, ket_qua, ghi_chu, so_luong,
        soct_khach_hang ( ten_khach_hang, dia_chi, model, vi_tri_dat_may ),
        soct_users!ktv_id ( full_name ),
        soct_chi_tiet_vat_tu ( ma_hang, so_luong, soct_kho_hang ( ten_hang ) )
      `)
      .is('nguon', null)
      .eq('mien_phi', true)
      .eq('ket_qua', 'Hoàn thành')
      .gte('ngay', tu)
      .lte('ngay', den)
      .order('ngay', { ascending: true })
      .order('report', { ascending: true })
      .range(from, to))) as unknown as MfJobRow[]

    // MF thực = có ≥1 dòng vật tư (đồng bộ định nghĩa badge MF).
    const mf = (data || []).filter((j) => (j.soct_chi_tiet_vat_tu || []).length > 0)

    const headers = ['Ngày', 'Số phiếu', 'Khách hàng', 'Địa chỉ', 'Mã máy', 'Model', 'SL', 'Loại việc', 'Mã hàng', 'Tên hàng', 'SL hàng', 'KTV', 'KM', 'Trạng thái', 'Ghi chú']
    const rows = mf.map((j) => {
      const vt = j.soct_chi_tiet_vat_tu || []
      const kh = j.soct_khach_hang
      return [
        fmtDate(j.ngay), j.report || '', kh?.ten_khach_hang || '',
        kh?.vi_tri_dat_may || kh?.dia_chi || '', j.ma_may || '',
        kh?.model || '', j.so_luong || 1, j.loai_cong_viec || '',
        vt.map((v) => v.ma_hang).filter(Boolean).join(', '),
        vt.map((v) => v.soct_kho_hang?.ten_hang || v.ma_hang).filter(Boolean).join(', '),
        vt.filter((v) => v.ma_hang).map((v) => v.so_luong ?? '').join(', '),
        j.soct_users?.full_name || 'Chưa giao', j.km, j.ket_qua, j.ghi_chu || '',
      ]
    })

    await logAudit(session, 'Xuất DS phiếu MF', `${tu} → ${den} · ${rows.length} phiếu`)
    return NextResponse.json({ headers, rows })
  } catch (error: unknown) {
    console.error('Error GET kanban-hd/export-mf:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xuất DS phiếu MF' }, { status: 500 })
  }
}
