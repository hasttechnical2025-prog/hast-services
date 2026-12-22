import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab, requireRole } from '@/lib/session'
import { sendTelegramMessage } from '@/lib/telegram'
import { broadcastLeaveChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { moTaKhoang, LOAI_LABEL, type Buoi, type LoaiNghi } from '@/lib/nghi-phep'
import { syncNghiPhepDuyet, unsyncNghiPhep, chamcongConfigured } from '@/lib/chamcong'
import { todayIsoVN } from '@/lib/bao-tri'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

type UserBrief = { full_name?: string | null; telegram_id?: string | null; ma_cham_cong?: string | null }
function oneUser(u: UserBrief | UserBrief[] | null | undefined): UserBrief | null {
  if (!u) return null
  return Array.isArray(u) ? (u[0] ?? null) : u
}

interface NghiPhepSelectRow {
  id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  so_ngay: number
  ly_do: string | null
  trang_thai: string
  ghi_chu_duyet: string | null
  created_at: string
  decided_at: string | null
  soct_users: UserBrief | UserBrief[] | null
  nguoi_duyet: UserBrief | UserBrief[] | null
}

const SEL =
  'id, loai, tu_ngay, den_ngay, buoi, so_ngay, ly_do, trang_thai, ghi_chu_duyet, created_at, decided_at, ' +
  'soct_users!user_id ( full_name ), nguoi_duyet:soct_users!nguoi_duyet_id ( full_name )'

function normalizeRow(r: NghiPhepSelectRow) {
  const user = oneUser(r.soct_users)
  const approver = oneUser(r.nguoi_duyet)
  return {
    id: r.id,
    loai: r.loai,
    tu_ngay: r.tu_ngay,
    den_ngay: r.den_ngay,
    buoi: r.buoi,
    so_ngay: Number(r.so_ngay) || 0,
    ly_do: r.ly_do,
    trang_thai: r.trang_thai,
    ghi_chu_duyet: r.ghi_chu_duyet,
    created_at: r.created_at,
    decided_at: r.decided_at,
    soct_users: user ? { full_name: user.full_name || '' } : null,
    nguoi_duyet: approver ? { full_name: approver.full_name || '' } : null,
  }
}

// GET: ?count=1 -> số đơn chờ duyệt (badge); ?today=1 -> người nghỉ hôm nay (giờ VN); mặc định -> { pending, all }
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

    // Gom dữ liệu chuông trong 1 request: người nghỉ HÔM NAY + toàn bộ đơn CHỜ DUYỆT (kể cả ngày tới).
    if (sp.get('bell')) {
      const today = todayIsoVN()
      const [todayRes, pendingRes] = await Promise.all([
        supabaseAdmin
          .from('soct_nghi_phep')
          .select(SEL)
          .lte('tu_ngay', today)
          .gte('den_ngay', today)
          .in('trang_thai', ['cho_duyet', 'da_duyet'])
          .order('trang_thai', { ascending: true }),
        supabaseAdmin
          .from('soct_nghi_phep')
          .select(SEL)
          .eq('trang_thai', 'cho_duyet')
          .order('tu_ngay', { ascending: true })
          .order('created_at', { ascending: true }),
      ])
      if (todayRes.error) throw todayRes.error
      if (pendingRes.error) throw pendingRes.error
      const vnHour = new Date(Date.now() + 7 * 3600 * 1000).getUTCHours()
      const isAfternoon = vnHour >= 12
      const todayRows = ((todayRes.data || []) as unknown as NghiPhepSelectRow[])
        .filter(d => {
          if (d.buoi === 'sang') return !isAfternoon
          if (d.buoi === 'chieu') return isAfternoon
          return true
        })
        .map(normalizeRow)
      const pendingRows = ((pendingRes.data || []) as unknown as NghiPhepSelectRow[]).map(normalizeRow)
      return NextResponse.json({ today: todayRows, pending: pendingRows })
    }

    // Người nghỉ HÔM NAY (đã duyệt + chờ duyệt) — theo giờ VN (UTC+7), tránh lệch ngày 00h-07h trên Vercel UTC.
    if (sp.get('today')) {
      const today = todayIsoVN()
      const { data, error } = await supabaseAdmin
        .from('soct_nghi_phep')
        .select(SEL)
        .lte('tu_ngay', today)
        .gte('den_ngay', today)
        .in('trang_thai', ['cho_duyet', 'da_duyet'])
        .order('trang_thai', { ascending: true })
      if (error) throw error
      // Lọc theo BUỔI + giờ VN (mốc 12:00): nghỉ sáng -> ẩn sau 12h; nghỉ chiều -> ẩn trước 12h.
      const vnHour = new Date(Date.now() + 7 * 3600 * 1000).getUTCHours()
      const isAfternoon = vnHour >= 12
      const rows = ((data || []) as unknown as NghiPhepSelectRow[])
        .filter(d => {
          if (d.buoi === 'sang') return !isAfternoon
          if (d.buoi === 'chieu') return isAfternoon
          return true
        })
        .map(normalizeRow)
      return NextResponse.json({ data: rows })
    }

    // 1 truy vấn duy nhất (selectAll) rồi tách pending từ all -> giảm nửa lượt đọc DB và không tải trùng đơn chờ duyệt.
    const rawAll = (await selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_nghi_phep')
        .select(SEL)
        .order('tu_ngay', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, to)
    )) as unknown as NghiPhepSelectRow[]

    const all = rawAll.map(normalizeRow)
    const pending = all
      .filter(d => d.trang_thai === 'cho_duyet')
      .sort((a, b) => a.tu_ngay.localeCompare(b.tu_ngay) || a.created_at.localeCompare(b.created_at))

    return NextResponse.json({ pending, all })
  } catch (error: unknown) {
    console.error('Error fetching nghi-phep (admin):', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

interface DecidedRow {
  id: string
  user_id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  so_ngay: number
  soct_users: UserBrief | UserBrief[] | null
}

// PUT: duyệt / từ chối. Body { id, action:'duyet'|'tu_choi', ghi_chu? }
export async function PUT(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.nghi_phep')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as { id?: unknown; action?: unknown; ghi_chu?: unknown }
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    const action = body.action
    const ghi_chu = typeof body.ghi_chu === 'string' ? body.ghi_chu.trim() || null : null
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    if (action !== 'duyet' && action !== 'tu_choi') {
      return NextResponse.json({ error: 'Hành động không hợp lệ' }, { status: 400 })
    }

    const trang_thai = action === 'duyet' ? 'da_duyet' : 'tu_choi'
    const { data, error } = await supabaseAdmin
      .from('soct_nghi_phep')
      .update({
        trang_thai,
        nguoi_duyet_id: session.id,
        ghi_chu_duyet: ghi_chu,
        decided_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('trang_thai', 'cho_duyet') // chỉ duyệt đơn đang chờ (tránh double)
      .select('id, user_id, loai, tu_ngay, den_ngay, buoi, so_ngay, soct_users!user_id ( full_name, telegram_id, ma_cham_cong )')
      .single()
    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: 'Đơn đã được xử lý hoặc không tồn tại' }, { status: 409 })
      }
      throw error
    }

    const row = data as unknown as DecidedRow
    const u = oneUser(row.soct_users)
    const khoang = moTaKhoang(row.tu_ngay, row.den_ngay, row.buoi)
    const loaiLabel = LOAI_LABEL[row.loai]

    // ĐẨY sang app Chấm công (best-effort — lỗi KHÔNG chặn việc duyệt). Chỉ khi DUYỆT + đã bật env.
    let sync_chamcong: { ok: boolean; n?: number; err?: string } | undefined
    if (action === 'duyet' && chamcongConfigured()) {
      sync_chamcong = await syncNghiPhepDuyet({
        id: row.id,
        loai: row.loai,
        tu_ngay: row.tu_ngay,
        den_ngay: row.den_ngay,
        buoi: row.buoi,
        full_name: u?.full_name || '',
        ma_cham_cong: u?.ma_cham_cong || null,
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
      await sendTelegramMessage(
        groupChatId,
        `✅ <b>${esc(u?.full_name)}</b> nghỉ <b>${esc(loaiLabel)}</b>: ${esc(khoang)} — đã duyệt bởi <b>${esc(session.full_name)}</b>.`
      )
    }

    await logAudit(
      session,
      action === 'duyet' ? 'Duyệt đơn nghỉ phép' : 'Từ chối đơn nghỉ phép',
      `${u?.full_name || row.user_id} — ${loaiLabel} ${khoang}${ghi_chu ? ` · ghi chú: ${ghi_chu}` : ''}${sync_chamcong ? (sync_chamcong.ok ? ' + đồng bộ chấm công' : ` + đồng bộ chấm công LỖI (${sync_chamcong.err || ''})`) : ''}`
    )
    await broadcastLeaveChanged()

    return NextResponse.json({ data: { id: row.id, trang_thai }, sync_chamcong })
  } catch (error: unknown) {
    console.error('Error deciding nghi-phep:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

interface DeleteRow {
  id: string
  user_id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  trang_thai: string
  soct_users: UserBrief | UserBrief[] | null
}

// DELETE ?id : ADMIN xóa đơn lỗi (mọi trạng thái) để dọn rác. Đơn ĐÃ DUYỆT -> gỡ luôn dòng P bên
// app Chấm công. CHỈ admin (tech_admin không xóa). Telegram báo người đăng ký + audit.
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được xóa đơn nghỉ' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')?.trim()
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data, error: gErr } = await supabaseAdmin
      .from('soct_nghi_phep')
      .select('id, user_id, loai, tu_ngay, den_ngay, buoi, trang_thai, soct_users!user_id ( full_name, telegram_id )')
      .eq('id', id)
      .single()
    if (gErr) {
      if (gErr.code === 'PGRST116') return NextResponse.json({ error: 'Đơn không tồn tại' }, { status: 404 })
      throw gErr
    }

    const don = data as unknown as DeleteRow

    // Đơn ĐÃ DUYỆT -> gỡ dòng P bên Chấm công (best-effort, KHÔNG chặn xóa).
    let unsync: { ok: boolean; err?: string } | undefined
    if (don.trang_thai === 'da_duyet' && chamcongConfigured()) {
      unsync = await unsyncNghiPhep(don.id)
      if (!unsync.ok) console.error('Gỡ chấm công khi xóa đơn nghỉ lỗi:', unsync.err)
    }

    const { error: dErr } = await supabaseAdmin.from('soct_nghi_phep').delete().eq('id', id)
    if (dErr) throw dErr

    const u = oneUser(don.soct_users)
    const khoang = moTaKhoang(don.tu_ngay, don.den_ngay, don.buoi)
    const loaiLabel = LOAI_LABEL[don.loai]
    // Telegram báo người đăng ký đơn đã bị xóa.
    if (u?.telegram_id) {
      await sendTelegramMessage(
        u.telegram_id,
        `🗑 <b>Đơn nghỉ đã bị XÓA</b>\n${esc(loaiLabel)}: ${esc(khoang)}\nNếu cần, vui lòng đăng ký lại cho đúng.`
      )
    }
    await logAudit(
      session,
      'Xóa đơn nghỉ phép',
      `${u?.full_name || don.user_id} — ${loaiLabel} ${khoang} (${don.trang_thai})${unsync ? (unsync.ok ? ' + gỡ chấm công' : ` + gỡ chấm công LỖI (${unsync.err || ''})`) : ''}`
    )
    await broadcastLeaveChanged()

    return NextResponse.json({ success: true, unsync })
  } catch (error: unknown) {
    console.error('Error deleting nghi-phep (admin):', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
