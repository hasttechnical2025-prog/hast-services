import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab, requireRole } from '@/lib/session'
import { sendTelegramMessage } from '@/lib/telegram'
import { broadcastLeaveChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { moTaKhoang, LOAI_LABEL, type Buoi, type LoaiNghi } from '@/lib/nghi-phep'
import { syncNghiPhepDuyet, unsyncNghiPhep, chamcongConfigured } from '@/lib/chamcong'

function esc(s: any): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

const SEL = 'id, loai, tu_ngay, den_ngay, buoi, so_ngay, ly_do, trang_thai, ghi_chu_duyet, created_at, decided_at, soct_users!user_id ( full_name )'

// GET: ?count=1 -> số đơn chờ duyệt (badge). Mặc định -> { pending, upcoming }
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.nghi_phep')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const sp = new URL(request.url).searchParams

    if (sp.get('count')) {
      const { count, error } = await supabaseAdmin
        .from('soct_nghi_phep')
        .select('id', { count: 'exact', head: true })
        .eq('trang_thai', 'cho_duyet')
      if (error) throw error
      return NextResponse.json({ count: count || 0 })
    }

    // Người nghỉ HÔM NAY (đã duyệt + chờ duyệt) — cho banner Sổ công tác biết ai nghỉ,
    // đã duyệt hay chưa (tránh quên đã duyệt cho ai). Bỏ đơn đã từ chối.
    if (sp.get('today')) {
      const today = todayStr()
      const { data, error } = await supabaseAdmin
        .from('soct_nghi_phep').select(SEL)
        .lte('tu_ngay', today).gte('den_ngay', today)
        .in('trang_thai', ['cho_duyet', 'da_duyet'])
        .order('trang_thai', { ascending: true })
      if (error) throw error
      // Lọc theo BUỔI + giờ VN (mốc 12:00): nghỉ sáng -> ẩn sau 12h; nghỉ chiều -> ẩn trước 12h.
      // Cả ngày (hoặc đơn cũ không ghi buổi) luôn hiện. Dùng chung cho chuông v2 + banner admin.
      const vnHour = new Date(Date.now() + 7 * 3600 * 1000).getUTCHours()
      const isAfternoon = vnHour >= 12
      const filtered = (data || []).filter((d: any) => {
        if (d.buoi === 'sang') return !isAfternoon
        if (d.buoi === 'chieu') return isAfternoon
        return true
      })
      return NextResponse.json({ data: filtered })
    }

    const { data: pending, error: pErr } = await supabaseAdmin
      .from('soct_nghi_phep').select(SEL)
      .eq('trang_thai', 'cho_duyet')
      .order('tu_ngay', { ascending: true })
    if (pErr) throw pErr

    // Toàn bộ đơn (mọi trạng thái) — mới nhất trước — để xem lịch sử đã duyệt/từ chối.
    const { data: all, error: aErr } = await supabaseAdmin
      .from('soct_nghi_phep').select(SEL)
      .order('tu_ngay', { ascending: false })
      .range(0, 999)
    if (aErr) throw aErr

    return NextResponse.json({ pending: pending || [], all: all || [] })
  } catch (error: any) {
    console.error('Error fetching nghi-phep (admin):', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// PUT: duyệt / từ chối. Body { id, action:'duyet'|'tu_choi', ghi_chu? }
export async function PUT(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.nghi_phep')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const { id, action } = body
    const ghi_chu = (body.ghi_chu || '').trim() || null
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    if (action !== 'duyet' && action !== 'tu_choi') return NextResponse.json({ error: 'Hành động không hợp lệ' }, { status: 400 })

    const trang_thai = action === 'duyet' ? 'da_duyet' : 'tu_choi'
    const { data: row, error } = await supabaseAdmin
      .from('soct_nghi_phep')
      .update({ trang_thai, nguoi_duyet_id: session.id, ghi_chu_duyet: ghi_chu, decided_at: new Date().toISOString() })
      .eq('id', id)
      .eq('trang_thai', 'cho_duyet') // chỉ duyệt đơn đang chờ (tránh double)
      .select('id, user_id, loai, tu_ngay, den_ngay, buoi, so_ngay, soct_users!user_id ( full_name, telegram_id, ma_cham_cong )')
      .single()
    if (error) {
      if (error.code === 'PGRST116') return NextResponse.json({ error: 'Đơn đã được xử lý hoặc không tồn tại' }, { status: 409 })
      throw error
    }

    const u: any = row.soct_users
    const khoang = moTaKhoang(row.tu_ngay, row.den_ngay, row.buoi as Buoi)
    const loaiLabel = LOAI_LABEL[row.loai as LoaiNghi]

    // ĐẨY sang app Chấm công (best-effort — lỗi KHÔNG chặn việc duyệt). Chỉ khi DUYỆT + đã bật env.
    let sync_chamcong: { ok: boolean; n?: number; err?: string } | undefined
    if (action === 'duyet' && chamcongConfigured()) {
      sync_chamcong = await syncNghiPhepDuyet({
        id: row.id, loai: row.loai as LoaiNghi, tu_ngay: row.tu_ngay, den_ngay: row.den_ngay,
        buoi: row.buoi as Buoi, full_name: u?.full_name || '', ma_cham_cong: u?.ma_cham_cong || null,
      })
      if (!sync_chamcong.ok) console.error('Sync nghỉ phép -> chấm công lỗi:', sync_chamcong.err)
    }

    // Báo riêng người đăng ký
    if (u?.telegram_id) {
      const t = action === 'duyet'
        ? `✅ <b>Đơn nghỉ đã được DUYỆT</b>\n${esc(loaiLabel)}: ${esc(khoang)}${ghi_chu ? `\n📝 ${esc(ghi_chu)}` : ''}`
        : `❌ <b>Đơn nghỉ bị TỪ CHỐI</b>\n${esc(loaiLabel)}: ${esc(khoang)}${ghi_chu ? `\n📝 Lý do: ${esc(ghi_chu)}` : ''}`
      await sendTelegramMessage(u.telegram_id, t)
    }
    // Báo nhóm khi đã duyệt (cả team nắm ai nghỉ)
    const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID
    if (groupChatId && action === 'duyet') {
      await sendTelegramMessage(groupChatId, `✅ <b>${esc(u?.full_name)}</b> nghỉ <b>${esc(loaiLabel)}</b>: ${esc(khoang)} — đã duyệt bởi <b>${esc(session.full_name)}</b>.`)
    }
    await broadcastLeaveChanged()

    return NextResponse.json({ data: { id: row.id, trang_thai }, sync_chamcong })
  } catch (error: any) {
    console.error('Error deciding nghi-phep:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// DELETE ?id : ADMIN xóa đơn lỗi (mọi trạng thái) để dọn rác. Đơn ĐÃ DUYỆT -> gỡ luôn dòng P bên
// app Chấm công. CHỈ admin (tech_admin không xóa). Telegram báo người đăng ký + audit.
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được xóa đơn nghỉ' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: don, error: gErr } = await supabaseAdmin
      .from('soct_nghi_phep')
      .select('id, user_id, loai, tu_ngay, den_ngay, buoi, trang_thai, soct_users!user_id ( full_name, telegram_id )')
      .eq('id', id)
      .single()
    if (gErr) {
      if (gErr.code === 'PGRST116') return NextResponse.json({ error: 'Đơn không tồn tại' }, { status: 404 })
      throw gErr
    }

    // Đơn ĐÃ DUYỆT -> gỡ dòng P bên Chấm công (best-effort, KHÔNG chặn xóa).
    let unsync: { ok: boolean; err?: string } | undefined
    if (don.trang_thai === 'da_duyet' && chamcongConfigured()) {
      unsync = await unsyncNghiPhep(don.id)
      if (!unsync.ok) console.error('Gỡ chấm công khi xóa đơn nghỉ lỗi:', unsync.err)
    }

    const { error: dErr } = await supabaseAdmin.from('soct_nghi_phep').delete().eq('id', id)
    if (dErr) throw dErr

    const u: any = don.soct_users
    const khoang = moTaKhoang(don.tu_ngay, don.den_ngay, don.buoi as Buoi)
    const loaiLabel = LOAI_LABEL[don.loai as LoaiNghi]
    // Telegram báo người đăng ký đơn đã bị xóa.
    if (u?.telegram_id) {
      await sendTelegramMessage(u.telegram_id, `🗑 <b>Đơn nghỉ đã bị XÓA</b>\n${esc(loaiLabel)}: ${esc(khoang)}\nNếu cần, vui lòng đăng ký lại cho đúng.`)
    }
    await logAudit(session, 'Xóa đơn nghỉ phép', `${esc(u?.full_name || don.user_id)} — ${loaiLabel} ${khoang} (${don.trang_thai})${unsync ? (unsync.ok ? ' + gỡ chấm công' : ' + gỡ chấm công LỖI') : ''}`)
    await broadcastLeaveChanged()

    return NextResponse.json({ success: true, unsync })
  } catch (error: any) {
    console.error('Error deleting nghi-phep (admin):', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
