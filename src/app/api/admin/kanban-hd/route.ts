import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import {
  broadcastJobsChanged,
  broadcastCongNoChanged,
  broadcastBaoTriChanged,
  broadcastThueCpcChanged,
} from '@/lib/realtime'
import { sendPushToKthc } from '@/lib/push'
import { logAudit } from '@/lib/audit'
import { restoreVatTuSnapshot } from '@/lib/vat-tu-snapshot'

export const dynamic = 'force-dynamic'
export const revalidate = 0

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

interface CountRow {
  id: string
  trang_thai_hd: string
  nguon?: string | null
  id_khach_hang?: string | null
  minvoice_luc?: string | null
  hd_lo?: string | null
  tach_rieng?: boolean | null
  soct_khach_hang?: { ma_khach_cum?: string | null } | null
}

interface KanbanVatTuRow {
  ten_hang_hd?: string | null
  ten_hd?: string | null
  ma_hang: string
  soct_kho_hang?: { ten_hang?: string | null } | null
  [key: string]: unknown
}

interface KanbanRow {
  id: string
  id_khach_hang?: string | null
  trang_thai_hd: string
  ngay_xuat_hd?: string | null
  thanh_toan_luc?: string | null
  so_hoa_don?: string | null
  created_by?: string | null
  khoa_boi?: string | null
  vat_tu_goc?: unknown
  _co_mau?: boolean
  _co_gia_goc?: boolean
  so_tien_da_thu?: number
  nguoi_tao?: { full_name: string } | null
  nguoi_khoa?: { full_name: string } | null
  soct_khach_hang?: { ma_khach_cum?: string | null } | null
  soct_chi_tiet_vat_tu?: KanbanVatTuRow[] | null
  [key: string]: unknown
}

interface LockRow {
  id: string
  khoa_boi?: string | null
}

interface SrcRow {
  id: string
  nguon?: string | null
  so_hoa_don?: string | null
  report?: string | null
  trang_thai_hd?: string | null
}

interface ResetRow {
  so_hoa_don?: string | null
  report?: string | null
  trang_thai_hd?: string | null
}

interface KhNameRow {
  ten_khach_hd?: string | null
  soct_khach_hang?: { ten_khach_hang?: string | null } | null
}

// GET: Lấy danh sách phiếu phục vụ Kanban Hóa đơn
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)

    // ?count=1 -> đếm cho chuông. Trả SỐ THẺ (col1/col2, gom đúng quy tắc Kanban: Thuê/CPC & Phí BT
    // mỗi phiếu 1 thẻ, có hd_lo gom theo lô, Cột 1 chưa có lô là thẻ lẻ, Cột 2 fallback cụm/tach_rieng)
    // + SỐ PHIẾU thô (col1_phieu/col2_phieu) để hiển thị "N thẻ · M phiếu".
    if (searchParams.get('count') === '1') {
      const rows = (await selectAll<unknown>((from, to) => supabaseAdmin
        .from('soct_cong_viec')
        .select('id, trang_thai_hd, nguon, id_khach_hang, minvoice_luc, hd_lo, tach_rieng, soct_khach_hang(ma_khach_cum)')
        .in('trang_thai_hd', ['Chờ xuất HĐ', 'Đang xử lý HĐ'])
        .range(from, to))) as unknown as CountRow[]
      const s1 = new Set<string>(), s2 = new Set<string>()
      let p1 = 0, p2 = 0, p2ChuaMinv = 0
      for (const t of (rows || [])) {
        const cumId = t.soct_khach_hang?.ma_khach_cum
        let key: string
        if (t.nguon === 'thue_cpc' || t.nguon === 'phi_bao_tri') key = `tc:${t.id}`
        else if (t.hd_lo) key = `lo:${t.hd_lo}`
        else if (t.trang_thai_hd === 'Chờ xuất HĐ') key = `solo:${t.id}`
        else if (t.tach_rieng) key = `le:${t.id}`
        else key = cumId ? `cum:${cumId}` : `may:${t.id_khach_hang}`
        if (t.trang_thai_hd === 'Chờ xuất HĐ') { s1.add(key); p1++ } else { s2.add(key); p2++; if (!t.minvoice_luc) p2ChuaMinv++ }
      }
      // col2_chua_minv: số PHIẾU ở cột 2 (Đang xử lý HĐ) CHƯA xuất M-invoice (minvoice_luc NULL)
      return NextResponse.json({ col1: s1.size, col2: s2.size, col1_phieu: p1, col2_phieu: p2, col2_chua_minv: p2ChuaMinv })
    }

    const reqThang = searchParams.get('thang_nam')

    // Kỳ đối chiếu (YYYY-MM). Cột 4 lọc theo THÁNG THU (thanh_toan_luc, giờ VN) — không phải
    // ngày xuất HĐ — để HĐ xuất cuối tháng trước, thu đầu tháng này vẫn hiện đúng kỳ thu.
    let thangStr = ''
    if (reqThang && /^\d{4}-\d{2}$/.test(reqThang)) {
      thangStr = reqThang
    } else {
      const vn = new Date(Date.now() + 7 * 3600 * 1000)
      thangStr = `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}`
    }

    // Chuỗi select dùng chung cho 2 truy vấn (cột 1-3 lũy kế + cột 4 lọc tháng).
    const kanbanSelect = `
          id, ngay, ma_may, id_khach_hang, loai_cong_viec, km, ket_qua, report, ghi_chu, mien_phi, ktv_id, ktv2_id, so_luong, created_by, da_nop_phieu, trang_thai_hd, so_hoa_don, ngay_xuat_hd, thanh_toan_luc, ban_giao_kt_luc, nguoi_xuat_hd, dntt_luc, so_dntt, dntt_lan, lam_tron, ten_khach_hd, nguon, ly_do_tra, minvoice_luc, minvoice_lan, tach_rieng, hd_lo, khoa_boi, khoa_luc, vat_tu_goc,
          nguoi_xuat:soct_users!nguoi_xuat_hd ( full_name ),
          soct_khach_hang (
            id,
            ten_khach_hang,
            loai_hd,
            dia_chi,
            ma_so_thue,
            email_ke_toan,
            ma_khach_cum,
            soct_khach_cum (
              ma_khach_hang,
              ten_khach_hang,
              dia_chi,
              ma_so_thue,
              ma_qhns,
              email_ke_toan
            )
          ),
          soct_users!ktv_id (
            full_name
          ),
          soct_chi_tiet_vat_tu (
            id,
            ma_hang,
            so_luong,
            don_gia,
            vat,
            thanh_tien,
            hoa_don,
            da_tra,
            ten_hang_hd,
            thu_tu,
            don_vi_tinh,
            soct_kho_hang (
              ten_hang
            )
          )
        `

    // Mốc tháng cho CỘT 4 (giảm egress): thanh_toan_luc lưu chuỗi ISO giờ VN ('YYYY-MM-DDT…')
    // -> so sánh chuỗi với 'YYYY-MM-01' khớp đúng slice(0,7) mà client vẫn dùng.
    const [yy, mm] = thangStr.split('-').map(Number)
    const monthStart = `${thangStr}-01`
    const nextMonthStart = `${mm === 12 ? yy + 1 : yy}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}-01`

    // Mốc 7 NGÀY cho CỘT 3 "gần đây": ngay_xuat_hd (YYYY-MM-DD) >= hôm nay(VN) − 7 ngày.
    const vnTodayMs = Date.now() + 7 * 3600 * 1000
    const col3From = new Date(vnTodayMs - 7 * 86400 * 1000).toISOString().slice(0, 10)

    // ?summary=1 -> số đếm RẺ (head count, KHÔNG kéo rows) cho header khi lazy-load.
    //   col3_count = số phiếu công nợ (Đã lên hóa đơn, đã có ngày xuất) TOÀN BỘ.
    //   col4_count = số phiếu đã thu trong THÁNG đang chọn.
    if (searchParams.get('summary') === '1') {
      const c3 = await supabaseAdmin.from('soct_cong_viec')
        .select('id', { count: 'exact', head: true })
        .eq('trang_thai_hd', 'Đã lên hóa đơn').not('ngay_xuat_hd', 'is', null)
      const c4 = await supabaseAdmin.from('soct_cong_viec')
        .select('id', { count: 'exact', head: true })
        .eq('trang_thai_hd', 'Đã thanh toán')
        .gte('thanh_toan_luc', monthStart).lt('thanh_toan_luc', nextMonthStart)
      return NextResponse.json({ col3_count: c3.count || 0, col4_count: c4.count || 0 })
    }

    // SCOPE (giảm egress — lazy-load cột 3/4):
    //  - 'active' (mặc định client mới + mọi realtime refetch): cột 1 + cột 2 + CỘT 3 ≤7 ngày.
    //  - 'cot3_full': toàn bộ công nợ (Đã lên hóa đơn) — nạp khi Xem toàn bộ / Import TT / Đối chiếu NH.
    //  - 'cot4': Đã thanh toán tháng đang chọn — nạp khi mở cột 4.
    //  - KHÔNG scope (client CŨ): giữ hành vi cũ (cột 1-3 lũy kế + cột 4 tháng) để tab cũ không vỡ.
    const scope = searchParams.get('scope')
    let data: KanbanRow[]
    if (scope === 'cot3_full') {
      data = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).eq('trang_thai_hd', 'Đã lên hóa đơn').order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
    } else if (scope === 'cot4') {
      data = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).eq('trang_thai_hd', 'Đã thanh toán').gte('thanh_toan_luc', monthStart).lt('thanh_toan_luc', nextMonthStart).order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
    } else if (scope === 'active') {
      const a = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).in('trang_thai_hd', ['Chờ xuất HĐ', 'Đang xử lý HĐ']).order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
      const c3 = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).eq('trang_thai_hd', 'Đã lên hóa đơn').gte('ngay_xuat_hd', col3From).order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
      data = [...(a || []), ...(c3 || [])]
    } else {
      // Client CŨ (không gửi scope): cột 1-3 lũy kế + cột 4 tháng.
      const a = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).in('trang_thai_hd', ['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn']).order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
      const p = (await selectAll<unknown>((from, to) =>
        supabaseAdmin.from('soct_cong_viec').select(kanbanSelect).eq('trang_thai_hd', 'Đã thanh toán').gte('thanh_toan_luc', monthStart).lt('thanh_toan_luc', nextMonthStart).order('ngay', { ascending: false }).range(from, to)
      )) as unknown as KanbanRow[]
      data = [...(a || []), ...(p || [])]
    }

    // Lọc lại phía server:
    // - Cột 3 (Đã lên hóa đơn / Chờ thanh toán): Lũy kế toàn bộ, nhưng loại bỏ các phiếu
    //   cũ trong lịch sử chưa qua luồng Kanban (chưa có ngày xuất hóa đơn ngay_xuat_hd).
    // - Cột 4 (Đã thanh toán): Chỉ lấy HĐ có THÁNG THU (thanh_toan_luc) = kỳ đang chọn.
    //   thanh_toan_luc lưu giờ VN nên slice(0,7) = 'YYYY-MM' theo lịch VN. Phiếu paid mà chưa
    //   có mốc (dữ liệu bất thường) -> không hiện (đã backfill ở migration 69).
    const filtered = (data || []).filter((j) => {
      if (j.trang_thai_hd === 'Đã lên hóa đơn') {
        return j.ngay_xuat_hd !== null
      }
      if (j.trang_thai_hd === 'Đã thanh toán') {
        return !!j.thanh_toan_luc && String(j.thanh_toan_luc).slice(0, 7) === thangStr
      }
      return true
    })

    // Tên hàng hiển thị = ten_hang_hd (đã ghi vào dòng) > tên kho > mã hàng. Mẫu "riêng theo
    // khách" KHÔNG tự áp ở đây nữa — chỉ áp khi bấm nút (ghi vào dòng) để buộc rà soát.
    // _co_mau: khách (theo scope) đã lưu mẫu tên/giá -> client hiện nút "Áp mẫu khách".
    // Chỉ truy vấn theo đúng scope_key và so_hoa_don hiện có trong kết quả (cắt egress Supabase Free).
    const reqScopeKeys = [
      ...new Set(
        filtered.map((t) => {
          const kh = t.soct_khach_hang
          return kh?.ma_khach_cum ? `cum:${kh.ma_khach_cum}` : `may:${t.id_khach_hang}`
        })
      ),
    ]
    const reqSoHds = [
      ...new Set(filtered.map((t) => t.so_hoa_don).filter((x): x is string => Boolean(x))),
    ]

    const [scopeChunks, thuChunks] = await Promise.all([
      Promise.all(
        chunkArray(reqScopeKeys, 100).map((chunk) =>
          selectAll<{ scope_key: string }>((from, to) =>
            supabaseAdmin.from('soct_ten_hang_rieng').select('scope_key').in('scope_key', chunk).range(from, to)
          )
        )
      ),
      Promise.all(
        chunkArray(reqSoHds, 200).map(async (chunk) => {
          const { data: rows } = await supabaseAdmin
            .from('soct_hd_thu')
            .select('so_hoa_don, so_tien_da_thu')
            .in('so_hoa_don', chunk)
          return (rows || []) as { so_hoa_don: string; so_tien_da_thu: number }[]
        })
      ),
    ])

    const scopeSet = new Set(scopeChunks.flat().map((s) => s.scope_key))
    const thuMap = new Map<string, number>()
    for (const r of thuChunks.flat()) thuMap.set(r.so_hoa_don, Number(r.so_tien_da_thu) || 0)
    for (const t of filtered) {
      const kh = t.soct_khach_hang
      const scopeKey = kh?.ma_khach_cum ? `cum:${kh.ma_khach_cum}` : `may:${t.id_khach_hang}`
      t._co_mau = scopeSet.has(scopeKey)
      // Chỉ gửi cờ boolean _co_gia_goc (bỏ JSONB vat_tu_goc khỏi response để tiết kiệm egress).
      t._co_gia_goc = Array.isArray(t.vat_tu_goc) && t.vat_tu_goc.length > 0
      delete t.vat_tu_goc
      t.so_tien_da_thu = t.so_hoa_don ? (thuMap.get(t.so_hoa_don) || 0) : 0
      for (const v of (t.soct_chi_tiet_vat_tu || [])) {
        v.ten_hd = v.ten_hang_hd || v.soct_kho_hang?.ten_hang || v.ma_hang
      }
    }

    // Tên NGƯỜI ĐẨY (created_by) + NGƯỜI KHÓA (khoa_boi) cho Cột 1 — tra riêng để tránh
    // rối embed nhiều FK→soct_users. nguoi_tao dùng cho hộp xác nhận "phiếu của đồng nghiệp".
    const uidSet = new Set<string>()
    for (const t of filtered) { if (t.created_by) uidSet.add(t.created_by); if (t.khoa_boi) uidSet.add(t.khoa_boi) }
    if (uidSet.size) {
      const userChunks = await Promise.all(
        chunkArray([...uidSet], 200).map(async (chunk) => {
          const { data: us } = await supabaseAdmin.from('soct_users').select('id, full_name').in('id', chunk)
          return (us || []) as { id: string; full_name: string }[]
        })
      )
      const um = new Map(userChunks.flat().map((u) => [u.id, u.full_name]))
      for (const t of filtered) {
        t.nguoi_tao = t.created_by ? { full_name: um.get(t.created_by) || '' } : null
        t.nguoi_khoa = t.khoa_boi ? { full_name: um.get(t.khoa_boi) || '' } : null
      }
    }

    return NextResponse.json({ data: filtered })
  } catch (error: unknown) {
    console.error('Error fetching kanban data:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải Kanban' }, { status: 500 })
  }
}

// PUT: Cập nhật trạng thái kéo thả hoặc hoàn tất xuất hóa đơn
// Body: { id, ids?, trang_thai_hd, so_hoa_don? }
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { id, ids, trang_thai_hd, so_hoa_don, ngay_xuat_hd, ly_do_tra, tach_rieng, khoi_phuc_goc } = body

    if (!id && (!Array.isArray(ids) || ids.length === 0)) {
      return NextResponse.json({ error: 'Thiếu ID công việc' }, { status: 400 })
    }

    let targetIds = ids || [id]

    // KHÓA phiếu Cột 1: người KHÁC (không phải admin) không được kéo/bàn giao/thu hồi phiếu
    // đang bị đồng nghiệp khóa ("tôi đang làm dở, đừng động"). Chốt chặn server (bịt kẽ hở gọi API).
    if (session.role !== 'admin') {
      const { data: locks } = await supabaseAdmin.from('soct_cong_viec').select('id, khoa_boi').in('id', targetIds)
      const locked = ((locks || []) as unknown as LockRow[]).find((r) => r.khoa_boi && r.khoa_boi !== session.id)
      if (locked && locked.khoa_boi) {
        const { data: u } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', locked.khoa_boi).single()
        return NextResponse.json({ error: `Phiếu đang được ${u?.full_name || 'người khác'} khóa — không thao tác được.` }, { status: 403 })
      }
    }

    // Validate trạng thái
    const allowedStates = ['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán', 'Chưa hóa đơn']
    if (!allowedStates.includes(trang_thai_hd)) {
      return NextResponse.json({ error: 'Trạng thái không hợp lệ' }, { status: 400 })
    }

    // THU HỒI (về 'Chưa hóa đơn'):
    // 1. Chốt chặn phân quyền phía server:
    //    - kthc không được thu hồi về Công nợ.
    //    - staff / tech_admin CHỈ được thu hồi phiếu còn ở Cột 1 ('Chờ xuất HĐ').
    //    - admin được thu hồi ở mọi cột.
    // 2. Phiếu billing (nguon='thue_cpc' hoặc 'phi_bao_tri'): KHÔNG có Công nợ thật ->
    //    GỠ KHỎI KANBAN (xóa phiếu), ghi audit và broadcast về tab nguồn (Thuê/CPC · Phí bảo trì).
    let removedBillingThueCpc = false
    let removedBillingPhiBt = false
    if (trang_thai_hd === 'Chưa hóa đơn') {
      if (session.role === 'kthc') {
        return NextResponse.json({ error: 'Kế toán không có quyền thu hồi phiếu về Công nợ.' }, { status: 403 })
      }
      const { data: srcs } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id, nguon, so_hoa_don, report, trang_thai_hd')
        .in('id', targetIds)
      const typedSrcs = (srcs || []) as unknown as SrcRow[]
      if (session.role !== 'admin') {
        const nonCol1 = typedSrcs.find((s) => s.trang_thai_hd !== 'Chờ xuất HĐ')
        if (nonCol1) {
          return NextResponse.json(
            { error: 'Chỉ quản trị viên mới được thu hồi phiếu đã bàn giao kế toán / đã lên hóa đơn.' },
            { status: 403 }
          )
        }
      }
      const billing = typedSrcs.filter((s) => s.nguon === 'thue_cpc' || s.nguon === 'phi_bao_tri')
      if (billing.length > 0) {
        const rIds = billing.map((s) => s.id)
        const rHds = [...new Set(billing.map((s) => s.so_hoa_don).filter((x): x is string => Boolean(x)))]
        removedBillingThueCpc = billing.some((s) => s.nguon === 'thue_cpc')
        removedBillingPhiBt = billing.some((s) => s.nguon === 'phi_bao_tri')
        if (rHds.length) await supabaseAdmin.from('soct_hd_thu').delete().in('so_hoa_don', rHds)
        await supabaseAdmin.from('soct_chi_tiet_vat_tu').delete().in('id_cong_viec', rIds)
        await supabaseAdmin.from('soct_cong_viec').delete().in('id', rIds)

        const phieuList = billing.map((s) => s.report || s.nguon || '?').join(', ')
        const ttCu = [...new Set(billing.map((s) => s.trang_thai_hd).filter((x): x is string => Boolean(x)))].join('/')
        await logAudit(
          session,
          'Thu hồi HĐ',
          `gỡ phiếu billing ${phieuList}${ttCu ? ` — từ ${ttCu}` : ''}${rHds.length ? ` (xóa số HĐ ${rHds.join(', ')})` : ''}`
        )

        targetIds = targetIds.filter((x: string) => !rIds.includes(x))
        if (targetIds.length === 0) {
          await broadcastJobsChanged()
          if (removedBillingThueCpc) await broadcastThueCpcChanged()
          if (removedBillingPhiBt) await broadcastBaoTriChanged()
          return NextResponse.json({ success: true, count: rIds.length, removed_billing: rIds.length })
        }
      }
    }

    // Chỉ KẾ TOÁN (admin/kthc) mới được LÊN HÓA ĐƠN / XÁC NHẬN THANH TOÁN.
    // tech_admin/staff chỉ bàn giao (cột 1 -> 2) và thu hồi — chặn ở server để bịt kẽ hở
    // gọi API trực tiếp / nút modal chưa gate. (Khớp luật kéo thả phía client.)
    const isKeToan = session.role === 'admin' || session.role === 'kthc'
    if (!isKeToan && (trang_thai_hd === 'Đã lên hóa đơn' || trang_thai_hd === 'Đã thanh toán')) {
      return NextResponse.json({ error: 'Chỉ kế toán (KT-HC) mới được lên hóa đơn / xác nhận thanh toán.' }, { status: 403 })
    }

    // Nếu hoàn tất xuất hóa đơn (chuyển sang 'Đã lên hóa đơn') -> Yêu cầu bắt buộc số hóa đơn
    if (trang_thai_hd === 'Đã lên hóa đơn') {
      if (!so_hoa_don || !String(so_hoa_don).trim()) {
        return NextResponse.json({ error: 'Yêu cầu điền số hóa đơn trước khi hoàn thành.' }, { status: 400 })
      }
    }

    // Về "Chờ xuất HĐ"/"Chưa hóa đơn" = KHỞI ĐỘNG LẠI vòng hóa đơn -> reset TOÀN BỘ trạng thái:
    // số HĐ, ngày xuất, người lập, ĐNTT + XÓA bản ghi thu tiền (soct_hd_thu theo số HĐ cũ).
    // Trước đó chỉ null số HĐ/người lập -> "đã thu" cũ vẫn dính khi nhập lại đúng số HĐ.
    const isReset = trang_thai_hd === 'Chờ xuất HĐ' || trang_thai_hd === 'Chưa hóa đơn'
    let oldSoHds: string[] = []
    let resetRows: ResetRow[] = []
    if (isReset) {
      // Lấy thêm report + trạng thái cũ để GHI AUDIT "Thu hồi HĐ" (Lớp ③ — ai gỡ hóa đơn, phiếu nào, từ đâu).
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('so_hoa_don, report, trang_thai_hd').in('id', targetIds)
      resetRows = (cur || []) as unknown as ResetRow[]
      oldSoHds = [...new Set(resetRows.map((r) => r.so_hoa_don).filter((x): x is string => Boolean(x)))]
    }

    const updates: Record<string, unknown> = {
      trang_thai_hd,
      // Khóa chỉ là khái niệm ở Cột 1. Mọi lần đổi trạng thái đều GỠ khóa: rời Cột 1 (bàn giao/
      // thu hồi) hoặc quay lại Cột 1 do reset (phiếu coi như mới, chưa ai giữ).
      khoa_boi: null,
      khoa_luc: null,
    }

    // Ý định gom/tách lúc bàn giao kế toán (cột 1 -> 2): lưu để cột 2 hiển thị đúng cho MỌI người
    // (kể cả kthc), không phụ thuộc cờ hiển thị per-viewer.
    if (tach_rieng !== undefined) updates.tach_rieng = !!tach_rieng

    if (trang_thai_hd === 'Đã lên hóa đơn' || trang_thai_hd === 'Đã thanh toán') {
      if (so_hoa_don !== undefined) {
         updates.so_hoa_don = String(so_hoa_don).trim()
      }
      if (ngay_xuat_hd !== undefined) {
         updates.ngay_xuat_hd = ngay_xuat_hd || null
      } else if (trang_thai_hd === 'Đã lên hóa đơn') {
        // CHỐT ngày xuất hóa đơn = hôm nay (giờ VN) nếu client không gửi. Thiếu dòng này thì
        // ngay_xuat_hd = NULL -> GET lọc mất thẻ ở cột "Chờ thanh toán" (thẻ biến mất khỏi board).
        updates.ngay_xuat_hd = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
      }
      // Lưu người lập hóa đơn (ai bấm Hoàn tất) để hiển thị + đối chiếu.
      if (trang_thai_hd === 'Đã lên hóa đơn') updates.nguoi_xuat_hd = session.id
    } else {
      // Trả về "Đang xử lý HĐ" (kéo ngược để sửa): GIỮ số hóa đơn để re-complete khỏi gõ lại,
      // chỉ xóa ngày xuất. Về hẳn Chờ xuất/Công nợ mới xóa số HĐ + người lập.
      updates.ngay_xuat_hd = null
      if (isReset) {
        updates.so_hoa_don = null
        updates.nguoi_xuat_hd = null
        updates.dntt_luc = null   // gỡ cờ "đã xuất ĐNTT"
        updates.so_dntt = null
        updates.minvoice_luc = null   // gỡ cờ "đã xuất M-invoice" -> phiếu quay lại chờ, cần xuất lại
        updates.minvoice_lan = 0
        updates.ban_giao_kt_luc = null   // trả HẲN về cột 1 -> xóa mốc bàn giao (lần sau đóng dấu mới)
        if (trang_thai_hd === 'Chưa hóa đơn') {
          updates.hd_lo = null
          // Nếu không khôi phục gốc -> xóa snapshot cũ để giá mới trở thành mốc gốc mới cho Công nợ.
          if (!khoi_phuc_goc) updates.vat_tu_goc = null
        }
      }
    }

    // Lý do KẾ TOÁN TRẢ LẠI (Cột 2 -> Cột 1): set khi trả về "Chờ xuất HĐ" kèm lý do;
    // TỰ XÓA khi bàn giao lại (-> "Đang xử lý HĐ") vì thông tin đã được sửa.
    if (trang_thai_hd === 'Đang xử lý HĐ') {
      updates.ly_do_tra = null
    } else if (ly_do_tra !== undefined) {
      updates.ly_do_tra = String(ly_do_tra || '').trim() || null
    }

    // Đóng dấu NGÀY THU (kỳ Cột 4 dựa vào đây): vào 'Đã thanh toán' -> mốc giờ VN;
    // rời khỏi 'Đã thanh toán' (kéo ngược / reset) -> null để thu lại lần sau có mốc mới.
    updates.thanh_toan_luc = trang_thai_hd === 'Đã thanh toán'
      ? new Date(Date.now() + 7 * 3600 * 1000).toISOString()
      : null

    // Cập nhật Database
    const { error: upErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .update(updates)
      .in('id', targetIds)

    if (upErr) throw upErr

    // Mốc BÀN GIAO kế toán (vào cột 2 = 'Đang xử lý HĐ'): đóng dấu LẦN ĐẦU (chỉ set khi đang NULL
    // -> giữ nguyên khi kéo tới lui 2<->3). Reset về cột 1 đã xóa ở updates phía trên.
    if (trang_thai_hd === 'Đang xử lý HĐ') {
      await supabaseAdmin
        .from('soct_cong_viec')
        .update({ ban_giao_kt_luc: new Date(Date.now() + 7 * 3600 * 1000).toISOString() })
        .in('id', targetIds)
        .is('ban_giao_kt_luc', null)

      // Thông báo Web Push cho kthc: "Có hóa đơn cần xuất: {khách}" (office bàn giao, không tự nhắc kthc).
      if (session.role !== 'kthc') {
        const { data: khs } = await supabaseAdmin
          .from('soct_cong_viec')
          .select('ten_khach_hd, soct_khach_hang ( ten_khach_hang )')
          .in('id', targetIds)
        const names = [...new Set(((khs || []) as unknown as KhNameRow[]).map((k) => String(k.ten_khach_hd || k.soct_khach_hang?.ten_khach_hang || '').trim()).filter(Boolean))]
        const body = names.length === 0 ? `${targetIds.length} phiếu` : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1} khách khác`
        await sendPushToKthc('Có hóa đơn cần xuất', body, '/qlkt/kanban')
      }
    }

    // Nếu là hoàn tất hóa đơn, ta cũng đồng bộ tick cờ hoa_don = true cho tất cả vật tư
    // của các phiếu này (để khớp logic công nợ hiện hành của app)
    if (trang_thai_hd === 'Đã lên hóa đơn' || trang_thai_hd === 'Đã thanh toán') {
      const { error: vtErr } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .update({ hoa_don: true })
        .in('id_cong_viec', targetIds)
        .eq('da_tra', false)

      if (vtErr) console.error('Lỗi đồng bộ cờ hoa_don cho vật tư:', vtErr)
    } else {
      // Nếu kế toán kéo ngược lại (hủy hóa đơn), ta cũng gỡ cờ hoa_don = false
      const { error: vtErr } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .update({ hoa_don: false })
        .in('id_cong_viec', targetIds)

      if (vtErr) console.error('Lỗi hủy cờ hoa_don cho vật tư:', vtErr)
    }

    // Khởi động lại vòng hóa đơn -> XÓA bản ghi thu tiền theo số HĐ cũ (tránh "đã thu" cũ hiện lại
    // khi kế toán nhập lại đúng số HĐ). Cả nhóm cùng số HĐ được thu hồi nên xóa theo số HĐ là đúng.
    if (isReset && oldSoHds.length > 0) {
      const { error: thuErr } = await supabaseAdmin.from('soct_hd_thu').delete().in('so_hoa_don', oldSoHds)
      if (thuErr) console.error('Lỗi xóa thu tiền khi thu hồi:', thuErr)
    }

    // Nếu Thu hồi về Công nợ kèm cờ khoi_phuc_goc -> trả lại toàn bộ đơn giá/tên/ĐVT/thứ tự gốc trước khi đẩy Kanban.
    let restoredMsg = ''
    if (trang_thai_hd === 'Chưa hóa đơn' && khoi_phuc_goc) {
      const { restoredTickets, restoredLines } = await restoreVatTuSnapshot(targetIds, true)
      if (restoredTickets > 0) restoredMsg = ` (khôi phục giá gốc ${restoredLines} dòng)`
    }

    // Gửi realtime thông báo cho các máy khác
    await broadcastJobsChanged()
    if (trang_thai_hd === 'Chưa hóa đơn') await broadcastCongNoChanged()
    if (removedBillingThueCpc) await broadcastThueCpcChanged()
    if (removedBillingPhiBt) await broadcastBaoTriChanged()

    // Lớp ③ — AUDIT "Thu hồi HĐ": mọi lần gỡ phiếu khỏi luồng hóa đơn đều có dấu vết người bấm.
    if (isReset && resetRows.length > 0) {
      const phieuList = resetRows.map((r) => r.report || '?').join(', ')
      const ttCu = [...new Set(resetRows.map((r) => r.trang_thai_hd).filter((x): x is string => Boolean(x)))].join('/')
      await logAudit(session, 'Thu hồi HĐ', `phiếu ${phieuList}${ttCu ? ` — từ ${ttCu}` : ''} → ${trang_thai_hd}${oldSoHds.length ? ` (xóa số HĐ ${oldSoHds.join(', ')})` : ''}${restoredMsg}`)
    }

    return NextResponse.json({ success: true, count: targetIds.length })
  } catch (error: unknown) {
    console.error('Error updating kanban:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi cập nhật Kanban' }, { status: 500 })
  }
}
