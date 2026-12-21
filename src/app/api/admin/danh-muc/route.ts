import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { isValidUuid } from '@/lib/users-validate'
import {
  isSystemDanhMucValue,
  isValidNhom,
  nhomLabel,
  validateGiaTri,
  validateReorderIds,
} from '@/lib/danh-muc-validate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const DM_COLS = 'id, nhom, gia_tri, thu_tu, active'

// Lấy danh mục (tùy chọn lọc theo nhóm). Mọi role văn phòng đều đọc được (form cần).
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc', 'kinh_doanh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const nhom = searchParams.get('nhom')

    let query = supabaseAdmin
      .from('soct_danh_muc')
      .select(DM_COLS)
      .order('nhom')
      .order('thu_tu')
      .order('gia_tri')

    if (nhom) query = query.eq('nhom', nhom)

    const { data, error } = await query
    if (error) throw error

    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching danh_muc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// Thêm giá trị danh mục (chỉ admin)
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isValidNhom(body.nhom)) {
      return NextResponse.json({ error: 'Nhóm danh mục không hợp lệ.' }, { status: 400 })
    }
    const nhom = body.nhom

    const vCheck = validateGiaTri(body.gia_tri)
    if (!vCheck.ok) {
      return NextResponse.json({ error: vCheck.error }, { status: 400 })
    }
    const giaTri = vCheck.value

    // Kiểm tra trùng không phân biệt hoa/thường trong cùng nhóm
    const { data: dup } = await supabaseAdmin
      .from('soct_danh_muc')
      .select('id')
      .eq('nhom', nhom)
      .ilike('gia_tri', giaTri)
      .limit(1)
    if (dup && dup.length > 0) {
      return NextResponse.json({ error: 'Giá trị này đã tồn tại trong nhóm.' }, { status: 400 })
    }

    // Tự gán thứ tự nối tiếp cuối nhóm (tránh gán 999 gây nhảy khi đổi thứ tự)
    let thuTu: number
    if (typeof body.thu_tu === 'number' && Number.isInteger(body.thu_tu) && body.thu_tu >= 0) {
      thuTu = body.thu_tu
    } else {
      const { data: maxRow } = await supabaseAdmin
        .from('soct_danh_muc')
        .select('thu_tu')
        .eq('nhom', nhom)
        .order('thu_tu', { ascending: false })
        .limit(1)
        .maybeSingle()
      thuTu = (typeof maxRow?.thu_tu === 'number' ? maxRow.thu_tu : 0) + 1
    }

    const { data, error } = await supabaseAdmin
      .from('soct_danh_muc')
      .insert({ nhom, gia_tri: giaTri, thu_tu: thuTu })
      .select(DM_COLS)
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Giá trị này đã tồn tại trong nhóm.' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Thêm danh mục', `${nhomLabel(nhom)}: ${giaTri}`)
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error creating danh_muc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// Sửa giá trị / thứ tự / bật-tắt (chỉ admin)
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isValidUuid(body.id)) {
      return NextResponse.json({ error: 'ID danh mục không hợp lệ.' }, { status: 400 })
    }
    const id = body.id.trim()

    const { data: current } = await supabaseAdmin
      .from('soct_danh_muc')
      .select(DM_COLS)
      .eq('id', id)
      .single()
    if (!current) {
      return NextResponse.json({ error: 'Không tìm thấy giá trị danh mục.' }, { status: 404 })
    }

    const updates: Record<string, unknown> = {}
    const changes: string[] = []

    if (body.gia_tri !== undefined) {
      const vCheck = validateGiaTri(body.gia_tri)
      if (!vCheck.ok) {
        return NextResponse.json({ error: vCheck.error }, { status: 400 })
      }
      if (vCheck.value !== current.gia_tri) {
        if (isSystemDanhMucValue(current.nhom, current.gia_tri)) {
          return NextResponse.json(
            {
              error: `"${current.gia_tri}" là giá trị hệ thống gắn với logic tự động — không thể đổi tên.`,
            },
            { status: 400 }
          )
        }
        const { data: dup } = await supabaseAdmin
          .from('soct_danh_muc')
          .select('id')
          .eq('nhom', current.nhom)
          .ilike('gia_tri', vCheck.value)
          .neq('id', id)
          .limit(1)
        if (dup && dup.length > 0) {
          return NextResponse.json({ error: 'Giá trị này đã tồn tại trong nhóm.' }, { status: 400 })
        }
        updates.gia_tri = vCheck.value
        changes.push(`đổi tên "${current.gia_tri}" → "${vCheck.value}"`)
      }
    }

    if (body.thu_tu !== undefined) {
      if (typeof body.thu_tu !== 'number' || !Number.isInteger(body.thu_tu) || body.thu_tu < 0) {
        return NextResponse.json({ error: 'Thứ tự phải là số nguyên không âm.' }, { status: 400 })
      }
      if (body.thu_tu !== current.thu_tu) {
        updates.thu_tu = body.thu_tu
        changes.push(`thứ tự ${current.thu_tu} → ${body.thu_tu}`)
      }
    }

    if (body.active !== undefined) {
      const nextActive = Boolean(body.active)
      if (nextActive !== Boolean(current.active)) {
        updates.active = nextActive
        changes.push(nextActive ? `bật "${current.gia_tri}"` : `ẩn "${current.gia_tri}"`)
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ data: current })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_danh_muc')
      .update(updates)
      .eq('id', id)
      .select(DM_COLS)
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Giá trị này đã tồn tại trong nhóm.' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Sửa danh mục', `${nhomLabel(current.nhom)}: ${changes.join('; ')}`)
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error updating danh_muc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// Sắp xếp lại thứ tự cả nhóm (chỉ admin) — nhận mảng ids theo thứ tự mong muốn, gán thu_tu = 1..n.
export async function PATCH(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as { ids?: unknown }
    const check = validateReorderIds(body.ids)
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 })
    }
    const ids = check.value

    const { data: rows, error: findErr } = await supabaseAdmin
      .from('soct_danh_muc')
      .select('id, nhom')
      .in('id', ids)
    if (findErr) throw findErr
    if (!rows || rows.length !== ids.length) {
      return NextResponse.json({ error: 'Một số mục trong danh sách không tồn tại.' }, { status: 400 })
    }
    const nhoms = new Set(rows.map((r) => r.nhom))
    if (nhoms.size !== 1) {
      return NextResponse.json({ error: 'Các mục sắp xếp phải thuộc cùng một nhóm.' }, { status: 400 })
    }
    const nhom = rows[0].nhom

    const results = await Promise.all(
      ids.map((id, i) => supabaseAdmin.from('soct_danh_muc').update({ thu_tu: i + 1 }).eq('id', id))
    )
    const failed = results.find((r) => r.error)
    if (failed?.error) throw failed.error

    await logAudit(session, 'Sắp xếp danh mục', `${nhomLabel(nhom)} (${ids.length} mục)`)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error reordering danh_muc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// Xóa giá trị danh mục (chỉ admin — khóa không cho xóa giá trị hệ thống)
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const rawId = searchParams.get('id')
    if (!isValidUuid(rawId)) {
      return NextResponse.json({ error: 'ID danh mục không hợp lệ.' }, { status: 400 })
    }
    const id = rawId.trim()

    const { data: current } = await supabaseAdmin
      .from('soct_danh_muc')
      .select('id, nhom, gia_tri')
      .eq('id', id)
      .single()
    if (!current) {
      return NextResponse.json({ error: 'Không tìm thấy giá trị danh mục.' }, { status: 404 })
    }

    if (isSystemDanhMucValue(current.nhom, current.gia_tri)) {
      return NextResponse.json(
        {
          error: `"${current.gia_tri}" là giá trị hệ thống gắn với logic tự động — không thể xóa. Bạn có thể chuyển sang "Đã ẩn" nếu cần.`,
        },
        { status: 400 }
      )
    }

    const { error } = await supabaseAdmin.from('soct_danh_muc').delete().eq('id', id)
    if (error) throw error

    await logAudit(session, 'Xóa danh mục', `${nhomLabel(current.nhom)}: ${current.gia_tri}`)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting danh_muc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
