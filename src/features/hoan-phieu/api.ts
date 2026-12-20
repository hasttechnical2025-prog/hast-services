// API Hoàn phiếu (kiểm soát nộp phiếu cứng) — gọi /api/admin/phieu-cung.

export type PhieuCungRow = {
  id: string
  ngay: string
  report: string | null
  loai_cong_viec: string
  ktv_id: string | null
  da_nop_phieu: boolean
  ngay_nop_phieu: string | null
  soct_khach_hang?: { ten_khach_hang?: string } | null
  soct_users?: { full_name?: string } | null
}

// - report có giá trị -> tìm số phiếu TOÀN CỤC (cả đã nộp lẫn chưa nộp).
// - chuaNop = true (và không gõ report) -> ?chua_nop=1 (chỉ kéo phiếu chưa nộp, giảm >99% egress).
export async function listPhieuCung(opts?: { report?: string; chuaNop?: boolean }): Promise<PhieuCungRow[]> {
  const params = new URLSearchParams()
  const rep = opts?.report?.trim()
  if (rep) params.set('report', rep)
  else if (opts?.chuaNop) params.set('chua_nop', '1')
  const qs = params.toString()
  const res = await fetch(qs ? `/api/admin/phieu-cung?${qs}` : '/api/admin/phieu-cung')
  if (res.status === 401) throw new Error('UNAUTH')
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi tải danh sách')
  return (j.data || []) as PhieuCungRow[]
}

// Đánh dấu nộp / bỏ nộp 1 phiếu.
export async function togglePhieu(id: string, da_nop_phieu: boolean): Promise<void> {
  const res = await fetch('/api/admin/phieu-cung', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, da_nop_phieu }),
  })
  if (!res.ok) {
    const j = await res.json().catch(() => ({}))
    throw new Error(j.error || 'Cập nhật không thành công')
  }
}

// Đánh dấu nộp TOÀN BỘ phiếu chưa nộp (admin).
export async function submitAllPhieu(): Promise<number> {
  const res = await fetch('/api/admin/phieu-cung', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ all: true, da_nop_phieu: true }),
  })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi')
  return j.count ?? 0
}

// Nhắc KTV nộp phiếu qua Telegram (truyền ktvId nếu chỉ muốn nhắc riêng 1 KTV).
export async function remindPhieu(ktvId?: string): Promise<{ sent: number; skipped: number; message?: string }> {
  const res = await fetch('/api/admin/phieu-cung', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ktvId ? { ktv_id: ktvId } : {}),
  })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi')
  return { sent: j.sent ?? 0, skipped: j.skipped ?? 0, message: j.message }
}
