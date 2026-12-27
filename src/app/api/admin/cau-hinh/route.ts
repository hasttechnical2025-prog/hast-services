import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { clearCauHinhCache } from '@/lib/config'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { formatCauHinhAudit } from '@/lib/cau-hinh-validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type Body = {
  items?: Record<string, unknown>
  khoa?: unknown
  gia_tri?: unknown
}

// Lấy toàn bộ cấu hình dưới dạng object { khoa: gia_tri }
export async function GET() {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc', 'kinh_doanh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { data, error } = await supabaseAdmin.from('soct_cau_hinh').select('khoa, gia_tri')
    if (error) throw error

    const config: Record<string, string> = {}
    for (const row of data || []) config[row.khoa] = row.gia_tri
    // Khóa vào app lúc bảo trì: chỉ admin được thấy (route này mở cho cả tech_admin/staff/kthc)
    if (session.role !== 'admin') delete config.bao_tri_key
    return NextResponse.json({ data: config })
  } catch (error: unknown) {
    console.error('Error fetching cau_hinh:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// Cập nhật cấu hình (chỉ admin)
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json()) as Body

    // Lưu nhiều khóa một lần: { items: { khoa: gia_tri, ... } }
    if (body.items && typeof body.items === 'object' && !Array.isArray(body.items)) {
      const cleanItems: Record<string, string> = {}
      const rows: { khoa: string; gia_tri: string }[] = []
      for (const [rawKey, rawVal] of Object.entries(body.items)) {
        const khoa = rawKey.trim()
        if (!khoa || rawVal === undefined) continue
        const gia_tri = rawVal === null ? '' : String(rawVal)
        cleanItems[khoa] = gia_tri
        rows.push({ khoa, gia_tri })
      }
      if (rows.length === 0) return NextResponse.json({ success: true, count: 0 })

      const { error } = await supabaseAdmin.from('soct_cau_hinh').upsert(rows, { onConflict: 'khoa' })
      if (error) throw error
      clearCauHinhCache()
      await logAudit(session, 'Cập nhật cài đặt hệ thống', formatCauHinhAudit(cleanItems))
      return NextResponse.json({ success: true, count: rows.length })
    }

    const khoa = typeof body.khoa === 'string' ? body.khoa.trim() : ''
    if (!khoa) {
      return NextResponse.json({ error: 'Thiếu khóa cấu hình' }, { status: 400 })
    }
    if (body.gia_tri === undefined) {
      return NextResponse.json({ error: 'Thiếu giá trị cấu hình' }, { status: 400 })
    }
    const gia_tri = body.gia_tri === null ? '' : String(body.gia_tri)

    const { data, error } = await supabaseAdmin
      .from('soct_cau_hinh')
      .upsert({ khoa, gia_tri }, { onConflict: 'khoa' })
      .select()
      .single()
    if (error) throw error

    clearCauHinhCache()
    await logAudit(session, 'Cập nhật cài đặt hệ thống', formatCauHinhAudit({ [khoa]: gia_tri }))
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating cau_hinh:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
