import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'

const CLEARABLE = ['so_hddv', 'ngay_ky_hddv', 'don_gia_bt', 'so_thang_bt', 'ngay_het_han_hdbt']

// POST { ids: string[], cols: string[] }: XÓA TRẮNG các cột cấu hình phí BT của các máy đã chọn
// (reset đầu năm để office nhập lại HĐ mới). Server TỰ KIỂM LẠI từng máy: chỉ loại HĐBT (bỏ MF) và
// "Hết hạn HĐBT" (ngay_het_han_hdbt) < hôm nay — không tin danh sách client gửi lên. Ghi audit KÈM
// GIÁ TRỊ CŨ (bản cứu hộ vì không hoàn tác). KHÔNG đụng phiếu Kanban đã đẩy & lịch bảo trì.
export async function POST(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { ids, cols } = await request.json()
    if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: 'Không có máy nào để đặt lại' }, { status: 400 })
    const clearCols = (Array.isArray(cols) ? cols : []).filter((c: string) => CLEARABLE.includes(c))
    if (clearCols.length === 0) return NextResponse.json({ error: 'Chọn ít nhất 1 cột để xóa' }, { status: 400 })

    const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
    // Đọc 1 lần các máy theo ids (kèm cột để kiểm điều kiện + lưu giá trị cũ cho audit).
    const { data: mays, error: mErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, loai_hd, ngay_het_han_hdbt, so_hddv, ngay_ky_hddv, don_gia_bt, so_thang_bt')
      .in('id', ids)
    if (mErr) throw mErr

    const updates: any = {}
    for (const c of clearCols) updates[c] = null

    // Lọc lại phía server: chỉ HĐBT + hết hạn hợp lệ & < hôm nay.
    const validIds: string[] = []
    const oldLog: string[] = []
    for (const m of (mays || [])) {
      if (String(m.loai_hd || '').trim() !== 'HĐBT') continue
      const het = String(m.ngay_het_han_hdbt || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(het) || het >= today) continue
      validIds.push(m.id)
      if (oldLog.length < 300) oldLog.push(`${m.ma_may || m.id}: ${clearCols.map((c: string) => `${c}=${(m as any)[c] ?? ''}`).join('; ')}`)
    }

    if (validIds.length === 0) return NextResponse.json({ error: 'Không có máy nào hợp lệ để đặt lại (HĐBT + hết hạn trước hôm nay).' }, { status: 400 })

    // Xóa trắng trong 1 câu update (ít egress).
    const { error: uErr } = await supabaseAdmin.from('soct_khach_hang').update(updates).in('id', validIds)
    if (uErr) throw uErr

    await logAudit(session, 'Đặt lại cấu hình phí bảo trì', `Xóa [${clearCols.join(', ')}] cho ${validIds.length} máy (hết hạn < ${today}). Giá trị cũ — ${oldLog.join(' | ')}`)
    return NextResponse.json({ success: true, reset: validIds.length })
  } catch (error: any) {
    console.error('Error reset phi-bao-tri config:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
