import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { buildKhoBH, type KhoBHCase } from '@/lib/bao-hanh'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type Body = Record<string, unknown>

const norm = (s: unknown): string => String(s ?? '').trim().toUpperCase()
const eqList = (s: unknown): string[] => String(s ?? '').split(',').map(norm).filter(Boolean)
const DM_COLS = 'id, ma_hang, ten_hang, model, ma_thay_the, ngung_su_dung, ghi_chu'

function mapDmItem(it: Body): Record<string, unknown> {
  const r: Record<string, unknown> = {
    ma_hang: norm(it.ma_hang),
    ten_hang: String(it.ten_hang ?? '').trim() || null,
    model: String(it.model ?? '').trim() || null,
    ghi_chu: String(it.ghi_chu ?? '').trim() || null,
  }
  // Chỉ ghi ma_thay_the / ngung_su_dung khi item có mặt key (tránh import 4 cột cũ xóa mất dữ liệu).
  if ('ma_thay_the' in it) r.ma_thay_the = eqList(it.ma_thay_the).join(', ') || null
  if ('ngung_su_dung' in it) {
    r.ngung_su_dung = it.ngung_su_dung === true || it.ngung_su_dung === 'true' || it.ngung_su_dung === 1
  }
  return r
}

// Kho hàng bảo hành: chỉ trả danh mục mã thô, tồn do client dựng bằng buildKhoBH từ Sổ đã tải.
export async function GET() {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const cat = await selectAll<Record<string, unknown>>((from, to) =>
      supabaseAdmin.from('soct_bh_dmhang').select(DM_COLS).order('ma_hang', { ascending: true }).range(from, to))
    return NextResponse.json({ data: cat || [] })
  } catch (error: unknown) {
    console.error('Error GET bh/dmhang:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: thêm 1 mã hoặc bulk { items } (upsert theo ma_hang đã chuẩn hóa IN HOA).
export async function POST(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const rawItems = Array.isArray(b.items) ? (b.items as Body[]) : [b]
    // Gộp trùng mã trong cùng batch (dòng sau ghi đè dòng trước) để tránh lỗi Postgres ON CONFLICT.
    const byCode = new Map<string, Record<string, unknown>>()
    for (const it of rawItems) {
      const mapped = mapDmItem(it)
      const code = String(mapped.ma_hang || '')
      if (code) byCode.set(code, mapped)
    }
    const rows = Array.from(byCode.values())
    if (!rows.length) return NextResponse.json({ error: 'Không có dòng hợp lệ (thiếu mã hàng)' }, { status: 400 })

    const { error } = await supabaseAdmin.from('soct_bh_dmhang').upsert(rows, { onConflict: 'ma_hang' })
    if (error) throw error

    await logAudit(session, 'Nhập DM Hàng (BH)', rows.length === 1 ? String(rows[0].ma_hang) : `${rows.length} mã`)
    return NextResponse.json({ success: true, count: rows.length })
  } catch (error: unknown) {
    console.error('Error POST bh/dmhang:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: cập nhật 1 dòng theo id (tránh đổi ma_hang đẻ thêm dòng thừa như upsert).
export async function PUT(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const id = b.id
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const mapped = mapDmItem(b)
    if (!mapped.ma_hang) return NextResponse.json({ error: 'Thiếu mã hàng' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_bh_dmhang')
      .update(mapped)
      .eq('id', id)
      .select('id, ma_hang')
      .maybeSingle()
    if (error) {
      if ((error as { code?: string }).code === '23505') {
        return NextResponse.json({ error: `Mã hàng "${String(mapped.ma_hang)}" đã tồn tại trong danh mục.` }, { status: 409 })
      }
      throw error
    }
    if (!data) return NextResponse.json({ error: 'Không tìm thấy mã hàng' }, { status: 404 })

    await logAudit(session, 'Sửa DM Hàng (BH)', `${String(data.ma_hang)} · id ${String(id)}`)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT bh/dmhang:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: row, error: fetchErr } = await supabaseAdmin
      .from('soct_bh_dmhang')
      .select('id, ma_hang')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw fetchErr
    if (!row) return NextResponse.json({ error: 'Không tìm thấy mã hàng' }, { status: 404 })

    // Kiểm tra tồn thực trên server để không thể xóa mã đang còn tồn / đang mượn.
    const maNorm = norm(row.ma_hang)
    const cases = await selectAll<KhoBHCase>((from, to) =>
      supabaseAdmin
        .from('soct_bh_fbvn')
        .select('product_code, ma_tra_ve, goods_received, back_to_customer, lap_tra, lap_tra_ma, lap_tra_sl')
        .range(from, to))
    const { data: kho } = buildKhoBH([{ ma_hang: maNorm }], cases)
    const ton = kho[0]?.ton ?? 0
    if (ton !== 0) {
      return NextResponse.json({ error: `Không xóa được: mã ${maNorm} còn tồn = ${ton} (còn hàng/đang mượn trong kho).` }, { status: 400 })
    }

    const { error } = await supabaseAdmin.from('soct_bh_dmhang').delete().eq('id', id)
    if (error) throw error

    await logAudit(session, 'Xóa mã DM Hàng (BH)', maNorm)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE bh/dmhang:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
