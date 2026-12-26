import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { clientIp } from '@/lib/rate-limit'
import {
  ALLOWED_DRIVER_PACKAGE_IDS,
  BUILTIN_DRIVER_PACKAGES,
} from '@/lib/print-deploy-catalog'
import { resolveGithubPrivateReleaseUrl } from '@/lib/counter-reader-server'
import { normalizeShortCode } from '@/lib/print-deploy'
import {
  getPdDriverReleaseTag,
  isPdCodeBlocked,
  recordPdCodeAttempt,
} from '@/lib/print-deploy-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/deploy/driver?c=<code>&pkg=<km_x64|ff_x64>
 * Validates active session code & whitelisted driver package ID, then returns a
 * 302 Redirect directly to GitHub Private Release's 60-second signed AWS S3 URL
 * (0 bytes Vercel / Supabase egress!).
 * Supports optional PD_DRIVER_GH_TAG env var (Chốt 4B); falls back to releases/latest.
 */
export async function GET(request: Request) {
  try {
    const ip = clientIp(request)
    if (await isPdCodeBlocked(ip)) {
      return new NextResponse('Thử sai mã quá nhiều lần. Vui lòng chờ 15 phút.', { status: 429 })
    }

    const params = new URL(request.url).searchParams
    const code = normalizeShortCode(params.get('c'))
    const pkgId = (params.get('pkg') || '').trim()

    if (!ALLOWED_DRIVER_PACKAGE_IDS.has(pkgId)) {
      return new NextResponse('Gói driver không hợp lệ.', { status: 400 })
    }
    const pkgSpec = BUILTIN_DRIVER_PACKAGES[pkgId as 'km_x64' | 'ff_x64']
    if (!pkgSpec) {
      return new NextResponse('Gói driver không tồn tại.', { status: 400 })
    }

    if (!code) {
      await recordPdCodeAttempt(ip, false)
      return new NextResponse('Mã phiên không hợp lệ.', { status: 400 })
    }

    const nowIso = new Date().toISOString()
    const { data: sess, error } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('id')
      .eq('short_code', code)
      .gt('expires_at', nowIso)
      .maybeSingle()

    if (error) throw error
    if (!sess) {
      await recordPdCodeAttempt(ip, false)
      return new NextResponse('Mã phiên không tồn tại hoặc đã hết hạn.', { status: 404 })
    }

    const signedUrl = await resolveGithubPrivateReleaseUrl(pkgSpec.assetName, getPdDriverReleaseTag())
    if (!signedUrl) {
      return new NextResponse(
        `Không tìm thấy file ${pkgSpec.assetName} trong GitHub Release.`,
        { status: 404 }
      )
    }

    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (err: unknown) {
    return new NextResponse(err instanceof Error ? err.message : 'Lỗi tải driver', { status: 500 })
  }
}
