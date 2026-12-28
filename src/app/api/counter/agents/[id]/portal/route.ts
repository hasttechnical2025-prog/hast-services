import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'
import { broadcastCounterChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function getPortalOrigin(): string {
  const raw = (process.env.CR_PORTAL_HOST || 'counter.hasttech.app')
    .split(',')[0]
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
  return `https://${raw || 'counter.hasttech.app'}`
}

function generatePortalToken(): string {
  // 128-bit cryptographically random token -> 22 base64url chars (unguessable)
  return crypto.randomBytes(16).toString('base64url')
}

/**
 * POST /api/counter/agents/[id]/portal
 * Quản lý link tra cứu Counter riêng cho Khách hàng (counter.hasttech.app/v/<token>).
 * Actions: 'enable' | 'disable' | 'rotate' | 'update'
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireCrAuth('manageCustomers')
    if (!auth) return NextResponse.json({ error: 'Không có quyền quản lý link chia sẻ khách hàng' }, { status: 401 })

    const { id } = await context.params
    const agentId = String(id || '').trim()
    if (!agentId) return NextResponse.json({ error: 'Thiếu ID trạm Agent' }, { status: 400 })

    const { data: agent, error: findErr } = await supabaseAdmin
      .from('soct_cr_agents')
      .select('id, ma_khach_hang, ten_diem, status, portal_token, portal_enabled, portal_show_toner, portal_show_logs')
      .eq('id', agentId)
      .neq('status', 'revoked')
      .maybeSingle()

    if (findErr) throw findErr
    if (!agent) return NextResponse.json({ error: 'Không tìm thấy trạm Agent đang hoạt động' }, { status: 404 })

    const body = (await request.json().catch(() => ({}))) as {
      action?: 'enable' | 'disable' | 'rotate' | 'update'
      enabled?: boolean
      showToner?: boolean
      showLogs?: boolean
    }

    const action = body.action || 'update'
    let nextToken = agent.portal_token ? String(agent.portal_token) : null
    let nextEnabled = Boolean(agent.portal_enabled)
    let nextShowToner = agent.portal_show_toner !== false
    let nextShowLogs = agent.portal_show_logs !== false

    if (typeof body.showToner === 'boolean') nextShowToner = body.showToner
    if (typeof body.showLogs === 'boolean') nextShowLogs = body.showLogs

    let auditDetail = ''
    if (action === 'enable') {
      if (!nextToken) nextToken = generatePortalToken()
      nextEnabled = true
      auditDetail = `Bật chia sẻ (${agent.ma_khach_hang})`
    } else if (action === 'disable') {
      nextEnabled = false
      auditDetail = `Tắt chia sẻ (${agent.ma_khach_hang})`
    } else if (action === 'rotate') {
      nextToken = generatePortalToken()
      nextEnabled = true
      auditDetail = `Đổi mã link mới (${agent.ma_khach_hang})`
    } else {
      if (typeof body.enabled === 'boolean') nextEnabled = body.enabled
      if (nextEnabled && !nextToken) nextToken = generatePortalToken()
      auditDetail = `Cập nhật tùy chọn chia sẻ (${agent.ma_khach_hang}: mực=${nextShowToner ? 'hiện' : 'ẩn'}, nhật ký=${nextShowLogs ? 'hiện' : 'ẩn'})`
    }

    const nowIso = new Date().toISOString()
    const { error: updErr } = await supabaseAdmin
      .from('soct_cr_agents')
      .update({
        portal_token: nextToken,
        portal_enabled: nextEnabled,
        portal_show_toner: nextShowToner,
        portal_show_logs: nextShowLogs,
        portal_updated_at: nowIso,
      })
      .eq('id', agent.id)

    if (updErr) throw updErr

    await logAudit(auth.session, 'Link tra cứu Counter khách hàng', `${auditDetail} — ${agent.ten_diem}`)
    await broadcastCounterChanged()

    return NextResponse.json({
      data: {
        portalEnabled: nextEnabled,
        portalToken: nextToken,
        portalUrl: nextToken ? `${getPortalOrigin()}/v/${nextToken}` : null,
        portalShowToner: nextShowToner,
        portalShowLogs: nextShowLogs,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật link tra cứu khách hàng' },
      { status: 500 },
    )
  }
}
