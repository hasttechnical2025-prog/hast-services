import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastJobsChanged, broadcastKhoChanged } from '@/lib/realtime'

// Trả vật tư về kho (hoặc hủy trả) cho 1 dòng vật tư của phiếu ĐÃ HOÀN THÀNH.
// Trả -> ton_kho += so_luong; Hủy trả -> ton_kho -= so_luong. Giữ dòng để đối soát.
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')   // chỉ admin được trả vật tư về kho (tránh tech_admin bấm nhầm)
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { id, da_tra } = await request.json()
    if (!id) return NextResponse.json({ error: 'Thiếu ID dòng vật tư' }, { status: 400 })
    const want = !!da_tra

    // Lấy dòng vật tư + trạng thái phiếu cha (kèm trạng thái hóa đơn để chặn trả kho hàng đã xuất HĐ)
    const { data: line, error: e1 } = await supabaseAdmin
      .from('soct_chi_tiet_vat_tu')
      .select('id, ma_hang, so_luong, da_tra, hoa_don, soct_cong_viec ( ket_qua, trang_thai_hd, so_hoa_don, minvoice_luc )')
      .eq('id', id)
      .single()
    if (e1 || !line) return NextResponse.json({ error: 'Không tìm thấy dòng vật tư' }, { status: 404 })

    const job = (line as {
      soct_cong_viec?: { ket_qua?: string; trang_thai_hd?: string | null; so_hoa_don?: string | null; minvoice_luc?: string | null } | null
    }).soct_cong_viec
    const ketQua = job?.ket_qua
    if (ketQua !== 'Hoàn thành') {
      return NextResponse.json({ error: 'Chỉ trả vật tư trên phiếu đã Hoàn thành. Phiếu chưa hoàn thành thì sửa/xóa vật tư trực tiếp.' }, { status: 400 })
    }
    const hdLockedStates = ['Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán']
    const isInvoiced =
      !!line.hoa_don ||
      hdLockedStates.includes(job?.trang_thai_hd || '') ||
      !!job?.so_hoa_don ||
      !!job?.minvoice_luc
    if (want && isInvoiced) {
      return NextResponse.json(
        { error: 'Hàng hóa đã xuất / đã vào luồng hóa đơn — không thể trả về kho. Vui lòng Thu hồi HĐ ở Kanban trước nếu cần xử lý lại.' },
        { status: 409 }
      )
    }
    if (!!line.da_tra === want) {
      return NextResponse.json({ data: line, message: 'Không đổi' })
    }

    // Tồn kho tự điều chỉnh qua TRIGGER (mig 62): đổi da_tra -> trigger cộng/trừ kho.
    // KHÔNG chỉnh ton_kho tay ở đây nữa (sẽ trừ/hoàn ĐÚP với trigger).
    const { data, error } = await supabaseAdmin
      .from('soct_chi_tiet_vat_tu')
      .update({ da_tra: want, ngay_tra: want ? new Date().toISOString().split('T')[0] : null })
      .eq('id', id)
      .select()
      .single()
    if (error) throw error

    await logAudit(session, want ? 'Trả vật tư về kho' : 'Hủy trả vật tư', `${line.ma_hang} x${line.so_luong}`)
    await broadcastJobsChanged()
    await broadcastKhoChanged()
    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error tra vat tu:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
