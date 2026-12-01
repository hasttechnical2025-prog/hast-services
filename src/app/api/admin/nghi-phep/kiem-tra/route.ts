import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { pingChamcong, chamcongTarget } from '@/lib/chamcong'

export const runtime = 'nodejs'

// GET: PREFLIGHT trước khi bấm "Đồng bộ". Trả: đích hiện tại + webhook/đích có phản hồi không +
// danh sách KTV đang hoạt động CHƯA gắn mã chấm công (để không sót khi đồng bộ).
export async function GET() {
  try {
    const session = await requireRole('admin', 'tech_admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const ping = await pingChamcong()

    // KTV đang hoạt động thiếu mã.
    const { data: ktvs, error } = await supabaseAdmin
      .from('soct_users')
      .select('full_name, ma_cham_cong, is_active')
      .eq('role', 'ktv')
    if (error) throw error
    const active = (ktvs || []).filter((u: any) => u.is_active !== false)
    const thieuMa = active.filter((u: any) => !(u.ma_cham_cong || '').trim()).map((u: any) => u.full_name)

    return NextResponse.json({
      target: chamcongTarget(),      // 'webhook' | 'legacy' | 'none'
      reachable: ping.ok,
      ping_err: ping.err || null,
      ktv_total: active.length,
      ktv_thieu_ma: thieuMa,         // tên các KTV chưa gắn mã
    })
  } catch (e: any) {
    console.error('Kiểm tra kết nối chấm công lỗi:', e)
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
