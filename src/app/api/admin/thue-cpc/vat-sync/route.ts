import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastThueCpcChanged } from '@/lib/realtime'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const THUE_CPC_TYPES = ['Máy thuê', 'Máy CPC']

/**
 * GET: Thống kê số máy Thuê/CPC & Hợp đồng khung đang gắn cứng mức VAT (mặc định kiểm tra 8%),
 * số đang theo mặc định hệ thống (NULL), và số đang đặt mức riêng khác.
 */
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ Admin được phép truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const targetVatRaw = searchParams.get('fromVat')
    const targetVat = targetVatRaw != null && targetVatRaw !== '' ? Number(targetVatRaw) : 8
    const matchVat = Number.isFinite(targetVat) ? targetVat : 8

    const [mayRes, khungRes] = await Promise.all([
      supabaseAdmin
        .from('soct_khach_hang')
        .select('id, vat_thue_cpc')
        .in('loai_hd', THUE_CPC_TYPES),
      supabaseAdmin
        .from('soct_thue_cpc_hop_dong_khung')
        .select('id, vat_thue_cpc'),
    ])
    if (mayRes.error) throw mayRes.error
    if (khungRes.error) throw khungRes.error

    const countStats = (rows: Array<{ vat_thue_cpc: number | null }>) => {
      let atTarget = 0
      let followingDefault = 0
      let otherCustom = 0
      for (const r of rows) {
        if (r.vat_thue_cpc == null) followingDefault++
        else if (Math.abs(Number(r.vat_thue_cpc) - matchVat) < 1e-6) atTarget++
        else otherCustom++
      }
      return { total: rows.length, atTarget, followingDefault, otherCustom }
    }

    return NextResponse.json({
      data: {
        fromVat: matchVat,
        machines: countStats((mayRes.data || []) as Array<{ vat_thue_cpc: number | null }>),
        khung: countStats((khungRes.data || []) as Array<{ vat_thue_cpc: number | null }>),
      },
    })
  } catch (error) {
    console.error('Error checking thue-cpc vat stats:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

/**
 * POST: Chuyển các máy Thuê/CPC & Hợp đồng khung đang gắn cứng `fromVat` (mặc định 8%)
 * sang NULL (= tự động theo thuế VAT mặc định hệ thống theo kỳ bảng kê).
 * KHÔNG đụng các máy/khung có mức riêng khác (0%, 5%...) và KHÔNG đụng bảng kê lịch sử.
 */
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ Admin được phép thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as { fromVat?: unknown }
    const fromVat = body.fromVat != null && body.fromVat !== '' ? Number(body.fromVat) : 8
    if (!Number.isFinite(fromVat) || fromVat < 0 || fromVat > 100) {
      return NextResponse.json({ error: 'Mức thuế nguồn không hợp lệ (0–100%)' }, { status: 400 })
    }

    const [mayUpd, khungUpd] = await Promise.all([
      supabaseAdmin
        .from('soct_khach_hang')
        .update({ vat_thue_cpc: null })
        .in('loai_hd', THUE_CPC_TYPES)
        .eq('vat_thue_cpc', fromVat)
        .select('id'),
      supabaseAdmin
        .from('soct_thue_cpc_hop_dong_khung')
        .update({ vat_thue_cpc: null })
        .eq('vat_thue_cpc', fromVat)
        .select('id'),
    ])
    if (mayUpd.error) throw mayUpd.error
    if (khungUpd.error) throw khungUpd.error

    const updatedMachines = (mayUpd.data || []).length
    const updatedKhung = (khungUpd.data || []).length

    await logAudit(
      session,
      'Chuyển VAT Thuê/CPC sang mặc định hệ thống',
      `Từ ${fromVat}% → Theo mặc định: ${updatedMachines} máy Thuê/CPC, ${updatedKhung} HĐ khung`,
    )
    await broadcastThueCpcChanged()

    return NextResponse.json({
      success: true,
      updatedMachines,
      updatedKhung,
    })
  } catch (error) {
    console.error('Error syncing thue-cpc vat to default:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
