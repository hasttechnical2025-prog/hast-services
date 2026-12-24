import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey, isScheduleDueNow, parseCrSchedule } from '@/lib/counter-reader'
import { broadcastCounterChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/counter/agent/schedule
 * Ultra-lightweight heartbeat (~300 bytes) called by remote LAN Agent with x-agent-key.
 * NEVER exposes Supabase keys or any other customer's data.
 */
export async function GET(request: Request) {
  try {
    const rawKey = (request.headers.get('x-agent-key') || '').trim()
    if (!rawKey) return NextResponse.json({ error: 'Thiếu x-agent-key' }, { status: 401 })

    const keyHash = hashAgentKey(rawKey)
    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, schedule_json, on_demand_requested_at, last_heartbeat_at, last_sync_at, status')
      .eq('agent_key_hash', keyHash)
      .neq('status', 'revoked')
      .single()

    if (!agent) return NextResponse.json({ error: 'Agent Key không hợp lệ hoặc đã bị thu hồi' }, { status: 401 })

    const host = (request.headers.get('x-agent-host') || '').trim().slice(0, 100) || undefined
    const version = (request.headers.get('x-agent-version') || '').trim().slice(0, 32) || undefined

    const patch: Record<string, unknown> = { last_heartbeat_at: new Date().toISOString() }
    if (host) patch.last_host = host
    if (version) patch.agent_version = version

    await supabaseAdmin.from('soct_cr_agents').update(patch).eq('id', agent.id)
    if (!agent.last_heartbeat_at) {
      await broadcastCounterChanged()
    }

    const schedule = parseCrSchedule(agent.schedule_json)
    const onDemand = Boolean(
      agent.on_demand_requested_at &&
        (!agent.last_sync_at ||
          new Date(agent.on_demand_requested_at).getTime() > new Date(agent.last_sync_at).getTime())
    )
    const dueCheck = isScheduleDueNow(schedule, agent.last_sync_at)

    return NextResponse.json({
      ok: true,
      customerCode: agent.ma_khach_hang,
      customerName: agent.ten_diem,
      schedule,
      shouldScanNow: onDemand || dueCheck.due,
      reason: onDemand ? 'Yêu cầu đọc đột xuất từ Web' : dueCheck.reason || null,
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi heartbeat Agent' },
      { status: 500 }
    )
  }
}
