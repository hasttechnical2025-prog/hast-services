import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { clientIp } from '@/lib/rate-limit'
import {
  formatScanLocationLabel,
  normalizeShortCode,
  type StoredPdPrinter,
} from '@/lib/print-deploy'
import {
  isPdCodeBlocked,
  normalizeStoredScanConfig,
  recordPdCodeAttempt,
} from '@/lib/print-deploy-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PUBLIC isolated endpoint for /deploy/install (NO soct_session needed!).
 * Returns ONLY session label + printer summary + scan mode — NEVER scanPass, report_secret, or PC list.
 * Rate-limited via soct_login_attempts bucket '__pd_code__'.
 */
export async function POST(request: Request) {
  try {
    const ip = clientIp(request)
    if (await isPdCodeBlocked(ip)) {
      return NextResponse.json(
        { error: 'Nhập sai mã phiên quá nhiều lần. Vui lòng chờ 15 phút hoặc liên hệ kỹ thuật.' },
        { status: 429 }
      )
    }

    const body = (await request.json().catch(() => ({}))) as { code?: string }
    const code = normalizeShortCode(body.code)
    if (!code) {
      return NextResponse.json({ error: 'Vui lòng nhập mã phiên gồm 4–6 chữ số.' }, { status: 400 })
    }

    const nowIso = new Date().toISOString()
    const { data: sess, error } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('short_code, site_label, printers_json, scan_config_json, expires_at')
      .eq('short_code', code)
      .gt('expires_at', nowIso)
      .maybeSingle()

    if (error) throw error
    if (!sess) {
      await recordPdCodeAttempt(ip, false)
      return NextResponse.json(
        { error: 'Mã phiên không đúng hoặc đã hết hạn.' },
        { status: 404 }
      )
    }

    await recordPdCodeAttempt(ip, true)

    const printers = Array.isArray(sess.printers_json)
      ? (sess.printers_json as StoredPdPrinter[])
      : []
    const scanCfg = normalizeStoredScanConfig(sess.scan_config_json)

    return NextResponse.json({
      data: {
        shortCode: String(sess.short_code),
        siteLabel: String(sess.site_label || ''),
        expiresAt: String(sess.expires_at),
        printers: printers.map((p) => ({
          brand: p.brand,
          label: p.label,
          printerName: p.printerName,
          ip: p.ip,
          isColor: p.isColor,
          defaultA4: p.defaultA4,
          defaultDuplex: p.defaultDuplex,
          defaultMonoOnColor: p.defaultMonoOnColor,
          setAsDefault: p.setAsDefault,
        })),
        scanEnabled: scanCfg.enabled,
        scanLocationLabel: scanCfg.enabled
          ? formatScanLocationLabel(scanCfg.locationMode, scanCfg.customPath)
          : '',
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi xác thực mã phiên' },
      { status: 500 }
    )
  }
}
