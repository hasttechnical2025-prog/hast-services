import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { clearAliasCache } from '@/lib/ai/tro-ly'
import { normAliasText, validateAliasInput } from '@/lib/tro-ly-validate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

// Biệt danh/viết tắt cho Trợ lý AI. Chỉ admin.
export async function GET() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { data, error } = await supabaseAdmin
      .from('soct_alias')
      .select('tu_khoa, mo_rong')
      .order('tu_khoa')
    if (error) throw error

    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching alias:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const check = validateAliasInput(body.tu_khoa, body.mo_rong)
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_alias')
      .insert({ tu_khoa: check.tu_khoa, mo_rong: check.mo_rong })
      .select('tu_khoa, mo_rong')
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: `Từ khóa "${check.tu_khoa}" đã tồn tại.` }, { status: 400 })
      }
      throw error
    }

    clearAliasCache()
    await logAudit(session, 'Thêm biệt danh AI', `${check.tu_khoa} → ${check.mo_rong}`)
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error creating alias:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const check = validateAliasInput(body.tu_khoa, body.mo_rong)
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 })
    }

    const { data: current } = await supabaseAdmin
      .from('soct_alias')
      .select('tu_khoa, mo_rong')
      .eq('tu_khoa', check.tu_khoa)
      .maybeSingle()
    if (!current) {
      return NextResponse.json({ error: `Không tìm thấy từ khóa "${check.tu_khoa}".` }, { status: 404 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_alias')
      .update({ mo_rong: check.mo_rong })
      .eq('tu_khoa', check.tu_khoa)
      .select('tu_khoa, mo_rong')
      .single()
    if (error) throw error

    clearAliasCache()
    await logAudit(
      session,
      'Sửa biệt danh AI',
      `${check.tu_khoa}: "${current.mo_rong}" → "${check.mo_rong}"`
    )
    return NextResponse.json({ data, success: true })
  } catch (error) {
    console.error('Error updating alias:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const rawKey = new URL(request.url).searchParams.get('tu_khoa')
    const tu_khoa = normAliasText(rawKey)
    if (!tu_khoa) return NextResponse.json({ error: 'Thiếu từ khóa.' }, { status: 400 })

    // Hỗ trợ xóa đúng khóa (kể cả nếu bản ghi cũ trong DB chưa chuẩn hóa)
    const exactKey = (rawKey || '').trim()
    const { data: current } = await supabaseAdmin
      .from('soct_alias')
      .select('tu_khoa, mo_rong')
      .eq('tu_khoa', exactKey)
      .maybeSingle()
    const target =
      current ||
      (
        await supabaseAdmin
          .from('soct_alias')
          .select('tu_khoa, mo_rong')
          .eq('tu_khoa', tu_khoa)
          .maybeSingle()
      ).data

    if (!target) {
      return NextResponse.json({ error: 'Không tìm thấy biệt danh cần xóa.' }, { status: 404 })
    }

    const { error } = await supabaseAdmin.from('soct_alias').delete().eq('tu_khoa', target.tu_khoa)
    if (error) throw error

    clearAliasCache()
    await logAudit(session, 'Xóa biệt danh AI', `${target.tu_khoa} → ${target.mo_rong}`)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting alias:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
