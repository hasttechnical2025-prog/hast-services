import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { verifyPassword, hashPassword } from '@/lib/password'
import { setSessionCookie, type Role } from '@/lib/session'
import { getSessionMaxAge, isBaoTri, BAO_TRI_MSG } from '@/lib/config'
import { logAudit } from '@/lib/audit'
import { clientIp, isLoginBlocked, recordLoginAttempt, RATE_LIMIT_MSG } from '@/lib/rate-limit'

export async function POST(request: Request) {
  try {
    const { username, password } = await request.json()

    if (!username || !password) {
      return NextResponse.json({ error: 'Thiếu tên đăng nhập hoặc mật khẩu' }, { status: 400 })
    }

    // Rate-limit: chặn brute-force (đếm lần SAI theo username/IP trong 15 phút). Fail-open.
    const ip = clientIp(request)
    if (await isLoginBlocked(ip, username)) {
      return NextResponse.json({ error: RATE_LIMIT_MSG }, { status: 429 })
    }

    // Tìm user theo username với quyền admin/tech_admin/staff
    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, role, password, is_active')
      .eq('username', username)
      .in('role', ['admin', 'tech_admin', 'staff', 'kthc', 'kinh_doanh'])
      .single()

    if (error || !data) {
      await recordLoginAttempt(ip, username, false)
      return NextResponse.json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác' }, { status: 401 })
    }

    const { valid, needsUpgrade } = verifyPassword(password, data.password)
    if (!valid) {
      await recordLoginAttempt(ip, username, false)
      return NextResponse.json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác' }, { status: 401 })
    }
    await recordLoginAttempt(ip, username, true) // mật khẩu đúng -> reset đếm của username

    if (data.is_active === false) {
      return NextResponse.json({ error: 'Tài khoản đã ngừng hoạt động.' }, { status: 403 })
    }

    // Chế độ bảo trì: chặn ngay tại cửa đăng nhập (route này KHÔNG qua requireRole),
    // nếu không user vẫn đăng nhập được rồi mới lỗi tứ tung ở từng API.
    if (data.role !== 'admin' && await isBaoTri()) {
      return NextResponse.json({ error: BAO_TRI_MSG }, { status: 503 })
    }

    // Nâng cấp hash SHA-256 cũ lên scrypt có salt
    if (needsUpgrade) {
      await supabaseAdmin
        .from('soct_users')
        .update({ password: hashPassword(password) })
        .eq('id', data.id)
    }

    const user = { id: data.id, full_name: data.full_name, role: data.role as Role }
    await setSessionCookie(user, await getSessionMaxAge('van_phong'))
    await logAudit(user, 'Đăng nhập', `@${username}`)

    return NextResponse.json({ data: user })
  } catch (error: any) {
    console.error('Error logging in admin:', error)
    return NextResponse.json({ error: 'Lỗi hệ thống khi đăng nhập' }, { status: 500 })
  }
}
