import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { sendTelegramMessage } from '@/lib/telegram'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'

const esc = (s: string) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const LOCK_MINUTES = 30

// ADMIN bấm 🔔 nhắc 1 KTV cập nhật trạng thái phiếu còn treo (Đã nhận/Đang làm) qua Telegram RIÊNG
// (tế nhị, không réo nhóm). Mẫu câu cố định. Khóa nhắc lại 30' (chốt server bằng nhac_tt_luc).
// KHÔNG ảnh hưởng egress đường nóng: cột nhac_tt_luc không nằm trong baseSelect danh sách giao việc.
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const { id } = await request.json().catch(() => ({})) as { id?: string }
    if (!id) return NextResponse.json({ error: 'Thiếu id phiếu' }, { status: 400 })

    const { data: job, error } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, ket_qua, nhac_tt_luc, ktv_id, soct_users!ktv_id ( full_name, telegram_id ), soct_khach_hang ( ten_khach_hang )')
      .eq('id', id)
      .single()
    if (error || !job) return NextResponse.json({ error: 'Không tìm thấy phiếu' }, { status: 404 })

    if (!['Đã nhận', 'Đang làm'].includes(job.ket_qua || '')) {
      return NextResponse.json({ error: 'Chỉ nhắc được phiếu đang treo (Đã nhận / Đang làm).' }, { status: 400 })
    }

    const ktv: any = job.soct_users
    const tg = ktv?.telegram_id
    if (!tg) return NextResponse.json({ error: 'KTV chưa liên kết Telegram.' }, { status: 400 })

    // Khóa 30' — chốt phía server (không bypass được bằng reload / 2 admin cùng bấm).
    if (job.nhac_tt_luc) {
      const diffMin = (Date.now() - new Date(job.nhac_tt_luc).getTime()) / 60000
      if (diffMin < LOCK_MINUTES) {
        const conLai = Math.ceil(LOCK_MINUTES - diffMin)
        return NextResponse.json({ error: `Vừa nhắc cách đây ${Math.floor(diffMin)} phút. Thử lại sau ${conLai} phút.` }, { status: 429 })
      }
    }

    const khach = (job.soct_khach_hang as any)?.ten_khach_hang || 'khách hàng'
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app') + '/ktv'
    const msg = [
      `🔔 Phiếu ở <b>${esc(khach)}</b> — bạn cập nhật trạng thái giúp VP nhé.`,
      `👉 <a href="${appUrl}">Mở App KTV</a>`,
    ].join('\n')

    const r = await sendTelegramMessage(tg, msg)
    if (!r.success) return NextResponse.json({ error: 'Gửi Telegram thất bại.' }, { status: 502 })

    await supabaseAdmin.from('soct_cong_viec').update({ nhac_tt_luc: new Date().toISOString() }).eq('id', id)
    await logAudit(session, 'Nhắc KTV cập nhật trạng thái', `Phiếu ${id} · KTV: ${ktv?.full_name || job.ktv_id} · Khách: ${khach}`)

    return NextResponse.json({ success: true, ktv: ktv?.full_name || '' })
  } catch (e: any) {
    console.error('nhac-trang-thai error:', e)
    return NextResponse.json({ error: e?.message || 'Lỗi' }, { status: 500 })
  }
}
