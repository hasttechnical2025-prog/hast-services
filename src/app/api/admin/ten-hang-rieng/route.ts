import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { broadcastJobsChanged, broadcastCongNoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { ensureVatTuSnapshot, restoreVatTuSnapshot } from '@/lib/vat-tu-snapshot'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Ghi đè TÊN + ĐƠN GIÁ hàng hóa cho hóa đơn. Ba phạm vi:
//  - 'hoa_don' : ghi thẳng vào dòng phiếu (ten_hang_hd + don_gia THẬT). Dùng cho sửa lẻ + nhập Excel.
//  - 'khach'   : lưu MẪU theo khách (soct_ten_hang_rieng: ten_hang và/hoặc don_gia). KHÔNG tự áp.
//  - 'ap_khach': áp MẪU của khách vào các dòng phiếu (bấm nút -> buộc rà soát, không tự điền ngầm).

// Áp danh sách cập nhật vào dòng vật tư của ticketIds.
// Ưu tiên khớp chính xác theo `line_ids` (chỉ trong phạm vi ticketIds — fix bug trùng ma_hang / PHIBT).
// Nếu item không có line_ids (nhập Excel / caller cũ) thì fallback khớp theo `ma_hang`.
// Ghi cả thanh_tien = don_gia * so_luong (giữ nguyên độ chính xác thập phân).
async function applyToLines(
  ticketIds: string[],
  byMa: Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>,
  byLineId?: Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>
) {
  if (byMa.size === 0 && (!byLineId || byLineId.size === 0)) return
  // Chụp bản gốc (nếu phiếu chưa có vat_tu_goc — bảo vệ cả thẻ nằm sẵn ở Cột 1 trước mig 117)
  await ensureVatTuSnapshot(ticketIds)
  const { data: lines, error } = await supabaseAdmin
    .from('soct_chi_tiet_vat_tu').select('id, ma_hang, so_luong').in('id_cong_viec', ticketIds)
  if (error) throw error
  let touchedPrice = false
  for (const l of (lines || []) as { id: string; ma_hang: string; so_luong: number }[]) {
    const u = (byLineId && byLineId.get(l.id)) || byMa.get(l.ma_hang)
    if (!u) continue
    const patch: Record<string, string | number | null> = {}
    if (u.ten !== undefined) patch.ten_hang_hd = String(u.ten).trim() || null
    if (u.gia !== undefined && Number.isFinite(u.gia)) {
      patch.don_gia = u.gia
      patch.thanh_tien = u.gia * (Number(l.so_luong) || 0)
      touchedPrice = true
    }
    if (u.thu_tu !== undefined && Number.isFinite(u.thu_tu)) patch.thu_tu = u.thu_tu
    if (u.dvt !== undefined) patch.don_vi_tinh = String(u.dvt).trim() || null
    if (Object.keys(patch).length) {
      const { error: e2 } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').update(patch).eq('id', l.id)
      if (e2) throw e2
    }
  }
  // Bỏ khoản làm tròn cũ khi sửa giá ở Cột 1 (đơn giá đã chia ngược chuẩn từng đồng M-Invoice).
  if (touchedPrice) {
    await supabaseAdmin.from('soct_cong_viec').update({ lam_tron: 0 }).in('id', ticketIds)
  }
}

// Chặn sửa tên/giá khi phiếu ĐÃ CHUYỂN SANG KẾ TOÁN (không còn ở "Chờ xuất HĐ"),
// hoặc đang bị đồng nghiệp khóa (khi không phải admin).
async function lockedTickets(ticketIds: string[], userId: string, role: string): Promise<string | null> {
  if (ticketIds.length === 0) return null
  const { data, error } = await supabaseAdmin
    .from('soct_cong_viec').select('id, report, trang_thai_hd, khoa_boi').in('id', ticketIds)
  if (error) throw error
  const rows = (data || []) as { id: string; report: string | null; trang_thai_hd: string; khoa_boi: string | null }[]
  const locked = rows.filter(t => t.trang_thai_hd !== 'Chờ xuất HĐ')
  if (locked.length > 0) {
    const rep = locked.map(t => t.report || t.id).slice(0, 3).join(', ')
    return `Phiếu đã chuyển sang kế toán — không sửa được (${rep}${locked.length > 3 ? '…' : ''}). Kéo thẻ về cột "Chờ lên hóa đơn" trước khi sửa.`
  }
  if (role !== 'admin') {
    const byOther = rows.find(t => t.khoa_boi && t.khoa_boi !== userId)
    if (byOther) {
      return 'Phiếu đang được đồng nghiệp khóa — không sửa được.'
    }
  }
  return null
}

// Parse đơn giá linh hoạt: hỗ trợ số JS (1388888.88889), chuỗi chuẩn Mỹ (1388888.89),
// và chuỗi kiểu Việt Nam (1.388.888,88889). Giữ tối đa 5 chữ số thập phân.
const parseGia = (v: unknown): number | undefined => {
  if (v === '' || v === null || v === undefined) return undefined
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  let s = String(v).trim().replace(/[^\d.,-]/g, '')
  if (!s) return undefined
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else {
    const parts = s.split('.')
    if (parts.length > 2) s = parts.join('')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const pham_vi = body.pham_vi

    if (pham_vi === 'hoa_don') {
      const ids: string[] = Array.isArray(body.ticket_ids) ? body.ticket_ids : []
      if (ids.length === 0) return NextResponse.json({ error: 'Thiếu phiếu' }, { status: 400 })
      const lockMsg = await lockedTickets(ids, session.id, session.role)
      if (lockMsg) return NextResponse.json({ error: lockMsg }, { status: 409 })
      // Chấp nhận 1 mục hoặc mảng items (sửa hàng loạt trong modal / nhập Excel).
      const items = Array.isArray(body.items) ? body.items
        : [{ line_ids: body.line_ids, ma_hang: body.ma_hang, ten_hang: body.ten_hang, don_gia: body.don_gia, don_vi_tinh: body.don_vi_tinh }]
      const byMa = new Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>()
      const byLineId = new Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>()
      const tplByMa = new Map<string, { ten?: string; gia?: number; dvt?: string }>()
      for (const it of items) {
        const ma = String(it.ma_hang || '').trim()
        const lineIds: string[] = Array.isArray(it.line_ids) ? it.line_ids.map(String).filter(Boolean) : []
        if (!ma && lineIds.length === 0) continue
        const tt = Number(it.thu_tu)
        const patchSpec = {
          ten: it.ten_hang !== undefined ? String(it.ten_hang) : undefined,
          gia: parseGia(it.don_gia),
          thu_tu: it.thu_tu !== undefined && Number.isFinite(tt) ? tt : undefined,
          dvt: it.don_vi_tinh !== undefined ? String(it.don_vi_tinh) : undefined,
        }
        if (lineIds.length > 0) {
          for (const lid of lineIds) byLineId.set(lid, patchSpec)
        } else if (ma) {
          byMa.set(ma, patchSpec)
        }
        // Dành cho lưu mẫu khách: gom theo ma_hang (bỏ PHIBT vì mỗi máy 1 tên riêng).
        if (ma && ma !== 'PHIBT') {
          tplByMa.set(ma, { ten: patchSpec.ten, gia: patchSpec.gia, dvt: patchSpec.dvt })
        }
      }
      if (byMa.size === 0 && byLineId.size === 0) {
        return NextResponse.json({ error: 'Không có dòng hàng hợp lệ' }, { status: 400 })
      }
      await applyToLines(ids, byMa, byLineId)

      // Khi kèm scope_key -> LƯU LUÔN MẪU cho khách (tên/giá/ĐVT) để kỳ sau áp nhanh.
      const scopeSave = String(body.scope_key || '').trim()
      if (scopeSave && tplByMa.size > 0) {
        const rows = [...tplByMa.entries()].map(([ma, u]) => ({
          scope_key: scopeSave, ma_hang: ma,
          ten_hang: u.ten !== undefined ? (String(u.ten).trim() || null) : null,
          don_gia: u.gia !== undefined && Number.isFinite(u.gia) ? u.gia : null,
          don_vi_tinh: u.dvt !== undefined ? (String(u.dvt).trim() || null) : null,
          updated_at: new Date().toISOString(),
        })).filter(r => r.ten_hang != null || r.don_gia != null || r.don_vi_tinh != null)
        if (rows.length) {
          const { error: eT } = await supabaseAdmin.from('soct_ten_hang_rieng').upsert(rows, { onConflict: 'scope_key,ma_hang' })
          if (eT) throw eT
        }
      }
      const touchedCount = byLineId.size > 0 ? items.length : byMa.size
      await logAudit(session, 'Sửa tên/giá/ĐVT hàng (hóa đơn)', `${touchedCount} dòng · ${ids.length} phiếu${scopeSave ? ' + lưu mẫu khách' : ''}`)

    } else if (pham_vi === 'khach') {
      const scope_key = String(body.scope_key || '').trim()

      // BULK "Lưu mẫu" hàng loạt (nhiều mã) trong 1 REQUEST -> 1 lần ghi DB, KHÔNG broadcast
      // (chỉ lưu mẫu, không đụng dữ liệu công nợ) -> hết cảnh nháy "Đang tải công nợ" N lần.
      if (Array.isArray(body.items)) {
        if (!scope_key) return NextResponse.json({ error: 'Thiếu khách' }, { status: 400 })
        const dedup = new Map<string, { scope_key: string; ma_hang: string; ten_hang: string | null; don_gia: number | null; don_vi_tinh: string | null; updated_at: string }>()
        for (const it of body.items as Record<string, unknown>[]) {
          const ma = String(it.ma_hang || '').trim()
          if (!ma || ma === 'PHIBT') continue
          const row = {
            scope_key, ma_hang: ma,
            ten_hang: it.ten_hang !== undefined ? (String(it.ten_hang).trim() || null) : null,
            don_gia: parseGia(it.don_gia) ?? null,
            don_vi_tinh: it.don_vi_tinh !== undefined ? (String(it.don_vi_tinh).trim() || null) : null,
            updated_at: new Date().toISOString(),
          }
          if (row.ten_hang != null || row.don_gia != null || row.don_vi_tinh != null) {
            dedup.set(ma, row)
          }
        }
        const rows = [...dedup.values()]
        if (rows.length) {
          const { error } = await supabaseAdmin.from('soct_ten_hang_rieng').upsert(rows, { onConflict: 'scope_key,ma_hang' })
          if (error) throw error
        }
        await logAudit(session, 'Lưu mẫu tên/giá/ĐVT khách (hàng loạt)', `${scope_key} · ${rows.length} mã`)
        return NextResponse.json({ success: true, saved: rows.length })  // KHÔNG broadcast -> không nháy
      }

      const ma_hang = String(body.ma_hang || '').trim()
      if (!scope_key || !ma_hang) return NextResponse.json({ error: 'Thiếu khách / mã hàng' }, { status: 400 })
      const { data: cur } = await supabaseAdmin.from('soct_ten_hang_rieng')
        .select('ten_hang, don_gia, don_vi_tinh').eq('scope_key', scope_key).eq('ma_hang', ma_hang).maybeSingle()
      const newTen = body.ten_hang !== undefined ? (String(body.ten_hang).trim() || null) : (cur?.ten_hang ?? null)
      const giaIn = parseGia(body.don_gia)
      const newGia = body.don_gia !== undefined ? (giaIn ?? null) : (cur?.don_gia ?? null)
      const newDvt = body.don_vi_tinh !== undefined ? (String(body.don_vi_tinh).trim() || null) : (cur?.don_vi_tinh ?? null)
      if (newTen == null && newGia == null && newDvt == null) {
        await supabaseAdmin.from('soct_ten_hang_rieng').delete().eq('scope_key', scope_key).eq('ma_hang', ma_hang)
      } else {
        const { error } = await supabaseAdmin.from('soct_ten_hang_rieng')
          .upsert({ scope_key, ma_hang, ten_hang: newTen, don_gia: newGia, don_vi_tinh: newDvt, updated_at: new Date().toISOString() }, { onConflict: 'scope_key,ma_hang' })
        if (error) throw error
      }
      // Áp NGAY vào dòng phiếu đang mở cho ĐÚNG mã hàng vừa sửa (không chỉ nhớ kỳ sau) — dùng chính
      // giá trị người dùng vừa nhập. Chặn nếu phiếu đã chuyển kế toán. ticket_ids do client gửi kèm.
      const ids: string[] = Array.isArray(body.ticket_ids) ? body.ticket_ids : []
      if (ids.length > 0) {
        const lockMsg = await lockedTickets(ids, session.id, session.role)
        if (lockMsg) return NextResponse.json({ error: lockMsg }, { status: 409 })
        const byMa = new Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>()
        byMa.set(ma_hang, {
          ten: body.ten_hang !== undefined ? String(body.ten_hang) : undefined,
          gia: parseGia(body.don_gia),
          dvt: body.don_vi_tinh !== undefined ? String(body.don_vi_tinh) : undefined,
        })
        await applyToLines(ids, byMa)
      }
      await logAudit(session, 'Lưu mẫu tên/giá/ĐVT khách', `${scope_key} · ${ma_hang}${ids.length ? ' + áp hóa đơn' : ''}`)

    } else if (pham_vi === 'ap_khach') {
      const ids: string[] = Array.isArray(body.ticket_ids) ? body.ticket_ids : []
      const scope_key = String(body.scope_key || '').trim()
      if (ids.length === 0 || !scope_key) return NextResponse.json({ error: 'Thiếu phiếu / khách' }, { status: 400 })
      const lockMsg = await lockedTickets(ids, session.id, session.role)
      if (lockMsg) return NextResponse.json({ error: lockMsg }, { status: 409 })
      const { data: tpl } = await supabaseAdmin.from('soct_ten_hang_rieng')
        .select('ma_hang, ten_hang, don_gia, don_vi_tinh').eq('scope_key', scope_key)
      const byMa = new Map<string, { ten?: string; gia?: number; thu_tu?: number; dvt?: string }>()
      for (const t of (tpl || []) as { ma_hang: string; ten_hang: string | null; don_gia: number | null; don_vi_tinh: string | null }[]) {
        byMa.set(t.ma_hang, {
          ten: t.ten_hang != null ? String(t.ten_hang) : undefined,
          gia: t.don_gia != null ? Number(t.don_gia) : undefined,
          dvt: t.don_vi_tinh != null ? String(t.don_vi_tinh) : undefined,
        })
      }
      if (byMa.size === 0) return NextResponse.json({ error: 'Khách này chưa có mẫu tên/giá nào đã lưu.' }, { status: 400 })
      await applyToLines(ids, byMa)
      await logAudit(session, 'Áp mẫu tên/giá khách', `${scope_key} · ${ids.length} phiếu`)

    } else if (pham_vi === 'reset') {
      // RESET 1 mã hàng: xóa MẪU (scope, ma_hang) + đưa dòng phiếu về tên kho NẾU mã hàng có bản ghi
      // kho. Dòng DỊCH VỤ (DVTM/DVCR… không có trong kho) -> KHÔNG đụng tên (tránh hiện mã trơ),
      // chỉ xóa mẫu để kỳ sau tự sinh lại tên chuẩn.
      const scope_key = String(body.scope_key || '').trim()
      const ma_hang = String(body.ma_hang || '').trim()
      const ids: string[] = Array.isArray(body.ticket_ids) ? body.ticket_ids : []
      if (!ma_hang) return NextResponse.json({ error: 'Thiếu mã hàng' }, { status: 400 })
      if (scope_key) await supabaseAdmin.from('soct_ten_hang_rieng').delete().eq('scope_key', scope_key).eq('ma_hang', ma_hang)
      let reverted = false
      if (ids.length > 0) {
        const { data: kho } = await supabaseAdmin.from('soct_kho_hang').select('ten_hang').eq('ma_hang', ma_hang).maybeSingle()
        if (kho?.ten_hang && String(kho.ten_hang).trim()) {
          const lockMsg = await lockedTickets(ids, session.id, session.role)
          if (lockMsg) return NextResponse.json({ error: lockMsg }, { status: 409 })
          const lineIds: string[] = Array.isArray(body.line_ids) ? body.line_ids.map(String).filter(Boolean) : []
          if (lineIds.length > 0) {
            const byLine = new Map(lineIds.map(lid => [lid, { ten: '' }]))
            await applyToLines(ids, new Map(), byLine)
          } else {
            await applyToLines(ids, new Map([[ma_hang, { ten: '' }]])) // ten '' -> ten_hang_hd = null -> hiện tên kho
          }
          reverted = true
        }
      }
      await logAudit(session, 'Reset mẫu/tên hàng', `${scope_key || '-'} · ${ma_hang}${reverted ? ' + về tên kho' : ''}`)
      await broadcastJobsChanged()
      await broadcastCongNoChanged()
      return NextResponse.json({ success: true, reverted })

    } else if (pham_vi === 'khoi_phuc_goc') {
      // KHÔI PHỤC GIÁ GỐC CÔNG NỢ tại Cột 1 (giữ lại vat_tu_goc để nếu sửa tiếp vẫn còn hoàn tác được).
      const ids: string[] = Array.isArray(body.ticket_ids) ? body.ticket_ids : []
      if (ids.length === 0) return NextResponse.json({ error: 'Thiếu phiếu' }, { status: 400 })
      const lockMsg = await lockedTickets(ids, session.id, session.role)
      if (lockMsg) return NextResponse.json({ error: lockMsg }, { status: 409 })
      const { restoredTickets, restoredLines } = await restoreVatTuSnapshot(ids, false)
      if (restoredTickets === 0) {
        return NextResponse.json({ error: 'Thẻ này chưa có bản chụp giá gốc để khôi phục.' }, { status: 400 })
      }
      await logAudit(session, 'Khôi phục giá gốc Công nợ', `${restoredTickets} phiếu · ${restoredLines} dòng`)
      await broadcastJobsChanged()
      await broadcastCongNoChanged()
      return NextResponse.json({ success: true, restoredTickets, restoredLines })

    } else {
      return NextResponse.json({ error: 'Phạm vi không hợp lệ' }, { status: 400 })
    }

    await broadcastJobsChanged()
    await broadcastCongNoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error ten-hang-rieng:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// GET ?scope_key=cum:<..>|may:<..> -> danh sách MẪU tên/giá/ĐVT đã lưu của khách/cụm.
// Dùng cho "Áp mẫu khách" ở Công nợ (nạp về client điền vào bảng trước khi đẩy Kanban).
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    const scope_key = String(new URL(request.url).searchParams.get('scope_key') || '').trim()
    if (!scope_key) return NextResponse.json({ data: [] })
    const { data, error } = await supabaseAdmin
      .from('soct_ten_hang_rieng').select('ma_hang, ten_hang, don_gia, don_vi_tinh').eq('scope_key', scope_key)
    if (error) throw error
    return NextResponse.json({ data: data || [] })
  } catch (error: unknown) {
    console.error('Error GET ten-hang-rieng:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
