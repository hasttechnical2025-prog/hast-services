import { NextResponse } from 'next/server'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getCauHinh } from '@/lib/config'
import { parseCrOnDemandLimits } from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireCrAuth()
    if (!auth) return NextResponse.json({ error: 'Chưa đăng nhập hoặc không có quyền' }, { status: 401 })

    const cfg = await getCauHinh()
    const onDemandLimits = parseCrOnDemandLimits(cfg.cr_on_demand_limits)

    if (!auth.permissions.viewCounters) {
      return NextResponse.json({
        data: {
          user: auth.session,
          permissions: auth.permissions,
          unresolvedAlerts: 0,
          onDemandLimits,
        },
      })
    }

    const alertsRes = await supabaseAdmin
      .from('soct_cr_alerts')
      .select('id', { count: 'exact', head: true })
      .eq('resolved', false)

    return NextResponse.json({
      data: {
        user: auth.session,
        permissions: auth.permissions,
        unresolvedAlerts: alertsRes.count || 0,
        onDemandLimits,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải phiên Counter Reader' },
      { status: 500 }
    )
  }
}
