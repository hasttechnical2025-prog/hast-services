import { requireRole, type SessionUser } from '@/lib/session'
import { supabaseAdmin } from '@/lib/supabase-admin'

export type KtvPermKey = 'can_tra_kho' | 'can_bbgd_thue' | 'can_quet_bao_tri'

export type KtvPermAuth =
  | { ok: true; session: SessionUser; telegram_id: string | null }
  | { ok: false; status: 401 | 403; error: string }

function hasFlag(row: Record<string, unknown>, perm: KtvPermKey): boolean {
  if (perm === 'can_quet_bao_tri') return row.can_quet_bao_tri !== false
  return row[perm] === true
}

// Kiểm tra 1 KTV cụ thể có cờ quyền `perm` không (dùng cho route chia sẻ với admin/tech_admin).
export async function ktvHasPerm(userId: string, perm: KtvPermKey): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('soct_users')
    .select('can_tra_kho, can_bbgd_thue, can_quet_bao_tri, is_active')
    .eq('id', userId)
    .single()
  if (error || !data || data.is_active === false) return false
  return hasFlag(data as Record<string, unknown>, perm)
}

// Kiểm tra phiên KTV VÀ đúng cờ quyền tương ứng trên soct_users phía server:
// - 'can_tra_kho'      -> Tra cứu hàng hóa (+ chụp tem linh kiện)
// - 'can_bbgd_thue'    -> Lập BBGĐ máy thuê (+ chụp tem serial)
// - 'can_quet_bao_tri' -> Quét sổ bảo trì
export async function requireKtvPerm(perm: KtvPermKey): Promise<KtvPermAuth> {
  const session = await requireRole('ktv')
  if (!session) {
    return { ok: false, status: 401, error: 'Chưa đăng nhập' }
  }
  const { data, error } = await supabaseAdmin
    .from('soct_users')
    .select('can_tra_kho, can_bbgd_thue, can_quet_bao_tri, telegram_id, is_active')
    .eq('id', session.id)
    .single()

  if (error || !data || data.is_active === false || !hasFlag(data as Record<string, unknown>, perm)) {
    return { ok: false, status: 403, error: 'Bạn chưa được cấp quyền sử dụng chức năng này.' }
  }
  return { ok: true, session, telegram_id: data.telegram_id || null }
}
