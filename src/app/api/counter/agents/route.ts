import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { logAudit } from '@/lib/audit'
import {
  DEFAULT_CR_SCHEDULE,
  generateAgentKey,
  generatePairingCode,
  parseCrSchedule,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// POST: tạo điểm khách hàng / Agent mới HOẶC thực hiện hành động (pairing / on_demand / approve)
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const action = String(body.action || 'create')

    // 1. Sinh mã cài đặt 6 số dùng 1 lần (hạn 10 phút) cho điểm đã có
    if (action === 'pairing') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền tạo mã cài đặt' }, { status: 401 })

      const agentId = String(body.agentId || '').trim()
      if (!agentId) return NextResponse.json({ error: 'Thiếu ID điểm khách hàng' }, { status: 400 })

      const { data: agent } = await supabaseAdmin
        .from('soct_cr_agents')
        .select('id, status, last_heartbeat_at, last_sync_at')
        .eq('id', agentId)
        .neq('status', 'revoked')
        .maybeSingle()
      if (!agent) return NextResponse.json({ error: 'Điểm khách hàng không tồn tại hoặc đã thu hồi' }, { status: 404 })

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

    // 1b. KTV đã đăng nhập tạo điểm mới (chờ duyệt gán Mã KH) + sinh luôn mã OTP 6 số (thay thế luồng công khai!)
    if (action === 'create_pending_pairing') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền tạo mã cài đặt điểm mới' }, { status: 401 })

      const name = String(body.name || '').trim().slice(0, 160)
      const address = String(body.address || '').trim().slice(0, 240)
      if (name.length < 4) {
        return NextResponse.json({ error: 'Vui lòng nhập Tên đơn vị khách hàng (≥ 4 ký tự).' }, { status: 400 })
      }

      const key = generateAgentKey()
      const { data: newAgent, error: agErr } = await supabaseAdmin
        .from('soct_cr_agents')
        .insert({
          ma_khach_hang: 'CHO-GAN',
          ten_diem: name,
          dia_chi: address,
          agent_key_hash: key.hash,
          agent_key_prefix: key.prefix,
          schedule_json: DEFAULT_CR_SCHEDULE,
          status: 'pending_approval',
          consent_ktv: auth.session.full_name,
          created_by: auth.session.id,
        })
        .select('id, ten_diem')
        .single()
      if (agErr) throw agErr

      const code = generatePairingCode()
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      const { error: cErr } = await supabaseAdmin.from('soct_cr_install_codes').insert({
        code,
        agent_id: newAgent.id,
        mode: 'new_site',
        temp_site_name: name,
        created_by: auth.session.id,
        created_by_name: auth.session.full_name,
        expires_at: expiresAt,
      })
      if (cErr) throw cErr

      await logAudit(auth.session, 'Tạo điểm Counter Reader tạm + OTP', name)
      return NextResponse.json(
        {
          data: {
            agentId: newAgent.id,
            name: newAgent.ten_diem,
            customerCode: 'CHỜ GÁN MÃ',
            code,
            expiresAt,
            alreadyInstalled: false,
          },
        },
        { status: 201 }
      )
    }

    // 2. Yêu cầu Agent đọc counter đột xuất ngay
    if (action === 'on_demand') {
      const auth = await requireCrAuth('downloadAgentConfig')
      if (!auth) return NextResponse.json({ error: 'Không có quyền gửi lệnh đọc đột xuất' }, { status: 401 })

      const agentId = String(body.agentId || '').trim()
      if (!agentId) return NextResponse.json({ error: 'Thiếu ID Agent' }, { status: 400 })

      const nowIso = new Date().toISOString()
      const { error } = await supabaseAdmin
        .from('soct_cr_agents')
        .update({ on_demand_requested_at: nowIso })
        .eq('id', agentId)
      if (error) throw error

      return NextResponse.json({ data: { ok: true, requestedAt: nowIso } })
    }

    // 3. Duyệt điểm mới KTV cài tại hiện trường & gán Mã KH Sổ công tác
    if (action === 'approve') {
      const auth = await requireCrAuth('manageCustomers')
      if (!auth) return NextResponse.json({ error: 'Không có quyền duyệt điểm khách hàng' }, { status: 401 })

      const agentId = String(body.agentId || '').trim()
      const customerCode = String(body.customerCode || '').trim()
      const name = body.name ? String(body.name).trim() : undefined
      if (!agentId || !customerCode) {
        return NextResponse.json({ error: 'Thiếu ID điểm hoặc Mã KH' }, { status: 400 })
      }

      const patch: Record<string, unknown> = {
        ma_khach_hang: customerCode,
        status: 'active',
      }
      if (name) patch.ten_diem = name

      const { data, error } = await supabaseAdmin
        .from('soct_cr_agents')
        .update(patch)
        .eq('id', agentId)
        .select('*')
        .single()
      if (error) throw error

      await logAudit(auth.session, 'Duyệt điểm Counter Reader mới', `${customerCode} · ${data.ten_diem}`)
      return NextResponse.json({ data })
    }

    // 4. Tạo điểm khách hàng + Agent Key mới
    const auth = await requireCrAuth('manageCustomers')
    if (!auth) return NextResponse.json({ error: 'Không có quyền thêm điểm khách hàng' }, { status: 401 })

    const customerCode = String(body.customerCode || '').trim()
    const name = String(body.name || '').trim()
    if (!customerCode || !name) {
      return NextResponse.json({ error: 'Vui lòng nhập Mã KH và Tên đơn vị' }, { status: 400 })
    }

    const schedule = body.schedule ? parseCrSchedule(body.schedule) : DEFAULT_CR_SCHEDULE
    const key = generateAgentKey()

    const { data, error } = await supabaseAdmin
      .from('soct_cr_agents')
      .insert({
        ma_khach_hang: customerCode,
        ten_diem: name,
        dia_chi: String(body.address || '').trim(),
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

    await logAudit(auth.session, 'Thêm điểm Counter Reader', `${customerCode} · ${name}`)
    return NextResponse.json({ data }, { status: 201 })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi thao tác điểm khách hàng' },
      { status: 500 }
    )
  }
}

// PUT: cập nhật thông tin điểm khách hàng hoặc lịch đọc counter
export async function PUT(request: Request) {
  try {
    const auth = await requireCrAuth('manageCustomers')
    if (!auth) return NextResponse.json({ error: 'Không có quyền sửa điểm khách hàng' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID điểm khách hàng' }, { status: 400 })

    const updates: Record<string, unknown> = {}
    if (body.customerCode !== undefined) updates.ma_khach_hang = String(body.customerCode).trim()
    if (body.name !== undefined) updates.ten_diem = String(body.name).trim()
    if (body.address !== undefined) updates.dia_chi = String(body.address).trim()
    if (body.notes !== undefined) updates.ghi_chu = String(body.notes).trim()
    if (body.schedule !== undefined) updates.schedule_json = parseCrSchedule(body.schedule)

    const { data, error } = await supabaseAdmin
      .from('soct_cr_agents')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw error

    await logAudit(auth.session, 'Cập nhật lịch/thông tin Counter Reader', `${data.ma_khach_hang} · ${data.ten_diem}`)
    return NextResponse.json({ data })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật điểm khách hàng' },
      { status: 500 }
    )
  }
}

// DELETE: thu hồi & xóa điểm Agent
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

    await logAudit(auth.session, 'Thu hồi Agent Counter Reader', `${data.ma_khach_hang} · ${data.ten_diem}`)
    return NextResponse.json({ ok: true })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi thu hồi Agent' },
      { status: 500 }
    )
  }
}
