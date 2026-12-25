import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { clearCauHinhCache, getCauHinh } from '@/lib/config'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'
import { broadcastCounterChanged } from '@/lib/realtime'
import {
  CR_AGENT_ONLINE_MS,
  formatScheduleSummary,
  generateAgentKey,
  generatePairingCode,
  parseCrExcludedMachines,
  parseCrOnDemandLimits,
  parseCrSchedule,
  scheduleFromChotSo,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/counter/agents
 * Nguồn chân lý duy nhất cho điểm khách hàng là `soct_khach_hang` (Điểm máy Sổ công tác).
 * Actions:
 *  - pairing: tạo mã OTP 6 số (10 phút) cho Trạm Agent đã có
 *  - create_from_site_and_pairing: bật Trạm Agent neo vào Điểm máy `khachHangId` (hoặc tái dùng nếu đã có) + trả ngay OTP 6 số
 *  - on_demand: gửi lệnh đọc đột xuất ngay
 *  - create: tạo Trạm Agent neo bắt buộc vào Điểm máy `khachHangId` (tùy chọn `generateOtp`)
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const action = String(body.action || 'create')

    // 0. Tra cứu CHÍNH XÁC 1 điểm máy theo Mã máy (hoặc Serial) cho KTV tại hiện trường — tuyệt đối không liệt kê danh sách khách hàng
    if (action === 'lookup_site') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền tra cứu điểm máy' }, { status: 401 })

      const rawCode = String(body.code || '').trim()
      if (rawCode.length < 2 || rawCode.length > 64) {
        return NextResponse.json({ error: 'Vui lòng nhập chính xác Mã máy (tối thiểu 2 ký tự).' }, { status: 400 })
      }
      const escExact = (v: string) => v.replace(/[%_\\]/g, '\\$&')
      const exactPattern = escExact(rawCode)

      // Ưu tiên khớp chính xác Mã máy (ma_may), sau đó khớp chính xác Serial
      let { data: kh } = await supabaseAdmin
        .from('soct_khach_hang')
        .select('id, ma_khach_cum, ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, loai_hd, chot_so_ngay, chot_so_cuoi_thang')
        .ilike('ma_may', exactPattern)
        .limit(1)
        .maybeSingle()

      if (!kh) {
        const resSerial = await supabaseAdmin
          .from('soct_khach_hang')
          .select('id, ma_khach_cum, ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, loai_hd, chot_so_ngay, chot_so_cuoi_thang')
          .ilike('serial', exactPattern)
          .limit(1)
          .maybeSingle()
        kh = resSerial.data
      }

      if (!kh) {
        return NextResponse.json(
          { error: `Không tìm thấy điểm máy nào khớp chính xác mã "${rawCode}". Vui lòng kiểm tra lại Mã máy.` },
          { status: 404 }
        )
      }

      // Kiểm tra xem điểm máy này đã có Trạm Agent active chưa
      const { data: activeAgent } = await supabaseAdmin
        .from('soct_cr_agents')
        .select('*')
        .eq('khach_hang_id', kh.id)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      let agentData = null
      if (activeAgent) {
        const nowMs = Date.now()
        const lastBeatMs = Math.max(
          activeAgent.last_heartbeat_at ? new Date(String(activeAgent.last_heartbeat_at)).getTime() : 0,
          activeAgent.last_sync_at ? new Date(String(activeAgent.last_sync_at)).getTime() : 0
        )
        const agentStatus =
          lastBeatMs === 0 ? 'not_installed' : nowMs - lastBeatMs <= CR_AGENT_ONLINE_MS ? 'online' : 'offline'
        const schedule = parseCrSchedule(activeAgent.schedule_json)
        const { count: printerCount } = await supabaseAdmin
          .from('soct_cr_printers')
          .select('id', { count: 'exact', head: true })
          .eq('agent_id', activeAgent.id)

        agentData = {
          id: String(activeAgent.id),
          khachHangId: String(kh.id),
          customerCode: String(kh.ma_may || activeAgent.ma_khach_hang),
          machineCode: String(kh.ma_may || activeAgent.ma_khach_hang),
          name: String(activeAgent.ten_diem || kh.ten_khach_hang || ''),
          model: String(kh.model || ''),
          viTriDatMay: String(kh.vi_tri_dat_may || ''),
          address: String(kh.dia_chi || activeAgent.dia_chi || ''),
          notes: String(activeAgent.ghi_chu || ''),
          schedule,
          scheduleLabel: formatScheduleSummary(schedule),
          status: String(activeAgent.status),
          agentStatus,
          agentKeyPrefix: String(activeAgent.agent_key_prefix || ''),
          onDemandRequestedAt: activeAgent.on_demand_requested_at ? String(activeAgent.on_demand_requested_at) : null,
          lastHeartbeatAt: activeAgent.last_heartbeat_at ? String(activeAgent.last_heartbeat_at) : null,
          lastSyncAt: activeAgent.last_sync_at ? String(activeAgent.last_sync_at) : null,
          lastHost: activeAgent.last_host ? String(activeAgent.last_host) : null,
          agentVersion: activeAgent.agent_version ? String(activeAgent.agent_version) : null,
          consentSigned: Boolean(activeAgent.consent_signed),
          consentDepartment: activeAgent.consent_department ? String(activeAgent.consent_department) : null,
          consentAt: activeAgent.consent_at ? String(activeAgent.consent_at) : null,
          consentKtv: activeAgent.consent_ktv ? String(activeAgent.consent_ktv) : null,
          printerCount: printerCount || 0,
          createdAt: String(activeAgent.created_at),
        }
      }

      return NextResponse.json({
        data: {
          site: {
            id: String(kh.id),
            customerCode: String(kh.ma_khach_cum || ''),
            customerName: String(kh.ten_khach_hang || ''),
            diaChi: String(kh.dia_chi || ''),
            viTriDatMay: String(kh.vi_tri_dat_may || ''),
            machineCode: String(kh.ma_may || ''),
            serial: String(kh.serial || ''),
            model: String(kh.model || ''),
            loaiHd: String(kh.loai_hd || ''),
            hasAgent: Boolean(activeAgent),
          },
          agent: agentData,
        },
      })
    }

    // 1. Sinh mã cài đặt 6 số dùng 1 lần (hạn 10 phút) cho Trạm Agent đã có
    if (action === 'pairing') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền tạo mã cài đặt' }, { status: 401 })

      const agentId = String(body.agentId || '').trim()
      if (!agentId) return NextResponse.json({ error: 'Thiếu ID Trạm Agent' }, { status: 400 })

      const { data: agent } = await supabaseAdmin
        .from('soct_cr_agents')
        .select('id, status, last_heartbeat_at, last_sync_at')
        .eq('id', agentId)
        .eq('status', 'active')
        .maybeSingle()
      if (!agent) return NextResponse.json({ error: 'Trạm Agent không tồn tại hoặc đã thu hồi' }, { status: 404 })

      const code = generatePairingCode()
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

      const { error } = await supabaseAdmin.from('soct_cr_install_codes').insert({
        code,
        agent_id: agentId,
        mode: 'existing',
        created_by: auth.session.id,
        created_by_name: auth.session.full_name,
        expires_at: expiresAt,
      })
      if (error) throw error

      const alreadyInstalled = Boolean(agent.last_heartbeat_at || agent.last_sync_at)
      return NextResponse.json({ data: { code, expiresAt, alreadyInstalled } })
    }

    // 2. KTV/Tech/Admin chọn Điểm máy Sổ công tác → cấp OTP 6 số
    // Chống sinh "trạm ma": nếu điểm máy chưa có Agent `active`, tạo/tái dùng bản ghi nháp
    // `status = 'pending_approval'` (ẩn khỏi danh sách Văn phòng) và chỉ tự kích hoạt sang `active`
    // ngay khi hoàn tất bước xác nhận tải bộ cài tại /counter/install!
    if (action === 'create_from_site_and_pairing') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền tạo mã cài đặt' }, { status: 401 })

      const khachHangId = String(body.khachHangId || '').trim()
      const label = String(body.label || '').trim().slice(0, 80)
      if (!khachHangId) return NextResponse.json({ error: 'Vui lòng chọn Điểm máy từ Sổ công tác.' }, { status: 400 })

      const { data: kh } = await supabaseAdmin
        .from('soct_khach_hang')
        .select('id, ma_may, ten_khach_hang, dia_chi, chot_so_ngay, chot_so_cuoi_thang')
        .eq('id', khachHangId)
        .maybeSingle()
      if (!kh) return NextResponse.json({ error: 'Không tìm thấy Điểm máy trong Sổ công tác.' }, { status: 404 })

      // Reuse active agent if present, otherwise reuse any unused draft agent for this machine
      const { data: existingAgents } = await supabaseAdmin
        .from('soct_cr_agents')
        .select('id, ma_khach_hang, ten_diem, status, last_heartbeat_at, last_sync_at')
        .eq('khach_hang_id', kh.id)
        .in('status', ['active', 'pending_approval'])
        .order('created_at', { ascending: false })
        .limit(5)

      const activeAgent = (existingAgents || []).find((a) => a.status === 'active')
      const draftAgent = (existingAgents || []).find((a) => a.status === 'pending_approval')

      let targetAgentId: string
      let targetName: string
      let targetCode: string
      let alreadyInstalled = false

      if (activeAgent) {
        targetAgentId = activeAgent.id
        targetName = activeAgent.ten_diem
        targetCode = kh.ma_may || activeAgent.ma_khach_hang
        alreadyInstalled = Boolean(activeAgent.last_heartbeat_at || activeAgent.last_sync_at)
      } else if (draftAgent) {
        targetAgentId = draftAgent.id
        targetName = draftAgent.ten_diem
        targetCode = kh.ma_may || draftAgent.ma_khach_hang
      } else {
        const key = generateAgentKey()
        const schedule = body.schedule
          ? parseCrSchedule(body.schedule)
          : scheduleFromChotSo(kh.chot_so_ngay, kh.chot_so_cuoi_thang)
        const tenDiem = label ? `${kh.ten_khach_hang} (${label})` : kh.ten_khach_hang
        const { data: created, error: cErr } = await supabaseAdmin
          .from('soct_cr_agents')
          .insert({
            khach_hang_id: kh.id,
            ma_khach_hang: kh.ma_may || 'CHUA-MA',
            ten_diem: tenDiem,
            dia_chi: kh.dia_chi || '',
            ghi_chu: String(body.notes || '').trim(),
            agent_key_hash: key.hash,
            agent_key_prefix: key.prefix,
            schedule_json: schedule,
            status: 'pending_approval',
            created_by: auth.session.id,
          })
          .select('id, ma_khach_hang, ten_diem')
          .single()
        if (cErr) throw cErr
        targetAgentId = created.id
        targetName = created.ten_diem
        targetCode = created.ma_khach_hang
      }

      const code = generatePairingCode()
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      const { error: otpErr } = await supabaseAdmin.from('soct_cr_install_codes').insert({
        code,
        agent_id: targetAgentId,
        mode: 'existing',
        created_by: auth.session.id,
        created_by_name: auth.session.full_name,
        expires_at: expiresAt,
      })
      if (otpErr) throw otpErr

      return NextResponse.json({
        data: {
          agentId: targetAgentId,
          customerCode: targetCode,
          name: targetName,
          code,
          expiresAt,
          alreadyInstalled,
        },
      })
    }

    // 2b. Đánh dấu Điểm máy "Không dùng Agent" (Loại trừ — lưu gọn trong soct_cau_hinh.cr_excluded_machines)
    if (action === 'exclude_machine') {
      const auth = await requireCrAuth('manageCustomers')
      if (!auth) return NextResponse.json({ error: 'Không có quyền loại trừ điểm máy' }, { status: 401 })

      const khachHangId = String(body.khachHangId || '').trim()
      const reason = String(body.reason || 'Không dùng Agent').trim().slice(0, 160) || 'Không dùng Agent'
      if (!khachHangId) return NextResponse.json({ error: 'Thiếu ID Điểm máy' }, { status: 400 })

      const cfg = await getCauHinh()
      const map = parseCrExcludedMachines(cfg.cr_excluded_machines)
      map[khachHangId] = {
        reason,
        at: new Date().toISOString(),
        by: auth.session.full_name,
      }
      const { error } = await supabaseAdmin
        .from('soct_cau_hinh')
        .upsert({ khoa: 'cr_excluded_machines', gia_tri: JSON.stringify(map) }, { onConflict: 'khoa' })
      if (error) throw error

      clearCauHinhCache()
      await logAudit(auth.session, 'Loại trừ điểm máy khỏi Counter Reader', `${khachHangId} · ${reason}`)
      await broadcastCounterChanged()
      return NextResponse.json({ ok: true })
    }

    // 2c. Khôi phục Điểm máy đã loại trừ
    if (action === 'restore_machine') {
      const auth = await requireCrAuth('manageCustomers')
      if (!auth) return NextResponse.json({ error: 'Không có quyền khôi phục điểm máy' }, { status: 401 })

      const khachHangId = String(body.khachHangId || '').trim()
      if (!khachHangId) return NextResponse.json({ error: 'Thiếu ID Điểm máy' }, { status: 400 })

      const cfg = await getCauHinh()
      const map = parseCrExcludedMachines(cfg.cr_excluded_machines)
      delete map[khachHangId]
      const { error } = await supabaseAdmin
        .from('soct_cau_hinh')
        .upsert({ khoa: 'cr_excluded_machines', gia_tri: JSON.stringify(map) }, { onConflict: 'khoa' })
      if (error) throw error

      clearCauHinhCache()
      await logAudit(auth.session, 'Khôi phục điểm máy Counter Reader', khachHangId)
      await broadcastCounterChanged()
      return NextResponse.json({ ok: true })
    }

    // 3. Yêu cầu Agent đọc counter đột xuất ngay
    //    3 lớp rào chống spam cho non-admin (KTV/Staff):
    //    (a) Chặn bấm đúp khi trạm đang có lệnh chờ đọc chưa chạy xong
    //    (b) Cooldown 30 phút/trạm tính từ lần đồng bộ gần nhất
    //    (c) Hạn mức tối đa 10 lượt/ngày VN đối với role KTV + ghi Audit Log mọi lượt bấm
    if (action === 'on_demand') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền gửi lệnh đọc đột xuất' }, { status: 401 })

      const agentId = String(body.agentId || '').trim()
      if (!agentId) return NextResponse.json({ error: 'Thiếu ID Agent' }, { status: 400 })

      const { data: agent, error: agErr } = await supabaseAdmin
        .from('soct_cr_agents')
        .select('id, ma_khach_hang, ten_diem, status, on_demand_requested_at, last_sync_at')
        .eq('id', agentId)
        .maybeSingle()
      if (agErr) throw agErr
      if (!agent || agent.status !== 'active') {
        return NextResponse.json({ error: 'Trạm Agent không tồn tại hoặc đã bị thu hồi.' }, { status: 404 })
      }

      const cfg = await getCauHinh()
      const limits = parseCrOnDemandLimits(cfg.cr_on_demand_limits)
      const cooldownMs = limits.cooldownMinutes * 60 * 1000
      const ktvDailyLimit = limits.ktvDailyLimit
      const ON_DEMAND_AUDIT_ACTION = 'Gửi lệnh Đọc counter ngay'
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()

      if (auth.session.role !== 'admin') {
        // (a) Đang có lệnh treo chờ Agent thực thi (trong vòng 60 phút)
        if (agent.on_demand_requested_at) {
          const reqMs = new Date(String(agent.on_demand_requested_at)).getTime()
          if (Number.isFinite(reqMs) && nowMs - reqMs < 60 * 60 * 1000) {
            return NextResponse.json(
              { error: 'Trạm này đang có lệnh chờ Agent đọc (sẽ tự chạy trong vòng tối đa 15 phút).' },
              { status: 429 }
            )
          }
        }

        // (b) Cooldown theo cấu hình sau lần đồng bộ gần nhất của trạm (0 = tắt)
        if (cooldownMs > 0 && agent.last_sync_at) {
          const syncMs = new Date(String(agent.last_sync_at)).getTime()
          const diff = nowMs - syncMs
          if (Number.isFinite(syncMs) && diff >= 0 && diff < cooldownMs) {
            const waitMin = Math.max(1, Math.ceil((cooldownMs - diff) / 60000))
            return NextResponse.json(
              { error: `Trạm này vừa cập nhật số cách đây không lâu. Vui lòng chờ thêm ${waitMin} phút.` },
              { status: 429 }
            )
          }
        }

        // (c) Hạn mức lượt/ngày (theo giờ VN) cho KTV (0 = không giới hạn)
        if (auth.session.role === 'ktv' && ktvDailyLimit > 0) {
          const vnDateStr = new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10)
          const vnDayStartIso = new Date(`${vnDateStr}T00:00:00+07:00`).toISOString()
          const { count, error: cntErr } = await supabaseAdmin
            .from('soct_audit_log')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', auth.session.id)
            .eq('action', ON_DEMAND_AUDIT_ACTION)
            .gte('created_at', vnDayStartIso)
          if (cntErr) throw cntErr
          if ((count || 0) >= ktvDailyLimit) {
            return NextResponse.json(
              {
                error: `Bạn đã dùng hết hạn mức ${ktvDailyLimit} lượt Gửi lệnh đọc trong hôm nay. Liên hệ Admin nếu cần hỗ trợ thêm.`,
              },
              { status: 429 }
            )
          }
        }
      }

      const { error } = await supabaseAdmin
        .from('soct_cr_agents')
        .update({ on_demand_requested_at: nowIso })
        .eq('id', agentId)
      if (error) throw error

      await logAudit(auth.session, ON_DEMAND_AUDIT_ACTION, `${agent.ma_khach_hang} · ${agent.ten_diem}`)
      await broadcastCounterChanged()
      return NextResponse.json({ data: { ok: true, requestedAt: nowIso } })
    }

    // 4. Tạo Trạm Agent mới — BẮT BUỘC chọn từ Điểm máy Sổ công tác (soct_khach_hang)
    const auth = await requireCrAuth('manageCustomers')
    if (!auth) return NextResponse.json({ error: 'Không có quyền bật Trạm Agent' }, { status: 401 })

    const khachHangId = String(body.khachHangId || '').trim()
    const label = String(body.label || '').trim().slice(0, 80)
    if (!khachHangId) {
      return NextResponse.json({ error: 'Vui lòng chọn Điểm máy từ danh sách Sổ công tác.' }, { status: 400 })
    }

    const { data: kh } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, ten_khach_hang, dia_chi, chot_so_ngay, chot_so_cuoi_thang')
      .eq('id', khachHangId)
      .maybeSingle()
    if (!kh) {
      return NextResponse.json({ error: 'Không tìm thấy Điểm máy trong Sổ công tác.' }, { status: 404 })
    }

    const schedule = body.schedule
      ? parseCrSchedule(body.schedule)
      : scheduleFromChotSo(kh.chot_so_ngay, kh.chot_so_cuoi_thang)
    const key = generateAgentKey()
    const tenDiem = label ? `${kh.ten_khach_hang} (${label})` : kh.ten_khach_hang

    const { data, error } = await supabaseAdmin
      .from('soct_cr_agents')
      .insert({
        khach_hang_id: kh.id,
        ma_khach_hang: kh.ma_may || 'CHUA-MA',
        ten_diem: tenDiem,
        dia_chi: kh.dia_chi || '',
        ghi_chu: String(body.notes || '').trim(),
        agent_key_hash: key.hash,
        agent_key_prefix: key.prefix,
        schedule_json: schedule,
        status: 'active',
        created_by: auth.session.id,
      })
      .select('*')
      .single()
    if (error) throw error

    let otp: { code: string; expiresAt: string } | undefined
    if (body.generateOtp && auth.permissions.downloadAgentConfig) {
      const code = generatePairingCode()
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      const { error: otpErr } = await supabaseAdmin.from('soct_cr_install_codes').insert({
        code,
        agent_id: data.id,
        mode: 'existing',
        created_by: auth.session.id,
        created_by_name: auth.session.full_name,
        expires_at: expiresAt,
      })
      if (!otpErr) otp = { code, expiresAt }
    }

    await logAudit(auth.session, 'Bật Trạm Agent cho Điểm máy', `${kh.ma_may} · ${tenDiem}`)
    await broadcastCounterChanged()
    return NextResponse.json({ data, otp }, { status: 201 })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi thao tác Trạm Agent' },
      { status: 500 }
    )
  }
}

// PUT: cập nhật lịch đọc counter / nhãn vị trí / ghi chú của Trạm Agent
export async function PUT(request: Request) {
  try {
    const auth = await requireCrAuth('manageCustomers')
    if (!auth) return NextResponse.json({ error: 'Không có quyền sửa Trạm Agent' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID Trạm Agent' }, { status: 400 })

    const updates: Record<string, unknown> = {}
    if (body.name !== undefined) updates.ten_diem = String(body.name).trim().slice(0, 160)
    if (body.notes !== undefined) updates.ghi_chu = String(body.notes).trim().slice(0, 240)
    if (body.schedule !== undefined) updates.schedule_json = parseCrSchedule(body.schedule)

    const { data, error } = await supabaseAdmin
      .from('soct_cr_agents')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw error

    await logAudit(auth.session, 'Cập nhật lịch/thông tin Trạm Agent', `${data.ma_khach_hang} · ${data.ten_diem}`)
    await broadcastCounterChanged()
    return NextResponse.json({ data })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật Trạm Agent' },
      { status: 500 }
    )
  }
}

// DELETE: thu hồi Trạm Agent
export async function DELETE(request: Request) {
  try {
    const auth = await requireCrAuth('deleteRecords')
    if (!auth) return NextResponse.json({ error: 'Chỉ Admin hoặc người có quyền xóa mới được thu hồi Agent' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const id = String(searchParams.get('id') || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID Agent' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_cr_agents')
      .update({ status: 'revoked' })
      .eq('id', id)
      .select('ma_khach_hang, ten_diem')
      .single()
    if (error) throw error

    // Gỡ liên kết agent_id khỏi các máy thuộc trạm đã thu hồi để nếu cài lại Trạm mới cho cùng điểm máy thì tự nhận lại mượt mà
    await supabaseAdmin
      .from('soct_cr_printers')
      .update({ agent_id: null })
      .eq('agent_id', id)

    await logAudit(auth.session, 'Thu hồi Trạm Agent', `${data.ma_khach_hang} · ${data.ten_diem}`)
    await broadcastCounterChanged()
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi thu hồi Agent' },
      { status: 500 }
    )
  }
}
