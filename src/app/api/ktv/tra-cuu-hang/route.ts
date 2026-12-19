import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireKtvPerm } from '@/lib/ktv-kho-auth'
import { filterKhoItems, type KhoSearchItem } from '@/lib/ktv-tra-cuu'

// GET /api/ktv/tra-cuu-hang?q=...
// Tra cứu trực tiếp từ soct_kho_hang (realtime) cho KTV có cờ can_tra_kho=true.
// Trả tối đa 30 mã khớp kèm tồn thực, đang giữ, tồn khả dụng, mã tương đương, ngưng dùng.
// TUYỆT ĐỐI KHÔNG trả các cột giá (gia_niem_yet / gia_nhan_vien / gia_quan_ly).
export async function GET(request: Request) {
  try {
    const auth = await requireKtvPerm('can_tra_kho')
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const q = (new URL(request.url).searchParams.get('q') || '').trim()
    if (!q) return NextResponse.json({ data: [] })

    const all = await selectAll<KhoSearchItem>((from, to) => supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang, ten_hang, model, hang, ton_kho, ngung_su_dung, ma_thay_the')
      .order('ma_hang')
      .range(from, to) as PromiseLike<{ data: KhoSearchItem[] | null; error: unknown }>)

    const matched = filterKhoItems(all, q, 30)
    if (matched.length === 0) {
      return NextResponse.json({ data: [] })
    }

    // Chỉ tính "đang giữ" cho đúng <= 30 mã vừa khớp (egress cực nhỏ).
    const codes = matched.map(m => m.ma_hang)
    const { data: giuRows } = await supabaseAdmin
      .from('soct_chi_tiet_vat_tu')
      .select('ma_hang, so_luong, soct_cong_viec!inner(ket_qua)')
      .in('ma_hang', codes)
      .eq('da_tra', false)
      .neq('soct_cong_viec.ket_qua', 'Hoàn thành')

    const giuMap: Record<string, number> = {}
    for (const r of (giuRows || []) as { ma_hang?: string | null; so_luong?: number | null }[]) {
      if (!r?.ma_hang) continue
      giuMap[r.ma_hang] = (giuMap[r.ma_hang] || 0) + (Number(r.so_luong) || 0)
    }

    const data = matched.map(m => {
      const ton = Number(m.ton_kho) || 0
      const dangGiu = giuMap[m.ma_hang] || 0
      return {
        ma_hang: m.ma_hang,
        ten_hang: m.ten_hang || '',
        model: m.model || '',
        hang: m.hang || '',
        ton_kho: ton,
        dang_giu: dangGiu,
        kha_dung: ton - dangGiu,
        ngung_su_dung: !!m.ngung_su_dung,
        ma_thay_the: m.ma_thay_the || '',
      }
    })

    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error ktv tra-cuu-hang:', error)
    const msg = error instanceof Error ? error.message : 'Lỗi tra cứu hàng hóa'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
