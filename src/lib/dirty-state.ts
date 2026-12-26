/**
 * Cơ chế Dirty-State dùng chung toàn app (logic thuần — không phụ thuộc React).
 *
 * Mục tiêu:
 * - Nút Lưu chỉ sáng khi dữ liệu hiện tại thực sự khác bản trên server (`isDirty`).
 * - Chuẩn hóa so sánh: trim chuỗi, gom `null`/`undefined`/`""` thành rỗng tương đương,
 *   số `-0` về `0`, sắp xếp key object ổn định, tránh báo dirty oan khi mới tải
 *   hoặc khi gõ khoảng trắng thừa.
 * - Bảo vệ bản nháp khi Realtime / reload nền về lúc người dùng đang gõ dở.
 * - Quản lý vòng đời 4 trạng thái nút: `clean` · `dirty` · `saving` · `saved`.
 */

export type SaveButtonState = 'clean' | 'dirty' | 'saving' | 'saved'

export const SAVED_FLASH_MS = 1500

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Chuẩn hóa sâu một giá trị bất kỳ về dạng ổn định để so sánh dirty:
 * - `null` / `undefined` / chuỗi toàn khoảng trắng → `null`
 * - Chuỗi khác → `.trim()`
 * - Số không hữu hạn (`NaN`, `±Infinity`) → `null`; `-0` → `0`
 * - `Date` → ISO string (hoặc `null` nếu Invalid Date)
 * - Plain object → sắp xếp key theo alphabet, bỏ qua các key có giá trị chuẩn hóa là `null`
 *   (để `{ a: undefined }`, `{ a: '' }`, `{ a: '  ' }`, `{}` luôn được coi là tương đương)
 * - Mảng → giữ nguyên thứ tự và chuẩn hóa từng phần tử
 */
export function normalizeForDirty(value: unknown): unknown {
  if (value === null || value === undefined) return null

  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return Object.is(value, -0) ? 0 : value
  }

  if (typeof value === 'boolean') return value

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeForDirty(item))
  }

  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    const keys = Object.keys(value).sort()
    for (const key of keys) {
      const normalized = normalizeForDirty(value[key])
      if (normalized !== null) {
        out[key] = normalized
      }
    }
    return out
  }

  return value
}

/**
 * Chuyển giá trị đã chuẩn hóa sang chuỗi ổn định để so sánh bằng nhau.
 */
export function stableDirtyKey(value: unknown): string {
  return JSON.stringify(normalizeForDirty(value))
}

/**
 * So sánh 2 giá trị có giống nhau sau chuẩn hóa dirty hay không.
 */
export function isSameDirtyValue<T>(
  a: T,
  b: T,
  normalize?: (value: T) => unknown
): boolean {
  const va = normalize ? normalize(a) : a
  const vb = normalize ? normalize(b) : b
  return stableDirtyKey(va) === stableDirtyKey(vb)
}

/**
 * Xác định form có đang dirty hay không.
 * - Khi `baseline` là `null`/`undefined` (dữ liệu server chưa tải xong): LUÔN trả `false`
 *   để nút Lưu không bao giờ nháy sáng trong lúc mới mở màn / đang tải.
 */
export function isDirtyValue<T>(
  baseline: T | null | undefined,
  current: T,
  normalize?: (value: T) => unknown
): boolean {
  if (baseline === null || baseline === undefined) return false
  return !isSameDirtyValue(baseline, current, normalize)
}

/**
 * Quyết định có nên áp dữ liệu mới từ server (Realtime / background refresh) lên bản nháp không.
 * - Chưa có baseline (lần tải đầu) → luôn nhận (`true`).
 * - Đang dirty (người dùng đang sửa dở) → TỪ CHỐI ghi đè (`false`), trừ khi `force: true`.
 * - Đang sạch (`!isDirty`) → nhận (`true`) để đồng bộ mới nhất từ server.
 */
export function shouldAcceptServerSync(opts: {
  hasBaseline: boolean
  isDirty: boolean
  force?: boolean
}): boolean {
  if (opts.force) return true
  if (!opts.hasBaseline) return true
  return !opts.isDirty
}

/**
 * Tính 4 trạng thái chuẩn cho nút Lưu:
 * 1. `saving` — đang gọi API (ưu tiên cao nhất)
 * 2. `dirty` — có thay đổi khác bản server (ưu tiên hơn `saved`, nên nếu người dùng
 *    vừa lưu xong rồi sửa tiếp trong lúc đang nháy `✓ Đã lưu`, nút lập tức sáng lại)
 * 3. `saved` — vừa lưu thành công và chưa sửa thêm (nháy `✓ Đã lưu` ~1,5s)
 * 4. `clean` — trùng bản server (nút mờ / disabled)
 */
export function getSaveButtonState(opts: {
  isDirty: boolean
  saving: boolean
  justSaved: boolean
}): SaveButtonState {
  if (opts.saving) return 'saving'
  if (opts.isDirty) return 'dirty'
  if (opts.justSaved) return 'saved'
  return 'clean'
}

/** Chuẩn hóa chuỗi cắt khoảng trắng đầu/cuối; `null`/`undefined` → `""`. */
export function normDirtyText(value: unknown): string {
  return String(value ?? '').trim()
}

/**
 * Chuẩn hóa số từ input number/text về số hữu hạn (có clamp tùy chọn).
 * Dùng để so sánh đồng nhất `" 30 "` ↔ `30`, `""` ↔ `fallback`.
 */
export function normDirtyNumber(
  value: unknown,
  fallback = 0,
  opts?: { min?: number; max?: number; integer?: boolean }
): number {
  const raw = typeof value === 'string' ? value.trim() : value
  const parsed = raw === '' || raw === null || raw === undefined ? Number.NaN : Number(raw)
  let num = Number.isFinite(parsed) ? parsed : fallback
  if (opts?.integer) num = Math.trunc(num)
  if (opts?.min !== undefined && num < opts.min) num = opts.min
  if (opts?.max !== undefined && num > opts.max) num = opts.max
  return Object.is(num, -0) ? 0 : num
}

/**
 * Chuẩn hóa danh sách mã (phân tách bởi dấu phẩy, chấm phẩy hoặc khoảng trắng):
 * trim, bỏ rỗng, loại trùng; tùy chọn không phân biệt hoa/thường và sắp xếp ổn định.
 */
export function normDirtyCodeList(
  input: string | readonly string[] | null | undefined,
  opts?: { lowerCase?: boolean; sort?: boolean }
): string[] {
  const items = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\s,;]+/)
      : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    let clean = String(raw ?? '').trim()
    if (!clean) continue
    if (opts?.lowerCase) clean = clean.toLowerCase()
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  if (opts?.sort) {
    out.sort((a, b) => a.localeCompare(b))
  }
  return out
}
