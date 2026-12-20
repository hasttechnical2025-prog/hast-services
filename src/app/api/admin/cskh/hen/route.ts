import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { computeLogSummaryByMachine, type CskhLogSlim } from '@/lib/cskh-utils'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const gate = () => requireTab('cong_viec', 'cong_viec.cham_soc_kh')

// GET: MÁY có hẹn gọi lại ĐẾN HẠN / QUÁ HẠN (ngay_hen <= hôm nay) mà CHƯA xử lý và CHƯA chốt giai đoạn
// (khác Đã quay lại / Từ chối). Dùng chung công thức với GET /api/admin/cskh để Chuông và Bảng khớp 100%.
export async function GET() {
  try {
    const session = await gate()
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
    const [logs, mays] = await Promise.all([
      selectAll<CskhLogSlim>((f, t) => supabaseAdmin.from('soct_cskh_log').select('id, ma_may, ngay, ngay_hen, created_at').range(f, t)),
      selectAll<{ ma_may: string; ten_khach_hang?: string | null; giai_doan?: string | null }>((f, t) =>
        supabaseAdmin.from('soct_cskh_may').select('ma_may, ten_khach_hang, giai_doan').eq('an', false).range(f, t)
      ),
    ])

    const summary = computeLogSummaryByMachine(logs || [])
    const data: { ma_may: string; ten: string; ngay_hen: string; qua_han: boolean }[] = []

    for (const m of mays || []) {
      if (m.giai_doan === 'da_quay_lai' || m.giai_doan === 'tu_choi') continue
      const hen = summary.get(m.ma_may)?.hen
      if (!hen || hen > today) continue
      data.push({
        ma_may: m.ma_may,
        ten: m.ten_khach_hang || m.ma_may,
        ngay_hen: hen,
        qua_han: hen < today,
      })
    }

    data.sort((a, b) => a.ngay_hen.localeCompare(b.ngay_hen))
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error GET cskh/hen:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
