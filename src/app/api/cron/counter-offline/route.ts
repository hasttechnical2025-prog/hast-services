import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isBaoTri } from '@/lib/config'
import { getCrTelegramConfig, sendCrTelegram } from '@/lib/counter-reader-server'
import { escapeHtml } from '@/lib/counter-reader'
import { broadcastCounterChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/cron/counter-offline
 * Cron 09:00 sáng VN (T2-T7): kiểm tra Trạm Agent mất tín hiệu quá `alertOfflineHours` (mặc định 48h).
 * - Fail-closed với CRON_SECRET, bỏ qua khi chế độ bảo trì bật.
 * - Chống spam: mỗi trạm chỉ tạo 1 cảnh báo `offline` đang mở; khi Agent tỉnh dậy sẽ tự đóng cảnh báo cũ.
 */
export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get('authorization')
    const secret = process.env.CRON_SECRET
    if (!secret || authHeader !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Dọn cứng các phiên Print & Scan SMB tạm đã hết hạn (Zero-Retention, không thêm slot cron Vercel)
    await supabaseAdmin.from('soct_pd_sessions').delete().lt('expires_at', new Date().toISOString())

    if (await isBaoTri()) {
      return NextResponse.json({ message: 'Hệ thống đang bảo trì — bỏ qua' })
    }

    const teleCfg = await getCrTelegramConfig()
    const thresholdHours = Math.max(6, Math.min(168, Number(teleCfg.alertOfflineHours) || 48))
    const thresholdMs = thresholdHours * 3600 * 1000
    const nowMs = Date.now()

    const [agentsRes, openAlertsRes] = await Promise.all([
      supabaseAdmin
        .from('soct_cr_agents')
        .select('id, ma_khach_hang, ten_diem, last_heartbeat_at, last_sync_at, last_host')
        .eq('status', 'active')
        .not('last_heartbeat_at', 'is', null),
      supabaseAdmin
        .from('soct_cr_alerts')
        .select('agent_id')
        .eq('type', 'offline')
        .eq('resolved', false),
    ])

    if (agentsRes.error) throw agentsRes.error
    if (openAlertsRes.error) throw openAlertsRes.error

    const alertedAgentIds = new Set((openAlertsRes.data || []).map((a) => String(a.agent_id || '')))
    const newlyOffline: Array<{
      id: string
      code: string
      name: string
      host: string
      hoursAgo: number
    }> = []

    for (const a of agentsRes.data || []) {
      const id = String(a.id)
      if (alertedAgentIds.has(id)) continue
      const lastBeatMs = Math.max(
        a.last_heartbeat_at ? new Date(String(a.last_heartbeat_at)).getTime() : 0,
        a.last_sync_at ? new Date(String(a.last_sync_at)).getTime() : 0
      )
      if (!lastBeatMs || nowMs - lastBeatMs <= thresholdMs) continue
      newlyOffline.push({
        id,
        code: String(a.ma_khach_hang || '—'),
        name: String(a.ten_diem || ''),
        host: String(a.last_host || 'PC'),
        hoursAgo: Math.floor((nowMs - lastBeatMs) / 3600_000),
      })
    }

    if (newlyOffline.length === 0) {
      return NextResponse.json({ ok: true, alerted: 0 })
    }

    const insertRows = newlyOffline.map((a) => ({
      type: 'offline',
      severity: 'amber',
      agent_id: a.id,
      message: `Trạm Agent (${a.host}) mất kết nối quá ${a.hoursAgo} giờ (ngưỡng ${thresholdHours}h). Kiểm tra máy tính khách có tắt nguồn hoặc bị chặn mạng không.`,
    }))
    const { error: insErr } = await supabaseAdmin.from('soct_cr_alerts').insert(insertRows)
    if (insErr) throw insErr

    if (teleCfg.enabled) {
      const lines = newlyOffline
        .slice(0, 15)
        .map((a) => `• <b>${escapeHtml(a.code)}</b> — ${escapeHtml(a.name)} (${escapeHtml(a.host)}, mất ${a.hoursAgo}h)`)
      const more = newlyOffline.length > 15 ? `\n… và ${newlyOffline.length - 15} trạm khác.` : ''
      await sendCrTelegram(
        `⚠️ <b>CẢNH BÁO AGENT OFFLINE QUÁ ${thresholdHours}H</b>\n` +
          `Phát hiện <b>${newlyOffline.length} trạm</b> mất tín hiệu:\n` +
          lines.join('\n') +
          more
      )
    }

    await broadcastCounterChanged()
    return NextResponse.json({ ok: true, alerted: newlyOffline.length })
  } catch (err: unknown) {
    console.error('Error in cron counter-offline:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cron counter-offline' },
      { status: 500 }
    )
  }
}
