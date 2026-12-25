import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { KH_NUMERIC_FIELDS, KH_TEXT_FIELDS } from '@/lib/thue-cpc'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import { broadcastThueCpcChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const LOAI_HD_BILLING = ['Máy thuê', 'Máy CPC']

const BILLING_SELECT =
  'id, ten_khach_hang, dia_chi, ma_may, serial, model, hang, loai_hd, ' +
  'may_mau, counter_online, phi_thue_thang, don_gia_bw, don_gia_mau, dinh_muc_mien_phi_bw, dinh_muc_mien_phi_mau, ' +
  'cam_ket_toi_thieu_bw, cam_ket_toi_thieu_mau, vat_thue_cpc, trach_nhiem_ky_thuat, ' +
  'ten_doi_tac_ky_thuat, ngay_chot_so, chot_so_ngay, chot_so_cuoi_thang, kieu_ky, ten_may_hd, vi_tri_dat_may, nguoi_lien_he, email, ngay_lap_may, ngay_het_han_hdbt, nv_kinh_doanh, id_hop_dong_khung, ' +
  'ma_so_thue, email_ke_toan, ma_khach_cum, soct_khach_cum ( dia_chi, ma_so_thue, email_ke_toan )'

// GET: danh sách máy loai_hd IN ('Máy thuê','Máy CPC') kèm toàn bộ field billing
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll((from, to) =>
      supabaseAdmin
        .from('soct_khach_hang')
        .select(BILLING_SELECT)
        .in('loai_hd', LOAI_HD_BILLING)
        .order('ten_khach_hang')
        .range(from, to)
    )

    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching thue-cpc customers:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: cập nhật field billing / gán-bỏ gán HĐ khung cho 1 máy. Chỉ đụng field billing, không đụng field khác.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID khách hàng' }, { status: 400 })

    const updates: Record<string, unknown> = {}
    for (const k of KH_NUMERIC_FIELDS) {
      if (body[k] === undefined) continue
      const raw = body[k]
      if (raw === '' || raw === null) {
        updates[k] = null
      } else {
        const num = parseFloat(String(raw))
        if (!Number.isFinite(num) || num < 0) {
          return NextResponse.json({ error: `Giá trị ${k} không hợp lệ (phải ≥ 0)` }, { status: 400 })
        }
        if (k === 'vat_thue_cpc' && num > 100) {
          return NextResponse.json({ error: 'Thuế suất VAT phải trong khoảng 0–100%' }, { status: 400 })
        }
        const isPriceField = k === 'phi_thue_thang' || k === 'don_gia_bw' || k === 'don_gia_mau'
        updates[k] = isPriceField ? roundDec(num, INVOICE_MAX_DECIMALS) : num
      }
    }
    for (const k of KH_TEXT_FIELDS) {
      if (body[k] === undefined) continue
      const v = body[k]
      updates[k] = v === '' || v === null ? null : String(v).trim()
    }
    if (body.ngay_lap_may !== undefined) updates.ngay_lap_may = body.ngay_lap_may === '' ? null : body.ngay_lap_may
    if (body.ngay_het_han_hdbt !== undefined) {
      updates.ngay_het_han_hdbt = body.ngay_het_han_hdbt === '' ? null : body.ngay_het_han_hdbt
    }
    if (body.id_hop_dong_khung !== undefined) {
      updates.id_hop_dong_khung = body.id_hop_dong_khung === '' ? null : body.id_hop_dong_khung
    }
    if (body.chot_so_ngay !== undefined) {
      const raw = body.chot_so_ngay
      if (raw === '' || raw == null) {
        updates.chot_so_ngay = null
      } else {
        const d = parseInt(String(raw), 10)
        updates.chot_so_ngay = Number.isFinite(d) && d >= 1 && d <= 31 ? d : null
      }
    }
    if (body.chot_so_cuoi_thang !== undefined) updates.chot_so_cuoi_thang = !!body.chot_so_cuoi_thang
    if (body.kieu_ky !== undefined) updates.kieu_ky = body.kieu_ky === 'tu_den' ? 'tu_den' : 'thang'
    if (body.may_mau !== undefined) updates.may_mau = !!body.may_mau
    if (body.counter_online !== undefined) updates.counter_online = !!body.counter_online

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Không có dữ liệu cập nhật' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_khach_hang')
      .update(updates)
      .eq('id', id)
      .in('loai_hd', LOAI_HD_BILLING)
      .select(BILLING_SELECT)
      .single()

    if (error) throw error
    const rec = data as unknown as { ten_khach_hang?: string | null; ma_may?: string | null }
    await logAudit(
      session,
      'Cập nhật đơn giá Thuê/CPC',
      `${rec.ma_may || id} · ${rec.ten_khach_hang || ''}`.trim()
    )
    await broadcastThueCpcChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating thue-cpc customer:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
