import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type Body = { id?: number | string; undo?: boolean; ma?: string; sl?: number | string }

// POST { id, ma, sl }   -> đánh dấu ca ĐÃ LẮP TRẢ (vật tư mượn về kho, vật tư lắp vào máy trừ kho).
// POST { id, undo:true } -> HỦY lắp trả (mở lại trạng thái đang mượn).
export async function POST(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền thao tác lắp trả' }, { status: 401 })

    const b = (await request.json()) as Body
    if (!b.id) return NextResponse.json({ error: 'Thiếu id ca' }, { status: 400 })

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('soct_bh_fbvn')
      .select('id, serial, product_code')
      .eq('id', b.id)
      .maybeSingle()
    if (fetchErr) throw fetchErr
    if (!existing) return NextResponse.json({ error: 'Không tìm thấy ca bảo hành' }, { status: 404 })

    if (b.undo) {
      const { error } = await supabaseAdmin
        .from('soct_bh_fbvn')
        .update({ lap_tra: false, lap_tra_luc: null, lap_tra_ma: null, lap_tra_sl: null })
        .eq('id', b.id)
      if (error) throw error
      await logAudit(session, 'Hủy lắp trả BH', `serial ${existing.serial || '-'} · id ${String(b.id)}`)
      return NextResponse.json({ success: true })
    }

    const ma = String(b.ma || '').trim().toUpperCase()
    const slNum = Number(b.sl)
    if (!ma) return NextResponse.json({ error: 'Thiếu mã vật tư lắp vào máy' }, { status: 400 })
    if (!Number.isInteger(slNum) || slNum <= 0) {
      return NextResponse.json({ error: 'Số lượng phải là số nguyên > 0' }, { status: 400 })
    }

    const { error } = await supabaseAdmin
      .from('soct_bh_fbvn')
      .update({ lap_tra: true, lap_tra_luc: new Date().toISOString(), lap_tra_ma: ma, lap_tra_sl: slNum })
      .eq('id', b.id)
    if (error) throw error

    await logAudit(
      session,
      'Lắp trả BH',
      `serial ${existing.serial || '-'} · hoàn ${existing.product_code || '-'} → lắp ${ma} ×${slNum}`,
    )
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error POST bh/lap-tra:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
