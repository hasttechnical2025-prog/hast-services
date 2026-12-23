import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  _request: Request,
  context: { params: Promise<{ serial: string }> }
) {
  try {
    const auth = await requireCrAuth('viewCounters')
    if (!auth) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { serial: rawSerial } = await context.params
    const serial = decodeURIComponent(rawSerial).trim()

    const { data: printer, error } = await supabaseAdmin
      .from('soct_cr_printers')
      .select('*')
      .eq('serial', serial)
      .single()
    if (error || !printer) {
      return NextResponse.json({ error: 'Không tìm thấy máy photocopy' }, { status: 404 })
    }

    const [readingsRes, agentRes, khRes] = await Promise.all([
      supabaseAdmin
        .from('soct_cr_readings')
        .select('*')
        .eq('printer_id', printer.id)
        .order('reading_date', { ascending: true })
        .limit(400),
      printer.agent_id
        ? supabaseAdmin.from('soct_cr_agents').select('id, ma_khach_hang, ten_diem').eq('id', printer.agent_id).single()
        : Promise.resolve({ data: null }),
      printer.khach_hang_id
        ? supabaseAdmin
            .from('soct_khach_hang')
            .select('id, ma_khach_cum, ten_khach_hang, ma_may, vi_tri_dat_may')
            .eq('id', printer.khach_hang_id)
            .single()
        : Promise.resolve({ data: null }),
    ])

    const rawList = readingsRes.data || []
    const history = rawList
      .map((r, idx) => {
        const prev = idx > 0 ? rawList[idx - 1] : null
        return {
          date: String(r.reading_date),
          total: Number(r.total) || 0,
          bw: Number(r.bw) || 0,
          color: Number(r.color) || 0,
          deltaTotal: prev ? (Number(r.total) || 0) - (Number(prev.total) || 0) : 0,
          deltaBw: prev ? (Number(r.bw) || 0) - (Number(prev.bw) || 0) : 0,
          deltaColor: prev ? (Number(r.color) || 0) - (Number(prev.color) || 0) : 0,
          ip: String(r.ip || ''),
          anomaly: r.anomaly_note ? String(r.anomaly_note) : null,
          syncedSctMonth: r.synced_sct_month ? String(r.synced_sct_month) : null,
        }
      })
      .reverse()

    return NextResponse.json({
      data: {
        printer: {
          id: printer.id,
          serial: printer.serial,
          agentId: printer.agent_id,
          khachHangId: printer.khach_hang_id,
          customerCode: khRes.data?.ma_khach_cum || agentRes.data?.ma_khach_hang || 'CHUA-GAN',
          customerName: khRes.data?.ten_khach_hang || agentRes.data?.ten_diem || 'Chưa gán khách hàng',
          machineCode: printer.ma_may_override || khRes.data?.ma_may || '—',
          brand: printer.brand,
          model: printer.model,
          fullModel: printer.full_model || printer.model,
          ip: printer.ip || '',
          location: printer.location || khRes.data?.vi_tri_dat_may || '',
          isColor: Boolean(printer.is_color),
          total: Number(printer.total) || 0,
          bw: Number(printer.bw) || 0,
          color: Number(printer.color) || 0,
          details: printer.details_json || {},
          anomalyNote: printer.anomaly_note || null,
          lastSeenAt: printer.last_seen_at,
        },
        history,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải chi tiết máy' },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ serial: string }> }
) {
  try {
    const auth = await requireCrAuth('editMachineMeta')
    if (!auth) return NextResponse.json({ error: 'Không có quyền sửa thông tin máy' }, { status: 401 })

    const { serial: rawSerial } = await context.params
    const serial = decodeURIComponent(rawSerial).trim()
    const body = (await request.json()) as Record<string, unknown>

    const updates: Record<string, unknown> = {}
    if (body.location !== undefined) updates.location = String(body.location || '').trim()
    if (body.machineCode !== undefined) {
      const mc = String(body.machineCode || '').trim()
      updates.ma_may_override = mc || null
    }
    if (body.khachHangId !== undefined) {
      updates.khach_hang_id = body.khachHangId ? String(body.khachHangId).trim() : null
    }
    if (body.agentId !== undefined) {
      updates.agent_id = body.agentId ? String(body.agentId).trim() : null
    }
    if (body.clearAnomaly) updates.anomaly_note = null

    const { data, error } = await supabaseAdmin
      .from('soct_cr_printers')
      .update(updates)
      .eq('serial', serial)
      .select('*')
      .single()
    if (error) throw error

    await logAudit(auth.session, 'Cập nhật máy Counter Reader', `Serial ${serial}`)
    return NextResponse.json({ data })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật máy' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ serial: string }> }
) {
  try {
    const auth = await requireCrAuth('deleteRecords')
    if (!auth) return NextResponse.json({ error: 'Không có quyền xóa máy' }, { status: 401 })

    const { serial: rawSerial } = await context.params
    const serial = decodeURIComponent(rawSerial).trim()

    const { error } = await supabaseAdmin.from('soct_cr_printers').delete().eq('serial', serial)
    if (error) throw error

    await logAudit(auth.session, 'Xóa máy Counter Reader', `Serial ${serial}`)
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi xóa máy' },
      { status: 500 }
    )
  }
}
