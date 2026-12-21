import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole, requireTab } from '@/lib/session'
import { broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface MucMayThueRow {
  id: string
  model_may: string
  ma_hang: string
  dinh_luong: number | null
  dinh_luong_dau: number | null
  loai: string | null
  nhom: string | null
}

function parseOptionalInt(v: unknown): number | null {
  if (v === '' || v == null) return null
  const digits = String(v).replace(/\D/g, '')
  if (!digits) return null
  const n = parseInt(digits, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

// Map "model máy thuê -> mã mực/trống" phục vụ cảnh báo tồn dự phòng & cảnh báo sắp hết mực cho đội máy thuê.
// GET: đọc cho role có quyền Kho máy thuê HOẶC Thuê / CPC (đồng nhất với Chuông cảnh báo).
// POST/PUT/DELETE: chỉ Admin; gọi broadcastKhoChanged() để Chuông & các tab khác tự làm mới ngay.
export async function GET() {
  try {
    let session = await requireTab('kho_hang', 'kho_hang.may_thue')
    if (!session) session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const data = await selectAll<MucMayThueRow>((from, to) =>
      supabaseAdmin
        .from('soct_muc_may_thue')
        .select('id, model_may, ma_hang, dinh_luong, dinh_luong_dau, loai, nhom')
        .order('model_may')
        .range(from, to),
    )
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching muc-may-thue:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi tải danh sách vật tư máy thuê' },
      { status: 500 },
    )
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được sửa map mực máy thuê' }, { status: 401 })

    const body = (await request.json()) as {
      model_may?: unknown
      ma_hang?: unknown
      dinh_luong?: unknown
      dinh_luong_dau?: unknown
      loai?: unknown
      nhom?: unknown
    }
    const model_may = String(body.model_may || '').trim()
    const ma_hang = String(body.ma_hang || '').trim()
    if (!model_may || !ma_hang) return NextResponse.json({ error: 'Thiếu model máy hoặc mã mực' }, { status: 400 })
    const dinh_luong = parseOptionalInt(body.dinh_luong)
    const dinh_luong_dau = parseOptionalInt(body.dinh_luong_dau)
    const loaiRaw = String(body.loai || 'bw').trim()
    const loai = loaiRaw === 'mau' || loaiRaw === 'tong' ? loaiRaw : 'bw'
    const nhom = String(body.nhom || 'muc').trim() === 'trong' ? 'trong' : 'muc'

    const { error } = await supabaseAdmin
      .from('soct_muc_may_thue')
      .upsert({ model_may, ma_hang, dinh_luong, dinh_luong_dau, loai, nhom }, { onConflict: 'model_may,ma_hang' })
    if (error?.code === '23503') {
      return NextResponse.json({ error: `Mã mực "${ma_hang}" chưa có trong kho.` }, { status: 400 })
    }
    if (error) throw error

    await logAudit(session, 'Thêm mực máy thuê', `${model_may} ← ${ma_hang}`)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error adding muc-may-thue:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi thêm vật tư máy thuê' },
      { status: 500 },
    )
  }
}

// PUT: cập nhật định lượng + loại cho 1 dòng map (admin).
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được sửa map mực máy thuê' }, { status: 401 })
    const body = (await request.json()) as {
      id?: string
      dinh_luong?: unknown
      dinh_luong_dau?: unknown
      loai?: unknown
      nhom?: unknown
    }
    if (!body.id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    const dinh_luong = parseOptionalInt(body.dinh_luong)
    const dinh_luong_dau = parseOptionalInt(body.dinh_luong_dau)
    const loaiRaw = String(body.loai || 'bw').trim()
    const loai = loaiRaw === 'mau' || loaiRaw === 'tong' ? loaiRaw : 'bw'
    const nhom = String(body.nhom || 'muc').trim() === 'trong' ? 'trong' : 'muc'

    const { error } = await supabaseAdmin
      .from('soct_muc_may_thue')
      .update({ dinh_luong, dinh_luong_dau, loai, nhom })
      .eq('id', body.id)
    if (error) throw error

    await logAudit(session, 'Sửa định lượng mực máy thuê', `id ${body.id}`)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error updating muc-may-thue:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi cập nhật định lượng' },
      { status: 500 },
    )
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được sửa map mực máy thuê' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: oldRow } = await supabaseAdmin
      .from('soct_muc_may_thue')
      .select('model_may, ma_hang')
      .eq('id', id)
      .maybeSingle()

    const { error } = await supabaseAdmin.from('soct_muc_may_thue').delete().eq('id', id)
    if (error) throw error

    const detail = oldRow ? `${oldRow.model_may} ← ${oldRow.ma_hang}` : `id ${id}`
    await logAudit(session, 'Xóa mực máy thuê', detail)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting muc-may-thue:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi xóa vật tư máy thuê' },
      { status: 500 },
    )
  }
}
