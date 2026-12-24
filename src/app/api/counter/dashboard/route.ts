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
  getVietnamMonthKey,
  parseCrExcludedMachines,
  parseCrSchedule,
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
    const allMachines = searchParams.get('allMachines') === '1'
    const appCfg = await getCauHinh()
    const excludedMap = parseCrExcludedMachines(appCfg.cr_excluded_machines)
    const nowMs = Date.now()

    // Cửa sổ đọc readings tối ưu: từ 180 ngày trước đầu kỳ tới hết kỳ `month` (đủ tính baseline đầu kỳ, không kéo lịch sử nhiều năm)
    const [mY, mM] = month.split('-').map(Number)
    const readingsStartIso = new Date(Date.UTC(mY, mM - 7, 1)).toISOString().slice(0, 10)
    const nextMonthStartIso = getNextMonthFirstDate(month)

    const canSeeMachines =
      auth.permissions.manageCustomers ||
      auth.permissions.editMachineMeta ||
      auth.permissions.downloadAgentConfig

    const [agents, printers, readings, alerts, sctMachines, sctCounters] = await Promise.all([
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
      selectAll<Record<string, unknown>>((from, to) =>
        supabaseAdmin
          .from('soct_cr_alerts')
          .select('*')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      selectAll<Record<string, unknown>>((from, to) => {
        let q = supabaseAdmin
          .from('soct_khach_hang')
          .select(
            'id, ma_khach_cum, ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, hang, loai_hd, may_mau, chot_so_ngay, chot_so_cuoi_thang, counter_online'
          )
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
    ])

    const agentMap = new Map<string, Record<string, unknown>>()
    const agentKhSet = new Set<string>()
    for (const a of agents) {
      agentMap.set(String(a.id), a)
      if (a.khach_hang_id && a.status === 'active') agentKhSet.add(String(a.khach_hang_id))
    }

    const sctMachineMap = new Map<string, Record<string, unknown>>()
    for (const m of sctMachines) sctMachineMap.set(String(m.id), m)

    // Bổ sung thông tin Điểm máy cho các máy in đã ghép nhưng nằm ngoài nhóm Máy thuê/CPC (VD: điểm test)
    const missingKhIds = Array.from(
      new Set(
        [
          ...printers.map((p) => (p.khach_hang_id ? String(p.khach_hang_id) : '')),
          ...agents.map((a) => (a.khach_hang_id ? String(a.khach_hang_id) : '')),
        ].filter((id) => id && !sctMachineMap.has(id))
      )
    )
    if (missingKhIds.length > 0) {
      const { data: extraKh } = await supabaseAdmin
        .from('soct_khach_hang')
        .select(
          'id, ma_khach_cum, ten_khach_hang, dia_chi, vi_tri_dat_may, ma_may, serial, model, hang, loai_hd, may_mau, chot_so_ngay, chot_so_cuoi_thang, counter_online'
        )
        .in('id', missingKhIds)
      for (const m of extraKh || []) sctMachineMap.set(String(m.id), m as Record<string, unknown>)
    }

    const sctCounterSet = new Set<string>()
    for (const c of sctCounters) sctCounterSet.add(String(c.id_khach_hang))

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
    for (const a of agents) {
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
    const enrichedPrinters = printers.map((p) => {
      const pid = String(p.id)
      const agent = p.agent_id ? agentMap.get(String(p.agent_id)) : undefined
      const kh = p.khach_hang_id ? sctMachineMap.get(String(p.khach_hang_id)) : undefined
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
      const usage = computeMonthUsage(readingsByPrinter.get(pid) || [], month)
      const pushedInSct = Boolean(
        usage.syncedToSct || (p.khach_hang_id && sctCounterSet.has(String(p.khach_hang_id)))
      )

      return {
        id: pid,
        serial: String(p.serial),
        agentId: p.agent_id ? String(p.agent_id) : null,
        khachHangId: p.khach_hang_id ? String(p.khach_hang_id) : null,
        customerCode: String(kh?.ma_may || kh?.ma_khach_cum || agent?.ma_khach_hang || 'CHUA-GAN'),
        customerName: String(kh?.ten_khach_hang || agent?.ten_diem || 'Chưa gán điểm máy'),
        machineCode: String(p.ma_may_override || kh?.ma_may || '—'),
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
        total: Number(p.total) || 0,
        bw: Number(p.bw) || 0,
        color: Number(p.color) || 0,
        details: (p.details_json || {}) as Record<string, number | undefined>,
        anomalyNote: p.anomaly_note ? String(p.anomaly_note) : null,
        monthUsage: usage,
        closingStatus: pushedInSct ? 'synced_sct' : 'pending',
      }
    })

    const printerCountByAgent = new Map<string, number>()
    for (const p of enrichedPrinters) {
      if (p.agentId) printerCountByAgent.set(p.agentId, (printerCountByAgent.get(p.agentId) || 0) + 1)
    }

    const enrichedAgents = agents.map((a) => {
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
      monthUsedBw: enrichedPrinters.reduce((s, p) => s + p.monthUsage.usedBw, 0),
      monthUsedColor: enrichedPrinters.reduce((s, p) => s + p.monthUsage.usedColor, 0),
      monthUsedTotal: enrichedPrinters.reduce((s, p) => s + p.monthUsage.usedTotal, 0),
      unresolvedAlerts: enrichedAlerts.filter((a) => !a.resolved).length,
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
