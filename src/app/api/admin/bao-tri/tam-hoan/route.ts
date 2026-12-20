import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastKhachChanged, broadcastBaoTriChanged } from '@/lib/realtime'

// Tạm hoãn / bỏ tạm hoãn bảo trì CỤM cho CẢ NHÓM máy (1 cụm hoặc 1 khách lẻ nhiều điểm máy).
// Lớp 2 trong mô hình 2 lớp OR: ghi cột tam_hoan_cum_* (KHÔNG đụng tam_dung_* = tạm hoãn lẻ của từng máy).
// Áp cho TOÀN BỘ máy trong nhóm (vô hại với máy không HĐBT — canBaoTriThang vẫn lọc theo HĐ trước).
// Body:
//   { ids: number[], tu: 'YYYY-MM', den?: 'YYYY-MM'|null }  -> đặt tạm hoãn cụm [tu, den] (den trống = vô hạn)
//   { ids: number[], clear: true }                           -> bỏ tạm hoãn CỤM (xoá 2 mốc cụm; giữ nguyên tạm hoãn lẻ)
const reThang = /^\d{4}-\d{2}$/

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ admin được đặt/bỏ tạm hoãn bảo trì' }, { status: 403 })
    }

    const body = await request.json()
    // id khách hàng là UUID (chuỗi) -> giữ nguyên dạng chuỗi, KHÔNG ép về số.
    const ids: string[] = Array.isArray(body.ids)
      ? (body.ids as unknown[]).filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim())
      : []
    if (ids.length === 0) {
      return NextResponse.json({ error: 'Không có máy nào trong nhóm để tạm hoãn' }, { status: 400 })
    }

    let updates: { tam_hoan_cum_tu_thang: string | null; tam_hoan_cum_den_thang: string | null }

    if (body.clear) {
      updates = { tam_hoan_cum_tu_thang: null, tam_hoan_cum_den_thang: null }
    } else {
      const tu = String(body.tu || '').trim()
      if (!reThang.test(tu)) {
        return NextResponse.json({ error: 'Thiếu/sai tháng bắt đầu tạm hoãn (YYYY-MM)' }, { status: 400 })
      }
      const den = String(body.den || '').trim()
      if (den && !reThang.test(den)) {
        return NextResponse.json({ error: 'Tháng kết thúc không hợp lệ (YYYY-MM)' }, { status: 400 })
      }
      if (den && den < tu) {
        return NextResponse.json({ error: 'Tháng kết thúc phải sau hoặc bằng tháng bắt đầu' }, { status: 400 })
      }
      updates = { tam_hoan_cum_tu_thang: tu, tam_hoan_cum_den_thang: den || null }
    }

    const { data, error } = await supabaseAdmin
      .from('soct_khach_hang')
      .update(updates)
      .in('id', ids)
      .select('id')

    if (error) throw error

    await logAudit(session, body.clear ? 'Bỏ tạm hoãn bảo trì cụm' : 'Tạm hoãn bảo trì cụm', `${data?.length || 0} máy${body.clear ? '' : ` (${updates.tam_hoan_cum_tu_thang}→${updates.tam_hoan_cum_den_thang || '∞'})`}`)
    await broadcastKhachChanged()
    await broadcastBaoTriChanged()
    return NextResponse.json({ success: true, count: data?.length || 0 })
  } catch (error: unknown) {
    console.error('Lỗi tạm hoãn bảo trì nhóm:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi không xác định' }, { status: 500 })
  }
}
