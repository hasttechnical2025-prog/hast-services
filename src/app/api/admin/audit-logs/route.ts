import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { errMsg } from '@/lib/err-msg'
import { isValidRole } from '@/lib/users-validate'
import {
  auditGroupOrFilter,
  isValidAuditGroup,
  sanitizePostgrestSearch,
  vnDateRangeToUtcIso,
} from '@/lib/audit-utils'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const AUDIT_COLS = 'id, user_name, user_role, action, detail, created_at'

// Danh sách audit log (chỉ admin), hỗ trợ lọc trực tiếp trên server để tiết kiệm egress:
// ?from=YYYY-MM-DD&to=YYYY-MM-DD&q=...&role=...&group=all|create|update|delete|auth&limit=200
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const rawLimit = parseInt(searchParams.get('limit') || '200', 10)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 2000) : 200

    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const { fromIso, toIso } = vnDateRangeToUtcIso(fromParam, toParam)

    const roleParam = (searchParams.get('role') || '').trim()
    const groupParam = (searchParams.get('group') || 'all').trim()
    const qClean = sanitizePostgrestSearch(searchParams.get('q') || '')

    let query = supabaseAdmin
      .from('soct_audit_log')
      .select(AUDIT_COLS)
      .order('created_at', { ascending: false })

    if (fromIso) query = query.gte('created_at', fromIso)
    if (toIso) query = query.lte('created_at', toIso)

    if (roleParam && roleParam !== 'all' && isValidRole(roleParam)) {
      query = query.eq('user_role', roleParam)
    }

    if (isValidAuditGroup(groupParam) && groupParam !== 'all') {
      const groupExpr = auditGroupOrFilter(groupParam)
      if (groupExpr) query = query.or(groupExpr)
    }

    if (qClean) {
      query = query.or(
        `action.ilike.%${qClean}%,detail.ilike.%${qClean}%,user_name.ilike.%${qClean}%`
      )
    }

    // Lấy dư 1 dòng để biết còn dữ liệu phía sau giới hạn hiện tại hay không
    const { data, error } = await query.limit(limit + 1)
    if (error) throw error

    const rows = data || []
    const hasMore = rows.length > limit
    const trimmed = hasMore ? rows.slice(0, limit) : rows

    return NextResponse.json({ data: trimmed, hasMore })
  } catch (error) {
    console.error('Error fetching audit logs:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
