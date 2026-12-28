import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { clientIp } from '@/lib/rate-limit'
import {
  CR_AGENT_ONLINE_MS,
  formatDisplaySerial,
  formatScheduleSummary,
  parseCrSchedule,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/
const RATE_BUCKET = '__cr_portal__'
const MAX_FAILS_15M = 15

async function isPortalRateLimited(ip: string): Promise<boolean> {
  try {
    const since = new Date(Date.now() - 15 * 60_000).toISOString()
    const { count, error } = await supabaseAdmin
      .from('soct_login_attempts')
      .select('*', { count: 'exact', head: true })
      .eq('username', RATE_BUCKET)
      .eq('ip', ip)
      .eq('thanh_cong', false)
      .gte('tao_luc', since)
    if (error) return false
    return (count || 0) >= MAX_FAILS_15M
  } catch {
    return false
  }
}

async function recordPortalFail(ip: string): Promise<void> {
  try {
    await supabaseAdmin
      .from('soct_login_attempts')
      .insert({ ip, username: RATE_BUCKET, thanh_cong: false })
  } catch {
    /* best-effort */
  }
}

/**
 * PUBLIC isolated read-only endpoint for customer portal (counter.hasttech.app/v/<token>).
 * Security:
 * - Strictly scoped to 128-bit random token (never machine code).
 * - IP rate-limited on invalid tokens.
 * - Returns ONLY objective technical data: Counter numbers (Total/B&W/Color), optional Toner status,
 *   and Reading Timestamp Logs. NEVER returns billing usage, closing status, pricing, internal IPs,
 *   staff/KTV names, or other customers.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const ip = clientIp(request)
    if (await isPortalRateLimited(ip)) {
      return NextResponse.json(
        { error: 'Too Many Requests' },
        { status: 429, headers: { 'cache-control': 'no-store' } },
      )
    }

    const { token: rawToken } = await context.params
    const token = String(rawToken || '').trim()
    if (!TOKEN_RE.test(token)) {
      await recordPortalFail(ip)
      return NextResponse.json(
        { error: 'Not Found' },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      )
    }

    const { data: agent, error: agentErr } = await supabaseAdmin
      .from('soct_cr_agents')
      .select(
        'id, khach_hang_id, ma_khach_hang, ten_diem, dia_chi, schedule_json, status, last_heartbeat_at, last_sync_at, portal_enabled, portal_show_toner, portal_show_logs',
      )
      .eq('portal_token', token)
      .eq('portal_enabled', true)
      .neq('status', 'revoked')
      .maybeSingle()

    if (agentErr) throw agentErr
    if (!agent) {
      await recordPortalFail(ip)
      return NextResponse.json(
        { error: 'Not Found' },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      )
    }

    const showToner = agent.portal_show_toner !== false
    const showLogs = agent.portal_show_logs !== false
    const nowMs = Date.now()
    const lastBeatMs = Math.max(
      agent.last_heartbeat_at ? new Date(String(agent.last_heartbeat_at)).getTime() : 0,
      agent.last_sync_at ? new Date(String(agent.last_sync_at)).getTime() : 0,
    )
    const agentOnline = lastBeatMs > 0 && nowMs - lastBeatMs <= CR_AGENT_ONLINE_MS
    const agentLastSyncMs = agent.last_sync_at ? new Date(String(agent.last_sync_at)).getTime() : 0

    const [printersRes, khRes, logsRes] = await Promise.all([
      supabaseAdmin
        .from('soct_cr_printers')
        .select('id, serial, brand, model, location, is_color, total, bw, color, details_json, last_seen_at')
        .eq('agent_id', agent.id)
        .order('model', { ascending: true }),
      agent.khach_hang_id
        ? supabaseAdmin
            .from('soct_khach_hang')
            .select('ma_may, ten_khach_hang, dia_chi, vi_tri_dat_may')
            .eq('id', agent.khach_hang_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      showLogs
        ? supabaseAdmin
            .from('soct_cr_sync_logs')
            .select('id, serial, model, trigger_type, total, bw, color, synced_at')
            .eq('agent_id', agent.id)
            .order('synced_at', { ascending: false })
            .limit(60)
        : Promise.resolve({ data: [] }),
    ])

    const rawPrinters = printersRes.data || []
    const printerBrandBySerial = new Map<string, string>()
    const printers = rawPrinters.map((p) => {
      const brand = String(p.brand || 'Other')
      printerBrandBySerial.set(String(p.serial), brand)
      const lastSeenMs = p.last_seen_at ? new Date(String(p.last_seen_at)).getTime() : 0
      const missingInLan = agentOnline && agentLastSyncMs > 0 && lastSeenMs > 0 && agentLastSyncMs - lastSeenMs > 2 * 60 * 1000
      const details = (p.details_json || {}) as { toner?: Record<string, { percent?: number | null; status?: string }> }

      // Chỉ lọc đúng % / trạng thái mực (nếu Office bật), không lộ details nội bộ khác
      let toner: Record<string, { percent: number | null; status: string }> | null = null
      if (showToner && details.toner && typeof details.toner === 'object') {
        const clean: Record<string, { percent: number | null; status: string }> = {}
        for (const c of ['k', 'c', 'm', 'y'] as const) {
          const ch = details.toner[c]
          if (ch) {
            clean[c] = {
              percent: typeof ch.percent === 'number' ? ch.percent : null,
              status: String(ch.status || 'unknown'),
            }
          }
        }
        if (Object.keys(clean).length > 0) toner = clean
      }

      return {
        serial: formatDisplaySerial(String(p.serial), brand),
        brand,
        model: String(p.model || 'Unknown'),
        location: String(p.location || ''),
        isColor: Boolean(p.is_color || Number(p.color) > 0),
        online: agentOnline && !missingInLan,
        lastSeenAt: p.last_seen_at ? String(p.last_seen_at) : null,
        total: Number(p.total) || 0,
        bw: Number(p.bw) || 0,
        color: Number(p.color) || 0,
        toner,
      }
    })

    // Nhật ký giờ đọc: ưu tiên bảng soct_cr_sync_logs (ghi từng lần đọc + hình thức đọc);
    // nếu điểm máy vừa nâng cấp chưa có log mới thì fallback nhẹ sang soct_cr_readings gần nhất.
    let logs: Array<{
      id: string
      syncedAt: string
      triggerType: 'scheduled' | 'on_demand' | 'install'
      model: string
      serial: string
      total: number
      bw: number
      color: number
    }> = []

    if (showLogs) {
      const rawLogs = (logsRes.data || []) as Array<{
        id: string
        serial: string
        model: string
        trigger_type: string
        total: number
        bw: number
        color: number
        synced_at: string
      }>

      if (rawLogs.length > 0) {
        logs = rawLogs.map((l) => {
          const brand = printerBrandBySerial.get(l.serial) || ''
          const t = l.trigger_type === 'on_demand' || l.trigger_type === 'install' ? l.trigger_type : 'scheduled'
          return {
            id: String(l.id),
            syncedAt: String(l.synced_at),
            triggerType: t,
            model: String(l.model || ''),
            serial: formatDisplaySerial(String(l.serial), brand),
            total: Number(l.total) || 0,
            bw: Number(l.bw) || 0,
            color: Number(l.color) || 0,
          }
        })
      } else if (rawPrinters.length > 0) {
        const printerIds = rawPrinters.map((p) => String(p.id))
        const printerById = new Map(rawPrinters.map((p) => [String(p.id), p]))
        const { data: legacyReadings } = await supabaseAdmin
          .from('soct_cr_readings')
          .select('id, printer_id, serial, total, bw, color, updated_at, reading_date')
          .in('printer_id', printerIds)
          .order('updated_at', { ascending: false })
          .limit(40)

        logs = (legacyReadings || []).map((r) => {
          const pr = printerById.get(String(r.printer_id))
          const brand = String(pr?.brand || '')
          return {
            id: String(r.id),
            syncedAt: String(r.updated_at || `${r.reading_date}T00:00:00Z`),
            triggerType: 'scheduled' as const,
            model: String(pr?.model || ''),
            serial: formatDisplaySerial(String(r.serial || ''), brand),
            total: Number(r.total) || 0,
            bw: Number(r.bw) || 0,
            color: Number(r.color) || 0,
          }
        })
      }
    }

    const schedule = parseCrSchedule(agent.schedule_json)
    const kh = khRes.data as { ma_may?: string; ten_khach_hang?: string; dia_chi?: string } | null

    return NextResponse.json(
      {
        data: {
          site: {
            code: String(kh?.ma_may || agent.ma_khach_hang || ''),
            name: String(agent.ten_diem || kh?.ten_khach_hang || ''),
            address: String(kh?.dia_chi || agent.dia_chi || ''),
            scheduleLabel: formatScheduleSummary(schedule),
            online: agentOnline,
            lastReadAt: agent.last_sync_at ? String(agent.last_sync_at) : null,
          },
          options: {
            showToner,
            showLogs,
          },
          printers,
          logs,
        },
      },
      { headers: { 'cache-control': 'no-store' } },
    )
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu tra cứu' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    )
  }
}
