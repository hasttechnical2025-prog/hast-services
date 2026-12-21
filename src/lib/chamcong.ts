// Cầu nối SANG app "Chấm công" (dự án Supabase RIÊNG). Chỉ dùng ở SERVER (API routes).
// Đẩy MỘT CHIỀU nghỉ phép đã duyệt bên này -> app chấm công tự mở ô + điền "Nghỉ phép/ốm".
//
// HAI ĐÍCH (dual-target), tự chọn theo ENV:
//   • WEBHOOK (app Chấm công 2027): POST <CHAMCONG_SYNC_URL> header x-sync-secret=<CHAMCONG_SYNC_SECRET>.
//     Khóa nối = ma_nv (ST001...). Đích ưu tiên khi đã khai URL+SECRET.
//   • LEGACY (app Chấm công 2026, PWA tĩnh): ghi THẲNG Supabase B qua service_role, khóa nối = họ tên.
//     Dùng CHAMCONG_SUPABASE_URL + CHAMCONG_SERVICE_ROLE_KEY. Chỉ chạy khi KHÔNG có webhook.
//   • Chưa khai env nào -> no-op.
//
// BEST-EFFORT: mọi lỗi được nuốt + trả { ok:false, err } -> KHÔNG được làm hỏng việc duyệt đơn.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expandNgayNghi, type Buoi, type LoaiNghi } from './nghi-phep'
import { errMsg } from './err-msg'

// ── ENV ──
const SYNC_URL = process.env.CHAMCONG_SYNC_URL || ''        // webhook app 2027
const SYNC_SECRET = process.env.CHAMCONG_SYNC_SECRET || ''
const CC_URL = process.env.CHAMCONG_SUPABASE_URL || ''       // legacy app 2026
const CC_KEY = process.env.CHAMCONG_SERVICE_ROLE_KEY || ''
const TABLE = 'chamcong_nghi_phep_dong_bo'
const RECONCILE_CONCURRENCY = 5

export type ChamcongTarget = 'webhook' | 'legacy' | 'none'

// Đích đang hiệu lực. Webhook ƯU TIÊN (giai đoạn giao: khai cả 2 vẫn đẩy 2027).
export function chamcongTarget(): ChamcongTarget {
  if (SYNC_URL && SYNC_SECRET) return 'webhook'
  if (CC_URL && CC_KEY) return 'legacy'
  return 'none'
}
export function chamcongConfigured(): boolean { return chamcongTarget() !== 'none' }

export type DonNghi = {
  id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  full_name: string            // khóa nối LEGACY
  ma_cham_cong?: string | null // khóa nối WEBHOOK (ma_nv ST001...)
}

async function runBatched<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency)
    const part = await Promise.all(chunk.map(worker))
    results.push(...part)
  }
  return results
}

// ───────────────────────── WEBHOOK (app 2027) ─────────────────────────
async function postWebhook(body: Record<string, unknown>): Promise<{ ok: boolean; status: number; err?: string }> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 10_000)
  try {
    const res = await fetch(SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sync-secret': SYNC_SECRET },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    if (!res.ok) {
      const j = (await res.json().catch(() => null)) as { error?: string } | null
      return { ok: false, status: res.status, err: j?.error || `HTTP ${res.status}` }
    }
    return { ok: true, status: res.status }
  } catch (e: unknown) {
    const isAbort = e instanceof Error && e.name === 'AbortError'
    return { ok: false, status: 0, err: isAbort ? 'Quá thời gian chờ webhook' : errMsg(e, 'Lỗi mạng webhook') }
  } finally { clearTimeout(t) }
}

async function webhookSync(don: DonNghi): Promise<{ ok: boolean; n: number; err?: string }> {
  const ma_nv = (don.ma_cham_cong || '').trim()
  if (!ma_nv) return { ok: false, n: 0, err: `Chưa gắn mã chấm công cho ${don.full_name || 'KTV'}` }
  // Xóa sạch dòng cũ của đơn (đúng cả khi khoảng ngày đổi) rồi chèn lại từng ngày.
  const d = await postWebhook({ action: 'delete', nguon_id: don.id })
  if (!d.ok) return { ok: false, n: 0, err: d.err }
  const rows = expandNgayNghi(don.tu_ngay, don.den_ngay, don.buoi)
  const results = await Promise.all(rows.map(x => postWebhook({
    action: 'upsert', ma_nv, ngay: x.ngay, buoi: x.buoi, loai: don.loai,
    nguon_id: don.id, employee_name: don.full_name || null,
  })))
  const bad = results.find(r => !r.ok)
  if (bad) return { ok: false, n: 0, err: bad.err }
  return { ok: true, n: rows.length }
}

// ───────────────────────── LEGACY (app 2026) ─────────────────────────
let _client: SupabaseClient | null = null
function legacyClient(): SupabaseClient | null {
  if (!CC_URL || !CC_KEY) return null
  if (!_client) _client = createClient(CC_URL, CC_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  return _client
}

async function legacySync(don: DonNghi): Promise<{ ok: boolean; n: number; err?: string }> {
  const cc = legacyClient()
  if (!cc) return { ok: false, n: 0, err: 'Chưa cấu hình CHAMCONG_SUPABASE_URL/KEY' }
  const name = (don.full_name || '').trim()
  if (!name) return { ok: false, n: 0, err: 'Đơn thiếu họ tên' }
  const rows = expandNgayNghi(don.tu_ngay, don.den_ngay, don.buoi).map(x => ({
    employee_name: name, ngay: x.ngay, buoi: x.buoi, loai: don.loai, nguon_id: don.id,
  }))
  try {
    await cc.from(TABLE).delete().eq('nguon_id', don.id)
    if (rows.length) {
      const { error } = await cc.from(TABLE).insert(rows)
      if (error) throw error
    }
    return { ok: true, n: rows.length }
  } catch (e: unknown) {
    return { ok: false, n: 0, err: errMsg(e, 'Lỗi ghi Supabase chấm công') }
  }
}

// ───────────────────────── API chung (dispatch theo đích) ─────────────────────────

// Đẩy 1 đơn đã duyệt. Xóa sạch dòng cũ theo nguon_id rồi chèn lại (đúng cả khi khoảng ngày đổi).
export async function syncNghiPhepDuyet(don: DonNghi): Promise<{ ok: boolean; n: number; err?: string }> {
  const tgt = chamcongTarget()
  if (tgt === 'webhook') return webhookSync(don)
  if (tgt === 'legacy') return legacySync(don)
  return { ok: false, n: 0, err: 'Chưa cấu hình đồng bộ chấm công' }
}

// Gỡ đồng bộ 1 đơn (khi hủy duyệt / từ chối / xóa đơn).
export async function unsyncNghiPhep(nguon_id: string): Promise<{ ok: boolean; err?: string }> {
  const tgt = chamcongTarget()
  if (tgt === 'webhook') {
    const r = await postWebhook({ action: 'delete', nguon_id })
    return { ok: r.ok, err: r.err }
  }
  if (tgt === 'legacy') {
    const cc = legacyClient()
    if (!cc) return { ok: false, err: 'Chưa cấu hình CHAMCONG_SUPABASE_URL/KEY' }
    try {
      const { error } = await cc.from(TABLE).delete().eq('nguon_id', nguon_id)
      if (error) throw error
      return { ok: true }
    } catch (e: unknown) {
      return { ok: false, err: errMsg(e, 'Lỗi gỡ chấm công') }
    }
  }
  return { ok: false, err: 'Chưa cấu hình đồng bộ chấm công' }
}

// ĐỒNG BỘ LẠI (self-heal): nhận danh sách đơn đã duyệt trong phạm vi [sinceDate..∞) -> ghi đè song song theo lô.
// LEGACY chỉ dọn "mồ côi" trong đúng phạm vi `ngay >= sinceDate` (không chạm kỳ lương năm cũ đã chốt).
// WEBHOOK không liệt kê được bên B -> deleted=0, mồ côi đã được xử lý ngay lúc xóa đơn (unsyncNghiPhep).
export async function reconcileNghiPhep(
  dons: DonNghi[],
  sinceDate?: string
): Promise<{ ok: boolean; upserted: number; deleted: number; loi: number; err?: string }> {
  const tgt = chamcongTarget()
  if (tgt === 'none') return { ok: false, upserted: 0, deleted: 0, loi: 0, err: 'Chưa cấu hình đồng bộ chấm công' }

  if (tgt === 'webhook') {
    const results = await runBatched(dons, RECONCILE_CONCURRENCY, d => webhookSync(d))
    let upserted = 0
    let loi = 0
    for (const r of results) {
      if (r.ok) upserted += r.n
      else loi++
    }
    return { ok: true, upserted, deleted: 0, loi }
  }

  // LEGACY
  const cc = legacyClient()
  if (!cc) return { ok: false, upserted: 0, deleted: 0, loi: 0, err: 'Chưa cấu hình CHAMCONG_SUPABASE_URL/KEY' }
  try {
    const validIds = new Set(dons.map(d => d.id))
    let existingQuery = cc.from(TABLE).select('nguon_id')
    if (sinceDate) existingQuery = existingQuery.gte('ngay', sinceDate)
    const { data: existing, error: e1 } = await existingQuery
    if (e1) throw e1
    const orphanIds = [...new Set(((existing || []) as { nguon_id: string | null }[]).map(r => r.nguon_id).filter((id): id is string => !!id))]
      .filter(id => !validIds.has(id))
    let deleted = 0
    if (orphanIds.length) {
      let delQuery = cc.from(TABLE).delete().in('nguon_id', orphanIds)
      if (sinceDate) delQuery = delQuery.gte('ngay', sinceDate)
      const { error: e2 } = await delQuery
      if (e2) throw e2
      deleted = orphanIds.length
    }
    const results = await runBatched(dons, RECONCILE_CONCURRENCY, d => legacySync(d))
    let upserted = 0
    let loi = 0
    for (const r of results) {
      if (r.ok) upserted += r.n
      else loi++
    }
    return { ok: true, upserted, deleted, loi }
  } catch (e: unknown) {
    return { ok: false, upserted: 0, deleted: 0, loi: 0, err: errMsg(e, 'Lỗi đồng bộ chấm công') }
  }
}

// PREFLIGHT: kiểm tra kết nối đích hiện tại (vô hại). Webhook: POST delete nguon_id giả (xóa 0 dòng)
// -> test secret + reachability. Legacy: select head trên bảng B.
export async function pingChamcong(): Promise<{ target: ChamcongTarget; ok: boolean; err?: string }> {
  const tgt = chamcongTarget()
  if (tgt === 'none') return { target: 'none', ok: false, err: 'Chưa cấu hình đích đồng bộ' }
  if (tgt === 'webhook') {
    const r = await postWebhook({ action: 'delete', nguon_id: `__preflight__${Date.now()}` })
    return { target: 'webhook', ok: r.ok, err: r.err }
  }
  const cc = legacyClient()
  if (!cc) return { target: 'legacy', ok: false, err: 'Chưa cấu hình CHAMCONG_SUPABASE_URL/KEY' }
  try {
    const { error } = await cc.from(TABLE).select('nguon_id', { head: true, count: 'exact' })
    if (error) throw error
    return { target: 'legacy', ok: true }
  } catch (e: unknown) {
    return { target: 'legacy', ok: false, err: errMsg(e, 'Lỗi kết nối Supabase chấm công') }
  }
}
