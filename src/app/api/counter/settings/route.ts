import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getCauHinh, clearCauHinhCache } from '@/lib/config'
import {
  requireCrAuth,
  getCrTelegramConfig,
  sendCrTelegram,
  syncPrinterConsumableAlerts,
} from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'
import { broadcastCounterChanged } from '@/lib/realtime'
import {
  clampTonerAlertThreshold,
  escapeHtml,
  isValidSemver,
  isValidSha256,
  normalizeSemver,
  parseCrAgentRelease,
  parseCrOnDemandLimits,
  resolveAllCrPermissions,
  type CrAgentReleaseScope,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireCrAuth('configSystem')
    if (!auth) return NextResponse.json({ error: 'Chỉ Admin mới được truy cập Hệ thống' }, { status: 403 })

    const cfg = await getCauHinh()
    const telegram = await getCrTelegramConfig()
    const permissions = resolveAllCrPermissions(cfg.cr_role_permissions)
    const onDemandLimits = parseCrOnDemandLimits(cfg.cr_on_demand_limits)
    const agentRelease = parseCrAgentRelease(cfg.cr_agent_release)

    return NextResponse.json({
      data: {
        telegram,
        permissions,
        onDemandLimits,
        agentRelease,
        botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
        defaultGroupId:
          process.env.TELEGRAM_GROUP_CHAT_ID ||
          process.env.TELEGRAM_GROUP_ID ||
          process.env.TELEGRAM_CHAT_ID ||
          '',
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải cấu hình Counter Reader' },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireCrAuth('configSystem')
    if (!auth) return NextResponse.json({ error: 'Chỉ Admin mới được thay đổi cấu hình' }, { status: 403 })

    const body = (await request.json()) as {
      telegram?: Record<string, unknown>
      permissions?: Record<string, Record<string, boolean>>
      onDemandLimits?: { cooldownMinutes?: number; ktvDailyLimit?: number }
      agentRelease?: {
        scope?: CrAgentReleaseScope
        version?: string
        sha256?: string
        canaryCodes?: string[]
        notes?: string
      }
    }

    const upserts: Array<{ khoa: string; gia_tri: string }> = []
    let newTonerThreshold: number | null = null
    let auditDetailParts: string[] = []

    if (body.telegram) {
      const tonerAlertThreshold = clampTonerAlertThreshold(body.telegram.tonerAlertThreshold)
      newTonerThreshold = tonerAlertThreshold
      upserts.push({
        khoa: 'cr_telegram_config',
        gia_tri: JSON.stringify({
          enabled: Boolean(body.telegram.enabled),
          chatId: String(body.telegram.chatId || '').trim(),
          alertOfflineHours: Math.max(6, Math.min(168, Number(body.telegram.alertOfflineHours) || 48)),
          alertCounterDrop: Boolean(body.telegram.alertCounterDrop),
          sendOnScheduleClose: Boolean(body.telegram.sendOnScheduleClose),
          tonerAlertThreshold,
        }),
      })
      auditDetailParts.push(`cr_telegram_config (ngưỡng mực ${tonerAlertThreshold}%)`)
    }
    if (body.permissions) {
      upserts.push({
        khoa: 'cr_role_permissions',
        gia_tri: JSON.stringify(body.permissions),
      })
      auditDetailParts.push('cr_role_permissions')
    }
    if (body.onDemandLimits) {
      const clean = parseCrOnDemandLimits(JSON.stringify(body.onDemandLimits))
      upserts.push({
        khoa: 'cr_on_demand_limits',
        gia_tri: JSON.stringify(clean),
      })
      auditDetailParts.push('cr_on_demand_limits')
    }
    if (body.agentRelease) {
      const scope: CrAgentReleaseScope =
        body.agentRelease.scope === 'canary' || body.agentRelease.scope === 'all'
          ? body.agentRelease.scope
          : 'off'
      const version = normalizeSemver(body.agentRelease.version)
      const sha256 = String(body.agentRelease.sha256 || '').trim().toLowerCase()
      const canaryCodes = Array.from(
        new Set(
          (Array.isArray(body.agentRelease.canaryCodes) ? body.agentRelease.canaryCodes : [])
            .map((c) => String(c || '').trim())
            .filter((c) => c.length > 0 && c.length <= 32)
        )
      )
      const notes = String(body.agentRelease.notes || '').trim().slice(0, 300)

      if (scope !== 'off') {
        if (!isValidSemver(version)) {
          return NextResponse.json(
            { error: 'Phiên bản mục tiêu phải đúng định dạng X.Y.Z (VD: 2.3.0).' },
            { status: 400 }
          )
        }
        if (!isValidSha256(sha256)) {
          return NextResponse.json(
            { error: 'Mã SHA-256 phải gồm đúng 64 ký tự hex (0-9, a-f).' },
            { status: 400 }
          )
        }
        if (scope === 'canary' && canaryCodes.length === 0) {
          return NextResponse.json(
            { error: 'Chế độ thử nghiệm (Canary) cần ít nhất 1 mã trạm (VD: 99999).' },
            { status: 400 }
          )
        }
      }

      const payload = {
        scope,
        version: isValidSemver(version) ? version : '2.2.0',
        sha256: isValidSha256(sha256) ? sha256 : '',
        canaryCodes: canaryCodes.length > 0 ? canaryCodes : ['99999'],
        notes,
        updatedAt: new Date().toISOString(),
        updatedBy: auth.session.full_name,
      }
      upserts.push({
        khoa: 'cr_agent_release',
        gia_tri: JSON.stringify(payload),
      })
      auditDetailParts.push(`cr_agent_release (v${payload.version}, scope=${scope})`)
    }

    if (upserts.length === 0) {
      return NextResponse.json({ error: 'Không có dữ liệu cập nhật' }, { status: 400 })
    }

    const { error } = await supabaseAdmin.from('soct_cau_hinh').upsert(upserts, { onConflict: 'khoa' })
    if (error) throw error

    clearCauHinhCache()

    // Nếu Admin vừa đổi ngưỡng cảnh báo mực -> đánh giá lại ngay toàn bộ máy đã ghép (hysteresis = 0)
    if (newTonerThreshold !== null) {
      const { data: linkedPrinters } = await supabaseAdmin
        .from('soct_cr_printers')
        .select('id, agent_id, khach_hang_id, details_json')
        .not('khach_hang_id', 'is', null)
      for (const p of (linkedPrinters || []) as Array<{
        id: string
        agent_id: string | null
        khach_hang_id: string | null
        details_json: unknown
      }>) {
        await syncPrinterConsumableAlerts({
          printerId: p.id,
          agentId: p.agent_id,
          khachHangId: p.khach_hang_id,
          details: p.details_json,
          threshold: newTonerThreshold,
          hysteresis: 0,
        })
      }
      await broadcastCounterChanged()
    } else if (body.agentRelease) {
      await broadcastCounterChanged()
    }

    await logAudit(auth.session, 'Cập nhật cấu hình Counter Reader', auditDetailParts.join(', '))

    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi lưu cấu hình' },
      { status: 500 }
    )
  }
}

// POST: gửi tin test hoặc báo cáo tổng hợp counter qua Telegram (@HAST_Report_bot)
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      type?: 'test' | 'summary'
      chatId?: string
      month?: string
      totalPrinters?: number
      onlinePrinters?: number
      usedBw?: number
      usedColor?: number
      issuePrinters?: number
    }

    const needPerm = body.type === 'test' ? 'configSystem' : 'sendTelegram'
    const auth = await requireCrAuth(needPerm)
    if (!auth) return NextResponse.json({ error: 'Không có quyền gửi Telegram' }, { status: 401 })

    let html = ''
    if (body.type === 'test') {
      html =
        `✅ <b>KIỂM TRA KẾT NỐI COUNTER READER</b>\n` +
        `Người gửi: ${escapeHtml(auth.session.full_name)}\n` +
        `Hệ thống đọc counter Konica · Fujifilm · Epson đã sẵn sàng.`
    } else {
      const m = escapeHtml(body.month || '')
      const total = Number(body.totalPrinters) || 0
      const online = Number(body.onlinePrinters) || 0
      const bw = (Number(body.usedBw) || 0).toLocaleString('vi-VN')
      const col = (Number(body.usedColor) || 0).toLocaleString('vi-VN')
      const issues = Number(body.issuePrinters) || 0
      html =
        `📊 <b>BÁO CÁO COUNTER TỰ ĐỘNG — KỲ ${m}</b>\n` +
        `• Tổng số máy: <b>${total}</b> (Online: ${online} · Offline: ${Math.max(0, total - online)})\n` +
        `• Sản lượng Đen trắng kỳ: <b>${bw}</b> bản\n` +
        `• Sản lượng Màu kỳ: <b>${col}</b> bản\n` +
        (issues > 0 ? `⚠️ Cần kiểm tra: <b>${issues} máy</b> (Offline / tụt counter)\n` : `✅ Tất cả máy đều ổn định.\n`) +
        `Người gửi: ${escapeHtml(auth.session.full_name)}`
    }

    const overrideChatId = body.type === 'test' && body.chatId !== undefined ? String(body.chatId).trim() : undefined
    const res = await sendCrTelegram(html, overrideChatId)
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 })
    return NextResponse.json({ ok: true, chatId: res.chatId })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi gửi Telegram' },
      { status: 500 }
    )
  }
}
