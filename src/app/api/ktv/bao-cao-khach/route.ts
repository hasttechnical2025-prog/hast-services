import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { broadcastJobsChanged } from '@/lib/realtime'

export const runtime = 'nodejs'

// Chip báo cáo (KTV bấm) -> câu đầy đủ (khách đọc). Nhãn ngắn ở client; câu đầy đủ ghép ở server.
const CHIP_TEXT: Record<string, string> = {
  ve_sinh: 'Đã vệ sinh máy',
  sua_loi: 'Đã sửa lỗi',
  can_chinh: 'Đã căn chỉnh',
  hdbt: 'Máy hoạt động bình thường',
  theo_doi: 'Cần theo dõi thêm',
}

function fmtIsoDmy(iso: unknown): string {
  const s = String(iso || '').slice(0, 10)
  const p = s.split('-')
  return p.length === 3 && p[0].length === 4 ? `${p[2]}/${p[1]}/${p[0]}` : ''
}

// GET ?config=1 -> KTV app biết loại việc nào cần báo cáo (mặc định "Sửa máy").
export async function GET(request: Request) {
  try {
    const session = await requireRole('ktv', 'admin', 'tech_admin', 'staff')
    if (!session) return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    if (new URL(request.url).searchParams.get('config') === '1') {
      const cfg = await getCauHinh()
      const loai = String(cfg.bao_cao_khach_loai || 'Sửa máy').split(',').map(s => s.trim()).filter(Boolean)
      return NextResponse.json({ loai })
    }
    return NextResponse.json({ error: 'Thiếu tham số' }, { status: 400 })
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// POST { id_cong_viec, chips: string[], ghi_chu, ket_qua?, ngay_hen? } -> tạo/cập nhật báo cáo THÔ (chờ office gọt & gửi).
export async function POST(request: Request) {
  try {
    const session = await requireRole('ktv', 'admin', 'tech_admin', 'staff')
    if (!session) return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    const b = await request.json()
    if (!b.id_cong_viec) return NextResponse.json({ error: 'Thiếu phiếu' }, { status: 400 })

    // KTV chỉ báo cáo cho phiếu của CHÍNH MÌNH (chính/kèm). Office (admin/tech_admin/staff) báo hộ được.
    if (session.role === 'ktv') {
      const { data: job } = await supabaseAdmin.from('soct_cong_viec').select('ktv_id, ktv2_id').eq('id', b.id_cong_viec).single()
      if (!job || (job.ktv_id !== session.id && job.ktv2_id !== session.id)) {
        return NextResponse.json({ error: 'Không có quyền báo cáo phiếu này' }, { status: 403 })
      }
    }

    const chips: string[] = Array.isArray(b.chips) ? b.chips : []
    const ghiChu = String(b.ghi_chu || '').trim()
    const phrases = chips.map(c => CHIP_TEXT[c]).filter(Boolean)
    let noi_dung = [phrases.join('. ') + (phrases.length ? '.' : ''), ghiChu].map(s => s.trim()).filter(Boolean).join(' ')
    // KTV không chọn chip & không ghi chú -> TỰ ĐỘNG điền đúng theo trạng thái phiếu.
    if (!noi_dung) {
      if (b.ket_qua === 'Chưa hoàn thành') {
        const hen = fmtIsoDmy(b.ngay_hen)
        noi_dung = hen
          ? `Đã kiểm tra/xử lý bước đầu. Chưa hoàn thành — hẹn xử lý tiếp ngày ${hen}.`
          : 'Đã kiểm tra/xử lý bước đầu. Chưa hoàn thành — sẽ hẹn xử lý tiếp.'
      } else {
        noi_dung = 'Sửa chữa. Máy hoạt động bình thường.'
      }
    }

    const { error } = await supabaseAdmin.from('soct_bao_cao_khach').upsert({
      id_cong_viec: b.id_cong_viec,
      noi_dung,
      noi_dung_gui: null,
      trang_thai: 'cho_gui',
      nguoi_tao: session.id,
      nguoi_gui: null,
      da_gui_luc: null,
    }, { onConflict: 'id_cong_viec' })
    if (error) throw error
    await broadcastJobsChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error POST ktv bao-cao-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
