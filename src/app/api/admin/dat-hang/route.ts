import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab, requireRole } from '@/lib/session'
import { broadcastDatHangChanged, broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { todayIsoVN } from '@/lib/bao-tri'

// Câu select đơn hàng đầy đủ (kèm chi tiết + tên hàng/model + các đợt hàng về) — dùng chung
const ORDER_SELECT = `
  id, created_at, ngay_dat, nha_cung_cap, so_don_hang, da_dat, hoan_thanh, ghi_chu,
  soct_dat_hang_ct (
    id, ma_hang, sl_dat, hoan_thanh,
    soct_kho_hang ( ten_hang, ton_kho, model ),
    soct_hang_ve_dot ( id, ngay_nhan, so_luong_nhan, ma_hang )
  )
`

interface RawLine {
  ma_hang?: unknown
  sl_dat?: unknown
}

// Chuẩn hóa & gộp các dòng trùng mã hàng trong cùng 1 đơn đặt.
function normalizeOrderLines(lines: unknown): Array<{ ma_hang: string; sl_dat: number }> {
  if (!Array.isArray(lines)) return []
  const map = new Map<string, number>()
  for (const raw of lines as RawLine[]) {
    const ma = String(raw?.ma_hang || '').trim().toUpperCase()
    const sl = parseInt(String(raw?.sl_dat ?? ''), 10)
    if (!ma || !(sl > 0)) continue
    map.set(ma, (map.get(ma) || 0) + sl)
  }
  return [...map.entries()].map(([ma_hang, sl_dat]) => ({ ma_hang, sl_dat }))
}

function cutoffDaysAgoVN(days: number): string {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
  vnNow.setUTCDate(vnNow.getUTCDate() - days)
  return vnNow.toISOString().slice(0, 10)
}

// Đếm số ĐỢT HÀNG VỀ của cả 1 đơn (mọi dòng) — bảo vệ tồn kho: có hàng về = đã đụng tồn.
async function orderReceiptStats(id: string): Promise<{ count: number; totalQty: number; ctIds: string[] }> {
  const { data: cts } = await supabaseAdmin.from('soct_dat_hang_ct').select('id').eq('id_dat_hang', id)
  const ctIds = (cts || []).map(c => c.id as string)
  if (ctIds.length === 0) return { count: 0, totalQty: 0, ctIds: [] }
  const { data: hvs } = await supabaseAdmin
    .from('soct_hang_ve_dot')
    .select('so_luong_nhan')
    .in('id_dat_hang_ct', ctIds)
  const rows = hvs || []
  return {
    count: rows.length,
    totalQty: rows.reduce((s, r) => s + (Number(r.so_luong_nhan) || 0), 0),
    ctIds,
  }
}

// Danh sách đơn đặt hàng kèm dòng chi tiết + các đợt hàng về.
// Mặc định giảm egress: trả TẤT CẢ đơn chưa hoàn thành + đơn đã hoàn thành trong 90 ngày gần nhất,
// kèm `olderCount` (số đơn hoàn thành cũ hơn 90 ngày). Truyền `?all=1` để tải toàn bộ lịch sử.
export async function GET(request: Request) {
  try {
    // ĐỌC: admin/tech_admin/staff cần tab kho_hang.dat_hang; RIÊNG kthc được xem read-only
    // (menu "Tra cứu Đơn hàng") để đối chiếu hóa đơn NCC — ghi (POST/PUT/DELETE) vẫn chặn.
    let session = await requireTab('kho_hang', 'kho_hang.dat_hang')
    if (!session) session = await requireRole('kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const loadAll = searchParams.get('all') === '1'

    if (loadAll) {
      const data = await selectAll((from, to) => supabaseAdmin
        .from('soct_dat_hang')
        .select(ORDER_SELECT)
        .order('created_at', { ascending: false })
        .range(from, to))
      return NextResponse.json({ data, olderCount: 0, allLoaded: true })
    }

    const cutoff90 = cutoffDaysAgoVN(90)
    const [activeOrders, recentDone, olderRes] = await Promise.all([
      selectAll<{ created_at?: string }>((from, to) => supabaseAdmin
        .from('soct_dat_hang')
        .select(ORDER_SELECT)
        .eq('hoan_thanh', false)
        .order('created_at', { ascending: false })
        .range(from, to)),
      selectAll<{ created_at?: string }>((from, to) => supabaseAdmin
        .from('soct_dat_hang')
        .select(ORDER_SELECT)
        .eq('hoan_thanh', true)
        .gte('ngay_dat', cutoff90)
        .order('created_at', { ascending: false })
        .range(from, to)),
      supabaseAdmin
        .from('soct_dat_hang')
        .select('id', { count: 'exact', head: true })
        .eq('hoan_thanh', true)
        .lt('ngay_dat', cutoff90),
    ])

    const merged = [...activeOrders, ...recentDone].sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || '')),
    )

    return NextResponse.json({
      data: merged,
      olderCount: olderRes.count || 0,
      allLoaded: (olderRes.count || 0) === 0,
    })
  } catch (error: unknown) {
    console.error('Error fetching dat_hang:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải đơn đặt hàng' }, { status: 500 })
  }
}

// Tạo đơn đặt hàng mới (nhiều dòng mã hàng)
export async function POST(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.dat_hang')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { ngay_dat, nha_cung_cap, so_don_hang, da_dat, ghi_chu, lines } = await request.json()

    const validLines = normalizeOrderLines(lines)
    if (validLines.length === 0) {
      return NextResponse.json({ error: 'Đơn phải có ít nhất một dòng hàng hợp lệ' }, { status: 400 })
    }

    const { data: order, error } = await supabaseAdmin
      .from('soct_dat_hang')
      .insert({
        ngay_dat: String(ngay_dat || '').trim() || todayIsoVN(),
        nha_cung_cap: nha_cung_cap ? String(nha_cung_cap).trim() : null,
        so_don_hang: so_don_hang ? String(so_don_hang).trim() : null,
        da_dat: !!da_dat,
        ghi_chu: ghi_chu ? String(ghi_chu).trim() : null,
      })
      .select()
      .single()

    if (error) throw error

    const ctRows = validLines.map(l => ({
      id_dat_hang: order.id,
      ma_hang: l.ma_hang,
      sl_dat: l.sl_dat,
    }))
    const { error: ctErr } = await supabaseAdmin.from('soct_dat_hang_ct').insert(ctRows)
    if (ctErr) {
      // Dọn đơn header nếu chèn dòng lỗi
      await supabaseAdmin.from('soct_dat_hang').delete().eq('id', order.id)
      throw ctErr
    }

    await logAudit(
      session,
      'dat_hang_tao',
      `${order.so_don_hang || 'Nháp'} · ${order.nha_cung_cap || 'Chưa có NCC'} · ${validLines.length} mã (${order.da_dat ? 'Đã đặt' : 'Nháp'})`,
    )

    // Trả về đơn ĐẦY ĐỦ (kèm chi tiết + tên hàng/model) để client xuất Excel ngay được
    const { data: full } = await supabaseAdmin.from('soct_dat_hang').select(ORDER_SELECT).eq('id', order.id).single()
    await broadcastDatHangChanged()
    return NextResponse.json({ data: full || order })
  } catch (error: unknown) {
    console.error('Error creating dat_hang:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tạo đơn đặt hàng' }, { status: 500 })
  }
}

// Sửa thông tin đơn (bao gồm chuyển nháp -> đã đặt)
export async function PUT(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.dat_hang')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { id, lines } = body
    if (!id) return NextResponse.json({ error: 'Thiếu ID đơn' }, { status: 400 })

    // BẢO VỆ TỒN KHO: đơn đã có hàng về thì khóa sửa cấu trúc / chuyển về Nháp,
    // tránh việc xóa+ghi lại dòng làm mất đợt hàng về và trừ oan tồn kho.
    const editingLines = Array.isArray(lines)
    const revertingToNhap = body.da_dat === false
    if (editingLines || revertingToNhap) {
      const rc = await orderReceiptStats(id)
      if (rc.count > 0) {
        if (editingLines) {
          return NextResponse.json({ error: `Đơn đã nhận hàng (${rc.count} đợt) — không sửa được nội dung đặt. Admin hãy xóa các đợt hàng về trước rồi sửa.` }, { status: 400 })
        }
        return NextResponse.json({ error: 'Đơn đã nhận hàng — không thể chuyển về Nháp.' }, { status: 400 })
      }
    }

    const updates: Record<string, unknown> = {}
    for (const k of ['ngay_dat', 'nha_cung_cap', 'so_don_hang', 'ghi_chu'] as const) {
      if (body[k] !== undefined) {
        const val = typeof body[k] === 'string' ? body[k].trim() : body[k]
        updates[k] = val || null
      }
    }
    if (body.da_dat !== undefined) updates.da_dat = !!body.da_dat

    const { data: order, error } = await supabaseAdmin
      .from('soct_dat_hang')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    // Nếu có truyền mảng lines lên (chỉ tới đây khi rc.count === 0)
    if (editingLines) {
      const validLines = normalizeOrderLines(lines)
      if (validLines.length === 0) {
        return NextResponse.json({ error: 'Đơn phải có ít nhất một dòng hàng hợp lệ' }, { status: 400 })
      }
      const { error: ctDelErr } = await supabaseAdmin.from('soct_dat_hang_ct').delete().eq('id_dat_hang', id)
      if (ctDelErr) throw ctDelErr

      const newCtRows = validLines.map(l => ({
        id_dat_hang: id,
        ma_hang: l.ma_hang,
        sl_dat: l.sl_dat,
      }))
      const { error: ctInsErr } = await supabaseAdmin.from('soct_dat_hang_ct').insert(newCtRows)
      if (ctInsErr) throw ctInsErr
    }

    const changeNote = editingLines
      ? `cập nhật nội dung (${order.da_dat ? 'Đã đặt' : 'Nháp'})`
      : body.da_dat !== undefined
        ? (body.da_dat ? 'chuyển sang Đã đặt' : 'chuyển về Nháp')
        : 'cập nhật thông tin đơn'
    await logAudit(session, 'dat_hang_sua', `${order.so_don_hang || id} · ${changeNote}`)

    const { data: full } = await supabaseAdmin.from('soct_dat_hang').select(ORDER_SELECT).eq('id', id).single()
    await broadcastDatHangChanged()
    return NextResponse.json({ data: full || order })
  } catch (error: unknown) {
    console.error('Error updating dat_hang:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật đơn hàng' }, { status: 500 })
  }
}

// Xóa đơn (id) hoặc xóa 1 dòng chi tiết đơn hàng (line_id)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.dat_hang')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const lineId = searchParams.get('line_id')

    if (!id && !lineId) {
      return NextResponse.json({ error: 'Thiếu ID đơn hoặc ID mục hàng cần xóa' }, { status: 400 })
    }

    // Trường hợp 1: Xóa 1 mục hàng (1 dòng chi tiết) của đơn
    if (lineId) {
      const { data: ctRow, error: fetchErr } = await supabaseAdmin
        .from('soct_dat_hang_ct')
        .select('id_dat_hang, ma_hang, sl_dat, soct_dat_hang ( so_don_hang )')
        .eq('id', lineId)
        .single()

      if (fetchErr || !ctRow) {
        return NextResponse.json({ error: 'Không tìm thấy mục hàng cần xóa' }, { status: 404 })
      }

      // BẢO VỆ TỒN KHO: mục đã có hàng về -> chỉ Admin được xóa (thao tác này trừ tồn kho)
      const { data: hvRows } = await supabaseAdmin
        .from('soct_hang_ve_dot')
        .select('so_luong_nhan')
        .eq('id_dat_hang_ct', lineId)
      const rcLine = (hvRows || []).length
      const qtyLine = (hvRows || []).reduce((s, r) => s + (Number(r.so_luong_nhan) || 0), 0)
      if (rcLine > 0 && session.role !== 'admin') {
        return NextResponse.json({ error: 'Mục hàng đã nhận hàng — chỉ Admin được xóa (thao tác này trừ tồn kho).' }, { status: 403 })
      }

      // Xóa các đợt hàng về của dòng này trước (trigger tự động hoàn tồn kho thực tế)
      if (rcLine > 0) {
        const { error: hvErr } = await supabaseAdmin.from('soct_hang_ve_dot').delete().eq('id_dat_hang_ct', lineId)
        if (hvErr) throw hvErr
      }

      const { error: ctErr } = await supabaseAdmin.from('soct_dat_hang_ct').delete().eq('id', lineId)
      if (ctErr) throw ctErr

      // Kiểm tra xem đơn hàng cha còn dòng chi tiết nào không
      const { count, error: countErr } = await supabaseAdmin
        .from('soct_dat_hang_ct')
        .select('id', { count: 'exact', head: true })
        .eq('id_dat_hang', ctRow.id_dat_hang)

      if (countErr) throw countErr

      let parentDeleted = false
      if (count === 0) {
        const { error: pErr } = await supabaseAdmin.from('soct_dat_hang').delete().eq('id', ctRow.id_dat_hang)
        if (pErr) throw pErr
        parentDeleted = true
      } else {
        const { data: remainingLines, error: linesErr } = await supabaseAdmin
          .from('soct_dat_hang_ct')
          .select('hoan_thanh')
          .eq('id_dat_hang', ctRow.id_dat_hang)

        if (linesErr) throw linesErr

        const isParentComplete = (remainingLines || []).every(l => l.hoan_thanh)
        const { error: updErr } = await supabaseAdmin
          .from('soct_dat_hang')
          .update({ hoan_thanh: isParentComplete })
          .eq('id', ctRow.id_dat_hang)

        if (updErr) throw updErr
      }

      const parentObj = Array.isArray(ctRow.soct_dat_hang) ? ctRow.soct_dat_hang[0] : ctRow.soct_dat_hang
      await logAudit(
        session,
        'dat_hang_xoa_dong',
        `Đơn ${parentObj?.so_don_hang || ctRow.id_dat_hang} · ${ctRow.ma_hang} (đặt ${ctRow.sl_dat}${qtyLine > 0 ? `, hoàn tồn -${qtyLine}` : ''})`,
      )

      await broadcastDatHangChanged()
      if (qtyLine > 0) await broadcastKhoChanged()
      return NextResponse.json({ success: true, parentDeleted })
    }

    // Trường hợp 2: Xóa toàn bộ đơn đặt hàng
    const { data: orderMeta } = await supabaseAdmin
      .from('soct_dat_hang')
      .select('so_don_hang, nha_cung_cap')
      .eq('id', id!)
      .maybeSingle()

    // BẢO VỆ TỒN KHO: đơn đã có hàng về -> chỉ Admin được xóa (thao tác này trừ tồn kho)
    const rcOrder = await orderReceiptStats(id!)
    if (rcOrder.count > 0 && session.role !== 'admin') {
      return NextResponse.json({ error: 'Đơn đã nhận hàng — chỉ Admin được xóa (thao tác này trừ tồn kho).' }, { status: 403 })
    }

    if (rcOrder.ctIds.length > 0 && rcOrder.count > 0) {
      const { error: hvErr } = await supabaseAdmin.from('soct_hang_ve_dot').delete().in('id_dat_hang_ct', rcOrder.ctIds)
      if (hvErr) throw hvErr
    }

    const { error } = await supabaseAdmin.from('soct_dat_hang').delete().eq('id', id!)
    if (error) throw error

    await logAudit(
      session,
      'dat_hang_xoa',
      `${orderMeta?.so_don_hang || id} (${orderMeta?.nha_cung_cap || 'Chưa có NCC'}${rcOrder.totalQty > 0 ? `, hoàn tồn -${rcOrder.totalQty}` : ''})`,
    )

    await broadcastDatHangChanged()
    if (rcOrder.totalQty > 0) await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting dat_hang:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xóa đơn đặt hàng' }, { status: 500 })
  }
}
