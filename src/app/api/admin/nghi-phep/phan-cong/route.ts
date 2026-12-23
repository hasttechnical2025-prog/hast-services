import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastLeaveChanged } from '@/lib/realtime'
import { isValidUuid } from '@/lib/users-validate'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface UserLite {
  id: string
  full_name: string
  username: string | null
  role: string
  is_active: boolean | null
  nguoi_duyet_phep_id: string | null
}

// GET: Lấy danh sách người duyệt (admin + tech_admin đang hoạt động) và danh sách nhân sự xin nghỉ (ktv đang hoạt động)
export async function GET() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ Admin được cấu hình phân công duyệt nghỉ phép.' }, { status: 401 })

    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, username, role, is_active, nguoi_duyet_phep_id')
      .in('role', ['admin', 'tech_admin', 'ktv'])
      .order('full_name')
    if (error) throw error

    const active = ((data || []) as UserLite[]).filter(u => u.is_active !== false)

    const approvers = active
      .filter(u => u.role === 'admin' || u.role === 'tech_admin')
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'admin' ? -1 : 1
        return a.full_name.localeCompare(b.full_name, 'vi', { sensitivity: 'base' })
      })
      .map(u => ({
        id: u.id,
        full_name: u.full_name,
        username: u.username,
        role: u.role,
      }))

    const validApproverIds = new Set(approvers.map(a => a.id))

    const staff = active
      .filter(u => u.role === 'ktv')
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi', { sensitivity: 'base' }))
      .map(u => ({
        id: u.id,
        full_name: u.full_name,
        username: u.username,
        role: u.role,
        // Nếu người duyệt cũ đã bị ngừng hoạt động -> hiển thị như chưa phân công để Admin gán lại.
        nguoi_duyet_phep_id: u.nguoi_duyet_phep_id && validApproverIds.has(u.nguoi_duyet_phep_id)
          ? u.nguoi_duyet_phep_id
          : null,
      }))

    return NextResponse.json({ approvers, staff })
  } catch (error: unknown) {
    console.error('Error fetching nghi-phep phan-cong:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

interface AssignmentInput {
  user_id?: unknown
  nguoi_duyet_phep_id?: unknown
}

// PUT: Lưu phân công duyệt nghỉ phép hàng loạt. Body: { assignments: [{ user_id, nguoi_duyet_phep_id: uuid | null }] }
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ Admin được cấu hình phân công duyệt nghỉ phép.' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as { assignments?: unknown }
    if (!Array.isArray(body.assignments) || body.assignments.length === 0) {
      return NextResponse.json({ error: 'Thiếu danh sách phân công.' }, { status: 400 })
    }

    // Dedup & validate định dạng UUID
    const wanted = new Map<string, string | null>()
    for (const raw of body.assignments as AssignmentInput[]) {
      if (!raw || typeof raw !== 'object') {
        return NextResponse.json({ error: 'Dữ liệu phân công không hợp lệ.' }, { status: 400 })
      }
      if (!isValidUuid(raw.user_id)) {
        return NextResponse.json({ error: 'ID nhân sự không hợp lệ.' }, { status: 400 })
      }
      const uid = raw.user_id.trim()
      if (raw.nguoi_duyet_phep_id === null || raw.nguoi_duyet_phep_id === '' || raw.nguoi_duyet_phep_id === undefined) {
        wanted.set(uid, null)
      } else if (isValidUuid(raw.nguoi_duyet_phep_id)) {
        wanted.set(uid, raw.nguoi_duyet_phep_id.trim())
      } else {
        return NextResponse.json({ error: 'ID người duyệt không hợp lệ.' }, { status: 400 })
      }
    }

    const userIds = Array.from(wanted.keys())
    const approverIds = Array.from(new Set(Array.from(wanted.values()).filter((x): x is string => Boolean(x))))

    // Kiểm tra toàn bộ người duyệt đều là admin / tech_admin đang hoạt động
    const approverNameById = new Map<string, string>()
    if (approverIds.length > 0) {
      const { data: appRows, error: appErr } = await supabaseAdmin
        .from('soct_users')
        .select('id, full_name, role, is_active')
        .in('id', approverIds)
      if (appErr) throw appErr

      const validMap = new Map(
        ((appRows || []) as Array<{ id: string; full_name: string; role: string; is_active: boolean | null }>)
          .filter(u => u.is_active !== false && (u.role === 'admin' || u.role === 'tech_admin'))
          .map(u => [u.id, u.full_name])
      )
      for (const aid of approverIds) {
        if (!validMap.has(aid)) {
          return NextResponse.json(
            { error: 'Có người duyệt không tồn tại, đã ngừng hoạt động hoặc không có quyền duyệt.' },
            { status: 400 }
          )
        }
        approverNameById.set(aid, validMap.get(aid)!)
      }
    }

    // Đọc trạng thái hiện tại để chỉ UPDATE các dòng thực sự thay đổi
    const { data: curRows, error: curErr } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, nguoi_duyet_phep_id')
      .in('id', userIds)
    if (curErr) throw curErr

    const byTarget = new Map<string, string[]>() // key = approverId hoặc '__NULL__'
    const diffLabels: string[] = []
    for (const row of (curRows || []) as Array<{ id: string; full_name: string; nguoi_duyet_phep_id: string | null }>) {
      const nextVal = wanted.get(row.id) ?? null
      const curVal = row.nguoi_duyet_phep_id ?? null
      if (nextVal === curVal) continue
      const key = nextVal ?? '__NULL__'
      const bucket = byTarget.get(key)
      if (bucket) bucket.push(row.id)
      else byTarget.set(key, [row.id])
      diffLabels.push(`${row.full_name} → ${nextVal ? (approverNameById.get(nextVal) || nextVal) : 'Chưa gán (Chỉ Admin)'}`)
    }

    if (diffLabels.length === 0) {
      return NextResponse.json({ updated: 0 })
    }

    for (const [key, ids] of byTarget.entries()) {
      const val = key === '__NULL__' ? null : key
      const { error: updErr } = await supabaseAdmin
        .from('soct_users')
        .update({ nguoi_duyet_phep_id: val })
        .in('id', ids)
      if (updErr) throw updErr
    }

    const preview = diffLabels.slice(0, 8).join('; ') + (diffLabels.length > 8 ? ` …(+${diffLabels.length - 8})` : '')
    await logAudit(session, 'Phân công duyệt nghỉ phép', `${diffLabels.length} thay đổi: ${preview}`)
    await broadcastLeaveChanged()

    return NextResponse.json({ updated: diffLabels.length })
  } catch (error: unknown) {
    console.error('Error updating nghi-phep phan-cong:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
