import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const THANG_RE = /^\d{4}-\d{2}$/

// Danh sách doanh số theo tháng (lọc theo năm nếu có ?nam=YYYY)
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.bao_cao')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const nam = (new URL(request.url).searchParams.get('nam') || '').trim()
    let query = supabaseAdmin.from('soct_doanh_so_thang').select('thang_nam, thuc_te, ke_hoach').order('thang_nam', { ascending: false })
    if (nam && /^\d{4}$/.test(nam)) query = query.like('thang_nam', `${nam}-%`)

    const { data, error } = await query
    if (error) throw error
    return NextResponse.json({ data: data || [] })
  } catch (error: unknown) {
    console.error('Error fetching doanh so:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải doanh số' }, { status: 500 })
  }
}

// Thêm/sửa doanh số một tháng (upsert theo thang_nam)
export async function PUT(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.bao_cao')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as { thang_nam?: string; thuc_te?: unknown; ke_hoach?: unknown }
    const thang_nam = String(body.thang_nam || '').trim()
    if (!THANG_RE.test(thang_nam)) return NextResponse.json({ error: 'Thiếu hoặc sai tháng (YYYY-MM)' }, { status: 400 })

    const thuc_te = Math.max(0, Math.round(Number(body.thuc_te) || 0))
    const ke_hoach = Math.max(0, Math.round(Number(body.ke_hoach) || 0))
    const row = { thang_nam, thuc_te, ke_hoach }

    const { data, error } = await supabaseAdmin
      .from('soct_doanh_so_thang')
      .upsert(row, { onConflict: 'thang_nam' })
      .select('thang_nam, thuc_te, ke_hoach')
      .single()
    if (error) throw error

    await logAudit(
      session,
      'Cập nhật doanh số tháng',
      `${thang_nam}: Thực tế ${thuc_te.toLocaleString('vi-VN')}đ · Kế hoạch ${ke_hoach.toLocaleString('vi-VN')}đ`
    )
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error saving doanh so:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi lưu doanh số' }, { status: 500 })
  }
}

// Xóa doanh số một tháng
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.bao_cao')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const thang = (new URL(request.url).searchParams.get('thang_nam') || '').trim()
    if (!THANG_RE.test(thang)) return NextResponse.json({ error: 'Thiếu tháng' }, { status: 400 })

    const { error } = await supabaseAdmin.from('soct_doanh_so_thang').delete().eq('thang_nam', thang)
    if (error) throw error

    await logAudit(session, 'Xóa doanh số tháng', thang)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting doanh so:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xóa doanh số' }, { status: 500 })
  }
}
