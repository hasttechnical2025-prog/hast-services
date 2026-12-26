import type { Role } from './session'

export const VALID_ROLES: readonly Role[] = [
  'admin',
  'tech_admin',
  'staff',
  'ktv',
  'kthc',
  'kinh_doanh',
] as const

export const ROLE_LABELS: Record<Role, string> = {
  ktv: 'Kỹ thuật viên (KTV)',
  kthc: 'Kế toán (KTHC)',
  kinh_doanh: 'Kinh doanh',
  staff: 'Nhân viên (Staff)',
  tech_admin: 'Tech Admin',
  admin: 'Admin',
}

export const ROLE_SHORT_LABELS: Record<Role, string> = {
  ktv: 'KTV',
  kthc: 'KTHC',
  kinh_doanh: 'Kinh doanh',
  staff: 'Staff',
  tech_admin: 'Tech Admin',
  admin: 'Admin',
}

export const TELEGRAM_CAPABLE_ROLES: readonly Role[] = ['ktv', 'admin', 'tech_admin'] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v.trim())
}

export function isValidRole(v: unknown): v is Role {
  return typeof v === 'string' && (VALID_ROLES as readonly string[]).includes(v)
}

export function roleLabel(role: string): string {
  return isValidRole(role) ? ROLE_SHORT_LABELS[role] : role
}

export function normalizeFullName(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

export function validateUsername(
  v: unknown
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string') return { ok: false, error: 'Tên đăng nhập không hợp lệ.' }
  const clean = v.trim()
  if (!clean) return { ok: false, error: 'Vui lòng nhập tên đăng nhập.' }
  if (clean.length < 2 || clean.length > 64) {
    return { ok: false, error: 'Tên đăng nhập phải từ 2 đến 64 ký tự.' }
  }
  if (/[\s\x00-\x1f\x7f]/.test(clean)) {
    return { ok: false, error: 'Tên đăng nhập không được chứa khoảng trắng.' }
  }
  return { ok: true, value: clean }
}

export function validatePassword(
  v: unknown,
  required: boolean
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') {
    if (required) return { ok: false, error: 'Mật khẩu phải từ 6 ký tự trở lên.' }
    return { ok: true, value: null }
  }
  if (typeof v !== 'string') {
    return { ok: false, error: 'Mật khẩu không hợp lệ.' }
  }
  const trimmed = v.trim()
  if (trimmed === '') {
    return {
      ok: false,
      error: required
        ? 'Mật khẩu phải từ 6 ký tự trở lên.'
        : 'Mật khẩu không được chỉ chứa khoảng trắng.',
    }
  }
  if (trimmed.length < 6) {
    return { ok: false, error: 'Mật khẩu phải từ 6 ký tự trở lên.' }
  }
  if (trimmed.length > 128) {
    return { ok: false, error: 'Mật khẩu tối đa 128 ký tự.' }
  }
  return { ok: true, value: trimmed }
}

export function normalizeMaChamCong(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const clean = v.trim().toUpperCase()
  return clean || null
}

/** Escape HTML cho cửa sổ in QR (tránh XSS khi họ tên chứa ký tự đặc biệt). */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type UserAuditSnapshot = {
  full_name: string
  username: string | null
  role: string
  is_active: boolean | null
  telegram_id: string | null
  kd_quan_ly?: boolean | null
  ma_cham_cong?: string | null
  can_tra_kho?: boolean | null
  can_bbgd_thue?: boolean | null
  can_quet_bao_tri?: boolean | null
  can_counter_reader?: boolean | null
  can_print_deploy?: boolean | null
}

/** Tóm tắt gọn các thay đổi tài khoản để ghi vào Audit Logs (không bao giờ ghi mật khẩu). */
export function formatUserAuditDiff(
  before: UserAuditSnapshot,
  after: UserAuditSnapshot,
  passwordChanged: boolean
): string {
  const parts: string[] = []
  if (before.full_name !== after.full_name) {
    parts.push(`tên: ${before.full_name} → ${after.full_name}`)
  }
  if ((before.username || '') !== (after.username || '')) {
    parts.push(`username: @${before.username || '—'} → @${after.username || '—'}`)
  }
  if (before.role !== after.role) {
    parts.push(`quyền: ${before.role} → ${after.role}`)
  }
  const wasActive = before.is_active !== false
  const isActive = after.is_active !== false
  if (wasActive !== isActive) {
    parts.push(isActive ? 'kích hoạt' : 'ngừng hoạt động')
  }
  if (passwordChanged) {
    parts.push('đổi mật khẩu')
  }
  if (before.telegram_id && !after.telegram_id) {
    parts.push('gỡ liên kết Telegram')
  } else if ((before.telegram_id || '') !== (after.telegram_id || '')) {
    parts.push('cập nhật Telegram')
  }
  if (Boolean(before.kd_quan_ly) !== Boolean(after.kd_quan_ly)) {
    parts.push(after.kd_quan_ly ? 'bật QL kinh doanh' : 'tắt QL kinh doanh')
  }
  if ((before.ma_cham_cong || '') !== (after.ma_cham_cong || '')) {
    parts.push(`mã CC: ${before.ma_cham_cong || '—'} → ${after.ma_cham_cong || '—'}`)
  }
  const permDiffs: string[] = []
  if (Boolean(before.can_quet_bao_tri !== false && before.role === 'ktv') !== Boolean(after.can_quet_bao_tri !== false && after.role === 'ktv')) {
    permDiffs.push(`Quét BT: ${after.can_quet_bao_tri !== false && after.role === 'ktv' ? 'bật' : 'tắt'}`)
  }
  if (Boolean(before.can_bbgd_thue) !== Boolean(after.can_bbgd_thue)) {
    permDiffs.push(`BBGĐ thuê: ${after.can_bbgd_thue ? 'bật' : 'tắt'}`)
  }
  if (Boolean(before.can_tra_kho) !== Boolean(after.can_tra_kho)) {
    permDiffs.push(`Tra kho: ${after.can_tra_kho ? 'bật' : 'tắt'}`)
  }
  if (Boolean(before.can_counter_reader) !== Boolean(after.can_counter_reader)) {
    permDiffs.push(`Counter: ${after.can_counter_reader ? 'bật' : 'tắt'}`)
  }
  if (Boolean(before.can_print_deploy) !== Boolean(after.can_print_deploy)) {
    permDiffs.push(`In & Scan: ${after.can_print_deploy ? 'bật' : 'tắt'}`)
  }
  if (permDiffs.length > 0) parts.push(permDiffs.join(', '))

  const header = `${after.full_name} (@${after.username || '—'})`
  return parts.length > 0 ? `${header} — ${parts.join('; ')}` : header
}
