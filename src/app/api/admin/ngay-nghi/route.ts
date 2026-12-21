import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { isValidIsoDate } from '@/lib/cau-hinh-validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// GET: Lấy danh sách toàn bộ ngày nghỉ lễ
export async function GET() {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff')
    if (!session) {
      return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_ngay_nghi')
      .select('ngay, ghi_chu')
      .order('ngay', { ascending: false })

    if (error) throw error
    return NextResponse.json({ data: data || [] })
  } catch (error: unknown) {
    console.error('Error fetching ngay_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: Khai báo ngày nghỉ lễ mới (Chỉ Admin)
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ Admin mới được cấu hình nghỉ lễ' }, { status: 403 })
    }

    const body = (await request.json()) as { ngay?: unknown; ghi_chu?: unknown }
    const ngay = String(body.ngay ?? '').trim()
    const ghi_chu = String(body.ghi_chu ?? '').trim() || null
    if (!ngay) {
      return NextResponse.json({ error: 'Thiếu thông tin ngày' }, { status: 400 })
    }
    if (!isValidIsoDate(ngay)) {
      return NextResponse.json({ error: `Ngày không hợp lệ: "${ngay}"` }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_ngay_nghi')
      .insert({ ngay, ghi_chu })
      .select('ngay, ghi_chu')
      .single()

    if (error) {
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json({ error: 'Ngày này đã được khai báo nghỉ lễ từ trước' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Thêm ngày nghỉ lễ', `${ngay}${ghi_chu ? ` — ${ghi_chu}` : ''}`)
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error creating ngay_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE: Xóa ngày nghỉ lễ (Chỉ Admin)
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ Admin mới được thay đổi cấu hình này' }, { status: 403 })
    }

    const ngay = (new URL(request.url).searchParams.get('ngay') || '').trim()
    if (!ngay) {
      return NextResponse.json({ error: 'Thiếu ngày cần xóa' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_ngay_nghi')
      .delete()
      .eq('ngay', ngay)
      .select('ngay, ghi_chu')
      .maybeSingle()

    if (error) throw error
    if (!data) {
      return NextResponse.json({ error: 'Không tìm thấy ngày nghỉ lễ cần xóa' }, { status: 404 })
    }

    await logAudit(session, 'Xóa ngày nghỉ lễ', `${data.ngay}${data.ghi_chu ? ` — ${data.ghi_chu}` : ''}`)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting ngay_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
