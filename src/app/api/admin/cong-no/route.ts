import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastCongNoChanged, broadcastJobsChanged } from '@/lib/realtime'
import { ensureVatTuSnapshot } from '@/lib/vat-tu-snapshot'

export const runtime = 'nodejs'

// Danh sách phiếu công nợ: có số phiếu + chưa lên hóa đơn (Chưa hóa đơn / Đã báo giá)
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.cong_no')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll((from, to) => supabaseAdmin
      .from('soct_cong_viec')
      .select(`id, ngay, report, loai_cong_viec, trang_thai_hd, id_khach_hang,
        soct_khach_hang ( ten_khach_hang, dia_chi, model, ma_khach_cum, soct_khach_cum ( ma_khach_hang, ten_khach_hang, dia_chi ) ),
        soct_chi_tiet_vat_tu ( id, da_tra, ma_hang, so_luong, don_gia, vat, don_vi_tinh, ten_hang_hd, soct_kho_hang ( ten_hang ) )`)
      .eq('ket_qua', 'Hoàn thành')
      .not('report', 'is', null)
      .neq('report', '')
      .not('trang_thai_hd', 'in', '("Chờ xuất HĐ","Đang xử lý HĐ","Đã lên hóa đơn","Đã thanh toán","Miễn phí")')
      .order('ngay', { ascending: true })
      .range(from, to))

    // LỌC ĐỘNG: bỏ phiếu ĐÃ TRẢ KHO TOÀN BỘ (có ≥1 dòng vật tư và MỌI dòng đều da_tra) — không còn
    // gì để xuất hóa đơn nên ngắt khỏi Công nợ. Phiếu 0 dòng vật tư vẫn giữ (để còn xử lý MF/xóa).
    // Động: bỏ trả kho 1 dòng -> phiếu tự hiện lại. Phiếu vẫn nguyên ở Sổ công tác để đối soát.
    const filtered = ((data || []) as any[]).filter((t: any) => {
      const lines = t.soct_chi_tiet_vat_tu || []
      return !(lines.length >= 1 && lines.every((v: any) => v.da_tra))
    })

    // Tên hàng hiển thị = ten_hang_hd (đã ghi vào dòng) > kho > mã. Mẫu "riêng theo khách"
    // không tự áp (chỉ áp bằng nút ở Kanban -> ghi vào dòng).
    for (const t of filtered) {
      for (const v of (t.soct_chi_tiet_vat_tu || [])) {
        v.ten_hd = v.ten_hang_hd || v.soct_kho_hang?.ten_hang || v.ma_hang
      }
    }

    return NextResponse.json({ data: filtered })
  } catch (error: any) {
    console.error('Error fetching cong no:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Cập nhật trạng thái hóa đơn hàng loạt. 'Đã lên hóa đơn' -> đồng bộ cờ hoa_don các dòng vật tư.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.cong_no')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { ids, trang_thai_hd, line_edits, action } = await request.json()
    if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: 'Chưa chọn phiếu' }, { status: 400 })

    // Chế độ CHỈ LƯU GIÁ từ popup Báo giá: cập nhật don_gia / thanh_tien / vat / don_vi_tinh
    // cho đúng các dòng thuộc phiếu đang ở Công nợ (chưa đẩy Kanban), KHÔNG đổi trang_thai_hd.
    if (action === 'luu_gia') {
      if (!Array.isArray(line_edits) || line_edits.length === 0) {
        return NextResponse.json({ error: 'Không có dòng giá nào để lưu' }, { status: 400 })
      }
      const { data: ticketsCheck, error: tErr } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id, trang_thai_hd')
        .in('id', ids)
      if (tErr) throw tErr
      const blockedStates = new Set(['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán', 'Miễn phí'])
      const blocked = ((ticketsCheck || []) as { id: string; trang_thai_hd: string }[]).filter(t => blockedStates.has(t.trang_thai_hd))
      if (blocked.length > 0) {
        return NextResponse.json({ error: 'Có phiếu đã chuyển sang Kanban — không lưu giá từ Công nợ được.' }, { status: 409 })
      }
      const idSet = new Set<string>(ids)
      const lineIds = line_edits.map((e: { line_id?: string }) => e.line_id).filter(Boolean) as string[]
      const { data: curLines, error: lErr } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .select('id, id_cong_viec, so_luong')
        .in('id', lineIds)
      if (lErr) throw lErr
      const slById = new Map<string, number>((curLines || []).map((l: { id: string; so_luong: number }) => [l.id, Number(l.so_luong) || 0]))
      const okIds = new Set<string>((curLines || []).filter((l: { id_cong_viec: string }) => idSet.has(l.id_cong_viec)).map((l: { id: string }) => l.id))
      let savedLines = 0
      for (const e of line_edits) {
        if (!e.line_id || !okIds.has(e.line_id)) continue
        const sl = slById.get(e.line_id) || 0
        const gia = Number(e.don_gia) || 0
        const upd: Record<string, unknown> = { don_gia: gia, thanh_tien: gia * sl }
        if (e.vat !== undefined) upd.vat = Number(e.vat) || 0
        if (e.don_vi_tinh !== undefined) upd.don_vi_tinh = String(e.don_vi_tinh || '').trim() || 'Cái'
        const { error: uErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').update(upd).eq('id', e.line_id)
        if (uErr) throw uErr
        savedLines++
      }
      await logAudit(session, 'Lưu giá báo giá vào phiếu Công nợ', `${ids.length} phiếu · ${savedLines} dòng`)
      await broadcastCongNoChanged()
      return NextResponse.json({ success: true, saved: savedLines })
    }

    if (!['Chưa hóa đơn', 'Đã báo giá', 'Đã lên hóa đơn', 'Chờ xuất HĐ'].includes(trang_thai_hd)) {
      return NextResponse.json({ error: 'Trạng thái không hợp lệ' }, { status: 400 })
    }

    // Chụp bản gốc vật tư (vat_tu_goc) 1 lần duy nhất TRƯỚC khi vào Kanban để có thể hoàn tác / khôi phục khi Thu hồi.
    if (trang_thai_hd === 'Chờ xuất HĐ') {
      await ensureVatTuSnapshot(ids)
    }

    // TIỀN XỬ LÝ (tùy chọn nếu caller cũ gửi kèm line_edits). Công nợ mới không gửi line_edits nữa — đẩy nguyên bản sạch sẽ.
    if (Array.isArray(line_edits) && line_edits.length > 0) {
      const idSet = new Set<string>(ids)
      const lineIds = line_edits.map((e: { line_id?: string }) => e.line_id).filter(Boolean) as string[]
      const { data: curLines } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu').select('id, id_cong_viec, so_luong').in('id', lineIds)
      const slById = new Map<string, number>((curLines || []).map((l: { id: string; so_luong: number }) => [l.id, Number(l.so_luong) || 0]))
      const okIds = new Set<string>((curLines || []).filter((l: { id_cong_viec: string }) => idSet.has(l.id_cong_viec)).map((l: { id: string }) => l.id))
      for (const e of line_edits) {
        if (!e.line_id || !okIds.has(e.line_id)) continue
        const sl = slById.get(e.line_id) || 0
        const gia = Number(e.don_gia) || 0
        const upd: Record<string, unknown> = { don_gia: gia, thanh_tien: gia * sl }
        if (e.vat !== undefined) upd.vat = Number(e.vat) || 0
        if (e.don_vi_tinh !== undefined) upd.don_vi_tinh = String(e.don_vi_tinh || '').trim() || 'Cái'
        if (e.ten_hang_hd !== undefined) upd.ten_hang_hd = e.ten_hang_hd ? String(e.ten_hang_hd).trim() : null
        await supabaseAdmin.from('soct_chi_tiet_vat_tu').update(upd).eq('id', e.line_id)
      }
    }

    // "Lô đẩy Kanban": đẩy nhóm phiếu lên Kanban (-> 'Chờ xuất HĐ') thì đóng dấu CÙNG 1 hd_lo cho
    // đúng nhóm này -> Kanban gom thành 1 thẻ = 1 hóa đơn. Kéo về công nợ ('Chưa hóa đơn'/'Đã báo giá')
    // -> xóa hd_lo để lần đẩy sau là lô mới. 'Đã lên hóa đơn' -> giữ nguyên hd_lo.
    const updates: Record<string, any> = { trang_thai_hd }
    if (trang_thai_hd === 'Chờ xuất HĐ') updates.hd_lo = `lo_${randomUUID()}`
    else if (trang_thai_hd === 'Chưa hóa đơn' || trang_thai_hd === 'Đã báo giá') updates.hd_lo = null

    const { error } = await supabaseAdmin.from('soct_cong_viec').update(updates).in('id', ids)
    if (error) throw error

    // Đồng bộ cờ hoa_don ở cấp dòng vật tư để Sổ công tác khớp với công nợ (2 chiều):
    //  - 'Đã lên hóa đơn'      -> hoa_don = true  (Sổ công tác hiện "Có HĐ")
    //  - 'Chưa hóa đơn'/'Đã báo giá' -> hoa_don = false (quay lại "Chưa HĐ", vào công nợ)
    await supabaseAdmin
      .from('soct_chi_tiet_vat_tu')
      .update({ hoa_don: trang_thai_hd === 'Đã lên hóa đơn' })
      .in('id_cong_viec', ids)

    await logAudit(session, 'Cập nhật trạng thái hóa đơn', `${ids.length} phiếu → ${trang_thai_hd}`)
    await broadcastCongNoChanged()
    if (trang_thai_hd === 'Chờ xuất HĐ') await broadcastJobsChanged()
    return NextResponse.json({ success: true, count: ids.length })
  } catch (error: any) {
    console.error('Error updating cong no status:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
