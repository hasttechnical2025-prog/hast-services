import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { LOAI_HD_BAO_TRI } from '@/lib/bao-tri'

export const runtime = 'nodejs'

// GET: danh sách máy HĐBT/MF + cấu hình phí bảo trì (so_hddv/ngay_ky_hddv/don_gia_bt) để màn hình
// "Phí bảo trì" gom theo Số HĐDV. Kèm `billed` = danh sách report các phiếu phí BT đã tạo
// (report dạng "PBT-<năm>-<hddv>") -> client biết HĐ nào đã lập kỳ nào.
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll<any>((from, to) => supabaseAdmin
      .from('soct_khach_hang')
      .select(`id, ten_khach_hang, ma_may, model, loai_hd, ma_khach_cum, vi_tri_dat_may,
        ngay_het_han_hdbt, so_hddv, ngay_ky_hddv, don_gia_bt, so_thang_bt,
        thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang,
        tam_hoan_cum_tu_thang, tam_hoan_cum_den_thang,
        soct_khach_cum ( ma_khach_hang, ten_khach_hang )`)
      .in('loai_hd', LOAI_HD_BAO_TRI)
      .not('ma_may', 'is', null)
      .order('so_hddv', { ascending: true })
      .range(from, to))

    const { data: phieu } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('report, so_hoa_don, trang_thai_hd, soct_chi_tiet_vat_tu ( so_luong, don_gia, da_tra )')
      .eq('nguon', 'phi_bao_tri')
      .not('report', 'is', null)
    const billed: string[] = []
    const billed_info: Record<string, { thanh_tien: number; so_hoa_don: string | null; trang_thai_hd: string | null }> = {}
    for (const p of (phieu || []) as {
      report: string | null
      so_hoa_don: string | null
      trang_thai_hd: string | null
      soct_chi_tiet_vat_tu?: { so_luong: number; don_gia: number; da_tra?: boolean }[]
    }[]) {
      if (!p.report) continue
      if (!billed.includes(p.report)) billed.push(p.report)
      const tt = (p.soct_chi_tiet_vat_tu || [])
        .filter(v => !v.da_tra)
        .reduce((s, v) => s + Math.round((Number(v.so_luong) || 0) * (Number(v.don_gia) || 0)), 0)
      billed_info[p.report] = {
        thanh_tien: tt,
        so_hoa_don: p.so_hoa_don || null,
        trang_thai_hd: p.trang_thai_hd || null,
      }
    }

    return NextResponse.json({ data: data || [], billed, billed_info })
  } catch (error: any) {
    console.error('Error fetching phi-bao-tri:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// PATCH: cập nhật CHỈ 3 cột cấu hình phí BT của 1 máy (điểm máy). Dành cho staff nhập tại màn hình
// Phí bảo trì — KHÔNG đụng route sửa khách hàng (admin-only). Chỉ set field được gửi.
export async function PATCH(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const { id } = body
    if (!id) return NextResponse.json({ error: 'Thiếu id máy' }, { status: 400 })

    const updates: any = {}
    if ('so_hddv' in body) updates.so_hddv = String(body.so_hddv || '').trim() || null
    if ('ngay_ky_hddv' in body) updates.ngay_ky_hddv = body.ngay_ky_hddv || null
    if ('don_gia_bt' in body) {
      const v = body.don_gia_bt === '' || body.don_gia_bt == null ? null : Number(body.don_gia_bt)
      if (v != null && (!Number.isFinite(v) || v < 0)) return NextResponse.json({ error: 'Đơn giá không hợp lệ' }, { status: 400 })
      updates.don_gia_bt = v
    }
    if ('so_thang_bt' in body) {
      const t = body.so_thang_bt === '' || body.so_thang_bt == null ? null : parseInt(String(body.so_thang_bt), 10)
      if (t != null && (!Number.isInteger(t) || t < 0 || t > 12)) return NextResponse.json({ error: 'Số tháng phải từ 0 đến 12' }, { status: 400 })
      updates.so_thang_bt = t
    }
    if (Object.keys(updates).length === 0) return NextResponse.json({ error: 'Không có trường nào để cập nhật' }, { status: 400 })

    // Chỉ cho sửa máy thuộc diện bảo trì (HĐBT/MF) — chặn dùng endpoint này để đụng máy khác.
    const { data: may } = await supabaseAdmin.from('soct_khach_hang').select('loai_hd').eq('id', id).maybeSingle()
    if (!may) return NextResponse.json({ error: 'Không tìm thấy máy' }, { status: 404 })
    if (!LOAI_HD_BAO_TRI.includes(String(may.loai_hd || '').trim())) {
      return NextResponse.json({ error: 'Máy không thuộc diện HĐBT/MF' }, { status: 400 })
    }

    const { error } = await supabaseAdmin.from('soct_khach_hang').update(updates).eq('id', id)
    if (error) throw error

    await logAudit(session, 'Cập nhật cấu hình phí bảo trì', `máy ${id}: ${Object.keys(updates).join(', ')}`)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Error updating phi-bao-tri config:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// PUT: LƯU HÀNG LOẠT cấu hình phí BT (nút "Lưu" tường minh). Body { items: [{id, so_hddv,
// ngay_ky_hddv, don_gia_bt}] }. Chỉ ghi máy HĐBT/MF; bỏ qua máy ngoài diện.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { items } = await request.json()
    if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: 'Không có dòng nào để lưu' }, { status: 400 })

    // Lấy loai_hd của tất cả id 1 lần -> chỉ cho ghi máy HĐBT/MF.
    const ids = items.map((it: any) => it.id).filter(Boolean)
    const { data: mays } = await supabaseAdmin.from('soct_khach_hang').select('id, loai_hd').in('id', ids)
    const allowed = new Set((mays || []).filter((m: any) => LOAI_HD_BAO_TRI.includes(String(m.loai_hd || '').trim())).map((m: any) => m.id))

    let saved = 0
    for (const it of items) {
      if (!it.id || !allowed.has(it.id)) continue
      const v = it.don_gia_bt === '' || it.don_gia_bt == null ? null : Number(it.don_gia_bt)
      if (v != null && (!Number.isFinite(v) || v < 0)) return NextResponse.json({ error: `Đơn giá không hợp lệ (máy ${it.id})` }, { status: 400 })
      const t = it.so_thang_bt === '' || it.so_thang_bt == null ? null : parseInt(String(it.so_thang_bt), 10)
      if (t != null && (!Number.isInteger(t) || t < 0 || t > 12)) return NextResponse.json({ error: `Số tháng phải từ 0 đến 12 (máy ${it.id})` }, { status: 400 })
      const updates = {
        so_hddv: String(it.so_hddv || '').trim() || null,
        ngay_ky_hddv: it.ngay_ky_hddv || null,
        don_gia_bt: v,
        so_thang_bt: t,
      }
      const { error } = await supabaseAdmin.from('soct_khach_hang').update(updates).eq('id', it.id)
      if (error) throw error
      saved++
    }

    await logAudit(session, 'Lưu cấu hình phí bảo trì (hàng loạt)', `${saved} máy`)
    return NextResponse.json({ success: true, saved })
  } catch (error: any) {
    console.error('Error batch-saving phi-bao-tri config:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
