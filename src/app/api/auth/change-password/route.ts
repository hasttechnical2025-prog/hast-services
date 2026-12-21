import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole, clearSessionCookie } from '@/lib/session'
import { verifyPassword, hashPassword } from '@/lib/password'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { clientIp, isLoginBlocked, recordLoginAttempt } from '@/lib/rate-limit'
import { validatePassword } from '@/lib/users-validate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// Người dùng tự đổi mật khẩu: nhập mật khẩu cũ -> mật khẩu mới -> xác nhận
export async function POST(request: Request) {
  try {
    const session = await requireRole() // bất kỳ ai đã đăng nhập
    if (!session) return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as {
      old_password?: unknown
      new_password?: unknown
    }
    const oldPw = typeof body.old_password === 'string' ? body.old_password : ''
    if (!oldPw) {
      return NextResponse.json({ error: 'Vui lòng nhập mật khẩu cũ.' }, { status: 400 })
    }

    const newPwCheck = validatePassword(body.new_password, true)
    if (!newPwCheck.ok || !newPwCheck.value) {
      return NextResponse.json(
        { error: newPwCheck.ok ? 'Vui lòng nhập mật khẩu mới.' : newPwCheck.error },
        { status: 400 }
      )
    }
    const newPw = newPwCheck.value

    if (newPw === oldPw || newPw === oldPw.trim()) {
      return NextResponse.json(
        { error: 'Mật khẩu mới phải khác mật khẩu hiện tại.' },
        { status: 400 }
      )
    }

    // Rate-limit: chống dò mật khẩu cũ (tách key riêng `pwchg:<userId>`, fail-open).
    const ip = clientIp(request)
    const rateKey = `pwchg:${session.id}`
    if (await isLoginBlocked(ip, rateKey)) {
      return NextResponse.json(
        { error: 'Nhập sai mật khẩu cũ quá nhiều lần. Vui lòng thử lại sau ít phút.' },
        { status: 429 }
      )
    }

    const { data: user } = await supabaseAdmin
      .from('soct_users')
      .select('password')
      .eq('id', session.id)
      .single()

    const { valid } = verifyPassword(oldPw, user?.password)
    if (!valid) {
      await recordLoginAttempt(ip, rateKey, false)
      return NextResponse.json({ error: 'Mật khẩu cũ không đúng.' }, { status: 400 })
    }
    await recordLoginAttempt(ip, rateKey, true)

    const { error } = await supabaseAdmin
      .from('soct_users')
      .update({ password: hashPassword(newPw) })
      .eq('id', session.id)

    if (error) throw error
    await logAudit(session, 'Đổi mật khẩu')
    // Xóa phiên trình duyệt hiện tại để buộc đăng nhập lại bằng mật khẩu mới
    await clearSessionCookie()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error changing password:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
