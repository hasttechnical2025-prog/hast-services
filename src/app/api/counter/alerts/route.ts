import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'
import { broadcastCounterChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function PUT(request: Request) {
  try {
    const auth = await requireCrAuth('resolveAlerts')
    if (!auth) return NextResponse.json({ error: 'Không có quyền xử lý cảnh báo' }, { status: 401 })

    const body = (await request.json()) as { id?: string }
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID cảnh báo' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_cr_alerts')
      .update({
        resolved: true,
        resolved_by: auth.session.id,
        resolved_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('id, printer_id, type')
      .single()
    if (error) throw error

    // Also clear anomaly note on printer if this was a counter_drop alert
    if (data.type === 'counter_drop' && data.printer_id) {
      await supabaseAdmin
        .from('soct_cr_printers')
        .update({ anomaly_note: null })
        .eq('id', data.printer_id)
    }

    await logAudit(auth.session, 'Xử lý cảnh báo Counter Reader', `Alert ${id}`)
    await broadcastCounterChanged()
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi xử lý cảnh báo' },
      { status: 500 }
    )
  }
}
