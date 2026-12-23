import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey } from '@/lib/counter-reader'
import { resolveGithubPrivateReleaseUrl } from '@/lib/counter-reader-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/counter/agent/binary
 * Authenticated strictly by x-agent-key (active or pending_approval, never revoked).
 * Resolves a fresh 60-second signed GitHub Private Release S3 URL right at install time,
 * preventing expired-link errors when KTV clicks through Windows SmartScreen.
 */
export async function GET(request: Request) {
  try {
    const rawKey = (request.headers.get('x-agent-key') || '').trim()
    if (!rawKey) return new NextResponse('Thiếu x-agent-key', { status: 401 })

    const keyHash = hashAgentKey(rawKey)
    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, status')
      .eq('agent_key_hash', keyHash)
      .neq('status', 'revoked')
      .maybeSingle()

    if (!agent) return new NextResponse('Agent Key không hợp lệ hoặc đã thu hồi', { status: 401 })

    const signedUrl = await resolveGithubPrivateReleaseUrl()
    if (!signedUrl) {
      return new NextResponse('Chưa cấu hình kho phát hành PhotocopyAgent.exe trên máy chủ.', { status: 404 })
    }

    return NextResponse.redirect(signedUrl, 302)
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tải bộ cài Agent', { status: 500 })
  }
}
