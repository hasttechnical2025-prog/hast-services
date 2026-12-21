import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { todayIsoVN } from '@/lib/bao-tri'
import { broadcastKhoChanged, broadcastPhieuDeNghiChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type PdnCtDb = {
  id?: string
  loai_hang?: string | null
  stt?: number | null
  ten_hang?: string | null
  ma_hang?: string | null
  dvt?: string | null
  so_luong?: number | null
  ghi_chu?: string | null
  tinh_ton?: boolean | null
}

type PdnListRow = {
  id: string
  so_phieu: string
  so_phieu_num: number
  so_phieu_sub: string | null
  ngay_lap: string
  ten_may: string | null
  ma_may: string | null
  serial: string | null
  kho_may: string | null
  so_px: string | null
  ma_kho: string | null
  so_report: string | null
  the_kho: string | null
  ly_do: string | null
  ky_bgd: string | null
  ky_ktt: string | null
  ky_pkt: string | null
  nguoi_lap: string | null
  created_at: string
  tac_dong_ton: boolean
  trang_thai: string
  thuc_hien_luc: string | null
  thuc_hien_by: string | null
  soct_phieu_de_nghi_ct?: PdnCtDb[]
}

const DEFAULT_WINDOW_DAYS = 90

const CT_SELECT = 'id, loai_hang, stt, ten_hang, ma_hang, dvt, so_luong, ghi_chu, tinh_ton'
const LIST_SELECT = `
  id, so_phieu, so_phieu_num, so_phieu_sub, ngay_lap,
  ten_may, ma_may, serial, kho_may, so_px, ma_kho, so_report, the_kho, ly_do,
  ky_bgd, ky_ktt, ky_pkt, nguoi_lap, created_at,
  tac_dong_ton, trang_thai, thuc_hien_luc, thuc_hien_by,
  soct_phieu_de_nghi_ct (${CT_SELECT})
`

// Tách số phiếu thành phần số (number) và hậu tố (string), chuẩn hóa IN HOA
// VD: '5757' -> { num: 5757, sub: '' }
// VD: '5757a' -> { so_phieu: '5757A', num: 5757, sub: 'A' }
// VD: '5757 b' -> { so_phieu: '5757 B', num: 5757, sub: 'B' }
export function parseSoPhieu(raw: string) {
  const s = String(raw || '').trim().toUpperCase()
  const m = s.match(/^(\d+)\s*(.*)$/)
  if (m) {
    return {
      so_phieu: s,
      so_phieu_num: parseInt(m[1], 10),
      so_phieu_sub: m[2].trim().toUpperCase(),
    }
  }
  return {
    so_phieu: s,
    so_phieu_num: 0,
    so_phieu_sub: s,
  }
}

function cutoffDateIsoVN(days: number): string {
  const today = todayIsoVN()
  const [y, m, d] = today.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d - days))
  return dt.toISOString().slice(0, 10)
}

type RawLine = {
  stt?: number
  ten_hang?: string | null
  ma_hang?: string | null
  dvt?: string | null
  so_luong?: number | string | null
  ghi_chu?: string | null
  tinh_ton?: boolean
}

type BuiltCtRow = {
  phieu_id: string
  loai_hang: 'xuat_ra' | 'nhap_lai'
  stt: number
  ten_hang: string | null
  ma_hang: string | null
  dvt: string
  so_luong: number | null
  ghi_chu: string | null
  tinh_ton: boolean
}

// Kiểm tra và chuẩn hóa các dòng chi tiết (validate trước khi chạm DB)
function prepareCtRows(
  phieuId: string,
  xuat_ra: unknown,
  nhap_lai: unknown,
  isAdmin: boolean,
  khoSet: Set<string>,
): { rows?: BuiltCtRow[]; error?: string } {
  const out: BuiltCtRow[] = []

  const processSide = (list: unknown, loai: 'xuat_ra' | 'nhap_lai'): string | null => {
    if (!Array.isArray(list)) return null
    const label = loai === 'xuat_ra' ? 'Hàng xuất ra' : 'Hàng nhập lại'
    let sttSeq = 0
    for (let i = 0; i < list.length; i++) {
      const r = list[i] as RawLine | null
      const ten = String(r?.ten_hang ?? '').trim()
      const ma = String(r?.ma_hang ?? '').trim().toUpperCase()
      if (!ten && !ma) continue

      let sl: number | null = null
      if (r?.so_luong != null && r.so_luong !== '') {
        const n = Number(r.so_luong)
        if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
          return `${label} dòng ${i + 1}: Số lượng phải là số nguyên dương`
        }
        sl = n
      }

      sttSeq += 1
      out.push({
        phieu_id: phieuId,
        loai_hang: loai,
        stt: sttSeq,
        ten_hang: ten || null,
        ma_hang: ma || null,
        dvt: String(r?.dvt ?? '').trim() || 'Cái',
        so_luong: sl,
        ghi_chu: String(r?.ghi_chu ?? '').trim() || null,
        tinh_ton: isAdmin ? !!r?.tinh_ton : (ma ? khoSet.has(ma) : false),
      })
    }
    return null
  }

  const errX = processSide(xuat_ra, 'xuat_ra')
  if (errX) return { error: errX }
  const errN = processSide(nhap_lai, 'nhap_lai')
  if (errN) return { error: errN }
  return { rows: out }
}

async function fetchKhoCodeSetForLines(xuat_ra: unknown, nhap_lai: unknown): Promise<Set<string>> {
  const codes = new Set<string>()
  for (const list of [xuat_ra, nhap_lai]) {
    if (!Array.isArray(list)) continue
    for (const r of list as RawLine[]) {
      const ma = String(r?.ma_hang ?? '').trim().toUpperCase()
      if (ma) codes.add(ma)
    }
  }
  if (codes.size === 0) return new Set()
  const { data } = await supabaseAdmin
    .from('soct_kho_hang')
    .select('ma_hang')
    .in('ma_hang', Array.from(codes))
  return new Set((data || []).map((r: { ma_hang: string }) => String(r.ma_hang || '').trim().toUpperCase()))
}

// GET: Lấy danh sách phiếu (mặc định 90 ngày + tất cả phiếu Nháp) hoặc chi tiết 1 phiếu
export async function GET(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.phieu_de_nghi')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    // Lấy chi tiết 1 phiếu
    if (id) {
      const { data: phieu, error } = await supabaseAdmin
        .from('soct_phieu_de_nghi')
        .select(LIST_SELECT)
        .eq('id', id)
        .maybeSingle()

      if (error || !phieu) {
        return NextResponse.json({ error: 'Không tìm thấy phiếu đề nghị' }, { status: 404 })
      }

      if (Array.isArray(phieu.soct_phieu_de_nghi_ct)) {
        phieu.soct_phieu_de_nghi_ct.sort((a: { loai_hang?: string; stt?: number }, b: { loai_hang?: string; stt?: number }) =>
          String(a.loai_hang || '').localeCompare(String(b.loai_hang || '')) || (a.stt || 0) - (b.stt || 0)
        )
      }

      return NextResponse.json({ data: phieu })
    }

    const tuNgay = searchParams.get('tuNgay')
    const denNgay = searchParams.get('denNgay')
    const loadAll = searchParams.get('all') === '1'
    const q = searchParams.get('q')

    // Tối ưu egress: mặc định tải 90 ngày gần nhất + mọi phiếu Nháp (không bao giờ bỏ sót phiếu chưa thực hiện)
    const useWindow = !tuNgay && !denNgay && !loadAll
    const cutoff = useWindow ? cutoffDateIsoVN(DEFAULT_WINDOW_DAYS) : null

    const data = await selectAll<PdnListRow>((from, to) => {
      let query = supabaseAdmin.from('soct_phieu_de_nghi').select(LIST_SELECT)
      if (tuNgay) query = query.gte('ngay_lap', tuNgay)
      if (denNgay) query = query.lte('ngay_lap', denNgay)
      if (cutoff) query = query.or(`ngay_lap.gte.${cutoff},trang_thai.eq.nhap`)
      return query
        .order('so_phieu_num', { ascending: false })
        .order('so_phieu_sub', { ascending: false })
        .range(from, to)
    })

    for (const r of data) {
      if (Array.isArray(r.soct_phieu_de_nghi_ct)) {
        r.soct_phieu_de_nghi_ct.sort((a, b) => (a.stt || 0) - (b.stt || 0))
      }
    }

    let filtered = data || []
    if (q && q.trim()) {
      const kw = q.trim().toLowerCase()
      filtered = filtered.filter((r) => {
        const ctText = (r.soct_phieu_de_nghi_ct || [])
          .map((c) => `${c.ma_hang || ''} ${c.ten_hang || ''}`)
          .join(' ')
        const str = [
          r.so_phieu, r.ten_may, r.ma_may, r.serial, r.kho_may,
          r.so_px, r.ma_kho, r.so_report, r.the_kho, r.ly_do, r.nguoi_lap, ctText,
        ].filter(Boolean).join(' ').toLowerCase()
        return str.includes(kw)
      })
    }

    // Đếm nhẹ số phiếu Đã thực hiện cũ hơn cửa sổ 90 ngày (head: true -> không tốn egress)
    let olderCount = 0
    if (cutoff) {
      const { count } = await supabaseAdmin
        .from('soct_phieu_de_nghi')
        .select('id', { count: 'exact', head: true })
        .lt('ngay_lap', cutoff)
        .neq('trang_thai', 'nhap')
      olderCount = count || 0
    }

    // Tìm số phiếu cao nhất hiện tại để gợi ý số kế tiếp
    const { data: maxRows } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('so_phieu_num')
      .order('so_phieu_num', { ascending: false })
      .limit(1)

    const maxNum = (maxRows && maxRows.length > 0 && maxRows[0].so_phieu_num) ? maxRows[0].so_phieu_num : 5757
    const nextSoPhieu = String(maxNum + 1)

    return NextResponse.json({
      data: filtered,
      next_so_phieu: nextSoPhieu,
      olderCount,
      windowDays: useWindow ? DEFAULT_WINDOW_DAYS : null,
    })
  } catch (error: unknown) {
    console.error('Error fetching phieu_de_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: Tạo phiếu đề nghị mới kèm các dòng chi tiết (trạng thái 'nhap')
export async function POST(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.phieu_de_nghi')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const isAdmin = session.role === 'admin'
    const body = await request.json()
    const {
      so_phieu,
      ngay_lap,
      ten_may,
      ma_may,
      serial,
      kho_may,
      so_px,
      ma_kho,
      so_report,
      the_kho,
      ly_do,
      ky_bgd,
      ky_ktt,
      ky_pkt,
      nguoi_lap,
      tac_dong_ton = true,
      xuat_ra = [],
      nhap_lai = [],
    } = body

    if (!so_phieu || !String(so_phieu).trim()) {
      return NextResponse.json({ error: 'Vui lòng nhập số phiếu' }, { status: 400 })
    }

    // Validate dòng chi tiết TRƯỚC khi chạm DB
    const khoSet = isAdmin ? new Set<string>() : await fetchKhoCodeSetForLines(xuat_ra, nhap_lai)
    const prepared = prepareCtRows('__pending__', xuat_ra, nhap_lai, isAdmin, khoSet)
    if (prepared.error) {
      return NextResponse.json({ error: prepared.error }, { status: 400 })
    }

    const parsed = parseSoPhieu(so_phieu)

    // Kiểm tra trùng số phiếu
    const { data: existing } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('id')
      .eq('so_phieu', parsed.so_phieu)
      .maybeSingle()

    if (existing) {
      return NextResponse.json({ error: `Số phiếu ${parsed.so_phieu} đã tồn tại trong hệ thống` }, { status: 400 })
    }

    // 1. Thêm phiếu Master
    const { data: newPhieu, error: errPhieu } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .insert({
        so_phieu: parsed.so_phieu,
        so_phieu_num: parsed.so_phieu_num,
        so_phieu_sub: parsed.so_phieu_sub,
        ngay_lap: String(ngay_lap || '').trim() || todayIsoVN(),
        ten_may: ten_may?.trim() || null,
        ma_may: ma_may ? String(ma_may).trim().toUpperCase() : null,
        serial: serial ? String(serial).trim().toUpperCase() : null,
        kho_may: kho_may?.trim() || null,
        so_px: so_px?.trim() || null,
        ma_kho: ma_kho?.trim() || null,
        so_report: so_report?.trim() || null,
        the_kho: the_kho?.trim() || null,
        ly_do: ly_do?.trim() || null,
        ky_bgd: ky_bgd?.trim() || 'Nguyễn Nhân',
        ky_ktt: ky_ktt?.trim() || 'Phạm Thị Phương',
        ky_pkt: ky_pkt?.trim() || 'Trần Kiên',
        nguoi_lap: nguoi_lap?.trim() || session.full_name || null,
        // Non-admin không được tắt công tắc tồn kho
        tac_dong_ton: isAdmin ? (tac_dong_ton !== false) : true,
        trang_thai: 'nhap',
        created_by: session.id,
      })
      .select()
      .single()

    if (errPhieu || !newPhieu) {
      return NextResponse.json({ error: errPhieu?.message || 'Lỗi tạo phiếu đề nghị' }, { status: 500 })
    }

    // 2. Thêm các dòng chi tiết (nếu lỗi thì xóa master để không sinh phiếu rỗng)
    const ctInserts = (prepared.rows || []).map(r => ({ ...r, phieu_id: newPhieu.id }))
    if (ctInserts.length > 0) {
      const { error: errCt } = await supabaseAdmin.from('soct_phieu_de_nghi_ct').insert(ctInserts)
      if (errCt) {
        console.error('Lỗi tạo dòng chi tiết phiếu đề nghị:', errCt)
        await supabaseAdmin.from('soct_phieu_de_nghi').delete().eq('id', newPhieu.id)
        return NextResponse.json({ error: 'Lỗi lưu chi tiết vật tư: ' + errCt.message }, { status: 500 })
      }
    }

    await logAudit(session, 'tao_phieu_de_nghi', `Tạo phiếu đề nghị số ${parsed.so_phieu}`)
    await broadcastPhieuDeNghiChanged()

    return NextResponse.json({ data: newPhieu, success: true })
  } catch (error: unknown) {
    console.error('Error in POST phieu_de_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: Cập nhật phiếu đề nghị (chỉ khi đang ở trạng thái Nháp)
export async function PUT(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.phieu_de_nghi')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const isAdmin = session.role === 'admin'
    const body = await request.json()
    const {
      id,
      so_phieu,
      ngay_lap,
      ten_may,
      ma_may,
      serial,
      kho_may,
      so_px,
      ma_kho,
      so_report,
      the_kho,
      ly_do,
      ky_bgd,
      ky_ktt,
      ky_pkt,
      nguoi_lap,
      tac_dong_ton = true,
      xuat_ra = [],
      nhap_lai = [],
    } = body

    if (!id) {
      return NextResponse.json({ error: 'Thiếu id phiếu đề nghị' }, { status: 400 })
    }

    if (!so_phieu || !String(so_phieu).trim()) {
      return NextResponse.json({ error: 'Vui lòng nhập số phiếu' }, { status: 400 })
    }

    // Validate dòng chi tiết TRƯỚC khi chạm DB
    const khoSet = isAdmin ? new Set<string>() : await fetchKhoCodeSetForLines(xuat_ra, nhap_lai)
    const prepared = prepareCtRows(id, xuat_ra, nhap_lai, isAdmin, khoSet)
    if (prepared.error) {
      return NextResponse.json({ error: prepared.error }, { status: 400 })
    }

    // Không cho sửa phiếu đã thực hiện (đã áp tồn) -> phải Hoàn tác trước.
    const { data: cur } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('id, trang_thai, tac_dong_ton')
      .eq('id', id)
      .maybeSingle()

    if (!cur) {
      return NextResponse.json({ error: 'Không tìm thấy phiếu đề nghị' }, { status: 404 })
    }
    if (cur.trang_thai === 'da_thuc_hien') {
      return NextResponse.json({ error: 'Phiếu đã thực hiện (đã áp tồn kho). Hãy bấm "Hoàn tác thực hiện" trước khi sửa.' }, { status: 409 })
    }

    const parsed = parseSoPhieu(so_phieu)

    // Kiểm tra trùng số phiếu với phiếu khác
    const { data: existing } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('id')
      .eq('so_phieu', parsed.so_phieu)
      .neq('id', id)
      .maybeSingle()

    if (existing) {
      return NextResponse.json({ error: `Số phiếu ${parsed.so_phieu} đã được sử dụng bởi phiếu khác` }, { status: 400 })
    }

    // 1. Cập nhật phiếu Master (khóa điều kiện trang_thai='nhap' tránh race với PATCH execute)
    const { data: updatedPhieu, error: errUpdate } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .update({
        so_phieu: parsed.so_phieu,
        so_phieu_num: parsed.so_phieu_num,
        so_phieu_sub: parsed.so_phieu_sub,
        ngay_lap: String(ngay_lap || '').trim() || todayIsoVN(),
        ten_may: ten_may?.trim() || null,
        ma_may: ma_may ? String(ma_may).trim().toUpperCase() : null,
        serial: serial ? String(serial).trim().toUpperCase() : null,
        kho_may: kho_may?.trim() || null,
        so_px: so_px?.trim() || null,
        ma_kho: ma_kho?.trim() || null,
        so_report: so_report?.trim() || null,
        the_kho: the_kho?.trim() || null,
        ly_do: ly_do?.trim() || null,
        ky_bgd: ky_bgd?.trim() || 'Nguyễn Nhân',
        ky_ktt: ky_ktt?.trim() || 'Phạm Thị Phương',
        ky_pkt: ky_pkt?.trim() || 'Trần Kiên',
        nguoi_lap: nguoi_lap?.trim() || null,
        // Non-admin giữ nguyên cờ tac_dong_ton của phiếu
        tac_dong_ton: isAdmin ? (tac_dong_ton !== false) : (cur.tac_dong_ton !== false),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('trang_thai', 'nhap')
      .select()
      .maybeSingle()

    if (errUpdate) {
      return NextResponse.json({ error: errUpdate.message || 'Lỗi cập nhật phiếu đề nghị' }, { status: 500 })
    }
    if (!updatedPhieu) {
      return NextResponse.json({ error: 'Phiếu đã chuyển trạng thái trong lúc bạn đang sửa. Vui lòng tải lại.' }, { status: 409 })
    }

    // 2. Làm mới các dòng chi tiết an toàn (sao lưu bản cũ để khôi phục nếu insert lỗi)
    const { data: oldLines } = await supabaseAdmin
      .from('soct_phieu_de_nghi_ct')
      .select('phieu_id, loai_hang, stt, ten_hang, ma_hang, dvt, so_luong, ghi_chu, tinh_ton')
      .eq('phieu_id', id)

    const { error: errDel } = await supabaseAdmin
      .from('soct_phieu_de_nghi_ct')
      .delete()
      .eq('phieu_id', id)
    if (errDel) {
      return NextResponse.json({ error: 'Lỗi xóa chi tiết cũ: ' + errDel.message }, { status: 500 })
    }

    const ctInserts = prepared.rows || []
    if (ctInserts.length > 0) {
      const { error: errIns } = await supabaseAdmin.from('soct_phieu_de_nghi_ct').insert(ctInserts)
      if (errIns) {
        if (oldLines && oldLines.length > 0) {
          await supabaseAdmin.from('soct_phieu_de_nghi_ct').insert(oldLines)
        }
        return NextResponse.json({ error: 'Lỗi lưu chi tiết vật tư: ' + errIns.message }, { status: 500 })
      }
    }

    await logAudit(session, 'sua_phieu_de_nghi', `Cập nhật phiếu đề nghị số ${parsed.so_phieu}`)
    await broadcastPhieuDeNghiChanged()

    return NextResponse.json({ data: updatedPhieu, success: true })
  } catch (error: unknown) {
    console.error('Error in PUT phieu_de_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE: Xóa phiếu đề nghị — CHỈ admin (kể cả Nháp lẫn Đã thực hiện)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.phieu_de_nghi')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Chỉ admin được xóa phiếu đề nghị' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) {
      return NextResponse.json({ error: 'Thiếu id phiếu cần xóa' }, { status: 400 })
    }

    const { data: p } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('id, so_phieu, trang_thai, tac_dong_ton, thuc_hien_luc, thuc_hien_by')
      .eq('id', id)
      .maybeSingle()

    if (!p) {
      return NextResponse.json({ error: 'Không tìm thấy phiếu đề nghị' }, { status: 404 })
    }

    const wasExecuted = p.trang_thai === 'da_thuc_hien'

    // Nếu phiếu đã thực hiện: khóa trạng thái nguyên tử trước rồi mới đảo tồn (tránh race hoàn tồn 2 lần)
    if (wasExecuted) {
      const { data: claimed } = await supabaseAdmin
        .from('soct_phieu_de_nghi')
        .update({ trang_thai: 'nhap', thuc_hien_luc: null, thuc_hien_by: null })
        .eq('id', id)
        .eq('trang_thai', 'da_thuc_hien')
        .select('id')
        .maybeSingle()

      if (!claimed) {
        return NextResponse.json({ error: 'Phiếu đang được xử lý bởi thao tác khác, vui lòng tải lại' }, { status: 409 })
      }

      const { error: errRev } = await supabaseAdmin.rpc('soct_pdn_apply_ton', { p_id: id, p_sign: -1 })
      if (errRev) {
        // Khôi phục trạng thái nếu hoàn tồn thất bại
        await supabaseAdmin
          .from('soct_phieu_de_nghi')
          .update({ trang_thai: 'da_thuc_hien', thuc_hien_luc: p.thuc_hien_luc, thuc_hien_by: p.thuc_hien_by })
          .eq('id', id)
        return NextResponse.json({ error: 'Lỗi hoàn tồn kho khi xóa phiếu: ' + errRev.message }, { status: 500 })
      }
    }

    const { error } = await supabaseAdmin.from('soct_phieu_de_nghi').delete().eq('id', id)
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    await logAudit(
      session,
      'xoa_phieu_de_nghi',
      `Xóa phiếu đề nghị số ${p.so_phieu}${wasExecuted ? ' (đã hoàn tồn kho)' : ''}`
    )
    await broadcastPhieuDeNghiChanged()
    if (wasExecuted && p.tac_dong_ton !== false) {
      await broadcastKhoChanged()
    }

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error in DELETE phieu_de_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PATCH: Xác nhận thực hiện (áp tồn) / Hoàn tác thực hiện (đảo tồn) — CHỈ admin
// body: { id, action: 'execute' | 'undo', auto_create?: boolean }
export async function PATCH(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.phieu_de_nghi')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Chỉ admin được áp/hoàn tồn kho của phiếu đề nghị' }, { status: 403 })
    }

    const body = await request.json()
    const { id, action, auto_create } = body || {}
    if (!id) return NextResponse.json({ error: 'Thiếu id phiếu' }, { status: 400 })
    if (action !== 'execute' && action !== 'undo') {
      return NextResponse.json({ error: 'Hành động không hợp lệ' }, { status: 400 })
    }

    const { data: phieu, error: errP } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .select('id, so_phieu, tac_dong_ton, trang_thai, thuc_hien_luc, thuc_hien_by, soct_phieu_de_nghi_ct (id, loai_hang, ma_hang, ten_hang, so_luong, tinh_ton)')
      .eq('id', id)
      .maybeSingle()

    if (errP || !phieu) return NextResponse.json({ error: 'Không tìm thấy phiếu' }, { status: 404 })

    // ===== HOÀN TÁC (Atomic claim -> đảo tồn) =====
    if (action === 'undo') {
      if (phieu.trang_thai !== 'da_thuc_hien') {
        return NextResponse.json({ error: 'Phiếu chưa ở trạng thái đã thực hiện' }, { status: 409 })
      }

      const { data: claimed, error: errClaim } = await supabaseAdmin
        .from('soct_phieu_de_nghi')
        .update({ trang_thai: 'nhap', thuc_hien_luc: null, thuc_hien_by: null })
        .eq('id', id)
        .eq('trang_thai', 'da_thuc_hien')
        .select('id')
        .maybeSingle()

      if (errClaim) return NextResponse.json({ error: errClaim.message }, { status: 500 })
      if (!claimed) {
        return NextResponse.json({ error: 'Phiếu đã được hoàn tác hoặc đang xử lý' }, { status: 409 })
      }

      const { error: errRev } = await supabaseAdmin.rpc('soct_pdn_apply_ton', { p_id: id, p_sign: -1 })
      if (errRev) {
        await supabaseAdmin
          .from('soct_phieu_de_nghi')
          .update({ trang_thai: 'da_thuc_hien', thuc_hien_luc: phieu.thuc_hien_luc, thuc_hien_by: phieu.thuc_hien_by })
          .eq('id', id)
        return NextResponse.json({ error: 'Lỗi hoàn tồn kho: ' + errRev.message }, { status: 500 })
      }

      await logAudit(session, 'hoan_tac_phieu_de_nghi', `Hoàn tác thực hiện phiếu đề nghị số ${phieu.so_phieu}`)
      await broadcastPhieuDeNghiChanged()
      if (phieu.tac_dong_ton !== false) {
        await broadcastKhoChanged()
      }
      return NextResponse.json({ success: true, trang_thai: 'nhap' })
    }

    // ===== XÁC NHẬN THỰC HIỆN =====
    if (phieu.trang_thai === 'da_thuc_hien') {
      return NextResponse.json({ error: 'Phiếu đã được thực hiện trước đó' }, { status: 409 })
    }

    let createdKhoCount = 0

    // Nếu phiếu có tác động tồn: chuẩn hóa mã IN HOA + kiểm tra mã chưa có trong kho
    if (phieu.tac_dong_ton) {
      const ct: PdnCtDb[] = (phieu.soct_phieu_de_nghi_ct as PdnCtDb[] | null) || []
      const need = ct.filter(r => r.tinh_ton && r.ma_hang && String(r.ma_hang).trim())

      // Chuẩn hóa IN HOA các dòng cũ còn lưu chữ thường để khớp chính xác soct_kho_apply
      for (const r of need) {
        const up = String(r.ma_hang).trim().toUpperCase()
        if (r.id && r.ma_hang !== up) {
          await supabaseAdmin.from('soct_phieu_de_nghi_ct').update({ ma_hang: up }).eq('id', r.id)
          r.ma_hang = up
        }
      }

      const codes = Array.from(new Set(need.map(r => String(r.ma_hang).trim().toUpperCase())))

      if (codes.length > 0) {
        const { data: existRows } = await supabaseAdmin
          .from('soct_kho_hang')
          .select('ma_hang')
          .in('ma_hang', codes)
        const existSet = new Set((existRows || []).map((r: { ma_hang: string }) => String(r.ma_hang || '').trim().toUpperCase()))
        const missing = codes.filter(c => !existSet.has(c))

        if (missing.length > 0) {
          if (!auto_create) {
            const missingInfo = missing.map(ma => {
              const line = need.find(r => String(r.ma_hang).trim().toUpperCase() === ma)
              return { ma_hang: ma, ten_hang: (line?.ten_hang || '').trim() }
            })
            return NextResponse.json(
              { error: 'missing_kho', missing: missingInfo },
              { status: 409 }
            )
          }
          const inserts = missing.map(ma => {
            const line = need.find(r => String(r.ma_hang).trim().toUpperCase() === ma)
            return { ma_hang: ma, ten_hang: (line?.ten_hang || '').trim() || ma, ton_kho: 0 }
          })
          const { error: errIns } = await supabaseAdmin.from('soct_kho_hang').insert(inserts)
          if (errIns) return NextResponse.json({ error: 'Lỗi tạo nhanh mã kho: ' + errIns.message }, { status: 500 })
          createdKhoCount = inserts.length
          await logAudit(session, 'kho_them', `Tạo nhanh từ BM38 #${phieu.so_phieu}: ${missing.join(', ')}`)
        }
      }
    }

    // Atomic claim trước khi gọi RPC (tránh double-click / 2 tab trừ kho 2 lần)
    const nowIso = new Date().toISOString()
    const { data: claimed, error: errClaim } = await supabaseAdmin
      .from('soct_phieu_de_nghi')
      .update({ trang_thai: 'da_thuc_hien', thuc_hien_luc: nowIso, thuc_hien_by: session.id })
      .eq('id', id)
      .eq('trang_thai', 'nhap')
      .select('id')
      .maybeSingle()

    if (errClaim) return NextResponse.json({ error: errClaim.message }, { status: 500 })
    if (!claimed) {
      return NextResponse.json({ error: 'Phiếu đã được thực hiện trước đó' }, { status: 409 })
    }

    const { error: errApply } = await supabaseAdmin.rpc('soct_pdn_apply_ton', { p_id: id, p_sign: 1 })
    if (errApply) {
      await supabaseAdmin
        .from('soct_phieu_de_nghi')
        .update({ trang_thai: 'nhap', thuc_hien_luc: null, thuc_hien_by: null })
        .eq('id', id)
      return NextResponse.json({ error: 'Lỗi áp tồn kho: ' + errApply.message }, { status: 500 })
    }

    await logAudit(session, 'thuc_hien_phieu_de_nghi', `Xác nhận thực hiện phiếu đề nghị số ${phieu.so_phieu}`)
    await broadcastPhieuDeNghiChanged()
    if (phieu.tac_dong_ton !== false || createdKhoCount > 0) {
      await broadcastKhoChanged()
    }
    return NextResponse.json({ success: true, trang_thai: 'da_thuc_hien' })
  } catch (error: unknown) {
    console.error('Error in PATCH phieu_de_nghi:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
