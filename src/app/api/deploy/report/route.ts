import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { clientIp } from '@/lib/rate-limit'
import { broadcastDeployChanged } from '@/lib/realtime'
import { normalizeShortCode } from '@/lib/print-deploy'
import {
  isPdCodeBlocked,
  recordPdCodeAttempt,
  safeEqualSecret,
} from '@/lib/print-deploy-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/deploy/report
 * Receives installation report from deploy-client.ps1 (header: x-deploy-secret).
 * Upserts into ephemeral soct_pd_machines by (session_id, machine_key).
 */
export async function POST(request: Request) {
  try {
    const ip = clientIp(request)
    if (await isPdCodeBlocked(ip)) {
      return NextResponse.json({ error: 'Thử sai quá nhiều lần.' }, { status: 429 })
    }

    const rawSecret = (request.headers.get('x-deploy-secret') || '').trim()
    if (!rawSecret) {
      return NextResponse.json({ error: 'Thiếu x-deploy-secret.' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      code?: string
      machineKey?: string
      displayName?: string
      hostname?: string
      ipAddress?: string
      macAddress?: string
      localScanPath?: string
      shareName?: string
      printOk?: boolean
      scanOk?: boolean
      errorNote?: string
    }

    const code = normalizeShortCode(body.code)
    const machineKey = String(body.machineKey || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
    const hostname = String(body.hostname || '').trim().slice(0, 80)

    if (!code || !machineKey || !hostname) {
      return NextResponse.json({ error: 'Thiếu code, machineKey hoặc hostname.' }, { status: 400 })
    }

    const nowIso = new Date().toISOString()
    const { data: sess, error: sessErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('id, report_secret')
      .eq('short_code', code)
      .gt('expires_at', nowIso)
      .maybeSingle()

    if (sessErr) throw sessErr
    if (!sess || !safeEqualSecret(rawSecret, String(sess.report_secret || ''))) {
      await recordPdCodeAttempt(ip, false)
      return NextResponse.json({ error: 'Phiên không hợp lệ hoặc sai khóa báo cáo.' }, { status: 401 })
    }

    const displayName = String(body.displayName || hostname).trim().slice(0, 80) || hostname
    const ipAddress = String(body.ipAddress || '').trim().slice(0, 45)
    const macAddress = String(body.macAddress || '').trim().slice(0, 32)
    const localScanPath = String(body.localScanPath || '').trim().slice(0, 220)
    const shareName = String(body.shareName || '').trim().slice(0, 60)
    const errorNote = String(body.errorNote || '').trim().slice(0, 500)

    const { error: upErr } = await supabaseAdmin
      .from('soct_pd_machines')
      .upsert(
        {
          session_id: String(sess.id),
          machine_key: machineKey,
          display_name: displayName,
          hostname,
          ip_address: ipAddress,
          mac_address: macAddress,
          local_scan_path: localScanPath,
          share_name: shareName,
          print_ok: Boolean(body.printOk),
          scan_ok: Boolean(body.scanOk),
          error_note: errorNote,
          reported_at: nowIso,
        },
        { onConflict: 'session_id,machine_key' }
      )

    if (upErr) throw upErr
    await broadcastDeployChanged()

    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi ghi báo cáo máy tính' },
      { status: 500 }
    )
  }
}
