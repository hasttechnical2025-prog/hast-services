import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey } from '@/lib/counter-reader'
import { buildInstallPs1 } from '@/lib/counter-installer'
import {
  getCounterServerUrl,
  isGithubBinaryConfigured,
  openInstallSecret,
} from '@/lib/counter-reader-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/counter/install/ps?t=<1-time-token>
 * Public isolated endpoint (only open on setup.hasttech.app & localhost via src/proxy.ts).
 * Atomically burns the 1-time 5-min token, wipes the temporary AES-GCM sealedKey,
 * and returns the PowerShell installer script (node.exe signed + agent.cjs) for Win 10 & Win 11 SAC.
 */
export async function GET(request: Request) {
  try {
    const token = (new URL(request.url).searchParams.get('t') || '').trim()
    if (!token || token.length < 16 || token.length > 64) {
      return new NextResponse('Token cài đặt không hợp lệ.', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }

    const nowIso = new Date().toISOString()

    // Atomic 1-time burn: only one caller ever succeeds
    const { data: row, error: burnErr } = await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({ download_used_at: nowIso })
      .eq('download_token', token)
      .is('download_used_at', null)
      .gt('download_expires_at', nowIso)
      .select('id, agent_id, temp_site_name')
      .maybeSingle()

    if (burnErr) throw burnErr
    if (!row || !row.agent_id || !row.temp_site_name) {
      return new NextResponse('Lệnh cài đặt 1 lần đã được sử dụng hoặc đã hết hạn (5 phút).', {
        status: 410,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }

    // Wipe temporary sealedKey immediately after atomic claim
    await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({ temp_site_name: null })
      .eq('id', row.id)

    const rawKey = openInstallSecret(String(row.temp_site_name))
    if (!rawKey) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }

    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, agent_key_hash, schedule_json, status')
      .eq('id', row.agent_id)
      .neq('status', 'revoked')
      .single()

    if (!agent || agent.agent_key_hash !== hashAgentKey(rawKey)) {
      return new NextResponse('Khóa xác thực bộ cài không hợp lệ.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }

    const psScript = buildInstallPs1({
      customerCode: String(agent.ma_khach_hang || ''),
      customerName: String(agent.ten_diem || ''),
      serverUrl: getCounterServerUrl(),
      agentKey: rawKey,
      schedule: agent.schedule_json,
      hasBinaryRelease: isGithubBinaryConfigured(),
    })

    return new NextResponse(psScript, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tạo script PowerShell', {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
}
