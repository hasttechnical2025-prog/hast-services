import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export async function POST(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.ton_kho')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { items } = await request.json()

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Không có dữ liệu để import' }, { status: 400 })
    }

    const parseList = (s: unknown) =>
      [...new Set(String(s || '').split(',').map(t => t.trim().toUpperCase()).filter(Boolean))]
    const fmtList = (arr: string[]) => (arr.length ? arr.join(', ') : null)

    // Chuẩn hóa & gộp trùng theo ma_hang (dòng sau thắng dòng trước — tránh lỗi ON CONFLICT 2 lần cùng batch).
    const dedup = new Map<string, Record<string, unknown>>()
    for (const it of items) {
      const ma = String(it?.ma_hang || '').trim().toUpperCase()
      const ten = String(it?.ten_hang || '').trim()
      if (!ma || !ten) continue
      const r: Record<string, unknown> = {
        ma_hang: ma,
        ten_hang: ten,
        model: it.model != null && String(it.model).trim() !== '' ? String(it.model).trim() : null,
        hang: it.hang != null && String(it.hang).trim() !== '' ? String(it.hang).trim() : null,
      }
      if (it.ton_kho !== undefined && it.ton_kho !== null && it.ton_kho !== '') {
        const n = Number(it.ton_kho)
        if (Number.isFinite(n)) r.ton_kho = Math.trunc(n)
      }
      if (it.ngung_su_dung !== undefined && it.ngung_su_dung !== null) {
        r.ngung_su_dung = !!it.ngung_su_dung
      }
      if (it.ma_thay_the !== undefined) {
        const list = parseList(it.ma_thay_the).filter(c => c !== ma)
        r.ma_thay_the = fmtList(list)
      }
      dedup.set(ma, r)
    }

    if (dedup.size === 0) {
      return NextResponse.json({ error: 'Không có dòng hợp lệ để import' }, { status: 400 })
    }

    // Nếu dòng cập nhật KHÔNG gửi ton_kho -> giữ nguyên tồn cũ (mã mới mặc định 0).
    const keys = [...dedup.keys()]
    const existingTon = new Map<string, number>()
    for (let i = 0; i < keys.length; i += 500) {
      const slice = keys.slice(i, i + 500)
      const { data: ex } = await supabaseAdmin
        .from('soct_kho_hang')
        .select('ma_hang, ton_kho')
        .in('ma_hang', slice)
      for (const row of ex || []) {
        existingTon.set(String(row.ma_hang).toUpperCase(), Number(row.ton_kho) || 0)
      }
    }

    const rows = keys.map(ma => {
      const r = { ...dedup.get(ma)! }
      if (r.ton_kho === undefined) {
        r.ton_kho = existingTon.has(ma) ? existingTon.get(ma)! : 0
      }
      return r
    })

    // Upsert theo batch 500 dòng, không trả toàn bộ mảng data để tiết kiệm egress.
    let totalSaved = 0
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500)
      const { error } = await supabaseAdmin
        .from('soct_kho_hang')
        .upsert(chunk, { onConflict: 'ma_hang' })
      if (error) throw error
      totalSaved += chunk.length
    }

    await logAudit(session, 'kho_import_excel', `Import ${totalSaved} mã vật tư (${existingTon.size} cập nhật, ${totalSaved - existingTon.size} mới)`)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true, count: totalSaved })
  } catch (error: unknown) {
    console.error('Lỗi bulk import kho hàng:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi import kho hàng' }, { status: 500 })
  }
}
