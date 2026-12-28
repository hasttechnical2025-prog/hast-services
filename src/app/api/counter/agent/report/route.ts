import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getCrTelegramConfig, sendCrTelegram, syncPrinterConsumableAlerts } from '@/lib/counter-reader-server'
import { broadcastCounterChanged } from '@/lib/realtime'
import {
  escapeHtml,
  getVietnamDateKey,
  hashAgentKey,
  isValidPrinterSerial,
  shortenModelName,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_PRINTERS_PER_REPORT = 100

interface IncomingPrinter {
  serial?: string
  brand?: string
  model?: string
  ip?: string
  isColor?: boolean
  total?: number
  bw?: number
  color?: number
  details?: Record<string, unknown>
}

/**
 * POST /api/counter/agent/report
 * Receives SNMP readings (Konica Minolta / Fujifilm / Epson) from remote LAN Agent.
 * Security:
 * - Auth strictly via x-agent-key SHA-256 hash (scoped to a single customer agent).
 * - Validates printer serial format strictly (blocks PostgREST filter injection).
 * - Blocks cross-tenant overwrite: an Agent CANNOT overwrite a printer owned by another Agent.
 */
export async function POST(request: Request) {
  try {
    const rawKey = (request.headers.get('x-agent-key') || '').trim()
    if (!rawKey) return NextResponse.json({ error: 'Thiếu x-agent-key' }, { status: 401 })

    const keyHash = hashAgentKey(rawKey)
    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, status, last_sync_at, on_demand_requested_at')
      .eq('agent_key_hash', keyHash)
      .neq('status', 'revoked')
      .single()

    if (!agent) return NextResponse.json({ error: 'Agent Key không hợp lệ hoặc đã thu hồi' }, { status: 401 })

    const body = (await request.json()) as {
      agentHost?: string
      agentVersion?: string
      triggerType?: string
      printers?: IncomingPrinter[]
      scanInfo?: {
        lanSubnets?: string[]
        winPrinterIps?: string[]
        remoteTargets?: string[]
      }
    }

    const triggerType: 'scheduled' | 'on_demand' | 'install' =
      body.triggerType === 'install' || body.triggerType === 'on_demand' || body.triggerType === 'scheduled'
        ? body.triggerType
        : agent.on_demand_requested_at
          ? 'on_demand'
          : !agent.last_sync_at
            ? 'install'
            : 'scheduled'

    const nowIso = new Date().toISOString()
    const todayKey = getVietnamDateKey(nowIso)

    await supabaseAdmin
      .from('soct_cr_agents')
      .update({
        last_sync_at: nowIso,
        last_heartbeat_at: nowIso,
        on_demand_requested_at: null,
        last_host: body.agentHost ? String(body.agentHost).slice(0, 100) : undefined,
        agent_version: body.agentVersion ? String(body.agentVersion).slice(0, 32) : undefined,
      })
      .eq('id', agent.id)

    const incoming = Array.isArray(body.printers) ? body.printers.slice(0, MAX_PRINTERS_PER_REPORT) : []
    const teleCfg = await getCrTelegramConfig()
    let syncedCount = 0
    let skippedForeignCount = 0
    const syncLogRows: Array<{
      agent_id: string
      printer_id: string
      serial: string
      model: string
      trigger_type: 'scheduled' | 'on_demand' | 'install'
      total: number
      bw: number
      color: number
      synced_at: string
    }> = []

    for (const item of incoming) {
      const serial = String(item?.serial || '').trim()
      if (!serial || !isValidPrinterSerial(serial)) continue

      const total = Math.max(0, Math.trunc(Number(item.total) || 0))
      const bw = Math.max(0, Math.trunc(Number(item.bw) || 0))
      const color = Math.max(0, Math.trunc(Number(item.color) || 0))
      const fullModel = String(item.model || 'Unknown').slice(0, 140)
      const shortModel = shortenModelName(fullModel)

      // Check existing printer & enforce tenant isolation
      const { data: existing } = await supabaseAdmin
        .from('soct_cr_printers')
        .select('id, total, agent_id, khach_hang_id')
        .eq('serial', serial)
        .maybeSingle()

      if (existing && existing.agent_id && existing.agent_id !== agent.id) {
        // Cross-tenant protection: never allow Agent A to overwrite a machine owned by Agent B
        skippedForeignCount++
        continue
      }

      // Safe auto-match with soct_khach_hang (exact serial or 6-digit Fuji Xerox suffix)
      // Escape '_' so ILIKE treats it literally (serial already validated against ^[A-Za-z0-9._-]{3,64}$).
      let khachHangId: string | null = existing?.khach_hang_id || null
      if (!khachHangId) {
        const escLike = (v: string) => v.replace(/_/g, '\\_')
        const suffix6 = serial.length > 6 ? serial.slice(-6) : serial
        const { data: exactMatch } = await supabaseAdmin
          .from('soct_khach_hang')
          .select('id')
          .ilike('serial', escLike(serial))
          .limit(1)
          .maybeSingle()

        let candidateId: string | null = exactMatch?.id || null
        if (!candidateId && suffix6 !== serial) {
          const { data: suffixMatch } = await supabaseAdmin
            .from('soct_khach_hang')
            .select('id')
            .ilike('serial', escLike(suffix6))
            .limit(1)
            .maybeSingle()
          candidateId = suffixMatch?.id || null
        }

        // Only auto-link if that soct_khach_hang row isn't already bound to a different agent's printer
        if (candidateId) {
          const { data: taken } = await supabaseAdmin
            .from('soct_cr_printers')
            .select('id, agent_id')
            .eq('khach_hang_id', candidateId)
            .neq('agent_id', agent.id)
            .limit(1)
            .maybeSingle()
          if (!taken) khachHangId = candidateId
        }
      }

      let anomalyNote: string | null = null
      if (existing && total < Number(existing.total || 0)) {
        anomalyNote = `Counter giảm bất thường (${Number(existing.total).toLocaleString('vi-VN')} → ${total.toLocaleString('vi-VN')}) ngày ${todayKey}. Kiểm tra thay main/NVRAM.`
      }

      const { data: savedPrinter, error: upErr } = await supabaseAdmin
        .from('soct_cr_printers')
        .upsert(
          {
            serial,
            agent_id: agent.id,
            khach_hang_id: khachHangId,
            brand: String(item.brand || 'Other').slice(0, 40),
            model: shortModel,
            full_model: fullModel,
            ip: String(item.ip || '').slice(0, 64),
            is_color: Boolean(item.isColor || color > 0),
            total,
            bw,
            color,
            details_json: item.details && typeof item.details === 'object' ? item.details : {},
            anomaly_note: anomalyNote,
            last_seen_at: nowIso,
          },
          { onConflict: 'serial' }
        )
        .select('id')
        .single()

      if (upErr || !savedPrinter) continue

      // Upsert 1 snapshot per day per printer (zero database bloat!)
      await supabaseAdmin.from('soct_cr_readings').upsert(
        {
          printer_id: savedPrinter.id,
          serial,
          reading_date: todayKey,
          total,
          bw,
          color,
          ip: String(item.ip || '').slice(0, 64),
          anomaly_note: anomalyNote,
          updated_at: nowIso,
        },
        { onConflict: 'printer_id,reading_date' }
      )

      if (anomalyNote) {
        await supabaseAdmin.from('soct_cr_alerts').insert({
          type: 'counter_drop',
          severity: 'rose',
          printer_id: savedPrinter.id,
          agent_id: agent.id,
          message: anomalyNote,
        })
        if (teleCfg.enabled && teleCfg.alertCounterDrop) {
          await sendCrTelegram(
            `🚨 <b>CẢNH BÁO TỤT COUNTER</b>\n` +
              `• Khách: <b>${escapeHtml(agent.ma_khach_hang)} — ${escapeHtml(agent.ten_diem)}</b>\n` +
              `• Máy: ${escapeHtml(shortModel)} (Serial: <code>${escapeHtml(serial)}</code>)\n` +
              `• Chi tiết: ${escapeHtml(anomalyNote)}`
          )
        }
      }

      // Cảnh báo mực & vật tư tiêu hao (chỉ tab Cảnh báo PC cho máy đã ghép Sổ công tác, không gửi Telegram)
      await syncPrinterConsumableAlerts({
        printerId: savedPrinter.id,
        agentId: agent.id,
        khachHangId,
        details: item.details,
        threshold: teleCfg.tonerAlertThreshold,
      })

      syncLogRows.push({
        agent_id: agent.id,
        printer_id: savedPrinter.id,
        serial,
        model: shortModel,
        trigger_type: triggerType,
        total,
        bw,
        color,
        synced_at: nowIso,
      })

      syncedCount++
    }

    // Ghi nhật ký thời điểm đọc thực tế (dùng cho cổng tra cứu khách hàng counter.hasttech.app)
    if (syncLogRows.length > 0) {
      await supabaseAdmin.from('soct_cr_sync_logs').insert(syncLogRows)
    }

    await broadcastCounterChanged()

    return NextResponse.json({
      ok: true,
      customerCode: agent.ma_khach_hang,
      customerName: agent.ten_diem,
      receivedCount: syncedCount,
      skippedForeignCount,
      syncedAt: nowIso,
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi ghi báo cáo Agent' },
      { status: 500 }
    )
  }
}
