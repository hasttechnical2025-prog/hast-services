import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface KhoMeta {
  ten_hang?: string | null
  hang?: string | null
  model?: string | null
}

interface NhapHangThangRow {
  id: string
  ma_hang: string
  thang_nam: string
  so_luong_nhap: number
  soct_kho_hang?: KhoMeta | KhoMeta[] | null
}

function normalizeKho(rows: NhapHangThangRow[]) {
  return rows.map(r => ({
    ...r,
    soct_kho_hang: Array.isArray(r.soct_kho_hang) ? (r.soct_kho_hang[0] ?? null) : (r.soct_kho_hang ?? null),
  }))
}

// Mốc 12 tháng gần nhất (gồm tháng hiện tại, theo giờ VN UTC+7): 'YYYY-MM'.
function cutoff12VN(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000)
  d.setUTCMonth(d.getUTCMonth() - 11)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

// Thống kê nhập hàng theo tháng:
// - ?thang_nam=YYYY-MM: tải đủ tháng đó (selectAll, không cắt 1000 dòng).
// - Mặc định (không truyền thang_nam và không có all=1): tải 12 tháng gần nhất + đếm olderCount (tiết kiệm egress).
// - ?all=1: tải toàn bộ lịch sử (selectAll).
export async function GET(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.thong_ke')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const thang_nam = (searchParams.get('thang_nam') || '').trim()
    const loadAll = searchParams.get('all') === '1'
    const cols = 'id, ma_hang, thang_nam, so_luong_nhap, soct_kho_hang ( ten_hang, hang, model )'

    if (thang_nam) {
      const data = await selectAll<NhapHangThangRow>((from, to) =>
        supabaseAdmin
          .from('soct_nhap_hang_thang')
          .select(cols)
          .gt('so_luong_nhap', 0)
          .eq('thang_nam', thang_nam)
          .order('ma_hang')
          .range(from, to),
      )
      return NextResponse.json({ data: normalizeKho(data), olderCount: 0, allLoaded: true })
    }

    if (loadAll) {
      const data = await selectAll<NhapHangThangRow>((from, to) =>
        supabaseAdmin
          .from('soct_nhap_hang_thang')
          .select(cols)
          .gt('so_luong_nhap', 0)
          .order('thang_nam', { ascending: false })
          .order('ma_hang')
          .range(from, to),
      )
      return NextResponse.json({ data: normalizeKho(data), olderCount: 0, allLoaded: true })
    }

    const cutoff = cutoff12VN()
    const [recentData, olderRes] = await Promise.all([
      selectAll<NhapHangThangRow>((from, to) =>
        supabaseAdmin
          .from('soct_nhap_hang_thang')
          .select(cols)
          .gt('so_luong_nhap', 0)
          .gte('thang_nam', cutoff)
          .order('thang_nam', { ascending: false })
          .order('ma_hang')
          .range(from, to),
      ),
      supabaseAdmin
        .from('soct_nhap_hang_thang')
        .select('id', { count: 'exact', head: true })
        .gt('so_luong_nhap', 0)
        .lt('thang_nam', cutoff),
    ])

    const olderCount = olderRes.count ?? 0
    return NextResponse.json({
      data: normalizeKho(recentData),
      olderCount,
      allLoaded: olderCount === 0,
      cutoff,
    })
  } catch (error: unknown) {
    console.error('Error fetching nhap_hang_thang:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi tải thống kê nhập hàng' },
      { status: 500 },
    )
  }
}
