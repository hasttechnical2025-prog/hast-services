import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastJobsChanged, broadcastCongNoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const BILLING_SOURCES = new Set(['thue_cpc', 'phi_bao_tri'])

type VatTuSplitRow = {
  id: string
  da_tra: boolean | null
  ma_hang: string | null
  so_luong: number | null
  don_gia: number | null
  vat: number | null
  hoa_don: boolean | null
  ten_hang_hd: string | null
  don_vi_tinh: string | null
  thu_tu: number | null
}

// POST { id_goc, lines: [{ line_id, keep_qty }] }
// TÁCH HÓA ĐƠN theo SỐ LƯỢNG từng dòng: `keep_qty` = số lượng GIỮ ở phiếu gốc (lên HĐ); phần
// còn lại (so_luong - keep_qty) CHUYỂN sang 1 PHIẾU CON MỚI ('Chưa hóa đơn' -> ở lại Công nợ).
// Có rollback sạch nếu phát sinh lỗi giữa chừng để không lệch tồn kho / để lại phiếu con rỗng.
export async function POST(request: Request) {
  let createdChildId: string | null = null
  const movedWholeIds: string[] = []
  const shrunkOriginals: { id: string; so_luong: number; thanh_tien: number }[] = []
  let origTicketId = ''

  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.cong_no')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const idGoc = String(body.id_goc || '').trim()
    const lineReq: { line_id: string; keep_qty: number }[] = Array.isArray(body.lines)
      ? (body.lines as Record<string, unknown>[]).map((x) => ({
          line_id: String(x.line_id || ''),
          keep_qty: Math.floor(Number(x.keep_qty)),
        }))
      : []
    if (!idGoc) return NextResponse.json({ error: 'Thiếu phiếu gốc' }, { status: 400 })

    // Lấy phiếu gốc + vật tư
    const { data: goc, error: e1 } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, ngay, id_khach_hang, ma_may, loai_cong_viec, report, mien_phi, ket_qua, nguon, trang_thai_hd, phieu_goc_id, soct_chi_tiet_vat_tu ( id, da_tra, ma_hang, so_luong, don_gia, vat, hoa_don, ten_hang_hd, don_vi_tinh, thu_tu )')
      .eq('id', idGoc)
      .maybeSingle()

    if (e1 || !goc) return NextResponse.json({ error: 'Không tìm thấy phiếu gốc' }, { status: 404 })
    if (goc.ket_qua !== 'Hoàn thành') {
      return NextResponse.json({ error: 'Chỉ tách được phiếu đã Hoàn thành.' }, { status: 409 })
    }
    if (goc.nguon && BILLING_SOURCES.has(goc.nguon)) {
      return NextResponse.json({ error: 'Không tách phiếu Thuê/CPC hoặc Phí bảo trì tại màn Công nợ.' }, { status: 409 })
    }
    if (!['Chưa hóa đơn', 'Đã báo giá'].includes(goc.trang_thai_hd)) {
      return NextResponse.json({ error: 'Chỉ tách được phiếu đang ở Công nợ (Chưa hóa đơn / Đã báo giá).' }, { status: 409 })
    }

    origTicketId = goc.id
    const active = ((goc.soct_chi_tiet_vat_tu || []) as VatTuSplitRow[]).filter((v) => !v.da_tra)
    const keepMap = new Map<string, number>(lineReq.map(x => [x.line_id, x.keep_qty]))

    let keptTotal = 0
    let movedTotal = 0
    const plan = active.map((v) => {
      const total = Number(v.so_luong) || 0
      const raw = keepMap.has(String(v.id)) ? Number(keepMap.get(String(v.id))) : total
      const keep = Math.max(0, Math.min(total, Number.isFinite(raw) ? raw : total))
      keptTotal += keep
      movedTotal += (total - keep)
      return { v, total, keep, move: total - keep }
    })

    if (keptTotal <= 0) return NextResponse.json({ error: 'Phải giữ lại ít nhất 1 (SL) để lên hóa đơn.' }, { status: 400 })
    if (movedTotal <= 0) return NextResponse.json({ error: 'Không có gì để tách (giữ hết số lượng).' }, { status: 400 })

    // Số phiếu con: base (bỏ hậu tố -N) + hậu tố kế tiếp (kiểm tra cả nhánh cùng gốc lẫn trùng trực tiếp).
    const base = String(goc.report || '').replace(/-\d+$/, '')
    if (!base) return NextResponse.json({ error: 'Phiếu gốc chưa có số phiếu — không tách được.' }, { status: 400 })
    const rootId = goc.phieu_goc_id || goc.id
    const [{ data: sib }, { data: samePrefix }] = await Promise.all([
      supabaseAdmin.from('soct_cong_viec').select('report').eq('phieu_goc_id', rootId),
      supabaseAdmin.from('soct_cong_viec').select('report').like('report', `${base}-%`),
    ])

    let maxSuffix = 0
    for (const s of [...((sib || []) as { report: string | null }[]), ...((samePrefix || []) as { report: string | null }[])]) {
      const m = String(s.report || '').match(new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`))
      if (m) maxSuffix = Math.max(maxSuffix, parseInt(m[1], 10))
    }
    const childReport = `${base}-${maxSuffix + 1}`

    // Tạo phiếu con
    const { data: child, error: e2 } = await supabaseAdmin
      .from('soct_cong_viec')
      .insert({
        ngay: goc.ngay,
        id_khach_hang: goc.id_khach_hang,
        ma_may: goc.ma_may || null,
        loai_cong_viec: goc.loai_cong_viec,
        so_luong: 1,
        km: 0,
        ket_qua: 'Hoàn thành',
        trang_thai_hd: 'Chưa hóa đơn',
        report: childReport,
        nguon: 'tach_hd',
        phieu_goc_id: rootId,
        mien_phi: !!goc.mien_phi,
        ghi_chu: `Tách từ phiếu ${goc.report} (phần chưa lên HĐ)`,
        created_by: session.id,
        telegram_sent: true,
      })
      .select('id, report')
      .single()
    if (e2 || !child) throw e2 || new Error('Lỗi tạo phiếu con')
    createdChildId = child.id

    // Áp dụng theo plan (tổng SL không đổi -> trigger tồn kho cân bằng 0)
    const newChildLines: Record<string, unknown>[] = []
    for (const p of plan) {
      if (p.move <= 0) continue
      const dg = Number(p.v.don_gia) || 0
      if (p.keep === 0) {
        const { error } = await supabaseAdmin
          .from('soct_chi_tiet_vat_tu')
          .update({ id_cong_viec: child.id })
          .eq('id', p.v.id)
        if (error) throw error
        movedWholeIds.push(p.v.id)
      } else {
        const { error: eu } = await supabaseAdmin
          .from('soct_chi_tiet_vat_tu')
          .update({ so_luong: p.keep, thanh_tien: dg * p.keep })
          .eq('id', p.v.id)
        if (eu) throw eu
        shrunkOriginals.push({ id: p.v.id, so_luong: p.total, thanh_tien: dg * p.total })

        newChildLines.push({
          id_cong_viec: child.id,
          ma_hang: p.v.ma_hang,
          so_luong: p.move,
          don_gia: dg,
          vat: Number(p.v.vat) || 0,
          thanh_tien: dg * p.move,
          hoa_don: false,
          ten_hang_hd: p.v.ten_hang_hd ?? null,
          don_vi_tinh: p.v.don_vi_tinh ?? null,
          thu_tu: p.v.thu_tu ?? 0,
        })
      }
    }
    if (newChildLines.length > 0) {
      const { error: ei } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(newChildLines)
      if (ei) throw ei
    }

    await logAudit(session, 'Tách hóa đơn', `${goc.report} → giữ SL ${keptTotal} lên HĐ, tách SL ${movedTotal} sang ${childReport}`)
    await broadcastJobsChanged()
    await broadcastCongNoChanged()
    return NextResponse.json({ success: true, child_id: child.id, child_report: childReport, moved_qty: movedTotal })
  } catch (error: unknown) {
    // Rollback an toàn nếu lỗi xảy ra giữa chừng (đảm bảo tồn kho + dòng vật tư trở lại nguyên vẹn)
    try {
      if (movedWholeIds.length > 0 && origTicketId) {
        await supabaseAdmin
          .from('soct_chi_tiet_vat_tu')
          .update({ id_cong_viec: origTicketId })
          .in('id', movedWholeIds)
      }
      for (const s of shrunkOriginals) {
        await supabaseAdmin
          .from('soct_chi_tiet_vat_tu')
          .update({ so_luong: s.so_luong, thanh_tien: s.thanh_tien })
          .eq('id', s.id)
      }
      if (createdChildId) {
        await supabaseAdmin.from('soct_chi_tiet_vat_tu').delete().eq('id_cong_viec', createdChildId)
        await supabaseAdmin.from('soct_cong_viec').delete().eq('id', createdChildId)
      }
    } catch (rbErr) {
      console.error('Rollback tach-hoa-don failed:', rbErr)
    }

    console.error('Error tach-hoa-don:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi tách hóa đơn' },
      { status: 500 }
    )
  }
}
