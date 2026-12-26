import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAudit } from '@/lib/audit'
import { broadcastDeployChanged } from '@/lib/realtime'
import {
  buildDhcpReservationCsv,
  buildFujifilmAddressBookCsv,
  buildKonicaAddressBookCsv,
  type ReportedMachineRow,
  type ScanAddressMode,
} from '@/lib/print-deploy-csv'
import {
  canAccessPdSession,
  normalizeStoredScanConfig,
  openInstallSecret,
  requirePdAuth,
} from '@/lib/print-deploy-server'
import { isValidUuid } from '@/lib/users-validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/deploy/sessions/[id]/export?format=km|ff|dhcp&addressMode=hostname|ip&cleanup=0|1
 * Generates UTF-8 BOM CSV directly from print-deploy-csv.ts.
 * - Decrypts scanPass in memory ONLY for km/ff when Scan is enabled.
 * - If cleanup=1, hard-deletes the session (ON DELETE CASCADE) immediately after generating the CSV.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const url = new URL(request.url)
    const format = (url.searchParams.get('format') || 'km').trim().toLowerCase()
    const cleanup = url.searchParams.get('cleanup') === '1'

    if (format !== 'km' && format !== 'ff' && format !== 'dhcp') {
      return new NextResponse('Định dạng CSV không hợp lệ (chỉ nhận km, ff hoặc dhcp).', { status: 400 })
    }

    const ctx = await requirePdAuth('exportCsv')
    if (!ctx) {
      return new NextResponse('Bạn chưa có quyền xuất CSV.', { status: 403 })
    }
    if (cleanup && !ctx.permissions.closeSession) {
      return new NextResponse('Bạn chưa có quyền đóng/xóa phiên.', { status: 403 })
    }

    const { id } = await context.params
    if (!isValidUuid(id)) {
      return new NextResponse('ID phiên không hợp lệ.', { status: 400 })
    }

    const { data: sess, error: sessErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('id, short_code, created_by, site_label, scan_config_json, sealed_scan_pass')
      .eq('id', id)
      .maybeSingle()

    if (sessErr) throw sessErr
    if (!sess) {
      return new NextResponse('Phiên không tồn tại hoặc đã bị xóa.', { status: 404 })
    }
    if (!canAccessPdSession(ctx, String(sess.created_by))) {
      return new NextResponse('Bạn không có quyền xuất dữ liệu phiên này.', { status: 403 })
    }

    const { data: machineRows, error: mErr } = await supabaseAdmin
      .from('soct_pd_machines')
      .select(
        'display_name, hostname, ip_address, mac_address, local_scan_path, share_name, print_ok, scan_ok, error_note'
      )
      .eq('session_id', id)
      .order('reported_at', { ascending: true })

    if (mErr) throw mErr

    const rows: ReportedMachineRow[] = (machineRows || []).map((r) => ({
      displayName: String(r.display_name || ''),
      hostname: String(r.hostname || ''),
      ipAddress: String(r.ip_address || ''),
      macAddress: String(r.mac_address || ''),
      localScanPath: String(r.local_scan_path || ''),
      shareName: String(r.share_name || ''),
      printOk: Boolean(r.print_ok),
      scanOk: Boolean(r.scan_ok),
      errorNote: String(r.error_note || ''),
    }))

    const scanCfg = normalizeStoredScanConfig(sess.scan_config_json)
    const addrParam = url.searchParams.get('addressMode')
    const addressMode: ScanAddressMode =
      addrParam === 'ip' || addrParam === 'hostname' ? addrParam : scanCfg.addressMode

    let csv = ''
    let filename = ''
    const code = String(sess.short_code || 'session').replace(/[^A-Za-z0-9_-]/g, '')

    if (format === 'dhcp') {
      csv = buildDhcpReservationCsv(rows)
      filename = `IP-MAC-Router-${code}.csv`
    } else {
      const scanPass =
        scanCfg.enabled && sess.sealed_scan_pass
          ? openInstallSecret(String(sess.sealed_scan_pass)) || ''
          : ''
      if (format === 'km') {
        csv = buildKonicaAddressBookCsv(rows, scanCfg.scanUser, scanPass, addressMode)
        filename = `Konica-AddressBook-${code}.csv`
      } else {
        csv = buildFujifilmAddressBookCsv(rows, scanCfg.scanUser, scanPass, addressMode)
        filename = `Fujifilm-CWIS-${code}.csv`
      }
    }

    if (cleanup) {
      await supabaseAdmin.from('soct_pd_sessions').delete().eq('id', id)
      await broadcastDeployChanged()
      await logAudit(
        ctx.session,
        'Xuất CSV & Đóng phiên In & Scan',
        `Mã ${code} · format=${format} · đã xóa cứng phiên`
      )
    }

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi xuất CSV', { status: 500 })
  }
}
