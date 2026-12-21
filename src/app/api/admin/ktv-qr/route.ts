import { NextResponse } from 'next/server'
import crypto from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { isValidUuid } from '@/lib/users-validate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// Sinh / lấy / tạo lại token đăng nhập QR cho một KTV (chỉ admin).
// - Chưa có token và regenerate không đặt -> sinh token mới.
// - regenerate = true -> luôn sinh token mới (thu hồi QR cũ).
// - Đã có token và không regenerate -> trả token hiện tại.
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as { id?: unknown; regenerate?: unknown }
    if (!isValidUuid(body.id)) {
      return NextResponse.json({ error: 'ID nhân viên không hợp lệ.' }, { status: 400 })
    }
    const id = body.id.trim()
    const regenerate = Boolean(body.regenerate)

    const { data: user, error: findErr } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, username, role, is_active, login_token')
      .eq('id', id)
      .single()

    if (findErr || !user) {
      return NextResponse.json({ error: 'Không tìm thấy nhân viên.' }, { status: 404 })
    }
    if (user.role !== 'ktv') {
      return NextResponse.json({ error: 'Chỉ tạo QR đăng nhập cho tài khoản KTV.' }, { status: 400 })
    }
    if (user.is_active === false) {
      return NextResponse.json(
        { error: 'Tài khoản KTV đã ngừng hoạt động — kích hoạt lại trước khi tạo QR.' },
        { status: 400 }
      )
    }

    let token = user.login_token
    const hadToken = Boolean(token)
    if (!token || regenerate) {
      token = crypto.randomBytes(24).toString('hex')
      const { error: updErr } = await supabaseAdmin
        .from('soct_users')
        .update({ login_token: token })
        .eq('id', id)
      if (updErr) throw updErr

      await logAudit(
        session,
        hadToken && regenerate ? 'Tạo lại QR KTV' : 'Tạo QR KTV',
        `${user.full_name} (@${user.username || '—'})`
      )
    }

    // Dùng đúng origin mà admin đang truy cập (localhost / IP LAN / domain prod)
    // để QR trỏ về đúng nơi -> test được ở local mà không cần đổi env.
    const appUrl = new URL(request.url).origin
    const enrollUrl = `${appUrl}/api/ktv/enroll?token=${token}`

    return NextResponse.json({ data: { token, enrollUrl } })
  } catch (error) {
    console.error('Error generating KTV QR token:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE: Thu hồi QR đăng nhập KTV (xóa login_token mà không cấp mã mới — chỉ admin).
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const rawId = searchParams.get('id')
    if (!isValidUuid(rawId)) {
      return NextResponse.json({ error: 'ID nhân viên không hợp lệ.' }, { status: 400 })
    }
    const id = rawId.trim()

    const { data: user, error: findErr } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, username, role, login_token')
      .eq('id', id)
      .single()

    if (findErr || !user) {
      return NextResponse.json({ error: 'Không tìm thấy nhân viên.' }, { status: 404 })
    }

    if (user.login_token) {
      const { error: updErr } = await supabaseAdmin
        .from('soct_users')
        .update({ login_token: null })
        .eq('id', id)
      if (updErr) throw updErr

      await logAudit(session, 'Thu hồi QR KTV', `${user.full_name} (@${user.username || '—'})`)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error revoking KTV QR token:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
