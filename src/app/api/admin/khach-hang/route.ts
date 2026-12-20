import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { getCoordinatesFromAddress, getDistanceFromOffice } from '@/lib/routing'
import { requireRole } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { broadcastKhachChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

// Lấy danh sách khách hàng
export async function GET() {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    // Lấy toàn bộ (khách hàng/máy có thể vượt 1000 dòng)
    const data = await selectAll((from, to) => supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ten_khach_hang, dia_chi, vi_tri_dat_may, km_mac_dinh, ma_may, serial, model, hang, loai_hd, so_hddv, ngay_ky_hddv, ngay_het_han_hdbt, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang, tam_hoan_cum_tu_thang, tam_hoan_cum_den_thang, ghi_chu_bao_tri, ma_so_thue, email_ke_toan, ma_khach_cum, soct_khach_cum ( ten_khach_hang, ma_so_thue, email_ke_toan )')
      .order('ten_khach_hang')
      .range(from, to))

    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error fetching customers:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Thêm khách hàng mới kèm tự động tính tọa độ và km mặc định
// Tạo khách hàng mới — cho phép cả staff vì luồng "máy mới" trong form giao việc cần tạo khách hàng
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, hang, loai_hd, ngay_het_han_hdbt, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang, ghi_chu_bao_tri, ma_so_thue, email_ke_toan, ma_khach_cum } = body

    if (!ten_khach_hang || !dia_chi) {
      return NextResponse.json({ error: 'Thiếu tên khách hàng hoặc địa chỉ' }, { status: 400 })
    }

    // Kiểm soát trùng serial (không có ràng buộc UNIQUE ở DB nên chặn ở đây)
    if (serial && serial.trim()) {
      const { data: dup } = await supabaseAdmin
        .from('soct_khach_hang')
        .select('id, ten_khach_hang')
        .ilike('serial', serial.trim())
        .maybeSingle()
      if (dup) return NextResponse.json({ error: `Serial này đã tồn tại ở khách hàng: ${dup.ten_khach_hang}` }, { status: 400 })
    }

    // 1. Tự động lấy tọa độ từ địa chỉ thông qua Nominatim API
    const coords = await getCoordinatesFromAddress(dia_chi)
    let lat = null
    let lng = null
    let km_mac_dinh = null

    if (coords) {
      lat = coords.lat
      lng = coords.lng
      // 2. Tính khoảng cách từ công ty (tọa độ VP lấy từ cấu hình) qua OSRM
      const cfg = await getCauHinh()
      const vpLat = parseFloat(cfg.vp_lat || '') || 21.011681
      const vpLng = parseFloat(cfg.vp_lng || '') || 105.809180
      const dist = await getDistanceFromOffice(lat, lng, vpLat, vpLng)
      if (dist !== null) {
        // Làm tròn đến 1 chữ số thập phân
        km_mac_dinh = Math.round(dist * 10) / 10
      }
    }

    // 3. Lưu vào database
    const { data, error } = await supabaseAdmin
      .from('soct_khach_hang')
      .insert({
        ten_khach_hang,
        dia_chi,
        vi_tri_dat_may: vi_tri_dat_may || null,
        lat,
        lng,
        km_mac_dinh,
        ma_may: ma_may || null,
        serial: serial ? serial.trim() : null,
        model: model || null,
        hang: hang || null,
        loai_hd: loai_hd || null,
        ngay_het_han_hdbt: ngay_het_han_hdbt || null,
        thang_bao_tri: thang_bao_tri || null,
        bat_dau_tu_thang: bat_dau_tu_thang || null,
        tam_dung_tu_thang: tam_dung_tu_thang || null,
        tam_dung_den_thang: tam_dung_den_thang || null,
        ghi_chu_bao_tri: ghi_chu_bao_tri || null,
        ma_so_thue: ma_so_thue || null,
        email_ke_toan: email_ke_toan || null,
        ma_khach_cum: ma_khach_cum || null,
      })
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Mã máy này đã tồn tại ở khách hàng khác' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Thêm điểm máy', `${ma_may || '(chưa mã)'} — ${ten_khach_hang}`)
    await broadcastKhachChanged()
    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error creating customer:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Cập nhật thông tin khách hàng (bao gồm hợp đồng bảo trì HĐBT)
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { id } = body
    if (!id) {
      return NextResponse.json({ error: 'Thiếu ID khách hàng' }, { status: 400 })
    }

    const allowed = ['ten_khach_hang', 'ma_may', 'serial', 'dia_chi', 'vi_tri_dat_may', 'model', 'hang', 'km_mac_dinh', 'loai_hd', 'ngay_het_han_hdbt', 'thang_bao_tri', 'bat_dau_tu_thang', 'tam_dung_tu_thang', 'tam_dung_den_thang', 'ghi_chu_bao_tri', 'ma_so_thue', 'email_ke_toan', 'ma_khach_cum']
    const updates: any = {}
    for (const k of allowed) {
      if (body[k] === undefined) continue
      if (k === 'km_mac_dinh') updates[k] = body[k] === '' || body[k] === null ? null : (parseFloat(body[k]) || 0)
      else updates[k] = body[k] === '' ? null : body[k]
    }
    if (typeof updates.serial === 'string') updates.serial = updates.serial.trim() || null

    // Kiểm soát trùng serial với khách hàng KHÁC (serial không UNIQUE ở DB)
    if (updates.serial) {
      const { data: dup } = await supabaseAdmin
        .from('soct_khach_hang')
        .select('id, ten_khach_hang')
        .ilike('serial', updates.serial)
        .neq('id', id)
        .maybeSingle()
      if (dup) return NextResponse.json({ error: `Serial này đã tồn tại ở khách hàng: ${dup.ten_khach_hang}` }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_khach_hang')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Mã máy này đã tồn tại ở khách hàng khác' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Cập nhật điểm máy', `${data?.ma_may || '(chưa mã)'} — ${data?.ten_khach_hang || id}`)
    await broadcastKhachChanged()
    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error updating customer:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Xóa khách hàng: toàn bộ (?all=1, khi nhập lại dữ liệu) hoặc theo id
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const all = searchParams.get('all') === '1'

    // AN TOÀN: KHÔNG hỗ trợ "xóa toàn bộ" khách hàng — sẽ mất sạch lịch sử phiếu/hóa đơn.
    // Cập nhật hàng loạt đã dùng import UPSERT theo mã máy (không cần xóa sạch).
    if (all) {
      return NextResponse.json({ error: 'Không hỗ trợ xóa toàn bộ khách hàng (tránh mất lịch sử phiếu/hóa đơn). Import theo mã máy đã tự cập nhật.' }, { status: 400 })
    }
    if (!id) return NextResponse.json({ error: 'Thiếu id khách hàng' }, { status: 400 })

    // BẢO VỆ LỊCH SỬ: chặn xóa điểm máy CÒN phiếu (báo rõ trước, thay vì lỗi FK khó hiểu).
    const { count } = await supabaseAdmin.from('soct_cong_viec').select('id', { count: 'exact', head: true }).eq('id_khach_hang', id)
    if ((count || 0) > 0) {
      return NextResponse.json({ error: `Điểm máy này có ${count} phiếu — không xóa được (giữ lịch sử doanh thu/hóa đơn). Nếu máy nghỉ, dùng "Tạm dừng từ tháng".` }, { status: 409 })
    }

    const { error } = await supabaseAdmin.from('soct_khach_hang').delete().eq('id', id)
    if (error) throw error
    await broadcastKhachChanged()
    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Error deleting customer:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
