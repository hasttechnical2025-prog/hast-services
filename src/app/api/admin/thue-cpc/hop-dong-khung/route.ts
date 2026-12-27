import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastThueCpcChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type MayInKhung = {
  id: string
  ten_khach_hang: string | null
  ma_may: string | null
  model: string | null
  id_hop_dong_khung: string | null
  phi_thue_thang: number | null
}

type KhungRow = {
  id: string
  ten_hop_dong: string
  phi_co_ban: number | null
  vat_thue_cpc: number | null
  ghi_chu: string | null
  don_gia_bw: number | null
  don_gia_mau: number | null
  mien_phi_bw: number | null
  mien_phi_mau: number | null
  card_reader: number | null
  ten_dv_thue_may: string | null
  ten_dv_dau_doc: string | null
  created_at: string | null
}

// GET: danh sách hợp đồng khung kèm danh sách máy đã gán
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { data: khung, error } = await supabaseAdmin
      .from('soct_thue_cpc_hop_dong_khung')
      .select('id, ten_hop_dong, phi_co_ban, vat_thue_cpc, ghi_chu, don_gia_bw, don_gia_mau, mien_phi_bw, mien_phi_mau, card_reader, ten_dv_thue_may, ten_dv_dau_doc, created_at')
      .order('created_at', { ascending: false })
    if (error) throw error

    const { data: mays, error: mErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ten_khach_hang, ma_may, model, id_hop_dong_khung, phi_thue_thang')
      .not('id_hop_dong_khung', 'is', null)
      .order('ten_khach_hang')
    if (mErr) throw mErr

    const byKhung = new Map<string, MayInKhung[]>()
    for (const m of (mays || []) as MayInKhung[]) {
      if (!m.id_hop_dong_khung) continue
      const arr = byKhung.get(m.id_hop_dong_khung) || []
      arr.push(m)
      byKhung.set(m.id_hop_dong_khung, arr)
    }

    const data = ((khung || []) as KhungRow[]).map(k => ({ ...k, mays: byKhung.get(k.id) || [] }))
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching hop-dong-khung:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: tạo mới hợp đồng khung
export async function POST(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const ten = String(body.ten_hop_dong || '').trim()
    if (!ten) return NextResponse.json({ error: 'Thiếu tên hợp đồng' }, { status: 400 })

    const vatRaw = body.vat_thue_cpc
    const vat =
      vatRaw === '' || vatRaw == null
        ? null
        : parseFloat(String(vatRaw))
    if (vat !== null && (!Number.isFinite(vat) || vat < 0 || vat > 100)) {
      return NextResponse.json({ error: 'Thuế suất VAT phải trong khoảng 0–100%' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_thue_cpc_hop_dong_khung')
      .insert({
        ten_hop_dong: ten,
        phi_co_ban: roundDec(Math.max(0, parseFloat(String(body.phi_co_ban || 0)) || 0), INVOICE_MAX_DECIMALS),
        vat_thue_cpc: vat,
        don_gia_bw: roundDec(Math.max(0, parseFloat(String(body.don_gia_bw || 0)) || 0), INVOICE_MAX_DECIMALS),
        don_gia_mau: roundDec(Math.max(0, parseFloat(String(body.don_gia_mau || 0)) || 0), INVOICE_MAX_DECIMALS),
        mien_phi_bw: Math.max(0, parseInt(String(body.mien_phi_bw || 0), 10) || 0),
        mien_phi_mau: Math.max(0, parseInt(String(body.mien_phi_mau || 0), 10) || 0),
        card_reader: roundDec(Math.max(0, parseFloat(String(body.card_reader || 0)) || 0), INVOICE_MAX_DECIMALS),
        ten_dv_thue_may: String(body.ten_dv_thue_may || '').trim() || null,
        ten_dv_dau_doc: String(body.ten_dv_dau_doc || '').trim() || null,
        ghi_chu: String(body.ghi_chu || '').trim() || null,
      })
      .select()
      .single()

    if (error) throw error
    await logAudit(session, 'Tạo hợp đồng khung Thuê/CPC', ten)
    await broadcastThueCpcChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error creating hop-dong-khung:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: cập nhật hợp đồng khung
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID hợp đồng' }, { status: 400 })

    const updates: Record<string, unknown> = {}
    if (body.ten_hop_dong !== undefined) {
      const ten = String(body.ten_hop_dong || '').trim()
      if (!ten) return NextResponse.json({ error: 'Tên hợp đồng không được để trống' }, { status: 400 })
      updates.ten_hop_dong = ten
    }
    if (body.phi_co_ban !== undefined) updates.phi_co_ban = roundDec(Math.max(0, parseFloat(String(body.phi_co_ban || 0)) || 0), INVOICE_MAX_DECIMALS)
    if (body.vat_thue_cpc !== undefined) {
      if (body.vat_thue_cpc === '' || body.vat_thue_cpc === null) {
        updates.vat_thue_cpc = null
      } else {
        const vat = parseFloat(String(body.vat_thue_cpc))
        if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
          return NextResponse.json({ error: 'Thuế suất VAT phải trong khoảng 0–100%' }, { status: 400 })
        }
        updates.vat_thue_cpc = vat
      }
    }
    if (body.don_gia_bw !== undefined) updates.don_gia_bw = roundDec(Math.max(0, parseFloat(String(body.don_gia_bw || 0)) || 0), INVOICE_MAX_DECIMALS)
    if (body.don_gia_mau !== undefined) updates.don_gia_mau = roundDec(Math.max(0, parseFloat(String(body.don_gia_mau || 0)) || 0), INVOICE_MAX_DECIMALS)
    if (body.mien_phi_bw !== undefined) updates.mien_phi_bw = Math.max(0, parseInt(String(body.mien_phi_bw || 0), 10) || 0)
    if (body.mien_phi_mau !== undefined) updates.mien_phi_mau = Math.max(0, parseInt(String(body.mien_phi_mau || 0), 10) || 0)
    if (body.card_reader !== undefined) updates.card_reader = roundDec(Math.max(0, parseFloat(String(body.card_reader || 0)) || 0), INVOICE_MAX_DECIMALS)
    if (body.ten_dv_thue_may !== undefined) updates.ten_dv_thue_may = String(body.ten_dv_thue_may || '').trim() || null
    if (body.ten_dv_dau_doc !== undefined) updates.ten_dv_dau_doc = String(body.ten_dv_dau_doc || '').trim() || null
    if (body.ghi_chu !== undefined) updates.ghi_chu = String(body.ghi_chu || '').trim() || null

    const { data, error } = await supabaseAdmin
      .from('soct_thue_cpc_hop_dong_khung')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error
    const rec = data as KhungRow
    await logAudit(session, 'Cập nhật hợp đồng khung Thuê/CPC', rec.ten_hop_dong || id)
    await broadcastThueCpcChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating hop-dong-khung:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE ?id : xóa khung (FK trên soct_khach_hang tự SET NULL)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id hợp đồng' }, { status: 400 })

    const { data: existing } = await supabaseAdmin
      .from('soct_thue_cpc_hop_dong_khung')
      .select('ten_hop_dong')
      .eq('id', id)
      .maybeSingle()

    const { error } = await supabaseAdmin.from('soct_thue_cpc_hop_dong_khung').delete().eq('id', id)
    if (error) throw error
    await logAudit(session, 'Xóa hợp đồng khung Thuê/CPC', existing?.ten_hop_dong || id)
    await broadcastThueCpcChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting hop-dong-khung:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
