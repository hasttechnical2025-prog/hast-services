import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { generateAgentKey, generateDownloadToken } from '@/lib/counter-reader'
import { buildOneLinePsCommand, sanitizeInstallCode } from '@/lib/counter-installer'
import { getCounterServerUrl, sealInstallSecret } from '@/lib/counter-reader-server'
import { broadcastCounterChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PUBLIC isolated endpoint for /counter/install Step 2:
 * Atomically burns the 6-digit install code, saves Customer Consent audit (no PII),
 * rotates a fresh Agent Key, and returns a 1-time download token + AES-GCM sealed key
 * for POST /api/counter/install/download (zero secrets in URL or browser history!).
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      installCodeId?: string
      consentDepartment?: string
      agreed?: boolean
    }

    const installCodeId = String(body.installCodeId || '').trim()
    const consentDepartment = String(body.consentDepartment || '').trim().slice(0, 120)
    if (!installCodeId || consentDepartment.length < 3 || !body.agreed) {
      return NextResponse.json(
        { error: 'Cần nhập Phòng ban/Bộ phận xác nhận (≥3 ký tự) và tick Đồng ý.' },
        { status: 400 }
      )
    }

    const nowIso = new Date().toISOString()
    const tokenCore = generateDownloadToken()
    const downloadExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()

    // Atomic burn: only succeeds if code is unused AND not expired
    const { data: claimed, error: claimErr } = await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({
        used_at: nowIso,
        consent_department: consentDepartment,
        download_token: tokenCore,
        download_expires_at: downloadExpiresAt,
      })
      .eq('id', installCodeId)
      .is('used_at', null)
      .gt('expires_at', nowIso)
      .select('id, agent_id, created_by_name')
      .maybeSingle()

    if (claimErr) throw claimErr
    if (!claimed || !claimed.agent_id) {
      return NextResponse.json({ error: 'Phiên cài đặt đã hết hạn hoặc đã sử dụng.' }, { status: 400 })
    }

    // Rotate fresh Agent Key right at install time AND activate draft agent (`pending_approval` -> `active`)
    const freshKey = generateAgentKey()
    const { data: updatedAgent, error: agErr } = await supabaseAdmin
      .from('soct_cr_agents')
      .update({
        status: 'active',
        agent_key_hash: freshKey.hash,
        agent_key_prefix: freshKey.prefix,
        consent_signed: true,
        consent_department: consentDepartment,
        consent_at: nowIso,
        consent_ktv: claimed.created_by_name || 'KTV',
      })
      .eq('id', claimed.agent_id)
      .neq('status', 'revoked')
      .select('ma_khach_hang')
      .maybeSingle()

    if (agErr) throw agErr
    if (!updatedAgent) {
      return NextResponse.json({ error: 'Điểm khách hàng đã bị thu hồi.' }, { status: 404 })
    }

    const sealedKey = sealInstallSecret(freshKey.raw)
    // Lưu tạm AES-256-GCM sealedKey (không phải khóa thô) vào cột temp_site_name để lệnh 1 dòng Win+R ngắn gọn (~160 ký tự);
    // bị xóa trắng (NULL) ngay khi token 1 lần được dùng ở /install/ps hoặc /install/download.
    await supabaseAdmin
      .from('soct_cr_install_codes')
      .update({ temp_site_name: sealedKey })
      .eq('id', claimed.id)

    const safeCode = sanitizeInstallCode(String(updatedAgent.ma_khach_hang || 'SITE'))
    const serverUrl = getCounterServerUrl()
    const psCommand = buildOneLinePsCommand(serverUrl, tokenCore)
    await broadcastCounterChanged()

    return NextResponse.json({
      data: {
        downloadToken: tokenCore,
        sealedKey,
        psCommand,
        filename: `CaiDat-Counter-${safeCode}.cmd`,
        expiresAt: downloadExpiresAt,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi lưu biên bản xác nhận' },
      { status: 500 }
    )
  }
}
