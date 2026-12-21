import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { kyTruoc } from '@/lib/thue-cpc'
import { broadcastThueCpcChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const LOAI_HD_BILLING = ['Máy thuê', 'Máy CPC']

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type CounterDbRow = {
  id_khach_hang: string
  thang_nam: string
  so_bw: number | null
  so_mau: number | null
  ghi_chu: string | null
}

type MayRow = {
  id: string
  ten_khach_hang: string | null
  ma_may: string | null
  serial: string | null
  model: string | null
  loai_hd: string | null
  may_mau: boolean | null
  counter_online: boolean | null
  vi_tri_dat_may: string | null
  trach_nhiem_ky_thuat: string | null
  ten_doi_tac_ky_thuat: string | null
  ngay_chot_so: string | null
  chot_so_ngay: number | null
  chot_so_cuoi_thang: boolean | null
  id_hop_dong_khung: string | null
  nv_kinh_doanh: string | null
  phi_thue_thang: number | null
  don_gia_bw: number | null
  don_gia_mau: number | null
  dinh_muc_mien_phi_bw: number | null
  dinh_muc_mien_phi_mau: number | null
  cam_ket_toi_thieu_bw: number | null
  cam_ket_toi_thieu_mau: number | null
  vat_thue_cpc: number | null
}

// GET ?thang_nam=YYYY-MM : danh sách máy billing + counter kỳ này & kỳ trước (đầu kỳ tham khảo)
export async function GET(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const thang_nam = searchParams.get('thang_nam') || ''
    if (!/^\d{4}-\d{2}$/.test(thang_nam)) {
      return NextResponse.json({ error: 'Tháng không hợp lệ (YYYY-MM)' }, { status: 400 })
    }
    const prev = kyTruoc(thang_nam)

    const [mays, counters] = await Promise.all([
      selectAll<MayRow>((from, to) =>
        supabaseAdmin
          .from('soct_khach_hang')
          .select('id, ten_khach_hang, ma_may, serial, model, loai_hd, may_mau, counter_online, vi_tri_dat_may, trach_nhiem_ky_thuat, ten_doi_tac_ky_thuat, ngay_chot_so, chot_so_ngay, chot_so_cuoi_thang, id_hop_dong_khung, nv_kinh_doanh, phi_thue_thang, don_gia_bw, don_gia_mau, dinh_muc_mien_phi_bw, dinh_muc_mien_phi_mau, cam_ket_toi_thieu_bw, cam_ket_toi_thieu_mau, vat_thue_cpc')
          .in('loai_hd', LOAI_HD_BILLING)
          .order('ten_khach_hang')
          .range(from, to)
      ),
      selectAll<CounterDbRow>((from, to) =>
        supabaseAdmin
          .from('soct_thue_cpc_counter')
          .select('id_khach_hang, thang_nam, so_bw, so_mau, ghi_chu')
          .in('thang_nam', [thang_nam, prev])
          .range(from, to)
      ),
    ])

    const thisMap = new Map<string, CounterDbRow>()
    const prevMap = new Map<string, CounterDbRow>()
    for (const c of counters) {
      if (c.thang_nam === thang_nam) thisMap.set(c.id_khach_hang, c)
      else prevMap.set(c.id_khach_hang, c)
    }

    const rows = mays.map(m => ({
      ...m,
      so_bw: thisMap.get(m.id)?.so_bw ?? null,
      so_mau: thisMap.get(m.id)?.so_mau ?? null,
      ghi_chu: thisMap.get(m.id)?.ghi_chu ?? '',
      so_bw_truoc: prevMap.get(m.id)?.so_bw ?? null,
      so_mau_truoc: prevMap.get(m.id)?.so_mau ?? null,
    }))

    return NextResponse.json({ data: { thang_nam, prev, rows } })
  } catch (error: unknown) {
    console.error('Error fetching thue-cpc counters:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

type CounterInput = {
  id_khach_hang?: string
  so_bw?: unknown
  so_mau?: unknown
  ghi_chu?: unknown
}

function toCounterInt(v: unknown): number | null {
  if (v === '' || v === null || v === undefined) return null
  const n = parseInt(String(v), 10)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

// POST: upsert counter 1 máy HOẶC hàng loạt { thang_nam, items: [...] } (tiết kiệm request & broadcast).
export async function POST(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as {
      thang_nam?: string
      id_khach_hang?: string
      so_bw?: unknown
      so_mau?: unknown
      ghi_chu?: unknown
      items?: CounterInput[]
    }
    const thang_nam = String(body.thang_nam || '').trim()
    if (!/^\d{4}-\d{2}$/.test(thang_nam)) {
      return NextResponse.json({ error: 'Tháng không hợp lệ (YYYY-MM)' }, { status: 400 })
    }

    // Chế độ batch: lưu nhiều máy trong 1 lần gọi
    if (Array.isArray(body.items)) {
      const dedup = new Map<string, CounterInput>()
      for (const it of body.items) {
        const id = String(it?.id_khach_hang || '').trim()
        if (id) dedup.set(id, it)
      }
      if (dedup.size === 0) {
        return NextResponse.json({ error: 'Không có dòng counter nào để lưu' }, { status: 400 })
      }
      const payload = [...dedup.entries()].map(([id_khach_hang, it]) => ({
        id_khach_hang,
        thang_nam,
        so_bw: toCounterInt(it.so_bw),
        so_mau: toCounterInt(it.so_mau),
        ghi_chu: it.ghi_chu === '' || it.ghi_chu == null ? null : String(it.ghi_chu).trim(),
        nguoi_nhap: session.id,
      }))
      const { data, error } = await supabaseAdmin
        .from('soct_thue_cpc_counter')
        .upsert(payload, { onConflict: 'id_khach_hang,thang_nam' })
        .select('id_khach_hang, thang_nam, so_bw, so_mau, ghi_chu')
      if (error) throw error
      await logAudit(session, 'Lưu hàng loạt counter Thuê/CPC', `kỳ ${thang_nam}: ${payload.length} máy`)
      await broadcastThueCpcChanged()
      return NextResponse.json({ data: data || [], count: payload.length })
    }

    // Chế độ đơn máy
    const id_khach_hang = String(body.id_khach_hang || '').trim()
    if (!id_khach_hang) {
      return NextResponse.json({ error: 'Thiếu khách hàng' }, { status: 400 })
    }

    const payload = {
      id_khach_hang,
      thang_nam,
      so_bw: toCounterInt(body.so_bw),
      so_mau: toCounterInt(body.so_mau),
      ghi_chu: body.ghi_chu === '' || body.ghi_chu == null ? null : String(body.ghi_chu).trim(),
      nguoi_nhap: session.id,
    }

    const { data, error } = await supabaseAdmin
      .from('soct_thue_cpc_counter')
      .upsert(payload, { onConflict: 'id_khach_hang,thang_nam' })
      .select('id_khach_hang, thang_nam, so_bw, so_mau, ghi_chu')
      .single()

    if (error) throw error
    await broadcastThueCpcChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error saving thue-cpc counter:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
