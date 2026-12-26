import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { clearCauHinhCache } from '@/lib/config'
import { logAudit } from '@/lib/audit'
import { parsePdRolePermissions } from '@/lib/print-deploy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PUT /api/deploy/permissions
 * Admin-only endpoint saving soct_cau_hinh.pd_role_permissions (tech_admin & ktv).
 * Staff is permanently excluded; KTV viewAllSessions & managePermissions are always forced false.
 */
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ Admin được sửa phân quyền.' }, { status: 403 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      rolePermissions?: unknown
    }
    const next = parsePdRolePermissions(JSON.stringify(body.rolePermissions || {}))

    const { error } = await supabaseAdmin
      .from('soct_cau_hinh')
      .upsert(
        { khoa: 'pd_role_permissions', gia_tri: JSON.stringify(next) },
        { onConflict: 'khoa' }
      )
    if (error) throw error

    clearCauHinhCache()
    await logAudit(session, 'Phân quyền In & Scan', 'Cập nhật ma trận pd_role_permissions')
    return NextResponse.json({ data: { rolePermissions: next } })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi lưu phân quyền' },
      { status: 500 }
    )
  }
}
