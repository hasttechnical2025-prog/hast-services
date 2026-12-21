import {
  aggVatTu,
  calcInvoiceTotals,
  lineMath,
  tenHangKeToan,
  type InvoiceTotals,
} from '@/lib/invoice-math'
import { todayIsoVN } from '@/lib/bao-tri'

// Thông tin NGƯỜI BÁN mặc định trên hóa đơn (dùng khi admin chưa nhập config hd_ban_*).
// Lấy từ mẫu hóa đơn M-invoice (CTCP Siêu Thanh Hà Nội). Admin sửa ở Cài đặt hệ thống.
export const HD_BAN_DEFAULT = {
  ten: 'CÔNG TY CỔ PHẦN SIÊU THANH HÀ NỘI',
  mst: '0100233103',
  dia_chi: 'Số 5, phố Nguyễn Ngọc Vũ, Phường Thanh Xuân, Thành phố Hà Nội, Việt Nam',
  dien_thoai: '02438223888',
  email: 'sieuthanh@sieuthanh.com.vn',
  stk1: '0671100009007 - Ngân hàng TMCP Quân Đội - Chi nhánh Hoàn Kiếm',
  stk2: '0011000025298 - Ngân hàng TMCP Ngoại thương Việt Nam – Chi nhánh SGD',
}

export type VatTu = {
  id: string
  ma_hang: string
  so_luong: number
  don_gia: number
  vat: number
  thanh_tien: number
  hoa_don: boolean
  da_tra: boolean
  ten_hang_hd?: string | null // tên ghi đè cho riêng dòng phiếu
  ten_hd?: string // tên hiển thị đã giải quyết ưu tiên (server tính)
  thu_tu?: number // thứ tự dòng (kéo-thả sắp xếp ở cột "Chờ lên hóa đơn")
  don_vi_tinh?: string | null // ĐVT (Tháng/Bản/Chiếc… cho phiếu Thuê/CPC; mặc định "Cái")
  soct_kho_hang: { ten_hang: string } | null
}

export type Customer = {
  id: string
  ten_khach_hang: string
  loai_hd?: string | null
  dia_chi: string
  ma_so_thue: string | null
  email_ke_toan: string | null
  ma_khach_cum: string | null
  soct_khach_cum?: {
    ten_khach_hang: string
    dia_chi: string | null
    ma_so_thue: string | null
    ma_qhns: string | null
    email_ke_toan: string | null
  } | null
}

export type Ticket = {
  id: string
  ngay: string
  ma_may: string
  id_khach_hang: string
  loai_cong_viec: string
  km: number
  ket_qua: string
  report: string | null
  ghi_chu: string
  mien_phi?: boolean // phiếu xuất MIỄN PHÍ (MF) — vật tư máy thuê/CPC
  ktv_id: string | null
  ktv2_id: string | null
  so_luong: number
  created_by: string
  da_nop_phieu: boolean
  trang_thai_hd: 'Chờ xuất HĐ' | 'Đang xử lý HĐ' | 'Đã lên hóa đơn' | 'Đã thanh toán'
  so_hoa_don: string | null
  ngay_xuat_hd?: string | null
  thanh_toan_luc?: string | null // mốc NGÀY THU (chuyển sang 'Đã thanh toán') — kỳ Cột 4 dựa vào đây
  ban_giao_kt_luc?: string | null // mốc office bàn giao kế toán (vào cột 2)
  so_tien_da_thu?: number // đã thu theo số hóa đơn (công nợ phải thu)
  dntt_luc?: string | null // lần xuất ĐNTT gần nhất (thời điểm)
  so_dntt?: string | null
  dntt_lan?: number // số lần đã xuất ĐNTT
  lam_tron?: number // khoản làm tròn tổng sau thuế (đồng, cho phép âm)
  tach_rieng?: boolean // (cũ) đẩy LẺ sang kế toán — thay bằng hd_lo; giữ để không vỡ phiếu cũ
  hd_lo?: string | null // "lô đẩy Kanban": các phiếu cùng 1 lần đẩy từ Công nợ -> 1 thẻ = 1 hóa đơn
  ten_khach_hd?: string | null // tên người mua ghi đè trên hóa đơn (bảng kê gộp Thuê/CPC = tên hợp đồng)
  nguon?: string | null // 'thue_cpc' | 'phi_bao_tri' = phiếu sinh từ billing (mỗi phiếu = 1 thẻ riêng)
  ly_do_tra?: string | null // lý do kế toán trả phiếu về Cột 1 (thiếu/sai thông tin lên HĐ)
  minvoice_luc?: string | null // lần xuất M-invoice gần nhất (NULL = chưa xuất) — chống xuất trùng
  minvoice_lan?: number // số lần đã xuất M-invoice
  nguoi_xuat?: { full_name: string } | null // người lập hóa đơn (kế toán bấm Hoàn tất)
  khoa_boi?: string | null // KHÓA Cột 1: user đang giữ phiếu (NULL=chưa khóa)
  khoa_luc?: string | null // thời điểm khóa (giờ VN) — chỉ tham khảo
  nguoi_tao?: { full_name: string } | null // người đẩy (created_by) — cho hộp xác nhận "phiếu đồng nghiệp"
  nguoi_khoa?: { full_name: string } | null // tên người đang khóa — cho tooltip/toast
  _co_mau?: boolean // khách có mẫu tên/giá đã lưu (để hiện nút "Áp mẫu khách")
  _co_gia_goc?: boolean // phiếu có bản chụp vật tư gốc trước khi sửa trên Kanban (mig 117)
  soct_khach_hang: Customer | null
  soct_users: { full_name: string } | null
  soct_chi_tiet_vat_tu: VatTu[]
}

export type GroupedCard = {
  id: string
  customer: Customer | null
  tickets: Ticket[]
  trang_thai_hd: string
}

// Thẻ nguồn KINH DOANH (lệnh xuất hàng) — shape SẠCH RIÊNG từ /api/admin/lenh-xuat?kanban=1.
export type KdLine = {
  stt: number
  ma_hang: string | null
  ten_hang: string | null
  ten_hang_hd: string | null
  dvt: string | null
  so_luong: number
  don_gia: number
  vat: number
  thanh_tien: number
}

export type KdTicket = {
  id: string
  nguon: 'lenh_xuat'
  so_lenh: string | null
  ngay: string
  so_hop_dong: string | null
  ten_khach_hang: string
  dia_chi: string | null
  ma_so_thue: string | null
  email_nhan_hd?: string | null
  nguoi_kinh_doanh_id: string | null
  nguoi_kd_ten: string
  trang_thai_hd: string
  so_hoa_don: string | null
  ngay_xuat_hd: string | null
  ly_do_tra: string | null
  ban_giao_kt_luc: string | null
  thanh_toan_luc: string | null
  tach_rieng: boolean
  lam_tron: number | null
  ten_khach_hd: string | null
  minvoice_luc: string | null
  minvoice_lan: number
  dntt_luc: string | null
  so_dntt: string | null
  dntt_lan: number
  lines: KdLine[]
  tong_truoc_vat: number
  tong_sau_vat: number
  da_thu: number
  cho_duyet: number
}

export type KdExportRow = {
  so_hoa_don: string
  ngay_xuat_hd: string | null
  ten_khach: string
  mst: string
  dia_chi: string
  so_lenh: string
  truoc_vat: number
  vat_rate: number | string
  tien_vat: number
  tong_sau_vat: number
  da_thu: number
  nguoi_lap: string
  so_dntt: string
  nv_kinh_doanh: string
}

export type InvSeller = {
  ten: string
  mst: string
  dia_chi: string
  dien_thoai: string
  email: string
  stk1: string
  stk2: string
}

export type InvBuyer = {
  ten: string
  dia_chi: string
  mst: string
  ma_qhns?: string
}

export type InvItem = {
  ten: string
  dvt: string
  so_luong: number
  don_gia: number
  vat: number
}

export type BankTx = {
  ngay: string
  so_tien: number
  nguoi: string
  nkey: string
  nd: string
  ref: string
  soHD: string
  tx_key: string
}

export type BankReconcileMatch = {
  kind: 'exact' | 'suggest'
  reason: string
  pick: boolean
  tx: BankTx
  khach: string
  so_hoa_don: string
  id_cong_viec: string
  tong: number
  con: number
  xuat: string
  gap: number | null
}

export type BankReconcileResult = {
  bank: 'MB' | 'VCB'
  matches: BankReconcileMatch[]
  none: { tx: BankTx }[]
  skipped: number
  daDoiChieu: number
  total: number
}

export type FastPayResult = {
  moved: { hd: string; tien: number }[]
  partial: { hd: string; daThu: number; tong: number }[]
  over: { hd: string; daThu: number; tong: number }[]
  khacCount: number
  failed: { hd: string; reason: string }[]
  lumps: {
    khach: string
    tienSau: number
    hds: { hd: string | null; ngayXuat: string; con: number }[]
    tongCon: number
    tuNgay: string
    denNgay: string
  }[]
}

export function sellerFromCfg(cfg: Record<string, string>): InvSeller {
  return {
    ten: cfg.hd_ban_ten || HD_BAN_DEFAULT.ten,
    mst: cfg.hd_ban_mst || HD_BAN_DEFAULT.mst,
    dia_chi: cfg.hd_ban_dia_chi || HD_BAN_DEFAULT.dia_chi,
    dien_thoai: cfg.hd_ban_dien_thoai || HD_BAN_DEFAULT.dien_thoai,
    email: cfg.hd_ban_email || HD_BAN_DEFAULT.email,
    stk1: cfg.hd_ban_stk1 || HD_BAN_DEFAULT.stk1,
    stk2: cfg.hd_ban_stk2 ?? HD_BAN_DEFAULT.stk2,
  }
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return ''
  const raw = String(s).slice(0, 10)
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

export function fmtVnd(x: number): string {
  return Math.round(x || 0).toLocaleString('vi-VN')
}

export function parseMoney(s: unknown): number {
  return Number(String(s ?? '').replace(/\D/g, '')) || 0
}

export function fmtMoneyInput(s: unknown): string {
  const n = String(s ?? '').replace(/\D/g, '')
  return n ? Number(n).toLocaleString('vi-VN') : ''
}

export function norm(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
}

// Parse ngày an toàn từ ô Excel (Date từ ExcelJS theo UTC, DD/MM/YYYY, YYYY-MM-DD, YYYY/MM/DD)
// -> trả 'YYYY-MM-DD' hoặc '' nếu không hợp lệ. Tránh lỗi lệch múi giờ hoặc cắt chuỗi sai dạng DD/MM/YYYY.
export function parseExcelIsoDate(raw: unknown): string {
  if (raw == null || raw === '') return ''
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return ''
    const y = raw.getUTCFullYear()
    const m = raw.getUTCMonth() + 1
    const d = raw.getUTCDate()
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  const s = String(raw).replace(/\s+/g, ' ').trim()
  if (!s) return ''

  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\b|$)/)
  if (dmy) {
    const day = Number(dmy[1])
    const month = Number(dmy[2])
    const year = Number(dmy[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
    return ''
  }

  const ymd = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]|$)/)
  if (ymd) {
    const year = Number(ymd[1])
    const month = Number(ymd[2])
    const day = Number(ymd[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
    return ''
  }

  return ''
}

// Số ngày kể từ ngày xuất hóa đơn (tính theo ngày lịch VN để không bị lệch lúc nửa đêm UTC).
export function daysSince(d: unknown, todayIso: string = todayIsoVN()): number | null {
  if (!d) return null
  const iso = parseExcelIsoDate(d) || String(d).slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const t = Date.parse(`${iso}T00:00:00Z`)
  const now = Date.parse(`${todayIso}T00:00:00Z`)
  if (Number.isNaN(t) || Number.isNaN(now)) return null
  return Math.max(0, Math.floor((now - t) / 86400000))
}

// Tổng khoản làm tròn của một nhóm phiếu (đồng, cho phép âm) — cộng vào tổng sau thuế.
export function cardLamTron(tickets: Ticket[]): number {
  return tickets.reduce((s, t) => s + (Number(t.lam_tron) || 0), 0)
}

// 1 nguồn chân lý tính tiền theo chuẩn từng dòng M-Invoice (aggVatTu + calcInvoiceTotals).
export function cardTotals(tickets: Ticket[], includeLamTron = true): InvoiceTotals {
  const allVt = tickets.flatMap((t) => t.soct_chi_tiet_vat_tu || [])
  return calcInvoiceTotals(aggVatTu(allVt), includeLamTron ? cardLamTron(tickets) : 0)
}

export function cardTong(tickets: Ticket[], includeLamTron = true): number {
  return cardTotals(tickets, includeLamTron).tong
}

// Các mức VAT thực thu (bỏ dòng đã trả về kho và dòng đơn giá <= 0).
export function cardVatRates(tickets: Ticket[]): number[] {
  const rates = new Set<number>()
  for (const t of tickets) {
    for (const v of t.soct_chi_tiet_vat_tu || []) {
      if (v.da_tra) continue
      if ((Number(v.don_gia) || 0) <= 0) continue
      rates.add(Number(v.vat) || 0)
    }
  }
  return [...rates].sort((a, b) => a - b)
}

// Thẻ ĐÃ XUẤT M-invoice = mọi phiếu trong thẻ đều có dấu minvoice_luc (xuất theo cả thẻ).
export function cardMinvoiceExported(tickets: Ticket[]): boolean {
  return tickets.length > 0 && tickets.every((t) => !!t.minvoice_luc)
}

// Thẻ CHỜ ĐỐI CHIẾU = đã xuất file nhưng CHƯA có số HĐ thật -> nuôi banner đếm + badge cảnh báo.
export function cardMinvoicePending(tickets: Ticket[]): boolean {
  return cardMinvoiceExported(tickets) && !tickets.some((t) => t.so_hoa_don)
}

// Số đơn hàng (khóa gom M-invoice) cho 1 thẻ = số phiếu ĐẦU (nhiều phiếu vẫn 1 khóa chung).
export function soDonHangCard(ts: Ticket[]): string {
  return ts[0]?.report || ts[0]?.id?.slice(0, 8) || ''
}

export function billKeyOf(t: Ticket | undefined): string {
  if (!t) return ''
  return t.soct_khach_hang?.ma_khach_cum ? `cum:${t.soct_khach_hang.ma_khach_cum}` : `may:${t.id_khach_hang}`
}

export function canSelectCard(card: GroupedCard): boolean {
  return !card.tickets.some((t) => t.nguon === 'thue_cpc' || t.nguon === 'phi_bao_tri')
}

export function isCardLocked(card: GroupedCard): boolean {
  return card.tickets.some((t) => !!t.khoa_boi)
}

export function cardKhachTen(card: GroupedCard): string {
  const t0 = card.tickets[0]
  const cum = t0?.soct_khach_hang?.soct_khach_cum
  return t0?.ten_khach_hd || (cum ? cum.ten_khach_hang || '' : t0?.soct_khach_hang?.ten_khach_hang || '') || 'Khách'
}

// Khóa gom nhóm 1 phiếu (legacy).
export function groupKeyOf(t: Ticket, respectTachRieng: boolean): string {
  if (t.nguon === 'thue_cpc' || t.nguon === 'phi_bao_tri') return `tc:${t.id}`
  if (respectTachRieng && t.tach_rieng) return `le:${t.id}`
  const cumId = t.soct_khach_hang?.ma_khach_cum
  return cumId ? `cum:${cumId}` : `may:${t.id_khach_hang}`
}

// Khóa gom theo LÔ ĐẨY (hd_lo).
export function groupKeyLo(t: Ticket, state: string): string {
  if (t.nguon === 'thue_cpc' || t.nguon === 'phi_bao_tri') return `tc:${t.id}`
  if (t.hd_lo) return `lo:${t.hd_lo}`
  return state === 'Chờ xuất HĐ' ? `solo:${t.id}` : groupKeyOf(t, true)
}

export function getColumnCards(colTickets: Ticket[], state: string): GroupedCard[] {
  const map = new Map<string, GroupedCard>()
  colTickets.forEach((t) => {
    const k = groupKeyLo(t, state)
    if (!map.has(k)) map.set(k, { id: k, customer: t.soct_khach_hang, tickets: [], trang_thai_hd: state })
    map.get(k)!.tickets.push(t)
  })
  return [...map.values()]
}

export function groupByHd(list: Ticket[], state: string): GroupedCard[] {
  const m = new Map<string, GroupedCard>()
  for (const t of list) {
    const key = t.so_hoa_don || `noHD:${t.id}`
    if (!m.has(key)) m.set(key, { id: `hd:${key}`, customer: t.soct_khach_hang, tickets: [], trang_thai_hd: state })
    m.get(key)!.tickets.push(t)
  }
  return [...m.values()]
}

// Kiểm tra hợp lệ trước khi GỘP thủ công các thẻ đã chọn ở Cột 1 (khớp lan can server).
export function checkSelectedCardsForGop(
  cards: GroupedCard[]
): { ok: true; ids: string[] } | { ok: false; error: string } {
  if (cards.some(isCardLocked)) {
    return { ok: false, error: 'Có thẻ đang khóa trong lựa chọn — bỏ chọn thẻ khóa rồi gộp lại.' }
  }
  if (cards.length < 2) {
    return { ok: false, error: 'Chọn ít nhất 2 thẻ để gộp.' }
  }
  const keys = [...new Set(cards.map((c) => billKeyOf(c.tickets[0])))]
  if (keys.length > 1) {
    return { ok: false, error: 'Các thẻ khác khách hàng — không gộp chung hóa đơn.' }
  }
  const vatRates = cardVatRates(cards.flatMap((c) => c.tickets))
  if (vatRates.length > 1) {
    return {
      ok: false,
      error: `Các thẻ đang có nhiều thuế suất VAT (${vatRates.map((v) => `${v}%`).join(', ')}) — 1 hóa đơn chỉ được 1 thuế suất, không gộp chung.`,
    }
  }
  return { ok: true, ids: cards.flatMap((c) => c.tickets.map((t) => t.id)) }
}

// Lập kế hoạch "Gộp toàn bộ theo khách" ở Cột 1: tự động TÁCH THEO MỨC VAT để cùng 1 khách có
// thẻ 8% và thẻ 10% sẽ gộp thành 2 lô riêng (không bị server từ chối). Bỏ qua thẻ khóa và thẻ đã trộn VAT.
export function planGopHetTheoKhach(cardsCol1: GroupedCard[]): {
  batches: GroupedCard[][]
  lockedCount: number
  mixedVatCount: number
} {
  const selectable = cardsCol1.filter(canSelectCard)
  const lockedCount = selectable.filter(isCardLocked).length
  let mixedVatCount = 0
  const groups = new Map<string, GroupedCard[]>()

  for (const c of selectable) {
    if (isCardLocked(c)) continue
    const rates = cardVatRates(c.tickets)
    if (rates.length > 1) {
      mixedVatCount++
      continue
    }
    const vatKey = rates.length === 1 ? String(rates[0]) : 'zero'
    const k = `${billKeyOf(c.tickets[0])}__vat:${vatKey}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(c)
  }

  const batches = [...groups.values()].filter((g) => g.length >= 2)
  return { batches, lockedCount, mixedVatCount }
}

// 32 cột đúng mẫu import M-invoice (Sheet1). GIỮ NGUYÊN thứ tự & chữ (kể cả lỗi chính tả gốc).
export const MINV_HEADERS = [
  'Ký hiệu(*)',
  'Số đơn hàng(*)',
  'Ngày hoá đơn(*)',
  'Đơn vị tiền tệ(*)',
  'Tên người mua',
  'Mã Người mua',
  'Tên đơn vị mua',
  'Mã số thuê',
  'Địa chỉ(*)',
  'HTTT(*)',
  'Email',
  'Tỷ giá(*)',
  'STK Người mua',
  'Ngân hàng Người mua',
  'Tính chất(*)',
  'Số thứ tự(*)',
  'Mã hàng',
  'Tên hàng(*)',
  'Đơn vị tính',
  'Số lượng',
  'Đơn giá',
  'Thành tiền trước thuế(*)',
  'PT chiết khấu',
  'Tiền CK',
  'Thuế(*)',
  'Tiền thuế(*)',
  'Tổng tiền(*)',
  'Căn cước công dân',
  'Mã đơn vị quan thệ ngân sách',
  'Số hộ chiếu',
  'Mã cửa hàng',
  'Tên cửa hàng',
]

// Dựng các dòng M-invoice cho MỘT hóa đơn (1 nhóm phiếu). Thông tin khách + ngày chỉ ở dòng đầu;
// Ký hiệu + Số đơn hàng ở mọi dòng (khóa gom). KHÔNG áp làm tròn (M-invoice tự tính, kthc sửa tay).
export function buildMinvoiceRows(
  tickets: Ticket[],
  kyHieu: string,
  ngayHD: Date,
  soDonHang: string
): (string | number | Date)[][] {
  const kh = tickets[0]?.soct_khach_hang
  const cum = kh?.soct_khach_cum
  const tenDonVi = tickets[0]?.ten_khach_hd || (cum ? cum.ten_khach_hang || '' : kh?.ten_khach_hang || '')
  const mst = (cum ? cum.ma_so_thue : kh?.ma_so_thue) || ''
  const diaChi = (cum ? cum.dia_chi : kh?.dia_chi) || ''
  const email = (cum ? cum.email_ke_toan : kh?.email_ke_toan) || ''
  const maQhns = (cum ? cum.ma_qhns : '') || ''
  const items = aggVatTu(tickets.flatMap((t) => t.soct_chi_tiet_vat_tu || []))

  return items.map((it, idx) => {
    const m = lineMath(it.so_luong, it.don_gia, it.vat)
    const row: (string | number | Date)[] = new Array(32).fill('')
    row[0] = kyHieu
    row[1] = soDonHang
    row[2] = ngayHD
    row[9] = 'TM/CK'
    if (idx === 0) {
      row[3] = 'VND'
      row[11] = 1
      row[6] = tenDonVi.toUpperCase()
      row[7] = mst
      row[8] = diaChi
      row[10] = email
      row[28] = maQhns
    }
    row[14] = 1
    row[15] = idx + 1
    row[16] = it.ma_hang
    row[17] = tenHangKeToan(it.ten_hang, it.ma_hang, it.ghepMa)
    row[18] = it.dvt || 'Cái'
    row[19] = it.so_luong
    row[20] = it.don_gia
    row[21] = m.thanhTien
    row[22] = 0
    row[23] = 0
    row[24] = Number(it.vat) || 0
    row[25] = m.tienThue
    row[26] = m.tong
    return row
  })
}
