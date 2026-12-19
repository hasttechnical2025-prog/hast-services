import { requireRole, type SessionUser } from '@/lib/session'
import { supabaseAdmin } from '@/lib/supabase-admin'

export type KtvTraKhoAuth =
  | { ok: true; session: SessionUser; telegram_id: string | null }
  | { ok: false; status: 401 | 403; error: string }

// Kiểm tra phiên KTV VÀ cờ `soct_users.can_tra_kho = true` phía server.
// Dùng chung cho /api/ktv/tra-cuu-hang, /api/ktv/giam-dinh-thue, /api/ktv/doc-tem.
export async function requireKtvTraKho(): Promise<KtvTraKhoAuth> {
  const session = await requireRole('ktv')
  if (!session) {
    return { ok: false, status: 401, error: 'Chưa đăng nhập' }
  }
  const { data, error } = await supabaseAdmin
    .from('soct_users')
    .select('can_tra_kho, telegram_id, is_active')
    .eq('id', session.id)
    .single()

  if (error || !data || data.is_active === false || data.can_tra_kho !== true) {
    return { ok: false, status: 403, error: 'Bạn chưa được cấp quyền sử dụng chức năng này.' }
  }
  return { ok: true, session, telegram_id: data.telegram_id || null }
}
