import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hasAnyPdAccess } from '@/lib/print-deploy'
import { cleanupExpiredPdSessions, getDeployInstallHost, requirePdAuth } from '@/lib/print-deploy-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/deploy/me
 * Returns resolved Print & Scan SMB permissions + lightweight active session count for badges.
 * - staff / kthc / kinh_doanh receive 403 (excluded per Chốt #2).
 * - ktv without can_print_deploy receives 200 with all-false permissions so clients can hide buttons cleanly.
 */
export async function GET() {
  const ctx = await requirePdAuth(undefined, { allowNoAccess: true })
  if (!ctx) {
    return NextResponse.json({ error: 'Không có quyền truy cập.' }, { status: 403 })
  }

  let activeSessionCount = 0
  if (hasAnyPdAccess(ctx.permissions)) {
    await cleanupExpiredPdSessions()
    const nowIso = new Date().toISOString()
    const seeAll =
      ctx.session.role === 'admin' ||
      (ctx.session.role === 'tech_admin' && ctx.permissions.viewAllSessions)
    let q = supabaseAdmin
      .from('soct_pd_sessions')
      .select('id', { count: 'exact', head: true })
      .gt('expires_at', nowIso)
    if (!seeAll) {
      q = q.eq('created_by', ctx.session.id)
    }
    const { count } = await q
    activeSessionCount = count ?? 0
  }

  return NextResponse.json({
    data: {
      user: {
        id: ctx.session.id,
        full_name: ctx.session.full_name,
        role: ctx.session.role,
      },
      permissions: ctx.permissions,
      ...(ctx.session.role === 'admin' ? { rolePermissions: ctx.rolePermissions } : {}),
      installHost: getDeployInstallHost(),
      activeSessionCount,
    },
  })
}
