import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  CR_AGENT_ONLINE_MS,
  hashAgentKey,
  isScheduleDueNow,
  normalizeSnmpCommunity,
  parseCrSchedule,
  resolveAgentUpdatePayload,
} from '@/lib/counter-reader'
import { getCrAgentReleaseConfig } from '@/lib/counter-reader-server'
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
      .select('id, ma_khach_hang, ten_diem, schedule_json, on_demand_requested_at, last_heartbeat_at, last_sync_at, last_host, agent_version, status')
      .eq('agent_key_hash', keyHash)
      .neq('status', 'revoked')
      .single()

    if (!agent) return NextResponse.json({ error: 'Agent Key không hợp lệ hoặc đã bị thu hồi' }, { status: 401 })

    const host = (request.headers.get('x-agent-host') || '').trim().slice(0, 100) || undefined
    const version = (request.headers.get('x-agent-version') || '').trim().slice(0, 32) || undefined
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()

    const prevBeatMs = agent.last_heartbeat_at ? new Date(String(agent.last_heartbeat_at)).getTime() : 0
    const wokeFromOffline = prevBeatMs === 0 || nowMs - prevBeatMs > CR_AGENT_ONLINE_MS
    const hostChanged = Boolean(host && host !== agent.last_host)
    const versionChanged = Boolean(version && version !== agent.agent_version)

    const patch: Record<string, unknown> = { last_heartbeat_at: nowIso }
    if (host) patch.last_host = host
    if (version) patch.agent_version = version

    await supabaseAdmin.from('soct_cr_agents').update(patch).eq('id', agent.id)

    // Khi Agent tỉnh dậy từ Offline, đổi máy, hoặc vừa nâng cấp phiên bản -> phát Realtime lên PC/Mobile
    if (wokeFromOffline) {
      await supabaseAdmin
        .from('soct_cr_alerts')
        .update({ resolved: true, resolved_at: nowIso })
        .eq('agent_id', agent.id)
        .eq('type', 'offline')
        .eq('resolved', false)
      await broadcastCounterChanged()
    } else if (hostChanged || versionChanged) {
      await broadcastCounterChanged()
    }

    const schedule = parseCrSchedule(agent.schedule_json)
    const onDemand = Boolean(
      agent.on_demand_requested_at &&
        (!agent.last_sync_at ||
          new Date(agent.on_demand_requested_at).getTime() > new Date(agent.last_sync_at).getTime())
    )
    const dueCheck = isScheduleDueNow(schedule, agent.last_sync_at)
    const releaseCfg = await getCrAgentReleaseConfig()
    const effectiveVersion = version || (agent.agent_version ? String(agent.agent_version) : null)
    const updatePayload = resolveAgentUpdatePayload(
      releaseCfg,
      String(agent.ma_khach_hang || ''),
      effectiveVersion
    )

    const targets = schedule.targets || []

    return NextResponse.json({
      ok: true,
      customerCode: agent.ma_khach_hang,
      customerName: agent.ten_diem,
      schedule,
      targets,
      community: normalizeSnmpCommunity(schedule.community),
      onlyCustomTargets: Boolean(schedule.onlyCustomTargets && targets.length > 0),
      shouldScanNow: onDemand || dueCheck.due,
      reason: onDemand ? 'Yêu cầu đọc đột xuất từ Web' : dueCheck.reason || null,
      ...(updatePayload ? { update: updatePayload } : {}),
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi heartbeat Agent' },
      { status: 500 }
    )
  }
}
