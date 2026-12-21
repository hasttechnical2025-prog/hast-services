// Trích thông báo lỗi an toàn cho cả Error chuẩn lẫn PostgrestError / object lỗi từ Supabase.
// Không bao giờ trả về "[object Object]".
export function errMsg(error: unknown, fallback = 'Lỗi máy chủ'): string {
  if (error instanceof Error) {
    return error.message || fallback
  }
  if (typeof error === 'string') {
    const trimmed = error.trim()
    return trimmed || fallback
  }
  if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message.trim()
    }
    if (typeof obj.error === 'string' && obj.error.trim()) {
      return obj.error.trim()
    }
    if (typeof obj.details === 'string' && obj.details.trim()) {
      return obj.details.trim()
    }
  }
  return fallback
}
