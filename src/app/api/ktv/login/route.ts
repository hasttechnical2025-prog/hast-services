import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { verifyPassword, hashPassword } from '@/lib/password'
import { setSessionCookie } from '@/lib/session'
import { getSessionMaxAge, isBaoTri, BAO_TRI_MSG } from '@/lib/config'
import { clientIp, isLoginBlocked, recordLoginAttempt, RATE_LIMIT_MSG } from '@/lib/rate-limit'
import { createTelegramLinkToken } from '@/lib/telegram-link'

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

    // Tìm KTV theo username
    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, role, telegram_id, password, is_active, can_tra_kho, can_bbgd_thue, can_quet_bao_tri, can_counter_reader, can_print_deploy')
      .eq('username', username)
      .eq('role', 'ktv')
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

    // Chế độ bảo trì: KTV luôn bị chặn (chỉ admin được vào)
    if (await isBaoTri()) {
      return NextResponse.json({ error: BAO_TRI_MSG }, { status: 503 })
    }

    // Nâng cấp hash SHA-256 cũ lên scrypt có salt
    if (needsUpgrade) {
      await supabaseAdmin
        .from('soct_users')
        .update({ password: hashPassword(password) })
        .eq('id', data.id)
    }

    await setSessionCookie({ id: data.id, full_name: data.full_name, role: 'ktv' }, await getSessionMaxAge('ktv'))

    let telegram_link_token: string | null = null
    if (!data.telegram_id) {
      try { telegram_link_token = createTelegramLinkToken(data.id) } catch { /* bỏ qua nếu thiếu env */ }
    }

    return NextResponse.json({
      data: {
        id: data.id,
        full_name: data.full_name,
        role: data.role,
        telegram_id: data.telegram_id,
        can_tra_kho: !!data.can_tra_kho,
        can_bbgd_thue: !!data.can_bbgd_thue,
        can_quet_bao_tri: data.can_quet_bao_tri !== false,
        can_counter_reader: !!data.can_counter_reader,
        can_print_deploy: !!data.can_print_deploy,
        telegram_link_token,
      },
    })
  } catch (error: any) {
    console.error('Error logging in KTV:', error)
    return NextResponse.json({ error: 'Lỗi hệ thống khi đăng nhập' }, { status: 500 })
  }
}
