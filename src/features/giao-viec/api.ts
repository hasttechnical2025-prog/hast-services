// Lớp gọi API Giao việc — tái dùng ĐÚNG route handler cũ (/api/admin/cong-viec, khach-hang).
import type { Job, JobForm } from './types'

export type JobQuery = { tuNgay?: string; denNgay?: string; date?: string; report?: string; ket_qua?: string; q?: string; vatTu?: string; compact?: boolean }

export function buildJobsUrl(query: JobQuery): string {
  const p = new URLSearchParams()
  // Số phiếu / Vật tư = tìm TOÀN CỤC -> bỏ lọc ngày (thấy cả phiếu cũ).
  const global = !!(query.report?.trim() || query.vatTu?.trim())
  if (query.report?.trim()) p.set('report', query.report.trim())
  if (query.vatTu?.trim()) p.set('vat_tu', query.vatTu.trim())
  if (!global) {
    if (query.date) p.set('date', query.date)
    else { if (query.tuNgay) p.set('tuNgay', query.tuNgay); if (query.denNgay) p.set('denNgay', query.denNgay) }
  }
  if (query.ket_qua) p.set('ket_qua', query.ket_qua)
  if (query.q?.trim()) p.set('q', query.q.trim())   // tìm toàn cục (server)
  if (query.compact) p.set('compact', '1')
  return `/api/admin/cong-viec?${p.toString()}`
}

export type DedupeInfo = { groups: number; extras: number; list: { report: string; extras: number }[] }
export async function dedupeInfo(): Promise<DedupeInfo> {
  const res = await fetch('/api/admin/cong-viec/dedupe')
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi quét phiếu trùng')
  return { groups: j.groups, extras: j.extras, list: j.list || [] }
}
export async function dedupeRun(): Promise<{ removed: number; groups: number }> {
  const res = await fetch('/api/admin/cong-viec/dedupe', { method: 'POST' })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi dọn phiếu trùng')
  return { removed: j.removed, groups: j.groups }
}

export async function listJobs(q: JobQuery): Promise<Job[]> {
  const res = await fetch(buildJobsUrl(q))
  if (res.status === 401) throw new Error('UNAUTH')
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi tải danh sách')
  return j.data || []
}

// Tạo khách mới (khi khai khách mới trong form) → trả id.
export async function createCustomer(form: JobForm): Promise<string> {
  const res = await fetch('/api/admin/khach-hang', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ten_khach_hang: form.ten_khach_hang_moi, dia_chi: form.dia_chi_moi,
      vi_tri_dat_may: form.vi_tri_dat_may_moi, ma_may: form.ma_may, model: form.model_moi,
    }),
  })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Lỗi tạo khách hàng mới')
  return j.data.id
}

// Lưu phiếu (tạo/sửa). editingId có => PUT edit; không => POST.
export async function saveJob(form: JobForm, finalCustomerId: string, editingId: string | null): Promise<void> {
  const res = await fetch('/api/admin/cong-viec', {
    method: editingId ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(editingId
      ? { ...form, id: editingId, id_khach_hang: finalCustomerId, edit: true }
      : { ...form, id_khach_hang: finalCustomerId }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || 'Lỗi lưu phiếu')
}

// Kiểm tra số phiếu (report) đã tồn tại chưa — pre-check cảnh báo trùng TRƯỚC khi lưu.
// excludeId: khi đang SỬA, bỏ chính phiếu đó ra khỏi phép so.
export type ReportDup = { id: string; ngay: string; ma_may: string; report: string; ket_qua: string; khach: string; ktv: string }
export async function checkReport(report: string, excludeId?: string | null): Promise<ReportDup | null> {
  const r = (report || '').trim()
  if (!r) return null
  const p = new URLSearchParams({ report: r })
  if (excludeId) p.set('excludeId', excludeId)
  const res = await fetch(`/api/admin/cong-viec/check-report?${p.toString()}`)
  if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || 'Lỗi kiểm tra số phiếu')
  const j = await res.json()
  return j.exists ? (j.job as ReportDup) : null
}

// Bóc tách phiếu PDF (server) -> dữ liệu tiền-điền form.
export async function importPdf(file: File): Promise<any> {
  const fd = new FormData(); fd.append('file', file)
  const res = await fetch('/api/admin/phieu-pdf', { method: 'POST', body: fd })
  const j = await res.json()
  if (!res.ok) throw new Error(j.error || 'Không đọc được phiếu')
  return j.data
}

// Trạng thái máy (bảo trì tháng + giám định chờ thay) theo mã máy.
export async function fetchMayStatus(ma_may: string): Promise<any | null> {
  try {
    const res = await fetch(`/api/admin/may-status?ma_may=${encodeURIComponent(ma_may)}`)
    if (!res.ok) return null
    const j = await res.json()
    return j.data
  } catch { return null }
}

// Thêm mã hàng lạ vào kho (admin) — tồn khởi tạo 0.
export async function addKhoItem(ma_hang: string, ten_hang: string): Promise<void> {
  const res = await fetch('/api/admin/kho-hang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ma_hang, ten_hang, ton_kho: 0 }) })
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `Lỗi thêm mã ${ma_hang}`) }
}

export interface GiamDinhItemUpdate {
  id: string
  trang_thai: 'cho_thay' | 'da_thay' | 'khong_thay'
  ngay_thay?: string | null
  so_report?: string | null
}

// Cập nhật trạng thái từng dòng vật tư của 1 biên bản giám định (tự động đóng BBGĐ nếu không còn dòng chờ thay).
export async function updateGiamDinhItems(
  id: string,
  item_updates: GiamDinhItemUpdate[]
): Promise<{ closed: boolean; total: number; pending: number; replaced: number; cancelled: number } | null> {
  const res = await fetch('/api/admin/giam-dinh', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, item_updates }),
  })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || 'Lỗi cập nhật biên bản giám định')
  return j.summary || null
}

// Đóng (đã thay) 1 biên bản giám định khi lưu việc — dùng số phiếu của việc.
export async function closeGiamDinh(id: string, ngay_thay: string, so_report: string): Promise<void> {
  await fetch('/api/admin/giam-dinh', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, da_thay: true, ngay_thay, so_report }) })
}

export async function deleteJob(id: string): Promise<void> {
  const res = await fetch(`/api/admin/cong-viec?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || 'Lỗi xóa phiếu')
}
