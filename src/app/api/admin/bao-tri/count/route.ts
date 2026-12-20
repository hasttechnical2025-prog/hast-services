import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { canBaoTriThang, currentYmVN, monthsInRange } from '@/lib/bao-tri'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// GET ?thang_nam=YYYY-MM : số MÁY CHƯA bảo trì trong tháng (đọc trực tiếp từ soct_hdbt + soct_hdbt_may). Badge sidebar.
export async function GET(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')
    if (!session) return NextResponse.json({ count: 0 }, { status: 401 })
    const thang = (new URL(request.url).searchParams.get('thang_nam') || '').slice(0, 7) || currentYmVN()

    const [hdbtList, records] = await Promise.all([
      selectAll<{
        loai_hd: string
        ngay_bat_dau: string
        ngay_ket_thuc: string
        tam_hoan_tu_thang: string | null
        tam_hoan_den_thang: string | null
        soct_hdbt_may: {
          ma_may: string
          thang_bao_tri: string | null
          bat_dau_tu_thang: string | null
          tam_dung_tu_thang: string | null
          tam_dung_den_thang: string | null
        }[] | null
      }>((f, t) =>
        supabaseAdmin
          .from('soct_hdbt')
          .select('loai_hd, ngay_bat_dau, ngay_ket_thuc, tam_hoan_tu_thang, tam_hoan_den_thang, soct_hdbt_may(ma_may, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang)')
          .eq('trang_thai', 'hieu_luc')
          .range(f, t)
      ),
      selectAll<{ ma_may: string }>((f, t) =>
        supabaseAdmin.from('soct_bao_tri').select('ma_may').eq('thang_nam', thang).range(f, t)
      ),
    ])

    const done = new Set((records || []).map(r => String(r.ma_may).toLowerCase()))
    const needSet = new Set<string>()
    for (const hd of hdbtList || []) {
      const months = monthsInRange(hd.ngay_bat_dau, hd.ngay_ket_thuc)
      if (!months.includes(thang)) continue
      for (const m of hd.soct_hdbt_may || []) {
        const key = String(m.ma_may || '').toLowerCase()
        if (!key || done.has(key)) continue
        const ok = canBaoTriThang(
          {
            ma_may: m.ma_may,
            loai_hd: hd.loai_hd,
            thang_bao_tri: m.thang_bao_tri,
            bat_dau_tu_thang: m.bat_dau_tu_thang,
            tam_dung_tu_thang: m.tam_dung_tu_thang,
            tam_dung_den_thang: m.tam_dung_den_thang,
            tam_hoan_cum_tu_thang: hd.tam_hoan_tu_thang,
            tam_hoan_cum_den_thang: hd.tam_hoan_den_thang,
          },
          thang
        )
        if (ok) needSet.add(key)
      }
    }

    return NextResponse.json({ count: needSet.size, thang_nam: thang })
  } catch (error: unknown) {
    console.error('Error GET bao-tri/count:', error)
    return NextResponse.json({ count: 0 }, { status: 200 })
  }
}
