import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAudit } from '@/lib/audit'
import { broadcastDeployChanged } from '@/lib/realtime'
import { ALLOWED_PD_TTL_HOURS } from '@/lib/print-deploy'
import {
  canAccessPdSession,
  normalizeStoredScanConfig,
  requirePdAuth,
} from '@/lib/print-deploy-server'
import { isValidUuid } from '@/lib/users-validate'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH /api/deploy/sessions/[id]
 * Supports:
 * - Updating a reported PC's display_name ({ machineId, displayName }) -> requires editMachineName
 * - Updating session siteLabel / scan addressMode / extending TTL (+extendHours)
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePdAuth()
    if (!ctx) {
      return NextResponse.json({ error: 'Không có quyền truy cập.' }, { status: 403 })
    }

    const { id } = await context.params
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'ID phiên không hợp lệ.' }, { status: 400 })
    }

    const { data: sess, error: sessErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('id, short_code, created_by, scan_config_json, expires_at')
      .eq('id', id)
      .maybeSingle()

    if (sessErr) throw sessErr
    if (!sess) {
      return NextResponse.json({ error: 'Phiên không tồn tại hoặc đã bị xóa.' }, { status: 404 })
    }
    if (!canAccessPdSession(ctx, String(sess.created_by))) {
      return NextResponse.json({ error: 'Bạn không có quyền thao tác phiên này.' }, { status: 403 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      machineId?: string
      displayName?: string
      addressMode?: 'hostname' | 'ip'
      siteLabel?: string
      extendHours?: number
    }

    // 1. Sửa tên hiển thị của 1 PC đã báo cáo
    if (body.machineId !== undefined) {
      if (!ctx.permissions.editMachineName) {
        return NextResponse.json({ error: 'Bạn chưa có quyền sửa tên hiển thị PC.' }, { status: 403 })
      }
      if (!isValidUuid(body.machineId)) {
        return NextResponse.json({ error: 'ID máy tính không hợp lệ.' }, { status: 400 })
      }
      const cleanName = String(body.displayName || '').trim().slice(0, 80)
      if (!cleanName) {
        return NextResponse.json({ error: 'Tên hiển thị không được để trống.' }, { status: 400 })
      }

      const { data: updatedMachine, error: mErr } = await supabaseAdmin
        .from('soct_pd_machines')
        .update({ display_name: cleanName })
        .eq('id', body.machineId)
        .eq('session_id', id)
        .select('id, display_name')
        .maybeSingle()

      if (mErr) throw mErr
      if (!updatedMachine) {
        return NextResponse.json({ error: 'Không tìm thấy máy tính trong phiên này.' }, { status: 404 })
      }

      await broadcastDeployChanged()
      return NextResponse.json({ data: updatedMachine })
    }

    // 2. Cập nhật metadata phiên (addressMode, siteLabel, extendHours)
    const updates: Record<string, unknown> = {}
    if (body.addressMode === 'hostname' || body.addressMode === 'ip') {
      const scanCfg = normalizeStoredScanConfig(sess.scan_config_json)
      updates.scan_config_json = { ...scanCfg, addressMode: body.addressMode }
    }
    if (body.siteLabel !== undefined) {
      updates.site_label = String(body.siteLabel || '').trim().slice(0, 120)
    }
    if (body.extendHours !== undefined) {
      const hrs = Number(body.extendHours)
      if (!ALLOWED_PD_TTL_HOURS.has(hrs)) {
        return NextResponse.json({ error: 'Số giờ gia hạn chỉ nhận 2, 8 hoặc 24.' }, { status: 400 })
      }
      const baseMs = Math.max(Date.now(), new Date(String(sess.expires_at)).getTime())
      // Giới hạn tối đa +48 giờ kể từ hiện tại để đảm bảo tính chất tạm thời Zero-Retention
      const cappedMs = Math.min(baseMs + hrs * 3600_000, Date.now() + 48 * 3600_000)
      updates.expires_at = new Date(cappedMs).toISOString()
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Không có trường nào cần cập nhật.' }, { status: 400 })
    }

    const { data: updatedSess, error: uErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .update(updates)
      .eq('id', id)
      .select('id, site_label, scan_config_json, expires_at')
      .single()

    if (uErr) throw uErr
    await broadcastDeployChanged()
    return NextResponse.json({ data: updatedSess })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật phiên' },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/deploy/sessions/[id]
 * Hard-deletes the session (ON DELETE CASCADE permanently wipes all soct_pd_machines rows).
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePdAuth('closeSession')
    if (!ctx) {
      return NextResponse.json({ error: 'Bạn chưa có quyền đóng/xóa phiên.' }, { status: 403 })
    }

    const { id } = await context.params
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'ID phiên không hợp lệ.' }, { status: 400 })
    }

    const { data: sess, error: sessErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .select('id, short_code, created_by, site_label')
      .eq('id', id)
      .maybeSingle()

    if (sessErr) throw sessErr
    if (!sess) {
      return NextResponse.json({ error: 'Phiên không tồn tại hoặc đã bị xóa.' }, { status: 404 })
    }
    if (!canAccessPdSession(ctx, String(sess.created_by))) {
      return NextResponse.json({ error: 'Bạn không có quyền xóa phiên này.' }, { status: 403 })
    }

    const { error: delErr } = await supabaseAdmin
      .from('soct_pd_sessions')
      .delete()
      .eq('id', id)

    if (delErr) throw delErr

    await broadcastDeployChanged()
    await logAudit(
      ctx.session,
      'Đóng & Xóa phiên In & Scan',
      `Mã ${String(sess.short_code)}${sess.site_label ? ` · ${String(sess.site_label)}` : ''} (đã xóa cứng dữ liệu PC)`
    )
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi xóa phiên' },
      { status: 500 }
    )
  }
}
