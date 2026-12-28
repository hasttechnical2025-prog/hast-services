import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { getCauHinh } from '@/lib/config'
import { requireCrAuth } from '@/lib/counter-reader-server'
import {
  CR_AGENT_ONLINE_MS,
  CR_PRINTER_SCAN_MISS_GRACE_MS,
  computeMonthUsage,
  formatScheduleSummary,
  getNextMonthFirstDate,
  getPrevMonthKey,
  getVietnamDateKey,
  getVietnamMonthKey,
  parseCrExcludedMachines,
  parseCrSchedule,
  parseCrTelegramConfig,
  type ReadingLite,
} from '@/lib/counter-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const auth = await requireCrAuth('viewCounters')
    if (!auth) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const monthParam = searchParams.get('month') || ''
    const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : getVietnamMonthKey()
    const prevMonth = getPrevMonthKey(month)
    const allMachines = searchParams.get('allMachines') === '1'
    const isKtv = auth.session.role === 'ktv'
    const appCfg = await getCauHinh()
    const excludedMap = parseCrExcludedMachines(appCfg.cr_excluded_machines)
    const teleCfg = parseCrTelegramConfig(appCfg.cr_telegram_config)
    const nowMs = Date.now()
    const todayKey = getVietnamDateKey(new Date(nowMs))
    const cutoff24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()

    // Cửa sổ đọc readings tối ưu: từ 180 ngày trước đầu kỳ tới hết kỳ `month` (đủ tính baseline đầu kỳ, không kéo lịch sử nhiều năm)
    const [mY, mM] = month.split('-').map(Number)
    const readingsStartIso = new Date(Date.UTC(mY, mM - 7, 1)).toISOString().slice(0, 10)
    const nextMonthStartIso = getNextMonthFirstDate(month)

    const canSeeMachines =
      auth.permissions.manageCustomers ||
      auth.permissions.editMachineMeta ||
      auth.permissions.downloadAgentConfig

    const KH_SELECT =
      'id, ma_khach_cum, ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, hang, loai_hd, may_mau, chot_so_ngay, chot_so_cuoi_thang, counter_online, soct_khach_cum ( ma_khach_hang, ten_khach_hang )'

    // Riêng KTV: lọc chặt ở Server — CHỈ trả về điểm thuộc phiếu việc hôm nay giao cho KTV đó
    // hoặc trạm Agent chính KTV đó tạo / cấp OTP / cài đặt trong 24h qua (tuyệt đối không lộ danh sách 73 máy thuê).
    const [ktvTodayJobsRes, ktvRecentCodesRes] = isKtv
      ? await Promise.all([
          supabaseAdmin
            .from('soct_cong_viec')
            .select('id_khach_hang')
            .eq('ngay', todayKey)
            .or(`ktv_id.eq.${auth.session.id},ktv2_id.eq.${auth.session.id}`),
          supabaseAdmin
            .from('soct_cr_install_codes')
            .select('agent_id')
            .eq('created_by', auth.session.id)
            .gte('created_at', cutoff24hIso),
        ])
      : [{ data: null }, { data: null }]

    const ktvTodayKhIds = new Set<string>(
      ((ktvTodayJobsRes.data || []) as Array<{ id_khach_hang?: string | null }>)
        .map((j) => (j.id_khach_hang ? String(j.id_khach_hang) : ''))
        .filter(Boolean)
    )
    const ktvRecentOtpAgentIds = new Set<string>(
      ((ktvRecentCodesRes.data || []) as Array<{ agent_id?: string | null }>)
        .map((c) => (c.agent_id ? String(c.agent_id) : ''))
        .filter(Boolean)
    )

    const [agents, printers, readings, alerts, sctMachines, sctCounters, prevSctCounters] = await Promise.all([
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_cr_agents')
          .select('*')
          .eq('status', 'active')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_cr_printers')
          .select('*')
          .order('last_seen_at', { ascending: false })
          .range(from, to)
      ),
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_cr_readings')
          .select('printer_id, reading_date, total, bw, color, synced_sct_month')
          .gte('reading_date', readingsStartIso)
          .lt('reading_date', nextMonthStartIso)
          .order('reading_date', { ascending: true })
          .range(from, to)
      ),
      isKtv
        ? Promise.resolve([] as Record<string, unknown>[])
        : selectAll<Record<string, unknown>>((from, to) =>
            supabaseAdmin
              .from('soct_cr_alerts')
              .select('*')
              .order('created_at', { ascending: false })
              .range(from, to)
          ),
      isKtv
        ? ktvTodayKhIds.size > 0
          ? supabaseAdmin
              .from('soct_khach_hang')
              .select(KH_SELECT)
              .in('id', Array.from(ktvTodayKhIds))
              .in('loai_hd', ['Máy thuê', 'Máy CPC'])
              .then((r) => (r.data || []) as Record<string, unknown>[])
          : Promise.resolve([] as Record<string, unknown>[])
        : selectAll<Record<string, unknown>>((from, to) => {
            let q = supabaseAdmin.from('soct_khach_hang').select(KH_SELECT)
            if (!allMachines) {
              q = q.in('loai_hd', ['Máy thuê', 'Máy CPC'])
            }
            return q.order('ten_khach_hang').range(from, to)
          }),
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_thue_cpc_counter')
          .select('id_khach_hang, thang_nam, so_bw, so_mau')
          .eq('thang_nam', month)
          .range(from, to)
      ),
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_thue_cpc_counter')
          .select('id_khach_hang, thang_nam, so_bw, so_mau')
          .eq('thang_nam', prevMonth)
          .range(from, to)
      ),
    ])

    // Lọc agent & printer thuộc phạm vi KTV (trước khi enrich để tránh query dư & tuyệt đối không lộ dữ liệu ngoài phạm vi)
    const cutoff24hMs = nowMs - 24 * 60 * 60 * 1000
    const scopedAgents = isKtv
      ? agents.filter((a) => {
          const aid = String(a.id)
          const khId = a.khach_hang_id ? String(a.khach_hang_id) : ''
          if (ktvRecentOtpAgentIds.has(aid)) return true
          if (khId && ktvTodayKhIds.has(khId)) return true
          const ownedByKtv =
            (a.created_by && String(a.created_by) === auth.session.id) ||
            (a.consent_ktv && String(a.consent_ktv).trim() === auth.session.full_name.trim())
          if (!ownedByKtv) return false
          const recentMs = Math.max(
            a.created_at ? new Date(String(a.created_at)).getTime() : 0,
            a.consent_at ? new Date(String(a.consent_at)).getTime() : 0,
            a.last_sync_at ? new Date(String(a.last_sync_at)).getTime() : 0
          )
          return recentMs >= cutoff24hMs
        })
      : agents

    const scopedAgentIds = new Set<string>(scopedAgents.map((a) => String(a.id)))
    const scopedPrinters = isKtv
      ? printers.filter((p) => {
          const aid = p.agent_id ? String(p.agent_id) : ''
          const khId = p.khach_hang_id ? String(p.khach_hang_id) : ''
          return (aid && scopedAgentIds.has(aid)) || (khId && ktvTodayKhIds.has(khId))
        })
      : printers

    const agentMap = new Map<string, Record<string, unknown>>()
    const agentKhSet = new Set<string>()
    for (const a of scopedAgents) {
      agentMap.set(String(a.id), a)
      if (a.khach_hang_id && a.status === 'active') agentKhSet.add(String(a.khach_hang_id))
    }

    const sctMachineMap = new Map<string, Record<string, unknown>>()
    for (const m of sctMachines) sctMachineMap.set(String(m.id), m)

    // Bổ sung thông tin Điểm máy cho các máy in đã ghép nhưng nằm ngoài nhóm Máy thuê/CPC (VD: điểm test)
    const missingKhIds = Array.from(
      new Set(
        [
          ...scopedPrinters.map((p) => (p.khach_hang_id ? String(p.khach_hang_id) : '')),
          ...scopedAgents.map((a) => (a.khach_hang_id ? String(a.khach_hang_id) : '')),
        ].filter((id) => id && !sctMachineMap.has(id))
      )
    )
    if (missingKhIds.length > 0) {
      const { data: extraKh } = await supabaseAdmin
        .from('soct_khach_hang')
        .select(KH_SELECT)
        .in('id', missingKhIds)
      for (const m of extraKh || []) sctMachineMap.set(String(m.id), m as Record<string, unknown>)
    }

    const sctCounterSet = new Set<string>()
    for (const c of sctCounters) sctCounterSet.add(String(c.id_khach_hang))

    const prevSctCounterMap = new Map<string, { so_bw: number; so_mau: number }>()
    for (const c of prevSctCounters) {
      if (!c.id_khach_hang) continue
      prevSctCounterMap.set(String(c.id_khach_hang), {
        so_bw: Number(c.so_bw) || 0,
        so_mau: Number(c.so_mau) || 0,
      })
    }

    const readingsByPrinter = new Map<string, ReadingLite[]>()
    for (const r of readings) {
      const pid = String(r.printer_id)
      if (!readingsByPrinter.has(pid)) readingsByPrinter.set(pid, [])
      readingsByPrinter.get(pid)!.push({
        reading_date: String(r.reading_date),
        total: Number(r.total) || 0,
        bw: Number(r.bw) || 0,
        color: Number(r.color) || 0,
        synced_sct_month: r.synced_sct_month ? String(r.synced_sct_month) : null,
      })
    }

    const agentStatusMap = new Map<string, 'online' | 'offline' | 'not_installed'>()
    for (const a of scopedAgents) {
      const id = String(a.id)
      const lastBeatMs = Math.max(
        a.last_heartbeat_at ? new Date(String(a.last_heartbeat_at)).getTime() : 0,
        a.last_sync_at ? new Date(String(a.last_sync_at)).getTime() : 0
      )
      agentStatusMap.set(
        id,
        lastBeatMs === 0 ? 'not_installed' : nowMs - lastBeatMs <= CR_AGENT_ONLINE_MS ? 'online' : 'offline'
      )
    }

    const printerKhSet = new Set<string>()
    const enrichedPrinters = scopedPrinters.map((p) => {
      const pid = String(p.id)
      const agent = p.agent_id ? agentMap.get(String(p.agent_id)) : undefined
      const kh = p.khach_hang_id ? sctMachineMap.get(String(p.khach_hang_id)) : undefined
      const cumRaw = kh?.soct_khach_cum as
        | { ma_khach_hang?: string | null; ten_khach_hang?: string | null }
        | Array<{ ma_khach_hang?: string | null; ten_khach_hang?: string | null }>
        | null
        | undefined
      const cum = Array.isArray(cumRaw) ? cumRaw[0] : cumRaw
      if (p.khach_hang_id) printerKhSet.add(String(p.khach_hang_id))
      const lastMs = p.last_seen_at ? new Date(String(p.last_seen_at)).getTime() : 0
      const agentSt = agent ? agentStatusMap.get(String(agent.id)) || 'offline' : 'offline'
      const agentSyncMs = agent?.last_sync_at ? new Date(String(agent.last_sync_at)).getTime() : 0

      // Trạng thái kết nối 3 tầng:
      // 1. Agent tắt/mất mạng (>40p) -> agent_offline
      // 2. Agent online nhưng lần quét gần nhất không còn thấy máy này trong LAN -> missing_in_lan
      // 3. Agent online + lần quét gần nhất có thấy máy -> online
      let connectionState: 'online' | 'agent_offline' | 'missing_in_lan' | 'offline' = 'offline'
      if (!agent) {
        connectionState = 'offline'
      } else if (agentSt !== 'online') {
        connectionState = 'agent_offline'
      } else if (agentSyncMs > 0 && lastMs > 0 && agentSyncMs - lastMs > CR_PRINTER_SCAN_MISS_GRACE_MS) {
        connectionState = 'missing_in_lan'
      } else if (lastMs > 0) {
        connectionState = 'online'
      }
      const online = connectionState === 'online'
      const rawUsage = computeMonthUsage(readingsByPrinter.get(pid) || [], month)
      const pushedInSct = Boolean(
        rawUsage.syncedToSct || (p.khach_hang_id && sctCounterSet.has(String(p.khach_hang_id)))
      )

      // Sản lượng kỳ CHUẨN HÓA ĐƠN: chỉ tính khi máy đã ghép Sổ công tác VÀ có số counter đã chốt kỳ liền trước
      // (soct_thue_cpc_counter tháng M-1). Nếu chưa có mốc kỳ trước -> hasBaseline=false (hiển thị "—", tránh nhầm chênh lệch ngày).
      const prevSct = p.khach_hang_id ? prevSctCounterMap.get(String(p.khach_hang_id)) : undefined
      const curTotal = Number(p.total) || 0
      const curBw = Number(p.bw) || 0
      const curColor = Number(p.color) || 0
      const usage = prevSct
        ? (() => {
            const usedBw = Math.max(0, curBw - prevSct.so_bw)
            const usedColor = Math.max(0, curColor - prevSct.so_mau)
            return {
              monthKey: month,
              hasData: true,
              hasBaseline: true,
              usedBw,
              usedColor,
              usedTotal: usedBw + usedColor,
              syncedToSct: pushedInSct,
            }
          })()
        : {
            monthKey: month,
            hasData: rawUsage.hasData,
            hasBaseline: false,
            usedBw: 0,
            usedColor: 0,
            usedTotal: 0,
            syncedToSct: pushedInSct,
          }

      // Mã máy theo đúng cột ma_may của Điểm máy trong Sổ công tác (trống -> "—" nếu chưa ghép)
      const sctMaMay = kh?.ma_may ? String(kh.ma_may) : p.ma_may_override ? String(p.ma_may_override) : '—'
      const customerName = String(kh?.ten_khach_hang || agent?.ten_diem || 'Chưa gán điểm máy')
      const customerGroupName = String(cum?.ten_khach_hang || kh?.ten_khach_hang || agent?.ten_diem || 'Chưa gán khách hàng')

      return {
        id: pid,
        serial: String(p.serial),
        agentId: p.agent_id ? String(p.agent_id) : null,
        khachHangId: p.khach_hang_id ? String(p.khach_hang_id) : null,
        customerCode: sctMaMay,
        customerName,
        customerGroupName,
        machineCode: sctMaMay,
        brand: String(p.brand || 'Other'),
        model: String(p.model || 'Unknown'),
        fullModel: String(p.full_model || p.model || ''),
        ip: String(p.ip || ''),
        location: String(p.location || kh?.vi_tri_dat_may || ''),
        chotSoNgay: kh?.chot_so_ngay != null ? Number(kh.chot_so_ngay) : null,
        chotSoCuoiThang: Boolean(kh?.chot_so_cuoi_thang),
        isColor: Boolean(p.is_color),
        online,
        connectionState,
        lastSeenAt: String(p.last_seen_at || ''),
        total: curTotal,
        bw: curBw,
        color: curColor,
        details: (p.details_json || {}) as Record<string, unknown>,
        anomalyNote: p.anomaly_note ? String(p.anomaly_note) : null,
        monthUsage: usage,
        closingStatus: pushedInSct ? 'synced_sct' : 'pending',
      }
    })

    const printerCountByAgent = new Map<string, number>()
    for (const p of enrichedPrinters) {
      if (p.agentId) printerCountByAgent.set(p.agentId, (printerCountByAgent.get(p.agentId) || 0) + 1)
    }

    const enrichedAgents = scopedAgents.map((a) => {
      const id = String(a.id)
      const khId = a.khach_hang_id ? String(a.khach_hang_id) : null
      const linkedKh = khId ? sctMachineMap.get(khId) : undefined
      const schedule = parseCrSchedule(a.schedule_json)
      const agentStatus = agentStatusMap.get(id) || 'not_installed'

      return {
        id,
        khachHangId: khId,
        customerCode: String(linkedKh?.ma_may || a.ma_khach_hang),
        machineCode: String(linkedKh?.ma_may || a.ma_khach_hang),
        name: String(a.ten_diem || linkedKh?.ten_khach_hang || ''),
        model: String(linkedKh?.model || ''),
        viTriDatMay: String(linkedKh?.vi_tri_dat_may || ''),
        address: String(linkedKh?.dia_chi || a.dia_chi || ''),
        notes: String(a.ghi_chu || ''),
        schedule,
        scheduleLabel: formatScheduleSummary(schedule),
        status: String(a.status),
        agentStatus,
        agentKeyPrefix: String(a.agent_key_prefix || ''),
        onDemandRequestedAt: a.on_demand_requested_at ? String(a.on_demand_requested_at) : null,
        lastHeartbeatAt: a.last_heartbeat_at ? String(a.last_heartbeat_at) : null,
        lastSyncAt: a.last_sync_at ? String(a.last_sync_at) : null,
        lastHost: a.last_host ? String(a.last_host) : null,
        agentVersion: a.agent_version ? String(a.agent_version) : null,
        consentSigned: Boolean(a.consent_signed),
        consentDepartment: a.consent_department ? String(a.consent_department) : null,
        consentAt: a.consent_at ? String(a.consent_at) : null,
        consentKtv: a.consent_ktv ? String(a.consent_ktv) : null,
        portalEnabled: isKtv ? false : Boolean(a.portal_enabled),
        portalToken: isKtv ? null : a.portal_token ? String(a.portal_token) : null,
        portalShowToner: isKtv ? true : a.portal_show_toner !== false,
        portalShowLogs: isKtv ? true : a.portal_show_logs !== false,
        printerCount: printerCountByAgent.get(id) || 0,
        createdAt: String(a.created_at),
      }
    })

    const printerById = new Map(enrichedPrinters.map((p) => [p.id, p]))
    const enrichedAlerts = alerts.map((al) => {
      const p = al.printer_id ? printerById.get(String(al.printer_id)) : undefined
      const ag = al.agent_id ? agentMap.get(String(al.agent_id)) : undefined
      return {
        id: String(al.id),
        type: String(al.type),
        severity: String(al.severity) as 'amber' | 'rose',
        printerSerial: p?.serial || '',
        machineCode: p?.machineCode || '—',
        model: p?.model || '—',
        customerCode: p?.customerCode || String(ag?.ma_khach_hang || '—'),
        customerName: p?.customerName || String(ag?.ten_diem || '—'),
        message: String(al.message),
        detectedAt: String(al.created_at),
        resolved: Boolean(al.resolved),
      }
    })

    const summary = {
      month,
      allMachines,
      totalPrinters: enrichedPrinters.length,
      onlinePrinters: enrichedPrinters.filter((p) => p.online).length,
      issuePrinters: enrichedPrinters.filter((p) => !p.online || Boolean(p.anomalyNote)).length,
      monthUsedBw: enrichedPrinters.reduce((s, p) => s + (p.monthUsage.hasBaseline ? p.monthUsage.usedBw : 0), 0),
      monthUsedColor: enrichedPrinters.reduce((s, p) => s + (p.monthUsage.hasBaseline ? p.monthUsage.usedColor : 0), 0),
      monthUsedTotal: enrichedPrinters.reduce((s, p) => s + (p.monthUsage.hasBaseline ? p.monthUsage.usedTotal : 0), 0),
      unresolvedAlerts: enrichedAlerts.filter((a) => !a.resolved).length,
      tonerAlertThreshold: teleCfg.tonerAlertThreshold,
    }

    return NextResponse.json({
      data: {
        summary,
        printers: enrichedPrinters,
        agents: enrichedAgents,
        alerts: enrichedAlerts,
        sctMachines: canSeeMachines
          ? sctMachines.map((m) => {
              const id = String(m.id)
              return {
                id,
                customerCode: String(m.ma_khach_cum || ''),
                customerName: String(m.ten_khach_hang || ''),
                diaChi: String(m.dia_chi || ''),
                viTriDatMay: String(m.vi_tri_dat_may || ''),
                machineCode: String(m.ma_may || ''),
                serial: String(m.serial || ''),
                model: String(m.model || ''),
                loaiHd: String(m.loai_hd || ''),
                chotSoNgay: m.chot_so_ngay != null ? Number(m.chot_so_ngay) : null,
                chotSoCuoiThang: Boolean(m.chot_so_cuoi_thang),
                counterOnline: Boolean(m.counter_online),
                hasAgent: agentKhSet.has(id),
                hasPrinter: printerKhSet.has(id),
                excluded: Boolean(excludedMap[id]),
                excludeReason: excludedMap[id]?.reason || '',
                excludedAt: excludedMap[id]?.at || '',
                excludedBy: excludedMap[id]?.by || '',
              }
            })
          : [],
      },
    })
  } catch (err: unknown) {
    console.error('Counter dashboard error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi tải dữ liệu Counter Reader' },
      { status: 500 }
    )
  }
}
