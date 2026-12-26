import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSession } from '@/lib/session'
import { createTelegramLinkToken } from '@/lib/telegram-link'

// Trả về thông tin user của phiên đăng nhập hiện tại (đọc từ cookie httpOnly).
// Đọc lại từ DB để user bị xóa/đổi quyền sẽ mất hiệu lực phiên ngay.
export async function GET() {
  try {
    const session = await getSession()

    if (!session) {
      return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, role, telegram_id, is_active, can_tra_kho, can_bbgd_thue, can_quet_bao_tri, can_counter_reader, can_print_deploy')
      .eq('id', session.id)
      .single()

    if (error || !data || data.role !== session.role || data.is_active === false) {
      return NextResponse.json({ error: 'Phiên đăng nhập không còn hợp lệ' }, { status: 401 })
    }

    const { is_active, ...user } = data
    void is_active
    let telegram_link_token: string | null = null
    if (!user.telegram_id) {
      try { telegram_link_token = createTelegramLinkToken(user.id) } catch { /* bỏ qua nếu thiếu env */ }
    }
    return NextResponse.json({
      data: {
        ...user,
        can_tra_kho: !!user.can_tra_kho,
        can_bbgd_thue: !!user.can_bbgd_thue,
        can_quet_bao_tri: user.can_quet_bao_tri !== false,
        can_counter_reader: !!user.can_counter_reader,
        can_print_deploy: !!user.can_print_deploy,
        telegram_link_token,
      },
    })
  } catch (error: any) {
    console.error('Error fetching session user:', error)
    return NextResponse.json({ error: 'Lỗi hệ thống' }, { status: 500 })
  }
}
