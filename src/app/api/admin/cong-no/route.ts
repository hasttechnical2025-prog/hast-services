import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastCongNoChanged, broadcastJobsChanged } from '@/lib/realtime'
import { ensureVatTuSnapshot } from '@/lib/vat-tu-snapshot'
import { errMsg } from '@/lib/err-msg'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const CONG_NO_STATES = ['Chưa hóa đơn', 'Đã báo giá'] as const
const BILLING_SOURCES = new Set(['thue_cpc', 'phi_bao_tri'])

type VatTuDb = {
  id: string
  da_tra: boolean | null
  ma_hang: string | null
  so_luong: number | null
  don_gia: number | null
  vat: number | null
  don_vi_tinh: string | null
  ten_hang_hd: string | null
  soct_kho_hang?: { ten_hang: string | null } | { ten_hang: string | null }[] | null
  ten_hd?: string | null
}

type TicketDb = {
  id: string
  ngay: string
  report: string | null
  ma_may: string | null
  loai_cong_viec: string | null
  trang_thai_hd: string
  mien_phi: boolean | null
  nguon: string | null
  id_khach_hang: string
  soct_khach_hang?: unknown
  soct_chi_tiet_vat_tu?: VatTuDb[]
}

function khoTen(rel: VatTuDb['soct_kho_hang']): string | null {
  if (!rel) return null
  if (Array.isArray(rel)) return rel[0]?.ten_hang ?? null
  return rel.ten_hang ?? null
}

// Danh sách phiếu công nợ: Hoàn thành, có số phiếu, đang ở 'Chưa hóa đơn' hoặc 'Đã báo giá'.
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.cong_no')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll<TicketDb>((from, to) => supabaseAdmin
      .from('soct_cong_viec')
      .select(`id, ngay, report, ma_may, loai_cong_viec, trang_thai_hd, mien_phi, nguon, id_khach_hang,
        soct_khach_hang ( ten_khach_hang, dia_chi, model, ma_may, ma_khach_cum, soct_khach_cum ( ma_khach_hang, ten_khach_hang, dia_chi ) ),
        soct_chi_tiet_vat_tu ( id, da_tra, ma_hang, so_luong, don_gia, vat, don_vi_tinh, ten_hang_hd, soct_kho_hang ( ten_hang ) )`)
      .eq('ket_qua', 'Hoàn thành')
      .not('report', 'is', null)
      .neq('report', '')
      .in('trang_thai_hd', [...CONG_NO_STATES])
      .order('ngay', { ascending: true })
      .range(from, to))

    // LỌC ĐỘNG:
    //  - Bỏ phiếu nguồn billing tự động (thue_cpc / phi_bao_tri) phòng trường hợp dữ liệu cũ.
    //  - Bỏ phiếu ĐÃ TRẢ KHO TOÀN BỘ (có ≥1 dòng vật tư và MỌI dòng đều da_tra).
    const filtered = (data || []).filter((t) => {
      if (t.nguon && BILLING_SOURCES.has(t.nguon)) return false
      const lines = t.soct_chi_tiet_vat_tu || []
      return !(lines.length >= 1 && lines.every((v) => v.da_tra))
    })

    for (const t of filtered) {
      for (const v of (t.soct_chi_tiet_vat_tu || [])) {
        v.ten_hd = v.ten_hang_hd || khoTen(v.soct_kho_hang) || v.ma_hang
      }
    }

    return NextResponse.json({ data: filtered })
  } catch (error: unknown) {
    console.error('Error fetching cong no:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

type LineEditInput = {
  line_id?: string
  don_gia?: number | string
  vat?: number | string
  don_vi_tinh?: string
  ten_hang_hd?: string | null
}

// Cập nhật trạng thái hóa đơn / lưu giá từ popup Báo giá cho phiếu đang ở Công nợ.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.cong_no')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const rawIds: unknown = body.ids
    const trang_thai_hd: string | undefined = body.trang_thai_hd
    const line_edits: LineEditInput[] | undefined = Array.isArray(body.line_edits) ? body.line_edits : undefined
    const action: string | undefined = body.action

    const uniqueIds = Array.isArray(rawIds)
      ? [...new Set(rawIds.map(x => String(x || '').trim()).filter(Boolean))]
      : []
    if (uniqueIds.length === 0) return NextResponse.json({ error: 'Chưa chọn phiếu' }, { status: 400 })

    // Kiểm tra CHẶT trạng thái hiện tại của mọi phiếu được chọn (chống ghi đè phiếu đã sang Kanban / đã xuất HĐ / đã thanh toán).
    const { data: ticketsCheck, error: tErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, report, ket_qua, trang_thai_hd, nguon, soct_chi_tiet_vat_tu ( id, da_tra, don_gia, vat )')
      .in('id', uniqueIds)
    if (tErr) throw tErr

    type CheckTicket = {
      id: string
      report: string | null
      ket_qua: string | null
      trang_thai_hd: string
      nguon: string | null
      soct_chi_tiet_vat_tu?: { id: string; da_tra: boolean | null; don_gia: number | null; vat: number | null }[]
    }
    const foundTickets = (ticketsCheck || []) as CheckTicket[]
    if (foundTickets.length !== uniqueIds.length) {
      return NextResponse.json({ error: 'Có phiếu không còn tồn tại trong hệ thống. Vui lòng tải lại.' }, { status: 404 })
    }

    const allowedCurrent = new Set<string>(CONG_NO_STATES)
    const invalidTickets = foundTickets.filter(
      t => t.ket_qua !== 'Hoàn thành' || !allowedCurrent.has(t.trang_thai_hd) || (t.nguon && BILLING_SOURCES.has(t.nguon))
    )
    if (invalidTickets.length > 0) {
      const reps = invalidTickets.map(t => t.report || t.id.slice(0, 6)).slice(0, 5).join(', ')
      return NextResponse.json(
        { error: `Có phiếu đã chuyển sang Kanban hoặc không còn ở Công nợ (${reps}${invalidTickets.length > 5 ? '…' : ''}). Vui lòng tải lại.` },
        { status: 409 }
      )
    }

    // ===== CHẾ ĐỘ 1: CHỈ LƯU GIÁ TỪ POPUP BÁO GIÁ =====
    if (action === 'luu_gia') {
      if (!line_edits || line_edits.length === 0) {
        return NextResponse.json({ error: 'Không có dòng giá nào để lưu' }, { status: 400 })
      }
      const idSet = new Set<string>(uniqueIds)
      const lineIds = line_edits.map(e => String(e.line_id || '').trim()).filter(Boolean)
      const { data: curLines, error: lErr } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .select('id, id_cong_viec, so_luong, da_tra')
        .in('id', lineIds)
      if (lErr) throw lErr

      type CurLine = { id: string; id_cong_viec: string; so_luong: number | null; da_tra: boolean | null }
      const lineById = new Map<string, CurLine>(
        ((curLines || []) as CurLine[])
          .filter(l => idSet.has(l.id_cong_viec) && !l.da_tra)
          .map(l => [l.id, l])
      )

      let savedLines = 0
      for (const e of line_edits) {
        const lid = String(e.line_id || '').trim()
        const cur = lineById.get(lid)
        if (!cur) continue

        const giaRaw = Number(e.don_gia)
        if (!Number.isFinite(giaRaw) || giaRaw < 0) {
          return NextResponse.json({ error: 'Đơn giá không hợp lệ (phải ≥ 0).' }, { status: 400 })
        }
        const gia = roundDec(giaRaw, INVOICE_MAX_DECIMALS)
        const sl = Number(cur.so_luong) || 0
        const upd: Record<string, unknown> = { don_gia: gia, thanh_tien: gia * sl }
        if (e.vat !== undefined) {
          const vat = Number(e.vat)
          if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
            return NextResponse.json({ error: 'Thuế suất VAT không hợp lệ (0–100%).' }, { status: 400 })
          }
          upd.vat = vat
        }
        if (e.don_vi_tinh !== undefined) upd.don_vi_tinh = String(e.don_vi_tinh || '').trim() || 'Cái'

        const { error: uErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').update(upd).eq('id', lid)
        if (uErr) throw uErr
        savedLines++
      }

      await logAudit(session, 'Lưu giá báo giá vào phiếu Công nợ', `${uniqueIds.length} phiếu · ${savedLines} dòng`)
      await broadcastCongNoChanged()
      return NextResponse.json({ success: true, saved: savedLines })
    }

    // ===== CHẾ ĐỘ 2: ĐỔI TRẠNG THÁI HÓA ĐƠN =====
    if (!trang_thai_hd || !['Chưa hóa đơn', 'Đã báo giá', 'Chờ xuất HĐ'].includes(trang_thai_hd)) {
      return NextResponse.json({ error: 'Trạng thái không hợp lệ' }, { status: 400 })
    }

    // Khi đẩy sang Kanban ('Chờ xuất HĐ'):
    //  1) CHẶN cứng nếu lô đẩy lẫn nhiều mức thuế suất VAT khác nhau (1 hóa đơn chỉ được 1 thuế suất).
    //     Dòng giá 0đ & VAT 0% (chưa nhập giá/VAT) không tính là thuế suất xung đột.
    //  2) Chụp bản gốc vật tư (vat_tu_goc) 1 lần duy nhất trước khi vào Kanban.
    if (trang_thai_hd === 'Chờ xuất HĐ') {
      const vatSet = new Set<number>()
      for (const t of foundTickets) {
        for (const v of (t.soct_chi_tiet_vat_tu || [])) {
          if (v.da_tra) continue
          const dg = Number(v.don_gia) || 0
          const vt = Number(v.vat) || 0
          if (dg > 0 || vt > 0) vatSet.add(vt)
        }
      }
      if (vatSet.size > 1) {
        const rates = [...vatSet].sort((a, b) => a - b).map(v => `${v}%`).join(', ')
        return NextResponse.json(
          { error: `Lô đẩy đang lẫn nhiều mức thuế suất VAT (${rates}). Vui lòng bỏ tick để đẩy thành từng lô riêng theo mỗi mức VAT.` },
          { status: 400 }
        )
      }
      await ensureVatTuSnapshot(uniqueIds)
    }

    // "Lô đẩy Kanban": đẩy nhóm phiếu lên Kanban (-> 'Chờ xuất HĐ') đóng dấu cùng 1 hd_lo.
    // Chuyển qua lại giữa 'Chưa hóa đơn' / 'Đã báo giá' -> giữ hd_lo = null.
    const updates: Record<string, unknown> = { trang_thai_hd }
    if (trang_thai_hd === 'Chờ xuất HĐ') updates.hd_lo = `lo_${randomUUID()}`
    else updates.hd_lo = null

    const { data: updatedRows, error } = await supabaseAdmin
      .from('soct_cong_viec')
      .update(updates)
      .in('id', uniqueIds)
      .eq('ket_qua', 'Hoàn thành')
      .in('trang_thai_hd', [...CONG_NO_STATES])
      .select('id')
    if (error) throw error

    const updatedIds = (updatedRows || []).map((r: { id: string }) => r.id)
    if (updatedIds.length === 0) {
      return NextResponse.json({ error: 'Các phiếu đã thay đổi trạng thái trước đó. Vui lòng tải lại.' }, { status: 409 })
    }

    // Đồng bộ cờ hoa_don = false (chưa xuất hóa đơn chính thức)
    await supabaseAdmin
      .from('soct_chi_tiet_vat_tu')
      .update({ hoa_don: false })
      .in('id_cong_viec', updatedIds)

    await logAudit(session, 'Cập nhật trạng thái hóa đơn', `${updatedIds.length} phiếu → ${trang_thai_hd}`)
    await broadcastCongNoChanged()
    if (trang_thai_hd === 'Chờ xuất HĐ') await broadcastJobsChanged()
    return NextResponse.json({ success: true, count: updatedIds.length })
  } catch (error: unknown) {
    console.error('Error updating cong no status:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
