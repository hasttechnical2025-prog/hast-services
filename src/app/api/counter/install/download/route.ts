import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey } from '@/lib/counter-reader'
import { buildInstallCmd, sanitizeInstallCode } from '@/lib/counter-installer'
import {
  getCounterServerUrl,
  isGithubBinaryConfigured,
  openInstallSecret,
} from '@/lib/counter-reader-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/counter/install/download
 * Atomically consumes the 1-time 5-min download token (fallback .cmd for Windows 10)
 * and returns the node.exe + agent.cjs v2.3.0 installer script.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      token?: string
      sealedKey?: string
    }
    const token = String(body.token || '').trim()
    const sealedKey = String(body.sealedKey || '').trim()

    if (!token || !sealedKey) {
      return new NextResponse('Link tải không hợp lệ hoặc đã hết hạn.', { status: 400 })
    }

    const rawKey = openInstallSecret(sealedKey)
    if (!rawKey) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', { status: 403 })
    }

    const nowIso = new Date().toISOString()

    // Atomic 1-time burn + wipe temporary sealedKey
    const { data: row, error: burnErr } = await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({ download_used_at: nowIso, temp_site_name: null })
      .eq('download_token', token)
      .is('download_used_at', null)
      .gt('download_expires_at', nowIso)
      .select('id, agent_id')
      .maybeSingle()

    if (burnErr) throw burnErr
    if (!row || !row.agent_id) {
      return new NextResponse('Link tải 1 lần đã được sử dụng hoặc đã hết hạn (5 phút).', { status: 410 })
    }

    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, agent_key_hash, schedule_json, status')
      .eq('id', row.agent_id)
      .neq('status', 'revoked')
      .single()

    if (!agent || agent.agent_key_hash !== hashAgentKey(rawKey)) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', { status: 403 })
    }

    const safeCode = sanitizeInstallCode(String(agent.ma_khach_hang || 'SITE'))
    const script = buildInstallCmd({
      customerCode: String(agent.ma_khach_hang || ''),
      customerName: String(agent.ten_diem || ''),
      serverUrl: getCounterServerUrl(),
      agentKey: rawKey,
      schedule: agent.schedule_json,
      hasBinaryRelease: isGithubBinaryConfigured(),
    })

    return new NextResponse(script, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="CaiDat-Counter-${safeCode}.cmd"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tạo bộ cài', { status: 500 })
  }
}
