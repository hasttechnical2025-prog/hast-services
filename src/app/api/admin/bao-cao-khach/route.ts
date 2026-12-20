import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastJobsChanged } from '@/lib/realtime'

export const runtime = 'nodejs'

// Tab Sổ công tác › Báo cáo sửa chữa (office). Quyền theo tab 'cong_viec.bao_cao_khach'
// (mặc định CHỈ admin; admin mở cho role office khác sau qua Phân quyền tab).

// GET ?count=1 -> số báo cáo CHỜ GỬI (badge).
// GET ?trang_thai=cho_gui|da_gui&days=60|all -> danh sách báo cáo + tổng chờ gửi.
export async function GET(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.bao_cao_khach')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    if (searchParams.get('count') === '1') {
      const { count } = await supabaseAdmin
        .from('soct_bao_cao_khach')
        .select('id', { count: 'exact', head: true })
        .eq('trang_thai', 'cho_gui')
      return NextResponse.json({ count: count || 0 })
    }

    const trang_thai = searchParams.get('trang_thai') === 'da_gui' ? 'da_gui' : 'cho_gui'
    const daysRaw = searchParams.get('days')
    // Tab "Đã gửi" mặc định chỉ tải 60 ngày gần đây để tiết kiệm egress (days=all để xem hết).
    let cutoffIso: string | null = null
    if (trang_thai === 'da_gui' && daysRaw !== 'all') {
      const days = Math.max(1, parseInt(daysRaw || '60', 10) || 60)
      cutoffIso = new Date(Date.now() - days * 86400_000).toISOString()
    }

    const rows = await selectAll<Record<string, unknown>>((from, to) => {
      let q = supabaseAdmin
        .from('soct_bao_cao_khach')
        .select(`
          id, noi_dung, noi_dung_gui, trang_thai, da_gui_luc, created_at,
          nguoi_tao_u:soct_users!nguoi_tao ( full_name ),
          nguoi_gui_u:soct_users!nguoi_gui ( full_name ),
          soct_cong_viec (
            id, ngay, ma_may, loai_cong_viec, ket_qua, ngay_hen,
            soct_khach_hang ( ten_khach_hang, model, vi_tri_dat_may, dia_chi ),
            soct_chi_tiet_vat_tu ( ma_hang, so_luong, ten_hang_hd, da_tra, soct_kho_hang ( ten_hang ) )
          )
        `)
        .eq('trang_thai', trang_thai)

      if (cutoffIso) {
        q = q.or(`da_gui_luc.gte.${cutoffIso},created_at.gte.${cutoffIso}`)
      }

      if (trang_thai === 'da_gui') {
        q = q.order('da_gui_luc', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
      } else {
        q = q.order('created_at', { ascending: false })
      }

      return q.range(from, to)
    })

    let cho_gui_count = rows.length
    if (trang_thai !== 'cho_gui') {
      const { count } = await supabaseAdmin
        .from('soct_bao_cao_khach')
        .select('id', { count: 'exact', head: true })
        .eq('trang_thai', 'cho_gui')
      cho_gui_count = count || 0
    }

    return NextResponse.json({ data: rows || [], cho_gui_count })
  } catch (error: unknown) {
    console.error('Error GET bao-cao-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// PUT { id, action: 'da_gui' | 'cho_gui', noi_dung_gui?: string } -> đánh dấu đã gửi (kèm lưu bản text đã gọt) / trả lại chờ gửi.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.bao_cao_khach')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const { id, action, noi_dung_gui } = await request.json()
    if (!id || !['da_gui', 'cho_gui'].includes(action)) {
      return NextResponse.json({ error: 'Tham số không hợp lệ' }, { status: 400 })
    }
    const upd: Record<string, unknown> = action === 'da_gui'
      ? {
          trang_thai: 'da_gui',
          nguoi_gui: session.id,
          da_gui_luc: new Date().toISOString(),
          ...(typeof noi_dung_gui === 'string' && noi_dung_gui.trim() ? { noi_dung_gui } : {}),
        }
      : {
          trang_thai: 'cho_gui',
          nguoi_gui: null,
          da_gui_luc: null,
        }
    const { error } = await supabaseAdmin.from('soct_bao_cao_khach').update(upd).eq('id', id)
    if (error) throw error
    await logAudit(session, 'Báo cáo sửa chữa', action === 'da_gui' ? `đánh dấu đã gửi ${id}` : `trả lại chờ gửi ${id}`)
    await broadcastJobsChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT bao-cao-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// DELETE ?id= -> bỏ báo cáo (không gửi nữa).
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.bao_cao_khach')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    const { error } = await supabaseAdmin.from('soct_bao_cao_khach').delete().eq('id', id)
    if (error) throw error
    await logAudit(session, 'Báo cáo sửa chữa', `xóa ${id}`)
    await broadcastJobsChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE bao-cao-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
