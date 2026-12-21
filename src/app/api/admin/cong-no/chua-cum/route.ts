import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const BILLING_SOURCES = new Set(['thue_cpc', 'phi_bao_tri'])

type ChuaCumRow = {
  id: string
  id_khach_hang: string | null
  nguon: string | null
  soct_khach_hang?: {
    ten_khach_hang: string | null
    dia_chi: string | null
    ma_may: string | null
    ma_khach_cum: string | null
  } | {
    ten_khach_hang: string | null
    dia_chi: string | null
    ma_may: string | null
    ma_khach_cum: string | null
  }[] | null
  soct_chi_tiet_vat_tu?: { da_tra: boolean | null }[]
}

// GET: các ĐIỂM MÁY đang có công nợ nhưng CHƯA gán khách cụm (ma_khach_cum null).
// Dùng cho chuông cảnh báo admin-only -> nhắc gán cụm để gom công nợ đúng.
export async function GET() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll<ChuaCumRow>((from, to) => supabaseAdmin
      .from('soct_cong_viec')
      .select(`id, id_khach_hang, nguon,
        soct_khach_hang ( ten_khach_hang, dia_chi, ma_may, ma_khach_cum ),
        soct_chi_tiet_vat_tu ( da_tra )`)
      .eq('ket_qua', 'Hoàn thành')
      .not('report', 'is', null)
      .neq('report', '')
      .in('trang_thai_hd', ['Chưa hóa đơn', 'Đã báo giá'])
      .range(from, to))

    const map = new Map<string, { id_khach_hang: string; ten_khach_hang: string; dia_chi: string; ma_may: string | null; so_phieu: number }>()
    for (const t of (data || [])) {
      if (t.nguon && BILLING_SOURCES.has(t.nguon)) continue
      const lines = t.soct_chi_tiet_vat_tu || []
      if (lines.length >= 1 && lines.every((v) => v.da_tra)) continue
      const kh = Array.isArray(t.soct_khach_hang) ? t.soct_khach_hang[0] : t.soct_khach_hang
      if (!kh || kh.ma_khach_cum) continue
      const key = t.id_khach_hang
      if (!key) continue
      const cur = map.get(key)
      if (cur) cur.so_phieu++
      else map.set(key, {
        id_khach_hang: key,
        ten_khach_hang: kh.ten_khach_hang || '(không tên)',
        dia_chi: kh.dia_chi || '',
        ma_may: kh.ma_may || null,
        so_phieu: 1,
      })
    }

    const items = Array.from(map.values()).sort((a, b) => b.so_phieu - a.so_phieu)
    return NextResponse.json({ count: items.length, items })
  } catch (error: unknown) {
    console.error('Error fetching cong-no chua-cum:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}
