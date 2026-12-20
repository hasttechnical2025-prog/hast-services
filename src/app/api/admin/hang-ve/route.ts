import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { broadcastKhoChanged, broadcastDatHangChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { todayIsoVN } from '@/lib/bao-tri'

// Ghi một đợt hàng về cho một dòng đơn (trigger tự cộng tồn kho + đánh dấu hoàn thành)
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ Admin mới có quyền thực hiện thao tác này' }, { status: 403 })
    }

    const { id_dat_hang_ct, ngay_nhan, so_luong_nhan, ma_hang } = await request.json()
    const sl = parseInt(String(so_luong_nhan), 10)
    if (!id_dat_hang_ct || !(sl > 0)) {
      return NextResponse.json({ error: 'Thiếu dòng hàng hoặc số lượng nhận không hợp lệ' }, { status: 400 })
    }

    // Mã THỰC nhận: mặc định = mã của dòng đặt; cho khai mã khác (NCC giao thay thế).
    // Kiểm tra đơn cha đã ở trạng thái ĐÃ ĐẶT (chặn ghi hàng về vào đơn Nháp).
    const { data: ct } = await supabaseAdmin
      .from('soct_dat_hang_ct')
      .select('ma_hang, soct_dat_hang ( da_dat, so_don_hang )')
      .eq('id', id_dat_hang_ct)
      .single()
    if (!ct) return NextResponse.json({ error: 'Không tìm thấy dòng đặt hàng' }, { status: 404 })

    const parent = Array.isArray(ct.soct_dat_hang) ? ct.soct_dat_hang[0] : ct.soct_dat_hang
    if (!parent?.da_dat) {
      return NextResponse.json({ error: 'Đơn đang ở trạng thái Nháp — hãy chuyển sang "Đã đặt" trước khi ghi hàng về.' }, { status: 400 })
    }

    const maThuc = String(ma_hang || '').trim().toUpperCase() || String(ct.ma_hang).trim().toUpperCase()
    // Mã thực phải có trong kho thì tồn kho mới được cộng đúng chỗ.
    const { data: khoItem } = await supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang')
      .eq('ma_hang', maThuc)
      .maybeSingle()
    if (!khoItem) {
      return NextResponse.json({ error: `Mã thực nhận "${maThuc}" chưa có trong Kho hàng — hãy thêm mã này vào kho trước khi ghi hàng về.` }, { status: 400 })
    }

    const ngayClean = String(ngay_nhan || '').trim() || todayIsoVN()
    const { data, error } = await supabaseAdmin
      .from('soct_hang_ve_dot')
      .insert({
        id_dat_hang_ct,
        ngay_nhan: ngayClean,
        so_luong_nhan: sl,
        ma_hang: khoItem.ma_hang,
      })
      .select()
      .single()

    if (error) throw error

    const thayTheNote = khoItem.ma_hang !== ct.ma_hang ? ` (thay cho ${ct.ma_hang})` : ''
    await logAudit(
      session,
      'hang_ve_ghi',
      `Đơn ${parent.so_don_hang || '—'} · ${khoItem.ma_hang}${thayTheNote} +${sl} ngày ${ngayClean}`,
    )

    await broadcastKhoChanged()
    await broadcastDatHangChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error creating hang_ve:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi ghi hàng về' }, { status: 500 })
  }
}

// Xóa một đợt hàng về (trigger tự hoàn tồn kho)
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ Admin mới có quyền thực hiện thao tác này' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu ID đợt hàng về' }, { status: 400 })

    // Đọc thông tin trước khi xóa để ghi audit log (trừ tồn kho).
    const { data: oldRow } = await supabaseAdmin
      .from('soct_hang_ve_dot')
      .select('id, ma_hang, so_luong_nhan, ngay_nhan, soct_dat_hang_ct ( ma_hang, soct_dat_hang ( so_don_hang ) )')
      .eq('id', id)
      .maybeSingle()

    const { error } = await supabaseAdmin.from('soct_hang_ve_dot').delete().eq('id', id)
    if (error) throw error

    if (oldRow) {
      const ct = Array.isArray(oldRow.soct_dat_hang_ct) ? oldRow.soct_dat_hang_ct[0] : oldRow.soct_dat_hang_ct
      const dh = ct ? (Array.isArray(ct.soct_dat_hang) ? ct.soct_dat_hang[0] : ct.soct_dat_hang) : null
      const ma = oldRow.ma_hang || ct?.ma_hang || '—'
      await logAudit(
        session,
        'hang_ve_xoa',
        `Đơn ${dh?.so_don_hang || '—'} · ${ma} -${oldRow.so_luong_nhan} (đợt ${oldRow.ngay_nhan || '—'})`,
      )
    }

    await broadcastKhoChanged()
    await broadcastDatHangChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting hang_ve:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xóa đợt hàng về' }, { status: 500 })
  }
}
