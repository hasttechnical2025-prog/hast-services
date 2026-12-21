import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { logAudit } from '@/lib/audit'
import { chotSoDate } from '@/lib/thue-cpc'
import { broadcastThueCpcChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Cảnh báo máy thuê SẮP HẾT vật tư (ước lượng chủ động). còn lại = định lượng − (counter MOD định lượng).
// Candidate khi còn ≤ max(ngưỡng cố định, mức in ~1 tháng gần nhất) [ngưỡng động chống gọi muộn].
// Tắt khi: (1) office bấm "Đã gửi" (ack theo chu kỳ hộp); (2) CÂN ĐỐI TỒN HỘP còn dự phòng:
// (1 hộp theo máy lúc lắp) + tổng hộp đã giao/thay (phiếu Hoàn thành, chưa trả) > số hộp đã mở (soHop+1).

const LOAI_HD_BILLING = ['Máy thuê', 'Máy CPC']
const normModel = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

type MayItem = {
  id: string
  ten_khach_hang: string | null
  ma_may: string | null
  model: string | null
  may_mau: boolean | null
  chot_so_ngay: number | null
  chot_so_cuoi_thang: boolean | null
}

type MapMucItem = {
  model_may: string | null
  ma_hang: string
  dinh_luong: number | null
  dinh_luong_dau: number | null
  loai: string
  nhom: string | null
}

type CounterItem = {
  id_khach_hang: string
  thang_nam: string
  so_bw: number | null
  so_mau: number | null
}

type AckItem = {
  ma_may: string
  ma_muc: string
  so_hop: number
}

type GiaoMucRow = {
  ma_may: string | null
  ngay: string | null
  report: string | null
  loai_cong_viec: string | null
  soct_chi_tiet_vat_tu?: { ma_hang: string | null; so_luong: number | null; da_tra?: boolean | null }[] | null
}

type GiaoEntry = {
  ma_hang: string
  ngay: string
  loai_cv: string
  so_luong: number
  so_phieu: string
}

type MucAlertOut = {
  ma_may: string
  ten_khach_hang: string
  model: string
  ma_muc: string
  ma_muc_list: string[]
  loai: string
  nhom: string
  dinh_luong: number
  dinh_luong_hop: number
  dinh_luong_dau: number | null
  yrep: number | null
  dl_hoc: boolean
  counter: number
  counter_chot: number
  muc_in_ngay: number
  days_since: number
  da_in: number
  con_lai: number
  so_hop: number
  thang_nam: string
  du_phong: number
  trang_thai: 'da_gui' | 'du_phong' | 'canh_bao' | 'on'
  giao_gan_nhat: { so_phieu: string; ngay: string; so_luong: number } | null
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export async function GET(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.may_thue')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    const showAll = new URL(request.url).searchParams.get('all') === '1'
    const cfg = await getCauHinh()
    const nguong = parseInt(cfg.muc_canh_bao_con_trang || '2000', 10) || 2000
    const chuyenKyNgay = Math.max(1, Math.min(28, parseInt(cfg.counter_chuyen_ky_ngay || '20', 10) || 20))

    const cutoff = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)

    const [mays, maps, counters, acks, giaoMuc] = await Promise.all([
      selectAll<MayItem>((from, to) =>
        supabaseAdmin
          .from('soct_khach_hang')
          .select('id, ten_khach_hang, ma_may, model, may_mau, chot_so_ngay, chot_so_cuoi_thang')
          .in('loai_hd', LOAI_HD_BILLING)
          .range(from, to)
      ),
      selectAll<MapMucItem>((from, to) =>
        supabaseAdmin
          .from('soct_muc_may_thue')
          .select('model_may, ma_hang, dinh_luong, dinh_luong_dau, loai, nhom')
          .range(from, to)
      ),
      selectAll<CounterItem>((from, to) =>
        supabaseAdmin
          .from('soct_thue_cpc_counter')
          .select('id_khach_hang, thang_nam, so_bw, so_mau')
          .range(from, to)
      ),
      selectAll<AckItem>((from, to) =>
        supabaseAdmin
          .from('soct_muc_canh_bao_ack')
          .select('ma_may, ma_muc, so_hop')
          .range(from, to)
      ),
      // Chỉ tính phiếu ĐÃ HOÀN THÀNH và vật tư CHƯA TRẢ để không tắt nhầm cảnh báo từ phiếu hủy/dở dang
      selectAll<GiaoMucRow>((from, to) =>
        supabaseAdmin
          .from('soct_cong_viec')
          .select('ma_may, ngay, report, loai_cong_viec, soct_chi_tiet_vat_tu(ma_hang, so_luong, da_tra)')
          .in('loai_cong_viec', ['Giao mực', 'Thay vật tư'])
          .eq('ket_qua', 'Hoàn thành')
          .gte('ngay', cutoff)
          .range(from, to)
      ),
    ])

    const mapByModel = new Map<string, MapMucItem[]>()
    for (const m of maps) {
      if (!m.dinh_luong || m.dinh_luong <= 0) continue
      const k = normModel(m.model_may)
      if (!mapByModel.has(k)) mapByModel.set(k, [])
      mapByModel.get(k)!.push(m)
    }

    const histByMay = new Map<string, CounterItem[]>()
    for (const c of counters) {
      if (!histByMay.has(c.id_khach_hang)) histByMay.set(c.id_khach_hang, [])
      histByMay.get(c.id_khach_hang)!.push(c)
    }
    for (const arr of histByMay.values()) {
      arr.sort((a, b) => String(a.thang_nam).localeCompare(String(b.thang_nam)))
    }

    const ackSet = new Set(acks.map(a => `${a.ma_may}|${a.ma_muc}|${a.so_hop}`))

    const giaoByMay = new Map<string, GiaoEntry[]>()
    for (const p of giaoMuc) {
      const mm = String(p.ma_may || '').trim()
      if (!mm) continue
      if (!giaoByMay.has(mm)) giaoByMay.set(mm, [])
      for (const v of p.soct_chi_tiet_vat_tu || []) {
        if (v.da_tra === true) continue
        giaoByMay.get(mm)!.push({
          ma_hang: String(v.ma_hang || '').trim(),
          ngay: String(p.ngay || ''),
          loai_cv: String(p.loai_cong_viec || ''),
          so_luong: Math.max(1, Number(v.so_luong) || 1),
          so_phieu: String(p.report || ''),
        })
      }
    }

    const counterOf = (h: CounterItem, loai: string) =>
      loai === 'mau' ? Number(h.so_mau) : loai === 'tong' ? (Number(h.so_bw) || 0) + (Number(h.so_mau) || 0) : Number(h.so_bw)

    const counterAtDate = (hist: CounterItem[], ngay: string, loai: string): number => {
      const ym = String(ngay || '').slice(0, 7)
      let best: CounterItem | null = null
      for (const h of hist) {
        if (String(h.thang_nam) <= ym) best = h
      }
      return best ? counterOf(best, loai) : NaN
    }

    const median = (a: number[]): number | null => {
      if (!a.length) return null
      const s = [...a].sort((x, y) => x - y)
      const n = s.length
      return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2)
    }

    const nowVN = Date.now() + 7 * 3600 * 1000
    const alerts: MucAlertOut[] = []

    for (const may of mays) {
      const mapped = mapByModel.get(normModel(may.model)) || []
      if (!mapped.length) continue
      const hist = histByMay.get(may.id) || []
      if (!hist.length) continue
      const latest = hist[hist.length - 1]
      const prev = hist.length >= 2 ? hist[hist.length - 2] : null

      // Ngày đọc counter thực tế theo quy tắc chuyenKyNgay (chot_so_ngay <= chuyenKyNgay -> đọc ở tháng M+1)
      const chotDt = chotSoDate(latest.thang_nam, may.chot_so_ngay, !!may.chot_so_cuoi_thang, chuyenKyNgay)
      let readMs: number
      if (chotDt) {
        readMs = chotDt.getTime()
      } else {
        const [yy, mm] = String(latest.thang_nam).split('-').map(Number)
        const lastDay = new Date(Date.UTC(yy, mm, 0)).getUTCDate()
        readMs = Date.UTC(yy, mm - 1, lastDay)
      }
      const daysSince = Math.max(0, Math.min(45, Math.floor((nowVN - readMs) / 86400000)))

      for (const mc of mapped) {
        const Y = Number(mc.dinh_luong) || 0
        if (Y <= 0) continue
        const Cchot = counterOf(latest, mc.loai)
        if (!Number.isFinite(Cchot) || Cchot <= 0) continue

        const mucInThang = prev ? Math.max(0, Cchot - counterOf(prev, mc.loai)) : 0
        const mucInNgay = mucInThang / 26
        const C = Math.round(Cchot + mucInNgay * daysSince)

        const giaoList = giaoByMay.get(String(may.ma_may || '').trim()) || []
        const need = mc.nhom === 'trong' ? 'Thay vật tư' : 'Giao mực'
        const matched = giaoList.filter(g => g.ma_hang === mc.ma_hang && g.loai_cv === need)
        const tongGiao = matched.reduce((s, g) => s + g.so_luong, 0)
        const evSorted = matched.slice().sort((a, b) => String(a.ngay).localeCompare(String(b.ngay)))
        const countersAtThay = evSorted
          .map(g => counterAtDate(hist, g.ngay, mc.loai))
          .filter(c => Number.isFinite(c) && c > 0)

        const D0admin = Number(mc.dinh_luong_dau) > 0 ? Number(mc.dinh_luong_dau) : 0
        const D0 = D0admin > 0 ? D0admin : countersAtThay.length >= 1 ? countersAtThay[0] : Y
        const deltas: number[] = []
        for (let i = 1; i < countersAtThay.length; i++) {
          const d = countersAtThay[i] - countersAtThay[i - 1]
          if (d > 0) deltas.push(d)
        }
        const Ylearn = deltas.length >= 2 ? median(deltas) : null
        const Yrep = Ylearn != null && Ylearn > 0 ? Math.min(Ylearn, Y) : Y

        let soHop: number
        let daIn: number
        let conLai: number
        let dinhLuongHop: number
        if (C <= D0) {
          soHop = 0
          daIn = C
          conLai = D0 - C
          dinhLuongHop = D0
        } else {
          const rem = C - D0
          const k = Math.floor(rem / Yrep)
          soHop = 1 + k
          daIn = rem % Yrep
          conLai = Yrep - daIn
          dinhLuongHop = Yrep
        }

        const nguongHieuLuc = Math.max(nguong, mucInThang)
        const duPhong = 1 + tongGiao - (soHop + 1)
        const maMayStr = String(may.ma_may || '')
        const isAck = ackSet.has(`${maMayStr}|${mc.ma_hang}|${soHop}`)
        const trang_thai: MucAlertOut['trang_thai'] = isAck
          ? 'da_gui'
          : duPhong >= 1
            ? 'du_phong'
            : conLai <= nguongHieuLuc
              ? 'canh_bao'
              : 'on'

        if (!showAll && trang_thai !== 'canh_bao') continue

        const gn = evSorted[evSorted.length - 1]
        alerts.push({
          ma_may: maMayStr,
          ten_khach_hang: String(may.ten_khach_hang || ''),
          model: String(may.model || ''),
          ma_muc: mc.ma_hang,
          ma_muc_list: [mc.ma_hang],
          loai: mc.loai,
          nhom: mc.nhom || 'muc',
          dinh_luong: Y,
          dinh_luong_hop: dinhLuongHop,
          dinh_luong_dau: D0 < Y ? D0 : null,
          yrep: Yrep < Y ? Yrep : null,
          dl_hoc: soHop === 0 ? D0admin <= 0 && countersAtThay.length >= 1 : Ylearn != null,
          counter: C,
          counter_chot: Cchot,
          muc_in_ngay: Math.round(mucInNgay),
          days_since: daysSince,
          da_in: daIn,
          con_lai: conLai,
          so_hop: soHop,
          thang_nam: latest.thang_nam,
          du_phong: duPhong,
          trang_thai,
          giao_gan_nhat: gn ? { so_phieu: gn.so_phieu, ngay: gn.ngay, so_luong: gn.so_luong } : null,
        })
      }
    }

    alerts.sort((a, b) => a.con_lai - b.con_lai)
    const count = alerts.filter(x => x.trang_thai === 'canh_bao').length
    return NextResponse.json({ data: alerts, count, nguong })
  } catch (error) {
    console.error('Error GET muc-sap-het:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST { ma_may, ma_muc | ma_mucs, so_hop } -> đánh dấu "đã gửi mực" cho chu kỳ hộp này
export async function POST(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.may_thue')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const b = (await request.json()) as Record<string, unknown>
    const ma_may = String(b.ma_may || '').trim()
    const rawList = Array.isArray(b.ma_mucs) ? b.ma_mucs : b.ma_muc ? [b.ma_muc] : []
    const ma_mucs = rawList.map(s => String(s || '').trim()).filter(Boolean)
    const so_hop = parseInt(String(b.so_hop), 10)
    if (!ma_may || ma_mucs.length === 0 || !Number.isFinite(so_hop)) {
      return NextResponse.json({ error: 'Thiếu tham số' }, { status: 400 })
    }
    const now = new Date().toISOString()
    const rows = ma_mucs.map(mc => ({ ma_may, ma_muc: mc, so_hop, nguoi_ack: session.id, acked_at: now }))
    const { error } = await supabaseAdmin
      .from('soct_muc_canh_bao_ack')
      .upsert(rows, { onConflict: 'ma_may,ma_muc,so_hop' })
    if (error) throw error
    await logAudit(session, 'Đã gửi mực máy thuê', `${ma_may} · ${ma_mucs.join(', ')} (hộp #${so_hop + 1})`)
    await broadcastThueCpcChanged()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error POST muc-sap-het:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE { ma_may, ma_muc, so_hop } (hoặc query ?ma_may=&ma_muc=&so_hop=) -> hoàn tác đánh dấu "đã gửi mực"
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.may_thue')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const { searchParams } = new URL(request.url)
    let ma_may = String(searchParams.get('ma_may') || '').trim()
    let ma_muc = String(searchParams.get('ma_muc') || '').trim()
    let so_hop = parseInt(String(searchParams.get('so_hop') ?? ''), 10)
    if (!ma_may || !ma_muc || !Number.isFinite(so_hop)) {
      const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
      if (!ma_may) ma_may = String(b.ma_may || '').trim()
      if (!ma_muc) ma_muc = String(b.ma_muc || '').trim()
      if (!Number.isFinite(so_hop)) so_hop = parseInt(String(b.so_hop ?? ''), 10)
    }
    if (!ma_may || !ma_muc || !Number.isFinite(so_hop)) {
      return NextResponse.json({ error: 'Thiếu tham số (ma_may, ma_muc, so_hop)' }, { status: 400 })
    }
    const { error } = await supabaseAdmin
      .from('soct_muc_canh_bao_ack')
      .delete()
      .eq('ma_may', ma_may)
      .eq('ma_muc', ma_muc)
      .eq('so_hop', so_hop)
    if (error) throw error
    await logAudit(session, 'Hoàn tác đã gửi mực máy thuê', `${ma_may} · ${ma_muc} (hộp #${so_hop + 1})`)
    await broadcastThueCpcChanged()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error DELETE muc-sap-het:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
