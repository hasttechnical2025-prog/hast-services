import { NextResponse } from 'next/server'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireCrAuth()
    if (!auth) return NextResponse.json({ error: 'Chưa đăng nhập hoặc không có quyền' }, { status: 401 })

    if (!auth.permissions.viewCounters) {
      return NextResponse.json({
        data: {
          user: auth.session,
          permissions: auth.permissions,
          unresolvedAlerts: 0,
          pendingSites: 0,
        },
      })
    }

    const [alertsRes, pendingRes] = await Promise.all([
      supabaseAdmin.from('soct_cr_alerts').select('id', { count: 'exact', head: true }).eq('resolved', false),
      supabaseAdmin.from('soct_cr_agents').select('id', { count: 'exact', head: true }).eq('status', 'pending_approval'),
    ])

    return NextResponse.json({
      data: {
        user: auth.session,
        permissions: auth.permissions,
        unresolvedAlerts: alertsRes.count || 0,
        pendingSites: pendingRes.count || 0,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải phiên Counter Reader' },
      { status: 500 }
    )
  }
}
