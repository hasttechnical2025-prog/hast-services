import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { sendTelegramMessage } from '@/lib/telegram'
import { getCauHinh } from '@/lib/config'
import { broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

const todayVN = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
const daysAgoVN = (days: number) =>
  new Date(Date.now() + 7 * 3600 * 1000 - days * 86400 * 1000).toISOString().slice(0, 10)
const escHtml = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Danh sách phiếu cần kiểm soát: có số phiếu + đã Hoàn thành.
// - ?count=1       -> chỉ đếm phiếu CHƯA nộp (badge sidebar).
// - ?chua_nop=1    -> chỉ trả phiếu CHƯA nộp (giảm >99% egress so với kéo toàn bộ lịch sử đã nộp).
// - ?report=<num>  -> tìm TOÀN CỤC theo số phiếu (cả đã nộp lẫn chưa nộp).
// - Không truyền gì -> phiếu chưa nộp + phiếu đã nộp trong 60 ngày gần nhất.
export async function GET(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.hoan_phieu')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    if (searchParams.get('count') === '1') {
      const { count, error } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id', { count: 'exact', head: true })
        .not('report', 'is', null)
        .neq('report', '')
        .eq('ket_qua', 'Hoàn thành')
        .eq('da_nop_phieu', false)
        .is('nguon', null) // chỉ phiếu KTV thật (ẩn 'thue_cpc' + 'tach_hd')
      if (error) throw error
      return NextResponse.json({ count: count ?? 0 })
    }

    const report = (searchParams.get('report') || '').trim()
    const chuaNopOnly = searchParams.get('chua_nop') === '1'
    const cutoff60 = daysAgoVN(60)

    const data = await selectAll((from, to) => {
      let qy = supabaseAdmin
        .from('soct_cong_viec')
        .select(`id, ngay, report, loai_cong_viec, ket_qua, da_nop_phieu, ngay_nop_phieu, ktv_id,
          soct_khach_hang ( ten_khach_hang ),
          soct_users!ktv_id ( full_name )`)
        .not('report', 'is', null)
        .neq('report', '')
        .eq('ket_qua', 'Hoàn thành')
        .is('nguon', null) // chỉ phiếu KTV thật (ẩn 'thue_cpc' + 'tach_hd')
      if (report) {
        qy = qy.ilike('report', `%${report}%`)
      } else if (chuaNopOnly) {
        qy = qy.eq('da_nop_phieu', false)
      } else {
        // Khi bỏ tick "Chỉ chưa nộp": tải toàn bộ chưa nộp + đã nộp 60 ngày gần nhất (tránh kéo hàng nghìn dòng cũ).
        qy = qy.or(`da_nop_phieu.eq.false,ngay.gte.${cutoff60}`)
      }
      return qy.order('ngay', { ascending: true }).range(from, to)
    })

    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching phieu cung:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// Đánh dấu đã nộp / chưa nộp (chỉ người phụ trách: admin/tech_admin/staff)
export async function PUT(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.hoan_phieu')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { id, da_nop_phieu, all } = await request.json()
    const ngayNop = todayVN()

    // Nộp toàn bộ / bỏ nộp toàn bộ (chỉ admin): áp cho mọi phiếu Hoàn thành có số phiếu
    if (all) {
      if (session.role !== 'admin') {
        return NextResponse.json({ error: 'Chỉ admin được nộp toàn bộ' }, { status: 403 })
      }
      const nop = da_nop_phieu === false ? false : true
      const { data, error, count } = await supabaseAdmin
        .from('soct_cong_viec')
        .update({ da_nop_phieu: nop, ngay_nop_phieu: nop ? ngayNop : null }, { count: 'exact' })
        .not('report', 'is', null)
        .neq('report', '')
        .eq('ket_qua', 'Hoàn thành')
        .eq('da_nop_phieu', !nop)
        .is('nguon', null) // chỉ phiếu KTV thật (ẩn 'thue_cpc' + 'tach_hd')
        .select('id')
      if (error) throw error
      const total = count ?? (data?.length ?? 0)
      await logAudit(session, nop ? 'Nộp toàn bộ phiếu cứng' : 'Bỏ nộp toàn bộ phiếu cứng', `${total} phiếu`)
      await broadcastJobsChanged()
      return NextResponse.json({ success: true, count: total })
    }

    if (!id) return NextResponse.json({ error: 'Thiếu ID phiếu' }, { status: 400 })

    const nop = !!da_nop_phieu
    const { data, error } = await supabaseAdmin
      .from('soct_cong_viec')
      .update({ da_nop_phieu: nop, ngay_nop_phieu: nop ? ngayNop : null })
      .eq('id', id)
      .select('id, report, da_nop_phieu, ngay_nop_phieu')
      .single()

    if (error) throw error
    await logAudit(
      session,
      nop ? 'Đánh dấu nộp phiếu cứng' : 'Bỏ đánh dấu nộp phiếu cứng',
      `phiếu ${data?.report || id}`
    )
    await broadcastJobsChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating phieu cung:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// Nhắc KTV còn nợ phiếu qua Telegram (DM tới từng KTV đã liên kết; hỗ trợ lọc 1 KTV qua body.ktv_id)
export async function POST(request: Request) {
  try {
    const session = await requireTab('cong_viec', 'cong_viec.hoan_phieu')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const onlyKtvId: string | undefined = body.ktv_id ? String(body.ktv_id) : undefined

    const cfg = await getCauHinh()
    const nguong = parseInt(cfg.phieu_cung_canh_bao_ngay || '3', 10) || 3
    const todayMs = Date.parse(`${todayVN()}T00:00:00Z`)

    // Lấy các phiếu chưa nộp (có số phiếu + hoàn thành + đã gán KTV)
    let q = supabaseAdmin
      .from('soct_cong_viec')
      .select('report, ngay, ktv_id')
      .not('report', 'is', null)
      .neq('report', '')
      .eq('ket_qua', 'Hoàn thành')
      .eq('da_nop_phieu', false)
      .not('ktv_id', 'is', null)
      .is('nguon', null) // chỉ phiếu KTV thật (ẩn 'thue_cpc' + 'tach_hd')
    if (onlyKtvId) q = q.eq('ktv_id', onlyKtvId)

    const { data: rows, error } = await q
    if (error) throw error

    // Gom theo KTV
    const byKtv = new Map<string, { report: string; ngay: string; tre: boolean }[]>()
    for (const r of (rows || []) as { report: string; ngay: string; ktv_id: string }[]) {
      const rowMs = Date.parse(`${String(r.ngay || '').slice(0, 10)}T00:00:00Z`)
      const days = Number.isFinite(rowMs) ? Math.max(0, Math.floor((todayMs - rowMs) / 86400000)) : 0
      const arr = byKtv.get(r.ktv_id) || []
      arr.push({ report: r.report, ngay: r.ngay, tre: days >= nguong })
      byKtv.set(r.ktv_id, arr)
    }

    if (byKtv.size === 0) return NextResponse.json({ sent: 0, skipped: 0, message: 'Không có phiếu nào cần nhắc.' })

    // Lấy telegram_id + tên KTV
    const { data: users } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, telegram_id')
      .in('id', [...byKtv.keys()])

    const fmtD = (s: string) => {
      const p = String(s || '').slice(0, 10).split('-')
      return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s
    }

    let sent = 0
    let skipped = 0
    for (const u of (users || []) as { id: string; full_name: string; telegram_id: string | null }[]) {
      const list = byKtv.get(u.id) || []
      if (!u.telegram_id) {
        skipped++
        continue
      }
      const dsp = list
        .map(x => `• Phiếu <b>${escHtml(x.report)}</b> (${fmtD(x.ngay)})${x.tre ? ' ⚠️ trễ' : ''}`)
        .join('\n')
      const msg = `📄 <b>Nhắc hoàn trả phiếu cứng</b>\nXin chào ${escHtml(u.full_name)}, bạn còn <b>${list.length}</b> phiếu chưa nộp bản cứng về văn phòng:\n${dsp}\n\nVui lòng hoàn trả sớm. Cảm ơn!`
      const res = await sendTelegramMessage(u.telegram_id, msg)
      if (res.success) sent++
      else skipped++
    }

    await logAudit(session, 'Nhắc KTV nộp phiếu cứng', `đã gửi ${sent} KTV${skipped ? `, bỏ qua/lỗi ${skipped}` : ''}${onlyKtvId ? ' (lọc 1 KTV)' : ''}`)
    return NextResponse.json({ sent, skipped, ktv: byKtv.size })
  } catch (error: unknown) {
    console.error('Error reminding phieu cung:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
