import { supabaseAdmin } from '@/lib/supabase-admin'

export type VatTuSnapshotItem = {
  id: string
  don_gia: number
  thanh_tien: number
  ten_hang_hd: string | null
  don_vi_tinh: string | null
  thu_tu: number | null
}

// Chụp bản gốc vật tư (1 lần duy nhất khi vat_tu_goc đang NULL) cho các phiếu Công nợ thông thường.
// Bỏ qua phiếu billing (thue_cpc, phi_bao_tri) vì chúng không nằm ở Công nợ.
export async function ensureVatTuSnapshot(ticketIds: string[]): Promise<number> {
  const uniqueIds = [...new Set(ticketIds.filter(Boolean))]
  if (uniqueIds.length === 0) return 0

  const { data: tickets, error } = await supabaseAdmin
    .from('soct_cong_viec')
    .select('id, nguon, vat_tu_goc')
    .in('id', uniqueIds)
  if (error) throw error

  const needIds = ((tickets || []) as { id: string; nguon: string | null; vat_tu_goc: unknown }[])
    .filter(t => t.vat_tu_goc == null && t.nguon !== 'thue_cpc' && t.nguon !== 'phi_bao_tri')
    .map(t => t.id)

  if (needIds.length === 0) return 0

  const { data: lines, error: lErr } = await supabaseAdmin
    .from('soct_chi_tiet_vat_tu')
    .select('id, id_cong_viec, don_gia, thanh_tien, ten_hang_hd, don_vi_tinh, thu_tu')
    .in('id_cong_viec', needIds)
  if (lErr) throw lErr

  const byTicket = new Map<string, VatTuSnapshotItem[]>()
  for (const id of needIds) byTicket.set(id, [])
  for (const l of (lines || []) as {
    id: string
    id_cong_viec: string
    don_gia: number | null
    thanh_tien: number | null
    ten_hang_hd: string | null
    don_vi_tinh: string | null
    thu_tu: number | null
  }[]) {
    const arr = byTicket.get(l.id_cong_viec)
    if (!arr) continue
    arr.push({
      id: l.id,
      don_gia: Number(l.don_gia) || 0,
      thanh_tien: Number(l.thanh_tien) || 0,
      ten_hang_hd: l.ten_hang_hd ?? null,
      don_vi_tinh: l.don_vi_tinh ?? null,
      thu_tu: l.thu_tu == null ? null : Number(l.thu_tu),
    })
  }

  let saved = 0
  for (const [tid, snap] of byTicket.entries()) {
    const { error: uErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .update({ vat_tu_goc: snap })
      .eq('id', tid)
      .is('vat_tu_goc', null)
    if (uErr) throw uErr
    saved++
  }
  return saved
}

// Khôi phục giá / tên / ĐVT / thứ tự vật tư từ bản chụp `vat_tu_goc` đã lưu trước đó.
// `clearSnapshot = true` dùng khi Thu hồi về Công nợ; `false` dùng cho nút "Về giá gốc" tại Cột 1.
export async function restoreVatTuSnapshot(
  ticketIds: string[],
  clearSnapshot: boolean
): Promise<{ restoredTickets: number; restoredLines: number }> {
  const uniqueIds = [...new Set(ticketIds.filter(Boolean))]
  if (uniqueIds.length === 0) return { restoredTickets: 0, restoredLines: 0 }

  const { data: tickets, error } = await supabaseAdmin
    .from('soct_cong_viec')
    .select('id, vat_tu_goc')
    .in('id', uniqueIds)
  if (error) throw error

  let restoredTickets = 0
  let restoredLines = 0

  for (const t of (tickets || []) as { id: string; vat_tu_goc: unknown }[]) {
    if (!Array.isArray(t.vat_tu_goc)) continue
    const snap = t.vat_tu_goc as VatTuSnapshotItem[]
    for (const item of snap) {
      if (!item?.id) continue
      const { error: lErr } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .update({
          don_gia: Number(item.don_gia) || 0,
          thanh_tien: Number(item.thanh_tien) || 0,
          ten_hang_hd: item.ten_hang_hd ?? null,
          don_vi_tinh: item.don_vi_tinh ?? null,
          thu_tu: item.thu_tu ?? 0,
        })
        .eq('id', item.id)
        .eq('id_cong_viec', t.id)
      if (lErr) throw lErr
      restoredLines++
    }
    const patch: Record<string, unknown> = { lam_tron: 0 }
    if (clearSnapshot) patch.vat_tu_goc = null
    const { error: tErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .update(patch)
      .eq('id', t.id)
    if (tErr) throw tErr
    restoredTickets++
  }

  return { restoredTickets, restoredLines }
}
