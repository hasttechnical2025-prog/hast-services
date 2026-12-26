import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAudit } from '@/lib/audit'
import { broadcastDeployChanged } from '@/lib/realtime'
import {
  ALLOWED_PD_TTL_HOURS,
  validatePrintersInput,
  validateScanConfigInput,
} from '@/lib/print-deploy'
import {
  cleanupExpiredPdSessions,
  generateReportSecret,
  generateShortCode,
  mapMachineRow,
  mapSessionRow,
  requirePdAuth,
  sealInstallSecret,
} from '@/lib/print-deploy-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/deploy/sessions
 * Lazily hard-deletes expired sessions, then returns active sessions scoped by role:
 * - admin (and tech_admin with viewAllSessions): all active sessions
 * - ktv (and tech_admin without viewAllSessions): only sessions created by themselves
 * NEVER exposes report_secret or sealed_scan_pass.
 */
export async function GET() {
  try {
    const ctx = await requirePdAuth()
    if (!ctx) {
      return NextResponse.json({ error: 'Không có quyền truy cập Triển khai In & Scan.' }, { status: 403 })
    }

    await cleanupExpiredPdSessions()

    const nowIso = new Date().toISOString()
    let query = supabaseAdmin
      .from('soct_pd_sessions')
      .select(
        'id, short_code, created_by, site_label, printers_json, scan_config_json, sealed_scan_pass, expires_at, created_at'
      )
      .gt('expires_at', nowIso)
      .order('created_at', { ascending: false })

    const seeAll = ctx.session.role === 'admin' || (ctx.session.role === 'tech_admin' && ctx.permissions.viewAllSessions)
    if (!seeAll) {
      query = query.eq('created_by', ctx.session.id)
    }

    const { data: sessionRows, error } = await query
    if (error) throw error

    const rows = (sessionRows || []) as Array<Record<string, unknown>>
    if (rows.length === 0) {
      return NextResponse.json({ data: [] })
    }

    const sessionIds = rows.map((r) => String(r.id))
    const creatorIds = Array.from(new Set(rows.map((r) => String(r.created_by))))

    const [machinesRes, usersRes] = await Promise.all([
      supabaseAdmin
        .from('soct_pd_machines')
        .select(
          'id, session_id, machine_key, display_name, hostname, ip_address, mac_address, local_scan_path, share_name, print_ok, scan_ok, error_note, reported_at'
        )
        .in('session_id', sessionIds)
        .order('reported_at', { ascending: false }),
      supabaseAdmin.from('soct_users').select('id, full_name').in('id', creatorIds),
    ])

    if (machinesRes.error) throw machinesRes.error

    const userNameById = new Map<string, string>()
    for (const u of usersRes.data || []) {
      userNameById.set(String(u.id), String(u.full_name || 'Nhân sự'))
    }

    const machinesBySession = new Map<string, ReturnType<typeof mapMachineRow>[]>()
    for (const m of (machinesRes.data || []) as Array<Record<string, unknown>>) {
      const sid = String(m.session_id)
      const mapped = mapMachineRow(m)
      const arr = machinesBySession.get(sid) || []
      arr.push(mapped)
      machinesBySession.set(sid, arr)
    }

    const data = rows.map((r) => mapSessionRow(r, userNameById, machinesBySession.get(String(r.id)) || []))
    return NextResponse.json({ data })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải danh sách phiên' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/deploy/sessions
 * Creates an ephemeral Print & Scan SMB deployment session with a unique 4-digit code.
 * Encrypts scanPass with AES-256-GCM (sealInstallSecret) — never stores plaintext.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requirePdAuth('createSession')
    if (!ctx) {
      return NextResponse.json({ error: 'Bạn chưa có quyền tạo phiên triển khai.' }, { status: 403 })
    }

    await cleanupExpiredPdSessions()

    const body = (await request.json().catch(() => ({}))) as {
      siteLabel?: string
      ttlHours?: number
      printers?: unknown
      scanConfig?: unknown
    }

    const siteLabel = String(body.siteLabel || '').trim().slice(0, 120)
    const ttlHours = Number(body.ttlHours || 8)
    if (!ALLOWED_PD_TTL_HOURS.has(ttlHours)) {
      return NextResponse.json({ error: 'Thời hạn phiên không hợp lệ (chỉ 2h, 8h hoặc 24h).' }, { status: 400 })
    }

    const pCheck = validatePrintersInput(body.printers)
    if (!pCheck.ok) {
      return NextResponse.json({ error: pCheck.error }, { status: 400 })
    }

    const sCheck = validateScanConfigInput(body.scanConfig)
    if (!sCheck.ok) {
      return NextResponse.json({ error: sCheck.error }, { status: 400 })
    }

    if (pCheck.printers.length === 0 && !sCheck.config.enabled) {
      return NextResponse.json(
        { error: 'Cần thêm ít nhất 1 máy photocopy hoặc bật cài đặt Scan SMB.' },
        { status: 400 }
      )
    }

    const sealedScanPass = sCheck.config.enabled ? sealInstallSecret(sCheck.scanPass) : null
    const reportSecret = generateReportSecret()
    const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString()

    let inserted: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 10; attempt++) {
      const shortCode = generateShortCode()
      const { data, error } = await supabaseAdmin
        .from('soct_pd_sessions')
        .insert({
          short_code: shortCode,
          report_secret: reportSecret,
          created_by: ctx.session.id,
          site_label: siteLabel,
          printers_json: pCheck.printers,
          scan_config_json: sCheck.config,
          sealed_scan_pass: sealedScanPass,
          expires_at: expiresAt,
        })
        .select(
          'id, short_code, created_by, site_label, printers_json, scan_config_json, sealed_scan_pass, expires_at, created_at'
        )
        .single()

      if (!error && data) {
        inserted = data as Record<string, unknown>
        break
      }
      if (error && error.code !== '23505') {
        throw error
      }
    }

    if (!inserted) {
      return NextResponse.json({ error: 'Không sinh được mã phiên 4 số trống. Vui lòng thử lại.' }, { status: 503 })
    }

    await broadcastDeployChanged()
    await logAudit(
      ctx.session,
      'Tạo phiên In & Scan',
      `Mã ${String(inserted.short_code)}${siteLabel ? ` · ${siteLabel}` : ''} · ${pCheck.printers.length} máy in · Scan=${sCheck.config.enabled ? 'bật' : 'tắt'} · TTL=${ttlHours}h`
    )

    const userMap = new Map([[ctx.session.id, ctx.session.full_name]])
    return NextResponse.json({ data: mapSessionRow(inserted, userMap, []) }, { status: 201 })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tạo phiên triển khai' },
      { status: 500 }
    )
  }
}
