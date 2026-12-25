import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashAgentKey } from '@/lib/counter-reader'
import { ALLOWED_BINARY_ASSETS } from '@/lib/counter-installer'
import { resolveGithubPrivateReleaseUrl } from '@/lib/counter-reader-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/counter/agent/binary?asset=agent.cjs
 * Authenticated strictly by x-agent-key (active or pending_approval, never revoked).
 * Supports whitelisted assets only: `agent.cjs` or `PhotocopyAgent.exe` (default).
 * Resolves a fresh 60-second signed GitHub Private Release S3 URL right at install/update time.
 */
export async function GET(request: Request) {
  try {
    const rawKey = (request.headers.get('x-agent-key') || '').trim()
    if (!rawKey) return new NextResponse('Thiếu x-agent-key', { status: 401 })

    const assetParam = (new URL(request.url).searchParams.get('asset') || '').trim()
    if (assetParam && !ALLOWED_BINARY_ASSETS.has(assetParam)) {
      return new NextResponse('Tên file không hợp lệ (chỉ hỗ trợ agent.cjs hoặc PhotocopyAgent.exe).', {
        status: 400,
      })
    }

    const keyHash = hashAgentKey(rawKey)
    const { data: agent } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, status')
      .eq('agent_key_hash', keyHash)
      .neq('status', 'revoked')
      .maybeSingle()

    if (!agent) return new NextResponse('Agent Key không hợp lệ hoặc đã thu hồi', { status: 401 })

    const targetAsset = assetParam || undefined
    const signedUrl = await resolveGithubPrivateReleaseUrl(targetAsset)
    if (!signedUrl) {
      return new NextResponse(
        `Không tìm thấy file ${targetAsset || 'PhotocopyAgent.exe'} trong bản phát hành GitHub Release mới nhất.`,
        { status: 404 }
      )
    }

    return NextResponse.redirect(signedUrl, 302)
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tải bộ cài Agent', { status: 500 })
  }
}
