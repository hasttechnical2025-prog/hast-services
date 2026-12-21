import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { todayIsoVN } from '@/lib/bao-tri'
import { lineMath } from '@/lib/invoice-math'

// Phân loại một loại công việc về nhóm dùng cho Mục 1 báo cáo.
// KHIEU_NAI / BAO_HANH tách riêng (Mục 4 / Mục 5), không đếm ở Mục 1.
export function catOf(loai: string | null | undefined): string {
  const s = (loai || '').toLowerCase()
  if (s.includes('khiếu nại')) return 'KHIEU_NAI'
  if (s.includes('bảo hành')) return 'BAO_HANH'
  if (s.includes('lắp')) return 'LAP_MAY'
  if (s.includes('sửa')) return 'SUA_MAY'
  if (s.includes('mực')) return 'GIAO_MUC'
  if (s.includes('vật tư')) return 'THAY_VAT_TU'
  if (s.includes('bảo trì')) return 'BAO_TRI'
  // "Kiểm tra" KHÔNG còn gộp vào CSKH (2026-07-16, theo yêu cầu) -> rơi về nhóm "Khác".
  if (s.includes('cskh') || s.includes('chăm sóc')) return 'CSKH'
  if (s.includes('thầu')) return 'HO_TRO_THAU'
  if (s.includes('đại lý')) return 'HO_TRO_DAI_LY'
  return 'KHAC'
}

const CAT1 = ['LAP_MAY', 'SUA_MAY', 'GIAO_MUC', 'THAY_VAT_TU', 'BAO_TRI', 'CSKH', 'HO_TRO_THAU', 'HO_TRO_DAI_LY', 'KHAC'] as const

// Gom hãng cho báo cáo (cột giữ tên "Konica" / "Fuji"):
//  - "Konica", "Konica Minolta"       -> KONICA
//  - "Fuji", "Fujifilm", "FujiXerox"  -> FUJI
// Khớp theo chuỗi con, bỏ dấu/hoa-thường -> không vỡ khi đổi tên hãng trong danh mục.
export function brandKey(hang: string | null | undefined): 'KONICA' | 'FUJI' | 'KHAC' {
  const s = (hang || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (s.includes('konica')) return 'KONICA'
  if (s.includes('fuji')) return 'FUJI'
  return 'KHAC'
}

export interface VatTuReportRow {
  thanh_tien?: number | null
  vat?: number | null
  hoa_don?: boolean | null
  da_tra?: boolean | null
  so_luong?: number | null
  don_gia?: number | null
}

// Tính tiền 1 dòng vật tư (loại bỏ dòng đã trả kho `da_tra=true`), dùng công thức chuẩn M-Invoice (`lineMath`).
export function calcVatTuRowMoney(v: VatTuReportRow): { truocVat: number; tienVat: number; tong: number } {
  if (v.da_tra) return { truocVat: 0, tienVat: 0, tong: 0 }
  const hasQtyPrice =
    v.so_luong != null &&
    v.don_gia != null &&
    (Number(v.so_luong) !== 0 || Number(v.don_gia) !== 0)
  if (hasQtyPrice) {
    const m = lineMath(Number(v.so_luong), Number(v.don_gia), v.hoa_don ? Number(v.vat) || 0 : 0)
    return { truocVat: m.thanhTien, tienVat: m.tienThue, tong: m.tong }
  }
  const base = Math.round(Number(v.thanh_tien) || 0)
  const vat = v.hoa_don ? Math.round((base * (Number(v.vat) || 0)) / 100) : 0
  return { truocVat: base, tienVat: vat, tong: base + vat }
}

// Tiền gợi ý Mực / Vật tư một công việc = tổng tiền các dòng vật tư chưa trả kho (+ VAT nếu có hóa đơn)
export function jobMoney(vt: VatTuReportRow[] | null | undefined): number {
  return (vt || []).reduce((s, v) => s + calcVatTuRowMoney(v).tong, 0)
}

export interface InvoicedJobRow {
  nguon?: string | null
  trang_thai_hd?: string | null
  so_hoa_don?: string | null
  soct_chi_tiet_vat_tu?: VatTuReportRow[] | null
}

// Tổng hợp số liệu hóa đơn đã xuất trong tháng (tính cả Đã lên hóa đơn & Đã thanh toán, mọi nguồn)
// và tách riêng gợi ý doanh số Thuê / CPC của Kỹ thuật (`nguon === 'thue_cpc'`).
export function summarizeMonthlyInvoices(rows: InvoicedJobRow[]) {
  const uniqueInvoices = new Set<string>()
  let truocVat = 0
  let tienVat = 0
  let thueCpcSauVat = 0

  for (const j of rows) {
    const soHd = String(j.so_hoa_don || '').trim()
    if (!soHd) continue
    uniqueInvoices.add(soHd)
    const isThueCpc = j.nguon === 'thue_cpc'
    for (const v of j.soct_chi_tiet_vat_tu || []) {
      if (!v.hoa_don || v.da_tra) continue
      const m = calcVatTuRowMoney(v)
      truocVat += m.truocVat
      tienVat += m.tienVat
      if (isThueCpc) thueCpcSauVat += m.tong
    }
  }

  return {
    soLuongHd: uniqueInvoices.size,
    truocVat,
    tienVat,
    sauVat: truocVat + tienVat,
    thueCpcSauVat,
  }
}

const fmt = (x: number) => Math.round(x || 0).toLocaleString('vi-VN')
const pad2 = (n: number) => String(n).padStart(2, '0')

export type ManualFields = {
  DSO_MUC_VAT_TU?: string   // số thực (kế toán) — ưu tiên hơn số tự tính từ vật tư
  DSO_MAY_THUE_CPC?: string // số thực (kế toán) — ưu tiên hơn số gợi ý từ hóa đơn thue_cpc
  TN6_1?: string; TN6_2?: string; TN6_3?: string
  TN7_1?: string; TN7_2?: string; TN7_3?: string; TN7_4?: string
  KIEN_NGHI?: string
}

interface KhachRef {
  ten_khach_hang?: string | null
  dia_chi?: string | null
  hang?: string | null
  loai_hd?: string | null
}

interface ReportJobRow {
  ngay: string
  ma_may: string | null
  loai_cong_viec: string | null
  so_luong: number | null
  ket_qua: string | null
  ghi_chu: string | null
  soct_khach_hang: KhachRef | KhachRef[] | null
  soct_chi_tiet_vat_tu: VatTuReportRow[] | null
}

interface ReportCustRow {
  ma_may: string | null
  hang: string | null
  loai_hd: string | null
}

interface DoanhSoRow {
  thang_nam: string
  thuc_te: number | null
  ke_hoach: number | null
}

function unwrapKhach(ref: KhachRef | KhachRef[] | null | undefined): KhachRef | null {
  if (!ref) return null
  return Array.isArray(ref) ? (ref[0] ?? null) : ref
}

// Tính toàn bộ dữ liệu điền template cho tháng `thang` (YYYY-MM).
// `manual` là các phần app không có dữ liệu (nhập tay); có thể bỏ trống để lấy mặc định.
export async function buildReportData(thang: string, manual: ManualFields = {}) {
  const [yStr, mStr] = thang.split('-')
  const year = parseInt(yStr, 10)
  const month = parseInt(mStr, 10)
  const start = `${yStr}-${pad2(month)}-01`
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const end = `${yStr}-${pad2(month)}-${pad2(lastDay)}`

  // Chạy song song 4 nguồn dữ liệu:
  // 1) Công việc kỹ thuật thật trong tháng (nguon IS NULL)
  // 2) Toàn bộ hóa đơn đã xuất theo ngay_xuat_hd trong tháng (gồm Đã lên hóa đơn + Đã thanh toán, mọi nguồn)
  // 3) Toàn bộ danh mục máy khách hàng (Mục 2)
  // 4) Bảng doanh số kế toán cả năm (Mục 3)
  const [rawJobs, rawInvoiced, rawCusts, dsoRes] = await Promise.all([
    selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_cong_viec')
        .select(`ngay, ma_may, loai_cong_viec, so_luong, ket_qua, ghi_chu,
          soct_khach_hang ( ten_khach_hang, dia_chi, hang, loai_hd ),
          soct_chi_tiet_vat_tu ( thanh_tien, vat, hoa_don, da_tra, so_luong, don_gia )`)
        .gte('ngay', start)
        .lte('ngay', end)
        .is('nguon', null)
        .range(from, to)
    ),
    selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_cong_viec')
        .select(`nguon, trang_thai_hd, so_hoa_don,
          soct_chi_tiet_vat_tu ( thanh_tien, vat, hoa_don, da_tra, so_luong, don_gia )`)
        .in('trang_thai_hd', ['Đã lên hóa đơn', 'Đã thanh toán'])
        .not('so_hoa_don', 'is', null)
        .gte('ngay_xuat_hd', start)
        .lte('ngay_xuat_hd', end)
        .range(from, to)
    ),
    selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_khach_hang')
        .select('ma_may, hang, loai_hd')
        .range(from, to)
    ),
    supabaseAdmin
      .from('soct_doanh_so_thang')
      .select('thang_nam, thuc_te, ke_hoach')
      .like('thang_nam', `${yStr}-%`),
  ])

  const jobs = rawJobs as unknown as ReportJobRow[]
  const invoicedRows = rawInvoiced as unknown as InvoicedJobRow[]
  const custs = rawCusts as unknown as ReportCustRow[]
  const dsoRows = (dsoRes.data || []) as DoanhSoRow[]

  const brandByMaMay = new Map<string, 'KONICA' | 'FUJI' | 'KHAC'>()
  for (const c of custs) {
    const key = (c.ma_may || '').trim().toLowerCase()
    if (key) brandByMaMay.set(key, brandKey(c.hang))
  }

  const data: Record<string, unknown> = {}

  // ===== MỤC 1: Dịch vụ kỹ thuật =====
  const cnt: Record<string, number> = {}
  const sum: Record<string, number> = {}
  for (const c of CAT1) { cnt[c] = 0; sum[c] = 0 }
  for (const j of jobs) {
    const c = catOf(j.loai_cong_viec)
    if (!(c in cnt)) continue
    cnt[c] += 1
    sum[c] += Number(j.so_luong) || 1
  }
  let vuViec = 0
  let soLuong = 0
  for (const c of CAT1) {
    data[`${c}_CNT`] = cnt[c]
    data[`${c}_SUM`] = sum[c]
    vuViec += cnt[c]
    soLuong += sum[c]
  }
  data.VU_VIEC_SUM = vuViec
  data.SO_LUONG_SUM = soLuong

  // ===== MỤC 2: Dịch vụ (theo hãng) =====
  const brands = ['KONICA', 'FUJI', 'KHAC'] as const
  const hdbt: Record<'KONICA' | 'FUJI' | 'KHAC', number> = { KONICA: 0, FUJI: 0, KHAC: 0 }
  const cpc: Record<'KONICA' | 'FUJI' | 'KHAC', number> = { KONICA: 0, FUJI: 0, KHAC: 0 }
  const tongMay: Record<'KONICA' | 'FUJI' | 'KHAC', number> = { KONICA: 0, FUJI: 0, KHAC: 0 }
  for (const c of custs) {
    const b = brandKey(c.hang)
    tongMay[b] += 1
    // MF = máy mới bán (bảo trì miễn phí 1 năm) -> tính vào nhóm HĐBT
    if (c.loai_hd === 'HĐBT' || c.loai_hd === 'MF') hdbt[b] += 1
    if (c.loai_hd === 'Máy thuê' || c.loai_hd === 'Máy CPC') cpc[b] += 1
  }
  // Máy phát sinh dịch vụ trong tháng / máy lắp trong tháng (đếm mã máy duy nhất theo hãng)
  const allRp: Record<'KONICA' | 'FUJI' | 'KHAC', Set<string>> = { KONICA: new Set(), FUJI: new Set(), KHAC: new Set() }
  const lapMay: Record<'KONICA' | 'FUJI' | 'KHAC', Set<string>> = { KONICA: new Set(), FUJI: new Set(), KHAC: new Set() }
  for (const j of jobs) {
    const maKey = (j.ma_may || '').trim().toLowerCase()
    if (!maKey) continue
    const b = brandByMaMay.get(maKey) || 'KHAC'
    allRp[b].add(maKey)
    if (catOf(j.loai_cong_viec) === 'LAP_MAY') lapMay[b].add(maKey)
  }
  for (const b of brands) {
    data[`${b}_HDBT_SUM`] = hdbt[b]
    data[`${b}_ALL_RP_SUM`] = allRp[b].size
    data[`${b}_LAP_MAY_SUM`] = lapMay[b].size
    data[`${b}_MAY_THUE_CPC_SUM`] = cpc[b]
    data[`${b}_TONG_MAY`] = tongMay[b]
  }

  // ===== Đối chiếu Hóa đơn (Kanban Kế toán) + gợi ý Thuê / CPC =====
  const invSummary = summarizeMonthlyInvoices(invoicedRows)
  data.ketoan_so_luong_hd = invSummary.soLuongHd
  data.ketoan_truoc_vat = fmt(invSummary.truocVat)
  data.ketoan_vat = fmt(invSummary.tienVat)
  data.ketoan_sau_vat = fmt(invSummary.sauVat)

  // ===== MỤC 3: Doanh số =====
  // Số Mực/Vật tư tự tính từ vật tư công việc chưa trả kho (chỉ để gợi ý; ưu tiên số thực nhập tay nếu có)
  const dsoThangGoiY = jobs.reduce((s, j) => s + jobMoney(j.soct_chi_tiet_vat_tu), 0)
  // Số Thuê/CPC tự tính từ hóa đơn thue_cpc của Kỹ thuật đã xuất trong tháng
  const dsoThueCpcGoiY = invSummary.thueCpcSauVat

  const thisRow = dsoRows.find(r => r.thang_nam === thang)
  const thucTe = Number(thisRow?.thuc_te) || 0
  const keHoach = Number(thisRow?.ke_hoach) || 0
  const luyKe = dsoRows.reduce((s, r) => s + (r.thang_nam <= thang ? (Number(r.thuc_te) || 0) : 0), 0)
  const tyLe = keHoach > 0 ? Math.round((thucTe / keHoach) * 100) : 0

  data.DSO_MUC_VAT_TU = (manual.DSO_MUC_VAT_TU && manual.DSO_MUC_VAT_TU.trim()) ? manual.DSO_MUC_VAT_TU.trim() : fmt(dsoThangGoiY)
  data.DSO_MAY_THUE_CPC = (manual.DSO_MAY_THUE_CPC && manual.DSO_MAY_THUE_CPC.trim()) ? manual.DSO_MAY_THUE_CPC.trim() : fmt(dsoThueCpcGoiY)
  data.DSO_LUY_KE = fmt(luyKe)
  data.TY_LE = String(tyLe)
  // Gợi ý / hiển thị cho màn hình
  data.dso_muc_vat_tu_goi_y = fmt(dsoThangGoiY)
  data.dso_may_thue_cpc_goi_y = fmt(dsoThueCpcGoiY)
  data.dso_thuc_te = fmt(thucTe)
  data.dso_ke_hoach = fmt(keHoach)

  // ===== MỤC 4 & 5: Khiếu nại / Bảo hành =====
  const toRow = (j: ReportJobRow) => ({
    khach: unwrapKhach(j.soct_khach_hang)?.ten_khach_hang || '',
    noi_dung: j.ghi_chu || '',
    ket_qua: j.ket_qua || '',
  })
  data.khieu_nai = jobs.filter(j => catOf(j.loai_cong_viec) === 'KHIEU_NAI').map(toRow)
  data.bao_hanh = jobs.filter(j => catOf(j.loai_cong_viec) === 'BAO_HANH').map(toRow)

  // ===== MỤC 6 & 7: nhập tay (mặc định "Hoạt động ổn định") =====
  const dfl = (v: string | undefined) => (v && v.trim()) ? v.trim() : 'Hoạt động ổn định'
  data.TN6_1 = dfl(manual.TN6_1)
  data.TN6_2 = dfl(manual.TN6_2)
  data.TN6_3 = dfl(manual.TN6_3)
  data.TN7_1 = dfl(manual.TN7_1)
  data.TN7_2 = dfl(manual.TN7_2)
  data.TN7_3 = dfl(manual.TN7_3)
  data.TN7_4 = dfl(manual.TN7_4)

  // ===== MỤC 8: Kiến nghị =====
  data.KIEN_NGHI = manual.KIEN_NGHI ?? ''

  // ===== Ngày tháng =====
  data.MM = pad2(month)
  data.YYYY = String(year)
  data.NAM = String(year)
  data.HET_THANG = `${pad2(lastDay)}/${pad2(month)}/${year}`
  data.NGAY_KY = String(lastDay)
  data.THANG_KY = String(month)
  data.NAM_KY = String(year)

  return data
}

// Helper format DD/MM từ chuỗi ISO YYYY-MM-DD (không qua Date local -> không lệch múi giờ)
function shortLabelFromYmd(ymd: string): string {
  const [, mm, dd] = ymd.split('-')
  return `${dd}/${mm}`
}

// Tạo danh sách các ngày làm việc cần quét (thuần lịch VN UTC+7, bỏ T7/CN)
export function buildMissingReportDatesVN(dateStr?: string, todayIso: string = todayIsoVN()): { ymd: string; label: string }[] {
  if (dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new Error('Ngày không hợp lệ: ' + dateStr)
    }
    return [{ ymd: dateStr, label: shortLabelFromYmd(dateStr) }]
  }
  const [y, m, d] = todayIso.split('-').map(Number)
  const baseMs = Date.UTC(y, m - 1, d)
  const out: { ymd: string; label: string }[] = []
  for (let i = 1; i <= 7; i++) {
    const ms = baseMs - i * 86400000
    const dt = new Date(ms)
    const dow = dt.getUTCDay()
    if (dow === 0 || dow === 6) continue
    const ymd = dt.toISOString().slice(0, 10)
    out.push({ ymd, label: shortLabelFromYmd(ymd) })
  }
  return out
}

export interface MissingReportItem {
  ktvId: string
  ktvName: string
  missingDays: string[]
}

export async function getMissingReports(dateStr?: string): Promise<MissingReportItem[]> {
  const datesToCheck = buildMissingReportDatesVN(dateStr)
  if (datesToCheck.length === 0) return []

  const dateStrs = datesToCheck.map(d => d.ymd)

  // Tải song song ngày nghỉ lễ & danh sách KTV đang hoạt động
  const [{ data: ngayNghiList }, { data: ktvs }] = await Promise.all([
    supabaseAdmin.from('soct_ngay_nghi').select('ngay').in('ngay', dateStrs),
    supabaseAdmin.from('soct_users').select('id, full_name').eq('role', 'ktv').eq('is_active', true),
  ])

  const ngayNghiSet = new Set((ngayNghiList || []).map(n => n.ngay as string))
  const validDates = datesToCheck.filter(d => !ngayNghiSet.has(d.ymd))
  if (validDates.length === 0 || !ktvs || ktvs.length === 0) return []

  const validDateStrs = validDates.map(d => d.ymd)
  const minD = validDateStrs.reduce((a, b) => (a < b ? a : b))
  const maxD = validDateStrs.reduce((a, b) => (a > b ? a : b))

  // Tải song song trạng thái nộp, nghỉ phép cả ngày đã duyệt, và phiếu công việc thật (nguon IS NULL)
  const [{ data: submitted }, { data: leaves }, { data: jobs }] = await Promise.all([
    supabaseAdmin
      .from('soct_trang_thai_bao_cao')
      .select('ktv_id, ngay_bao_cao')
      .in('ngay_bao_cao', validDateStrs)
      .eq('da_nop', true),
    supabaseAdmin
      .from('soct_nghi_phep')
      .select('user_id, tu_ngay, den_ngay')
      .eq('trang_thai', 'da_duyet')
      .eq('buoi', 'ca_ngay')
      .lte('tu_ngay', maxD)
      .gte('den_ngay', minD),
    supabaseAdmin
      .from('soct_cong_viec')
      .select('id, ngay, ktv_id, ktv2_id, counter, ghi_chu_ktv')
      .in('ngay', validDateStrs)
      .in('ket_qua', ['Hoàn thành', 'Đang làm', 'Chưa hoàn thành'])
      .is('nguon', null),
  ])

  const submittedSet = new Set((submitted || []).map(s => `${s.ktv_id}_${s.ngay_bao_cao}`))

  const leaveSet = new Set<string>()
  for (const lv of leaves || []) {
    for (const d of validDates) {
      if (d.ymd >= lv.tu_ngay && d.ymd <= lv.den_ngay) {
        leaveSet.add(`${lv.user_id}_${d.ymd}`)
      }
    }
  }

  const missingReports: MissingReportItem[] = []
  for (const ktv of ktvs) {
    const missingDays: string[] = []
    for (const d of validDates) {
      if (leaveSet.has(`${ktv.id}_${d.ymd}`)) continue
      const hasSubmitted = submittedSet.has(`${ktv.id}_${d.ymd}`)
      const ktvJobs = (jobs || []).filter(j =>
        j.ngay === d.ymd && (j.ktv_id === ktv.id || j.ktv2_id === ktv.id)
      )
      const hasEmptyReport = ktvJobs.some(j => !j.ghi_chu_ktv || !String(j.ghi_chu_ktv).trim())

      if (!hasSubmitted) {
        missingDays.push(d.label)
      } else if (hasEmptyReport) {
        missingDays.push(`${d.label} (chưa báo ca máy)`)
      }
    }

    if (missingDays.length > 0) {
      missingReports.push({ ktvId: ktv.id, ktvName: ktv.full_name, missingDays })
    }
  }

  return missingReports
}
