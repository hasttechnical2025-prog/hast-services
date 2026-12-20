import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastBaoTriChanged } from '@/lib/realtime'
import { todayIsoVN } from '@/lib/bao-tri'

// Lấy danh sách máy đã bảo trì theo tháng (thang_nam), khoảng tháng (tu_thang..den_thang), năm (nam), hoặc mã máy (ma_may)
export async function GET(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const thang_nam = searchParams.get('thang_nam')
    const ma_may = searchParams.get('ma_may')
    const nam = searchParams.get('nam')
    const tu_thang = searchParams.get('tu_thang')
    const den_thang = searchParams.get('den_thang')

    const data = await selectAll<Record<string, unknown>>((from, to) => {
      let query = supabaseAdmin
        .from('soct_bao_tri')
        .select('id, ma_may, thang_nam, ngay, ktv_id, ghi_chu, counter')
        .order('ngay', { ascending: false })
        .range(from, to)

      if (thang_nam) query = query.eq('thang_nam', thang_nam)
      if (ma_may) query = query.eq('ma_may', ma_may)
      if (nam && /^\d{4}$/.test(nam)) query = query.like('thang_nam', `${nam}-%`)
      if (tu_thang && /^\d{4}-\d{2}$/.test(tu_thang)) query = query.gte('thang_nam', tu_thang)
      if (den_thang && /^\d{4}-\d{2}$/.test(den_thang)) query = query.lte('thang_nam', den_thang)
      return query
    })

    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching bao_tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// Nhập nhanh: đánh dấu 1 hoặc nhiều mã máy đã bảo trì trong tháng
export async function POST(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { thang_nam, ma_mays, items, ngay } = body

    if (!thang_nam || !/^\d{4}-\d{2}$/.test(thang_nam)) {
      return NextResponse.json({ error: 'Tháng không hợp lệ (định dạng YYYY-MM)' }, { status: 400 })
    }

    // Nhận 2 dạng: items [{ma_may, counter}] (mới, có counter) hoặc ma_mays [string] (cũ)
    const raw: { ma_may: string; counter: number | null }[] = Array.isArray(items) && items.length > 0
      ? items.map((x: { ma_may?: unknown; counter?: unknown }) => {
          const n = parseInt(String(x?.counter ?? '').replace(/\D/g, ''), 10)
          return { ma_may: String(x?.ma_may ?? '').trim(), counter: Number.isFinite(n) ? n : null }
        })
      : (Array.isArray(ma_mays) ? ma_mays.map((m: string) => ({ ma_may: String(m).trim(), counter: null })) : [])

    // Loại rỗng + trùng mã (mã sau thắng -> counter nhập sau được giữ)
    const byMa = new Map<string, number | null>()
    for (const r of raw) if (r.ma_may) byMa.set(r.ma_may, r.counter)
    if (byMa.size === 0) return NextResponse.json({ error: 'Không có mã máy để lưu' }, { status: 400 })

    const ngayLuu = ngay || todayIsoVN()
    const coCounter = [...byMa.entries()]
      .filter(([, c]) => c != null)
      .map(([ma_may, counter]) => ({ ma_may, thang_nam, ngay: ngayLuu, counter }))
    const khongCounter = [...byMa.entries()]
      .filter(([, c]) => c == null)
      .map(([ma_may]) => ({ ma_may, thang_nam, ngay: ngayLuu }))

    const saved: Record<string, unknown>[] = []
    for (const rows of [coCounter, khongCounter]) {
      if (rows.length === 0) continue
      const { data, error } = await supabaseAdmin
        .from('soct_bao_tri')
        .upsert(rows, { onConflict: 'ma_may,thang_nam' })
        .select()
      if (error) throw error
      saved.push(...(data || []))
    }

    await logAudit(session, 'Nhập sổ bảo trì', `Tháng ${thang_nam}: ${saved.length} máy (${coCounter.length} có counter)`)
    await broadcastBaoTriChanged()
    return NextResponse.json({ success: true, count: saved.length, data: saved })
  } catch (error: unknown) {
    console.error('Error saving bao_tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// Bỏ đánh dấu bảo trì (theo id, hoặc ma_may + thang_nam).
// Nhánh all=1: CHỈ ADMIN và BẮT BUỘC kèm thang_nam hợp lệ (không bao giờ cho xóa toàn bộ mọi năm).
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const ma_may = searchParams.get('ma_may')
    const thang_nam = searchParams.get('thang_nam')
    const all = searchParams.get('all') === '1'

    if (all) {
      if (session.role !== 'admin') {
        return NextResponse.json({ error: 'Chỉ admin được xóa toàn bộ bảo trì tháng' }, { status: 403 })
      }
      if (!thang_nam || !/^\d{4}-\d{2}$/.test(thang_nam)) {
        return NextResponse.json({ error: 'Bắt buộc chỉ định tháng cần xóa (YYYY-MM)' }, { status: 400 })
      }
      const { error } = await supabaseAdmin.from('soct_bao_tri').delete().eq('thang_nam', thang_nam)
      if (error) throw error
      await logAudit(session, 'Xóa toàn bộ bảo trì tháng', `Tháng ${thang_nam}`)
      await broadcastBaoTriChanged()
      return NextResponse.json({ success: true })
    }

    let detail = ''
    let query = supabaseAdmin.from('soct_bao_tri').delete()
    if (id) {
      const { data: old } = await supabaseAdmin.from('soct_bao_tri').select('ma_may, thang_nam, counter').eq('id', id).maybeSingle()
      detail = old ? `${old.ma_may} (${old.thang_nam}${old.counter != null ? `, counter ${old.counter}` : ''})` : id
      query = query.eq('id', id)
    } else if (ma_may && thang_nam) {
      detail = `${ma_may} (${thang_nam})`
      query = query.eq('ma_may', ma_may).eq('thang_nam', thang_nam)
    } else {
      return NextResponse.json({ error: 'Thiếu id hoặc (ma_may + thang_nam)' }, { status: 400 })
    }

    const { error } = await query
    if (error) throw error

    await logAudit(session, 'Xóa bản ghi bảo trì', detail)
    await broadcastBaoTriChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting bao_tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
