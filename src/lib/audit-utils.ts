import { isValidIsoDate } from './cau-hinh-validate'
import { roleLabel } from './users-validate'

export type AuditActionGroup = 'all' | 'create' | 'update' | 'delete' | 'auth'

export type AuditLogRow = {
  id: string
  user_name: string | null
  user_role: string | null
  action: string
  detail: string | null
  created_at: string
}

const VALID_GROUPS = new Set<string>(['all', 'create', 'update', 'delete', 'auth'])

export function isValidAuditGroup(v: unknown): v is AuditActionGroup {
  return typeof v === 'string' && VALID_GROUPS.has(v)
}

/** Phân loại hành động để tô màu badge và đối khớp với bộ lọc nhóm. */
export function classifyAuditAction(action: string): Exclude<AuditActionGroup, 'all'> | 'other' {
  const a = (action || '').trim().toLowerCase()
  if (!a) return 'other'
  if (/^(đăng nhập|đăng xuất|đổi mật khẩu)/.test(a) || /qr ktv/.test(a)) {
    return 'auth'
  }
  if (/^(xóa|hủy|thu hồi|chặn|dọn|gỡ)/.test(a) || /\b(xóa|thu hồi|chặn)\b/.test(a)) {
    return 'delete'
  }
  if (/^(tạo|thêm|nhập|import|giao việc|xuất )/.test(a)) {
    return 'create'
  }
  if (
    /^(sửa|cập nhật|chuyển|đưa|duyệt|từ chối|đổi|bật|tắt|lưu|tạm hoãn|bỏ tạm hoãn|sắp xếp|làm tiếp|tách|nhắc|trả vật tư|bỏ nhắc)/.test(
      a
    )
  ) {
    return 'update'
  }
  return 'other'
}

/** Biểu thức PostgREST `.or(...)` lọc nhóm hành động ngay trong Postgres (trước LIMIT). */
export function auditGroupOrFilter(group: AuditActionGroup): string | null {
  switch (group) {
    case 'delete':
      return [
        'action.ilike.xóa%',
        'action.ilike.%xóa%',
        'action.ilike.hủy%',
        'action.ilike.thu hồi%',
        'action.ilike.%thu hồi%',
        'action.ilike.chặn%',
        'action.ilike.dọn%',
        'action.ilike.gỡ%',
      ].join(',')
    case 'auth':
      return [
        'action.ilike.đăng nhập%',
        'action.ilike.đăng xuất%',
        'action.ilike.đổi mật khẩu%',
        'action.ilike.%qr ktv%',
      ].join(',')
    case 'create':
      return [
        'action.ilike.tạo%',
        'action.ilike.thêm%',
        'action.ilike.nhập%',
        'action.ilike.import%',
        'action.ilike.giao việc%',
        'action.ilike.xuất %',
      ].join(',')
    case 'update':
      return [
        'action.ilike.sửa%',
        'action.ilike.cập nhật%',
        'action.ilike.chuyển%',
        'action.ilike.đưa%',
        'action.ilike.duyệt%',
        'action.ilike.từ chối%',
        'action.ilike.đổi%',
        'action.ilike.lưu%',
        'action.ilike.tạm hoãn%',
        'action.ilike.bỏ tạm hoãn%',
        'action.ilike.sắp xếp%',
        'action.ilike.làm tiếp%',
        'action.ilike.tách%',
        'action.ilike.nhắc%',
        'action.ilike.trả vật tư%',
        'action.ilike.bỏ nhắc%',
      ].join(',')
    default:
      return null
  }
}

/** Làm sạch từ khóa tìm kiếm trước khi nhúng vào biểu thức PostgREST `.or(...)`. */
export function sanitizePostgrestSearch(q: string): string {
  return q
    .trim()
    .replace(/[%_*,()\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
}

/** Chuyển khoảng ngày VN (YYYY-MM-DD) sang mốc UTC ISO để truy vấn index `created_at`. */
export function vnDateRangeToUtcIso(
  fromDate?: string | null,
  toDate?: string | null
): { fromIso: string | null; toIso: string | null } {
  const fromClean = (fromDate || '').trim()
  const toClean = (toDate || '').trim()
  const fromIso =
    fromClean && isValidIsoDate(fromClean)
      ? new Date(`${fromClean}T00:00:00+07:00`).toISOString()
      : null
  const toIso =
    toClean && isValidIsoDate(toClean)
      ? new Date(`${toClean}T23:59:59.999+07:00`).toISOString()
      : null
  return { fromIso, toIso }
}

const vnDateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

/** Format timestamp ISO thành `DD/MM/YYYY HH:mm:ss` theo đúng múi giờ Việt Nam (UTC+7). */
export function formatVnTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso || '—'
  const parts = vnDateTimeFmt.formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00'
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')}`
}

/** Lấy ngày `YYYY-MM-DD` theo giờ Việt Nam (offsetDays = -6 cho 7 ngày gần nhất). */
export function todayVnIso(offsetDays = 0, now = new Date()): string {
  const vnMs = now.getTime() + 7 * 3600 * 1000 + offsetDays * 86400 * 1000
  return new Date(vnMs).toISOString().slice(0, 10)
}

function escapeCsvCell(raw: string | null | undefined): string {
  let s = String(raw ?? '')
  // Chống CSV Formula Injection khi mở bằng Excel
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

/** Xuất nhật ký Audit sang CSV (UTF-8 BOM) mở thẳng Excel tiếng Việt sạch cột. */
export function buildAuditCsv(rows: AuditLogRow[]): string {
  const header = ['Thời gian (VN)', 'Người dùng', 'Vai trò', 'Hành động', 'Chi tiết']
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map((l) =>
      [
        formatVnTimestamp(l.created_at),
        l.user_name || '',
        l.user_role ? roleLabel(l.user_role) : '',
        l.action || '',
        l.detail || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    ),
  ]
  return '\uFEFF' + lines.join('\r\n')
}
