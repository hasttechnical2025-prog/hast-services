import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { pingChamcong, chamcongTarget } from '@/lib/chamcong'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface KtvUserRow {
  full_name: string
  ma_cham_cong: string | null
  is_active: boolean | null
}

// GET: PREFLIGHT trước khi bấm "Đồng bộ". Trả: đích hiện tại + webhook/đích có phản hồi không +
// danh sách KTV đang hoạt động CHƯA gắn mã chấm công (để không sót khi đồng bộ).
export async function GET() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const [ping, ktvRes] = await Promise.all([
      pingChamcong(),
      supabaseAdmin
        .from('soct_users')
        .select('full_name, ma_cham_cong, is_active')
        .eq('role', 'ktv'),
    ])
    if (ktvRes.error) throw ktvRes.error

    const ktvs = (ktvRes.data || []) as KtvUserRow[]
    const active = ktvs.filter(u => u.is_active !== false)
    const thieuMa = active.filter(u => !(u.ma_cham_cong || '').trim()).map(u => u.full_name)

    return NextResponse.json({
      target: chamcongTarget(),      // 'webhook' | 'legacy' | 'none'
      reachable: ping.ok,
      ping_err: ping.err || null,
      ktv_total: active.length,
      ktv_thieu_ma: thieuMa,         // tên các KTV chưa gắn mã
    })
  } catch (e: unknown) {
    console.error('Kiểm tra kết nối chấm công lỗi:', e)
    return NextResponse.json({ error: errMsg(e) }, { status: 500 })
  }
}
