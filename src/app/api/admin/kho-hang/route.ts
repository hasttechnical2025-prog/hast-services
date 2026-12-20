import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole, requireTab } from '@/lib/session'
import { broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

// Lấy danh sách hàng hóa trong kho
export async function GET() {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    // Lấy toàn bộ (kho hàng có thể vượt 1000 mã). Chọn rõ cột kho, bỏ 3 cột giá niêm yết
    // (đã có API phân quyền riêng /api/admin/gia-niem-yet) và created_at để giảm egress.
    const data = await selectAll((from, to) => supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang, ten_hang, model, hang, ton_kho, nguong_dat, ngung_su_dung, ma_thay_the')
      .order('ma_hang')
      .range(from, to))

    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error fetching inventory:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải kho hàng' }, { status: 500 })
  }
}

// Thêm hàng hóa mới hoặc cập nhật tồn kho (theo quyền tab kho_hang.ton_kho)
export async function POST(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.ton_kho')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { ma_hang, ten_hang, model, hang, ton_kho, ngung_su_dung, ma_thay_the } = body

    const Aup = String(ma_hang || '').trim().toUpperCase()
    const tenClean = String(ten_hang || '').trim()
    if (!Aup || !tenClean) {
      return NextResponse.json({ error: 'Thiếu mã hàng hoặc tên hàng' }, { status: 400 })
    }

    // Mã tương đương: danh sách phân tách bằng dấu phẩy, chuẩn hóa IN HOA, bỏ trùng.
    const parseList = (s: unknown) => [...new Set(String(s || '').split(',').map(t => t.trim().toUpperCase()).filter(Boolean))]
    const fmtList = (arr: string[]) => (arr.length ? arr.join(', ') : null)
    const newList = parseList(ma_thay_the).filter(c => c !== Aup) // loại chính nó

    const tonNum = Number(ton_kho)
    const tonClean = Number.isFinite(tonNum) ? Math.trunc(tonNum) : 0

    // Bản ghi cũ của mã này (để đồng bộ 2 chiều mã tương đương & ghi audit log thay đổi tồn).
    const { data: cur } = await supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang, ten_hang, ton_kho, ma_thay_the, ngung_su_dung')
      .eq('ma_hang', Aup)
      .maybeSingle()
    const oldList = parseList(cur?.ma_thay_the)

    const { data, error } = await supabaseAdmin
      .from('soct_kho_hang')
      .upsert({
        ma_hang: Aup,
        ten_hang: tenClean,
        model: model ? String(model).trim() : null,
        hang: hang ? String(hang).trim() : null,
        ton_kho: tonClean,
        ngung_su_dung: !!ngung_su_dung,
        ma_thay_the: fmtList(newList)
      })
      .select('ma_hang, ten_hang, model, hang, ton_kho, nguong_dat, ngung_su_dung, ma_thay_the')
      .single()

    if (error) throw error

    // ĐỒNG BỘ 2 CHIỀU (pairwise): mã B được thêm -> tự thêm mã này (A) vào danh sách của B;
    // mã B bị gỡ -> tự gỡ A khỏi B. Chỉ đụng các mã có thật trong kho.
    const added = newList.filter(c => !oldList.includes(c))
    const removed = oldList.filter(c => !newList.includes(c))
    const affected = [...new Set([...added, ...removed])]
    if (affected.length) {
      const { data: rows } = await supabaseAdmin.from('soct_kho_hang').select('ma_hang, ma_thay_the').in('ma_hang', affected)
      for (const b of (rows || [])) {
        const bUp = String(b.ma_hang).toUpperCase()
        const bList = parseList(b.ma_thay_the)
        let changed = false
        if (added.includes(bUp) && !bList.includes(Aup)) { bList.push(Aup); changed = true }
        if (removed.includes(bUp) && bList.includes(Aup)) { bList.splice(bList.indexOf(Aup), 1); changed = true }
        if (changed) await supabaseAdmin.from('soct_kho_hang').update({ ma_thay_the: fmtList(bList) }).eq('ma_hang', b.ma_hang)
      }
    }

    const detail = cur
      ? `${Aup} (${tenClean})${Number(cur.ton_kho) !== tonClean ? ` · tồn ${cur.ton_kho} → ${tonClean}` : ''}${!!cur.ngung_su_dung !== !!ngung_su_dung ? ` · ${ngung_su_dung ? 'ngưng dùng' : 'dùng lại'}` : ''}`
      : `${Aup} (${tenClean}) · tồn ${tonClean}`
    await logAudit(session, cur ? 'kho_sua' : 'kho_them', detail)

    await broadcastKhoChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating inventory item:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi lưu kho hàng' }, { status: 500 })
  }
}

// Xóa 1 mã hàng khỏi kho hàng (theo quyền tab kho_hang.ton_kho — cấm xóa toàn bộ kho)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.ton_kho')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const ma_hang = String(searchParams.get('ma_hang') || '').trim().toUpperCase()

    if (!ma_hang) {
      return NextResponse.json({ error: 'Thiếu mã hàng cần xóa' }, { status: 400 })
    }

    // Đọc thông tin trước khi xóa để dọn liên kết mã tương đương 2 chiều & ghi audit log.
    const { data: cur } = await supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang, ten_hang, ton_kho, ma_thay_the')
      .eq('ma_hang', ma_hang)
      .maybeSingle()

    const { error } = await supabaseAdmin
      .from('soct_kho_hang')
      .delete()
      .eq('ma_hang', ma_hang)

    if (error) throw error

    // Gỡ mã vừa xóa khỏi ma_thay_the của các mã tương đương để tránh mã ma.
    const parseList = (s: unknown) => [...new Set(String(s || '').split(',').map(t => t.trim().toUpperCase()).filter(Boolean))]
    const fmtList = (arr: string[]) => (arr.length ? arr.join(', ') : null)
    const linked = parseList(cur?.ma_thay_the).filter(c => c !== ma_hang)
    if (linked.length) {
      const { data: rows } = await supabaseAdmin.from('soct_kho_hang').select('ma_hang, ma_thay_the').in('ma_hang', linked)
      for (const b of (rows || [])) {
        const bList = parseList(b.ma_thay_the)
        const next = bList.filter(c => c !== ma_hang)
        if (next.length !== bList.length) {
          await supabaseAdmin.from('soct_kho_hang').update({ ma_thay_the: fmtList(next) }).eq('ma_hang', b.ma_hang)
        }
      }
    }

    await logAudit(session, 'kho_xoa', `${ma_hang}${cur ? ` (${cur.ten_hang}, tồn ${cur.ton_kho})` : ''}`)

    await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting inventory item:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xóa mã hàng' }, { status: 500 })
  }
}
