// Trợ lý AI nội bộ.
// Kiến trúc 2 bước: (1) LLM phân loại câu hỏi -> chọn tool + rút tham số; (2) chạy
// query THẬT (không để AI tự tính); (3) LLM diễn đạt NGẮN dựa trên dữ liệu thật.
// => Con số luôn từ DB, AI chỉ diễn đạt.
//
// Loại A (tra theo mã hàng chính xác): tonKho, datHang.
// Loại B (khớp tên khách/địa chỉ qua resolver + alias): congNo, giamDinh, baoTri, thueCpc.

import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { canBaoTriThang, LOAI_HD_BAO_TRI } from '@/lib/bao-tri'
import { chotSoDate, counterStatus } from '@/lib/thue-cpc'
import { geminiJSON, geminiText } from './gemini'

export type ToolResult = { summary: string; rows: any[]; columns: { key: string; label: string }[] }

// Bỏ dấu + chữ thường để so khớp tiếng Việt không phân biệt hoa/thường/dấu.
const norm = (s: any) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim()
const fmtVnd = (x: any) => (Math.round(Number(x) || 0)).toLocaleString('vi-VN')

// Từ dừng (bỏ khi tách từ khóa tìm hàng) — để "mực máy c227i" -> [muc, c227i].
// Lưu ý: KHÔNG cho "muc" vào đây vì trùng chuẩn hóa với "mực" (toner).
// 'cum' (cụm) + 'bo' (bộ): từ chỉ cụm/bộ, thường là filler ("cụm trống", "bộ mực") mà tên hàng
// trong kho không nhất thiết có -> bỏ để khớp theo từ khóa còn lại (loại + model). Giống 'hop' (hộp).
const KHO_STOP = new Set(['may', 'cua', 'cai', 'chiec', 'hop', 'con', 'bao', 'nhieu', 'la', 'ma', 'nao', 'cho', 'co', 'nhu', 'the', 'gi', 'o', 'va', 'bang', 'muon', 'hoi', 'thi', 'hang', 'cum', 'bo'])

// Tìm mặt hàng: theo MÃ chính xác trước; không có thì tách từ khóa và khớp TẤT CẢ
// trên (mã + tên + model). => "mực c227i", "trống c301i", "cụm sấy 6120" đều ra.
async function findKhoItems(query: string): Promise<any[]> {
  const raw = (query || '').trim()
  if (!raw) return []
  const sel = 'ma_hang, ten_hang, model, hang, ton_kho'
  const exact = await supabaseAdmin.from('soct_kho_hang').select(sel).eq('ma_hang', raw)
  if (exact.data && exact.data.length) return exact.data
  const tokens = norm(raw).split(/[^a-z0-9]+/).filter(t => t.length >= 2 && !KHO_STOP.has(t))
  if (!tokens.length) return []
  // Model Konica hay gõ kèm "C" (c301i) nhưng lưu "301i" -> cho phép bỏ "C" khi là c+số.
  // hayNS = chuỗi bỏ hết dấu cách/ký tự để "im2500" (gõ liền) khớp "IM 2500" (lưu có cách).
  const tokenHit = (hay: string, hayNS: string, t: string) =>
    hay.includes(t) || hayNS.includes(t) || (/^c\d/.test(t) && (hay.includes(t.slice(1)) || hayNS.includes(t.slice(1))))
  const all = await selectAll((from, to) => supabaseAdmin.from('soct_kho_hang').select(sel).range(from, to))
  return (all as any[]).filter(it => {
    const hay = norm(it.ma_hang) + ' ' + norm(it.ten_hang) + ' ' + norm(it.model)
    const hayNS = hay.replace(/[^a-z0-9]+/g, '')
    return tokens.every(t => tokenHit(hay, hayNS, t))
  }).slice(0, 40)
}

// ===== Tool A1: Tồn kho theo mã hàng / mô tả + model =====
async function tonKho(maHang: string): Promise<ToolResult> {
  const q = (maHang || '').trim()
  const columns = [{ key: 'ma_hang', label: 'Mã hàng' }, { key: 'ten_hang', label: 'Tên hàng' }, { key: 'model', label: 'Model' }, { key: 'ton_kho', label: 'Tồn kho' }]
  if (!q) return { summary: 'Thiếu mã hàng / mô tả.', rows: [], columns }
  const rows = await findKhoItems(q)
  const summary = rows.length === 0 ? `Không tìm thấy mặt hàng nào khớp "${q}".`
    : rows.map((d: any) => `${d.ma_hang} (${d.ten_hang || ''}${d.model ? ', model ' + d.model : ''}): tồn kho ${d.ton_kho}`).join('; ')
  return { summary, rows, columns }
}

// ===== Tool A2: Đặt hàng theo mã hàng / mô tả + model =====
async function datHang(maHang: string): Promise<ToolResult> {
  const q = (maHang || '').trim()
  const columns = [
    { key: 'ma_hang', label: 'Mã hàng' }, { key: 'so_don_hang', label: 'Số đơn' }, { key: 'ngay_dat', label: 'Ngày đặt' },
    { key: 'sl_dat', label: 'SL đặt' }, { key: 'da_nhan', label: 'Đã về' },
    { key: 'con_lai', label: 'Còn lại' }, { key: 'trang_thai', label: 'Trạng thái' },
  ]
  if (!q) return { summary: 'Thiếu mã hàng / mô tả.', rows: [], columns }
  // Giải mô tả -> danh sách mã hàng, rồi tra đơn đặt của các mã đó.
  const codes = (await findKhoItems(q)).map((i: any) => i.ma_hang)
  if (codes.length === 0) return { summary: `Không tìm thấy mặt hàng nào khớp "${q}".`, rows: [], columns }

  const sel = 'id, ma_hang, sl_dat, hoan_thanh, soct_dat_hang ( so_don_hang, ngay_dat, nha_cung_cap, da_dat ), soct_hang_ve_dot ( so_luong_nhan )'
  const { data: cts } = await supabaseAdmin.from('soct_dat_hang_ct').select(sel).in('ma_hang', codes)
  const rows = (cts || []).map((c: any) => {
    const nhan = (c.soct_hang_ve_dot || []).reduce((s: number, v: any) => s + (Number(v.so_luong_nhan) || 0), 0)
    const dat = Number(c.sl_dat) || 0
    return {
      ma_hang: c.ma_hang, so_don_hang: c.soct_dat_hang?.so_don_hang || '—', ngay_dat: c.soct_dat_hang?.ngay_dat || '',
      sl_dat: dat, da_nhan: nhan, con_lai: Math.max(0, dat - nhan),
      trang_thai: c.hoan_thanh ? 'Đã về đủ' : (nhan > 0 ? 'Về một phần' : (c.soct_dat_hang?.da_dat ? 'Chưa về' : 'Đơn nháp')),
    }
  }).sort((a: any, b: any) => String(b.ngay_dat).localeCompare(String(a.ngay_dat)))
  const summary = rows.length === 0 ? `Mặt hàng khớp (${codes.join(', ')}) nhưng chưa có đơn đặt nào.`
    : rows.map((r: any) => `${r.ma_hang} - đơn ${r.so_don_hang} (đặt ${r.ngay_dat}): đặt ${r.sl_dat}, đã về ${r.da_nhan}, còn ${r.con_lai} — ${r.trang_thai}`).join('; ')
  return { summary, rows, columns }
}

// ===== Tool A3: Liệt kê ĐƠN đặt hàng theo THÁNG và/hoặc NHÀ CUNG CẤP, kèm hàng chưa về =====
async function donHang(thang: string, nhaCungCap: string, tinhTrang: string): Promise<ToolResult> {
  const columns = [
    { key: 'so_don_hang', label: 'Số đơn' }, { key: 'ngay_dat', label: 'Ngày đặt' },
    { key: 'nha_cung_cap', label: 'Nhà cung cấp' }, { key: 'so_dong', label: 'Số dòng' },
    { key: 'con_lai', label: 'Dòng chưa về' }, { key: 'trang_thai', label: 'Trạng thái' },
  ]
  const ncc = norm(nhaCungCap || '')
  const chuaVe = tinhTrang === 'chua_ve' || tinhTrang === 'chua_xong'
  // Có lọc nhà cung cấp -> tra MỌI tháng; không có -> mặc định tháng hiện tại.
  const th = /^\d{4}-\d{2}$/.test(thang || '') ? thang : (ncc ? '' : new Date().toISOString().slice(0, 7))

  const sel = 'id, so_don_hang, ngay_dat, nha_cung_cap, da_dat, hoan_thanh, soct_dat_hang_ct ( ma_hang, sl_dat, hoan_thanh, soct_hang_ve_dot ( so_luong_nhan ) )'
  const data = await selectAll((from, to) => {
    let q = supabaseAdmin.from('soct_dat_hang').select(sel)
    if (th) {
      const [y, m] = th.split('-').map(Number)
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
      q = q.gte('ngay_dat', `${th}-01`).lt('ngay_dat', next)
    }
    return q.order('ngay_dat', { ascending: false }).range(from, to)
  })

  let list = data as any[]
  if (ncc) list = list.filter(d => norm(d.nha_cung_cap).includes(ncc))

  const mapped = list.map((d: any) => {
    const cts = d.soct_dat_hang_ct || []
    let conLaiDong = 0
    const thieu: string[] = []
    for (const c of cts) {
      const nhan = (c.soct_hang_ve_dot || []).reduce((s: number, v: any) => s + (Number(v.so_luong_nhan) || 0), 0)
      const con = Math.max(0, (Number(c.sl_dat) || 0) - nhan)
      if (con > 0) { conLaiDong++; thieu.push(`${c.ma_hang} (còn ${con})`) }
    }
    return {
      so_don_hang: d.so_don_hang || '—', ngay_dat: d.ngay_dat || '', nha_cung_cap: d.nha_cung_cap || '—',
      so_dong: cts.length, con_lai: conLaiDong,
      trang_thai: d.hoan_thanh ? 'Đã về đủ' : (d.da_dat ? 'Đã đặt (chờ về)' : 'Nháp'),
      _thieu: thieu,
    }
  })

  const rows = chuaVe ? mapped.filter(r => r.con_lai > 0) : mapped
  const scope = ncc ? `nhà cung cấp "${nhaCungCap}"` : (th ? `tháng ${th}` : 'các đơn đặt')
  const summary = rows.length === 0
    ? (chuaVe ? `Không còn đơn hàng nào${ncc ? ' của ' + scope : th ? ' ' + scope : ''} chưa về (đã về đủ hoặc không có đơn).`
      : `Không có đơn đặt hàng nào (${scope}).`)
    : `${scope}${chuaVe ? ' — còn hàng chưa về' : ''}: ${rows.length} đơn — ${rows.map((r: any) => `${r.so_don_hang} (${r.ngay_dat}, ${r.nha_cung_cap}${r.con_lai > 0 ? `, còn ${r.con_lai} dòng chưa về: ${r._thieu.join(', ')}` : `, ${r.trang_thai}`})`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Resolver: dựng danh sách "từ khóa" tìm khách (kèm mở rộng alias) =====
// Từ quá chung, bỏ khi tách để không làm loãng phép khớp.
// "phong": người dùng hay thêm "phòng 205 / phòng tccb" nhưng bản ghi có thể ghi "P.205",
// "TCCB"… -> coi "phong" là từ đệm, chỉ khớp phần định danh (số phòng / tên đơn vị).
const KH_STOP = new Set(['cua', 'tai', 'va', 'la', 'cho', 'o', 'phong'])
const tokenize = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(t => t.length >= 2 && !KH_STOP.has(t))
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// MÃ MÁY: người dùng luôn gõ CHÍNH XÁC -> khớp tuyệt đối.
// (Trước đây khớp chuỗi con nên "958" ăn nhầm 35958/12958... -> sai khách.)
const maMayEq = (maMayDb: any, q: string) => !!q && norm(maMayDb) === norm(q)

// MODEL: người dùng hay nói thiếu tiền tố (bizhub / DCIV / DCV / Apeos...) -> chỉ cần
// mọi từ người dùng nói đều nằm trong model. "958" khớp "bizhub 958"; "c301i" khớp "301i".
const modelHitOne = (mts: string[], q: string) => {
  const qts = tokenize(q)
  if (qts.length === 0) return false
  return qts.every(qt => mts.some(mt => mt.includes(qt) || (/^c\d/.test(qt) && mt.includes(qt.slice(1)))))
}
// Hỗ trợ HỎI NHIỀU MODEL nối bằng "và / hoặc / , / /" ("máy 4570 và 5570") -> khớp nếu
// MỘT nhóm khớp trọn (mỗi máy chỉ thuộc 1 model, nên phải OR chứ không AND).
const modelHit = (modelDb: any, q: string) => {
  const mts = tokenize(String(modelDb || ''))
  if (mts.length === 0) return false
  const groups = norm(q).split(/\s+(?:va|hoac|hay)\s+|\s*[,;/&]\s*/).map(s => s.trim()).filter(Boolean)
  const cands = groups.length ? groups : [q]
  return cands.some(g => modelHitOne(mts, g))
}

// Bộ biệt danh, nạp 1 lần rồi cache ngắn (dùng cho CẢ câu hỏi lẫn dữ liệu).
let _alias: { map: Map<string, string>, re: RegExp | null, at: number } = { map: new Map(), re: null, at: 0 }

/** Xóa cache biệt danh ngay khi admin thêm/sửa/xóa để câu hỏi tiếp theo nhận luôn. */
export function clearAliasCache(): void {
  _alias = { map: new Map(), re: null, at: 0 }
}

async function loadAliases(): Promise<void> {
  if (_alias.re !== null && Date.now() - _alias.at < 60_000) return
  const { data } = await supabaseAdmin.from('soct_alias').select('tu_khoa, mo_rong')
  const map = new Map<string, string>()
  for (const a of (data || []) as any[]) {
    const k = norm(a.tu_khoa), v = norm(a.mo_rong)
    // CHỈ nhận chiều VIẾT TẮT -> ĐẦY ĐỦ (mở rộng phải DÀI HƠN). Nhờ vậy dòng ngược
    // chiều (VD "trung ương -> tw") bị bỏ qua, không triệt tiêu dòng "tw -> trung ương".
    if (k && v && v.length > k.length) map.set(k, v)
  }
  // Cụm dài khớp trước ("ngan hang nn" trước "nn")
  const keys = [...map.keys()].sort((a, b) => b.length - a.length)
  const re = keys.length ? new RegExp(`(^|[^a-z0-9])(${keys.map(escapeRe).join('|')})(?=[^a-z0-9]|$)`, 'g') : null
  _alias = { map, re, at: Date.now() }
}

// Chuẩn hóa biệt danh trên chuỗi ĐÃ norm(). Thay MỘT LƯỢT duy nhất (phần vừa thay
// không bị quét lại) -> không lặp vòng, kết quả ổn định.
function expandAlias(normed: string): string {
  const { re, map } = _alias
  if (!re) return normed
  re.lastIndex = 0
  return normed.replace(re, (_m, pre, k) => pre + (map.get(k) || k))
}

// Trả về DANH SÁCH CỤM TỪ, mỗi cụm là mảng token. Khớp = ĐỦ MỌI token trong MỘT cụm.
// MẤU CHỐT: biệt danh được áp cho CẢ HAI PHÍA (câu hỏi ở đây, dữ liệu trong hitAny).
// Dữ liệu thực tế viết lai đủ kiểu ("Văn phòng TW Đảng" = vp đủ chữ nhưng tw vẫn tắt);
// chỉ chuẩn hóa phía câu hỏi thì không bao giờ khớp nổi -> phải quy cả hai về một dạng.
async function buildTerms(khach: string, khachMoRong: string, diaChi: string): Promise<string[][]> {
  const raws = [khach, khachMoRong, diaChi].map(s => norm(s)).filter(Boolean)
  if (raws.length === 0) return []
  await loadAliases()
  const cands = new Set<string>()
  for (const r of raws) {
    const ex = expandAlias(r)
    cands.add(ex)
    // Tách theo dấu phẩy -> mỗi mảnh là một cụm khớp RIÊNG. Người dùng hay kèm ngữ cảnh
    // rộng ("phòng tccb, công an hà nội") mà bản ghi chỉ có "Phòng TCCB" -> vẫn khớp được.
    for (const part of ex.split(/\s*,\s*/)) { const p = part.trim(); if (p && p !== ex) cands.add(p) }
  }
  return [...cands].map(tokenize).filter(t => t.length > 0)
}
// Khớp nếu có ÍT NHẤT MỘT cụm mà MỌI token của cụm đó đều xuất hiện (sau khi
// dữ liệu cũng được chuẩn hóa biệt danh y hệt câu hỏi).
const hitAny = (hay: string, terms: string[][]) => {
  if (terms.length === 0) return false
  const h = expandAlias(hay)
  return terms.some(ts => ts.every(t => h.includes(t)))
}

// ===== Tool B1: Công nợ theo khách/cụm =====
async function congNo(terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'don_vi', label: 'Đơn vị' }, { key: 'so_phieu', label: 'Số phiếu' }, { key: 'tong_tien', label: 'Tổng (chưa VAT)' }]
  if (terms.length === 0) return { summary: 'Chưa xác định được khách hàng cần tra.', rows: [], columns }

  const list = await selectAll((from, to) => supabaseAdmin
    .from('soct_cong_viec')
    .select(`id, report, trang_thai_hd, id_khach_hang,
      soct_khach_hang ( ten_khach_hang, dia_chi, ma_khach_cum, soct_khach_cum ( ten_khach_hang ) ),
      soct_chi_tiet_vat_tu ( so_luong, don_gia )`)
    .not('report', 'is', null).neq('report', '').neq('trang_thai_hd', 'Đã lên hóa đơn')
    .range(from, to))

  // Gom theo cụm/điểm máy giống giao diện Công nợ; chỉ giữ ticket khớp từ khóa.
  const groups = new Map<string, { don_vi: string; so_phieu: number; tong_tien: number }>()
  for (const t of list as any[]) {
    const kh = t.soct_khach_hang; const cum = kh?.soct_khach_cum
    const hay = norm(kh?.ten_khach_hang) + ' ' + norm(kh?.dia_chi) + ' ' + norm(cum?.ten_khach_hang)
    if (!hitAny(hay, terms)) continue
    const key = cum ? `cum:${kh.ma_khach_cum}` : `may:${t.id_khach_hang}`
    const ten = cum ? (cum.ten_khach_hang || '—') : (kh?.ten_khach_hang || '—')
    if (!groups.has(key)) groups.set(key, { don_vi: ten, so_phieu: 0, tong_tien: 0 })
    const g = groups.get(key)!
    g.so_phieu += 1
    g.tong_tien += (t.soct_chi_tiet_vat_tu || []).reduce((s: number, v: any) => s + (Number(v.don_gia) || 0) * (Number(v.so_luong) || 0), 0)
  }
  const rows = [...groups.values()].sort((a, b) => b.tong_tien - a.tong_tien).map(g => ({ ...g, tong_tien: fmtVnd(g.tong_tien) }))
  const total = [...groups.values()].reduce((s, g) => s + g.tong_tien, 0)
  const summary = rows.length === 0 ? 'Không tìm thấy công nợ nào khớp.'
    : `${rows.map(r => `${r.don_vi}: ${r.so_phieu} phiếu, ${r.tong_tien} đ (chưa VAT)`).join('; ')}. Tổng cộng: ${fmtVnd(total)} đ (chưa VAT).`
  return { summary, rows, columns }
}

// ===== Tool B2: Giám định chưa thay theo khách =====
async function giamDinh(terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'khach', label: 'Khách hàng' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'tinh_trang', label: 'Tình trạng' }, { key: 'bao_gia', label: 'Báo giá' }]
  if (terms.length === 0) return { summary: 'Chưa xác định được khách hàng cần tra.', rows: [], columns }

  const data = await selectAll((from, to) => supabaseAdmin
    .from('soct_giam_dinh')
    .select('id, ma_may, tinh_trang_may, da_bao_gia, ngay_giam_dinh, soct_khach_hang ( ten_khach_hang, dia_chi )')
    .eq('da_thay', false)
    .range(from, to))

  const rows = (data as any[])
    .filter(g => hitAny(norm(g.soct_khach_hang?.ten_khach_hang) + ' ' + norm(g.soct_khach_hang?.dia_chi) + ' ' + norm(g.ma_may), terms))
    .map(g => ({ khach: g.soct_khach_hang?.ten_khach_hang || '—', ma_may: g.ma_may || '—', tinh_trang: g.tinh_trang_may || '—', bao_gia: g.da_bao_gia ? 'Đã báo giá' : 'Chưa báo giá' }))
  const summary = rows.length === 0 ? 'Không có biên bản giám định nào chưa thay khớp khách này.'
    : `Có ${rows.length} máy giám định chưa thay: ${rows.map(r => `${r.ma_may} (${r.khach}) - ${r.tinh_trang} [${r.bao_gia}]`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B3: Bảo trì theo khách/nơi — liệt kê máy thuộc diện bảo trì + trạng thái tháng này =====
async function baoTri(terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'khach', label: 'Khách hàng' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'model', label: 'Model' }, { key: 'loai_hd', label: 'Loại HĐ' }, { key: 'trang_thai', label: 'Bảo trì tháng này' }]
  const thang = new Date().toISOString().slice(0, 7)

  if (terms.length === 0) {
    const customers = await selectAll((from, to) => supabaseAdmin
      .from('soct_khach_hang')
      .select('ma_may, ten_khach_hang, dia_chi, model, loai_hd, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang, tam_hoan_cum_tu_thang, tam_hoan_cum_den_thang')
      .range(from, to))
    const { data: btRecords } = await supabaseAdmin.from('soct_bao_tri').select('ma_may').eq('thang_nam', thang)
    const done = new Set((btRecords || []).map((r: any) => String(r.ma_may).toLowerCase()))

    const dien = (customers as any[]).filter(c => c.ma_may && LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim()))
    let totalCount = 0
    let doneCount = 0
    let pendingCount = 0

    dien.forEach(c => {
      if (canBaoTriThang(c, thang)) {
        totalCount++
        if (done.has(String(c.ma_may).toLowerCase())) {
          doneCount++
        } else {
          pendingCount++
        }
      }
    })

    const summary = `Để xem danh sách chi tiết các máy cần bảo trì hoặc chưa bảo trì, bạn vui lòng truy cập vào tab **Theo dõi máy > Bảo trì** trên thanh điều hướng.\n\nThống kê nhanh trong **tháng ${thang}**: Hệ thống có tổng cộng **${totalCount} máy** cần bảo trì, hiện tại đã hoàn thành **${doneCount} máy** và còn **${pendingCount} máy** chưa bảo trì.`
    return { summary, rows: [], columns }
  }

  const customers = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang')
    .select('ma_may, ten_khach_hang, dia_chi, model, loai_hd, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang, tam_hoan_cum_tu_thang, tam_hoan_cum_den_thang')
    .range(from, to))
  const { data: btRecords } = await supabaseAdmin.from('soct_bao_tri').select('ma_may').eq('thang_nam', thang)
  const done = new Set((btRecords || []).map((r: any) => String(r.ma_may).toLowerCase()))

  const matched = (customers as any[]).filter(c => c.ma_may && hitAny(norm(c.ten_khach_hang) + ' ' + norm(c.dia_chi), terms))
  const dien = matched.filter(c => LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim()))
  const rows = dien.map(c => {
    const tt = done.has(String(c.ma_may).toLowerCase()) ? 'Đã bảo trì'
      : canBaoTriThang(c, thang) ? 'Chưa bảo trì' : 'Không đến hạn tháng này'
    return { khach: c.ten_khach_hang || '—', ma_may: c.ma_may || '—', model: c.model || '—', loai_hd: c.loai_hd || '—', trang_thai: tt }
  })
  const chua = rows.filter(r => r.trang_thai === 'Chưa bảo trì').length

  let summary: string
  if (matched.length === 0) summary = 'Không tìm thấy khách/máy nào khớp.'
  else if (rows.length === 0) summary = `Tìm thấy ${matched.length} máy khớp nhưng KHÔNG máy nào thuộc diện bảo trì (không có hợp đồng bảo trì HĐBT/MF).`
  else summary = `Có ${rows.length} máy thuộc diện bảo trì (tháng ${thang}): ${rows.map(r => `${r.ma_may} (${r.khach}, ${r.loai_hd}) - ${r.trang_thai}`).join('; ')}. Trong đó ${chua} máy chưa bảo trì tháng này.`
  return { summary, rows, columns }
}

// ===== Tool B4: Máy thuê / CPC theo địa chỉ hoặc khách =====
async function thueCpc(terms: string[][], loai: string): Promise<ToolResult> {
  const columns = [{ key: 'khach', label: 'Khách hàng' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'model', label: 'Model' }, { key: 'loai_hd', label: 'Loại' }, { key: 'dia_chi', label: 'Địa chỉ' }]

  if (terms.length === 0) {
    const wanted = ['Máy thuê', 'Máy CPC'].includes(loai) ? [loai] : ['Máy thuê', 'Máy CPC']
    const { count } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id', { count: 'exact', head: true })
      .in('loai_hd', wanted)

    const totalCount = count || 0
    const typeLabel = loai === 'Máy thuê' ? 'máy thuê' : loai === 'Máy CPC' ? 'máy CPC' : 'máy thuê/CPC'

    const summary = `Để xem danh sách chi tiết toàn bộ các máy đang cho thuê, bạn vui lòng truy cập vào tab **Tài chính > Thuê / CPC** trên thanh điều hướng.\n\nThống kê nhanh: Hệ thống hiện đang quản lý tổng cộng **${totalCount} ${typeLabel}**.`
    return { summary, rows: [], columns }
  }

  const wanted = ['Máy thuê', 'Máy CPC'].includes(loai) ? [loai] : ['Máy thuê', 'Máy CPC']
  const customers = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang')
    .select('ma_may, ten_khach_hang, dia_chi, model, loai_hd')
    .in('loai_hd', wanted)
    .range(from, to))

  const rows = (customers as any[])
    .filter(c => hitAny(norm(c.ten_khach_hang) + ' ' + norm(c.dia_chi), terms))
    .map(c => ({ khach: c.ten_khach_hang || '—', ma_may: c.ma_may || '—', model: c.model || '—', loai_hd: c.loai_hd || '—', dia_chi: c.dia_chi || '—' }))
  const summary = rows.length === 0 ? 'Không tìm thấy máy thuê/CPC nào khớp.'
    : `Có ${rows.length} máy: ${rows.map(r => `${r.ma_may} - ${r.model} (${r.loai_hd}, ${r.khach}, ${r.dia_chi})`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B4b: Lấy counter máy thuê/CPC — cần lấy / quá hạn / khách đã lấy chưa =====
async function counter(tinhTrang: string, ngay: string, maMay: string, model: string, terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'khach', label: 'Khách hàng' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'loai_hd', label: 'Loại' }, { key: 'chot', label: 'Ngày chốt' }, { key: 'trang_thai', label: 'Trạng thái counter' }]
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
  const thang = vnNow.toISOString().slice(0, 7)
  const today = vnNow.toISOString().slice(0, 10)
  // Ngưỡng "sắp đến hạn" = ít nhất 5 ngày, mở tới CUỐI THÁNG để hợp câu "từ giờ đến cuối tháng".
  const [y, m] = thang.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const lead = Math.max(5, lastDay - vnNow.getUTCDate())
  // Ngưỡng chia kỳ máy chốt số (Cấu hình counter_chuyen_ky_ngay; mặc định 20).
  const { data: ckRow } = await supabaseAdmin.from('soct_cau_hinh').select('gia_tri').eq('khoa', 'counter_chuyen_ky_ngay').maybeSingle()
  const chuyenKyNgay = parseInt(ckRow?.gia_tri || '20') || 20

  const mays = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang')
    .select('id, ten_khach_hang, ma_may, model, loai_hd, chot_so_ngay, chot_so_cuoi_thang')
    .in('loai_hd', ['Máy thuê', 'Máy CPC'])
    .range(from, to))
  const { data: counters } = await supabaseAdmin
    .from('soct_thue_cpc_counter').select('id_khach_hang, so_bw, so_mau').eq('thang_nam', thang)
  const daNhapSet = new Set((counters || []).filter((c: any) => c.so_bw != null || c.so_mau != null).map((c: any) => c.id_khach_hang))

  const label = (st: any) => st.status === 'done' ? 'Đã nhập'
    : st.status === 'overdue' ? `Quá hạn ${st.days} ngày`
      : st.status === 'due_soon' ? (st.days === 0 ? 'Đến hạn hôm nay' : `Còn ${st.days} ngày`)
        : st.status === 'not_yet' ? `Chưa tới hạn (còn ${st.days} ngày)` : 'Chưa đặt ngày chốt'

  let list = (mays as any[]).map(mc => ({ ...mc, _st: counterStatus(chotSoDate(thang, mc.chot_so_ngay, mc.chot_so_cuoi_thang, chuyenKyNgay), daNhapSet.has(mc.id), today, lead) }))

  // Hỏi theo NGÀY CHỐT SỐ cụ thể ("máy nào cần lấy counter ngày 25")
  const day = /^\d{4}-\d{2}-\d{2}$/.test(ngay || '') ? parseInt(ngay.slice(8, 10), 10) : null
  const qMa = (maMay || '').trim(), qModel = (model || '').trim()

  if (qMa) list = list.filter(mc => maMayEq(mc.ma_may, qMa))
  if (qModel) list = list.filter(mc => modelHit(mc.model, qModel))
  if (terms.length) list = list.filter(mc => hitAny(norm(mc.ten_khach_hang), terms))

  if (day != null) {
    // Lọc đúng máy CHỐT SỐ vào ngày đó (cuối tháng tính là ngày cuối), và chỉ máy CHƯA nhập
    list = list.filter(mc => (mc.chot_so_ngay === day || (mc.chot_so_cuoi_thang && day === lastDay)) && mc._st.status !== 'done')
  } else if (!qMa && !qModel && terms.length === 0) {
    // Hỏi chung -> chỉ máy cần lấy: quá hạn (+ sắp đến hạn nếu không yêu cầu riêng "quá hạn").
    list = list.filter(mc => tinhTrang === 'qua_han' ? mc._st.status === 'overdue' : (mc._st.status === 'overdue' || mc._st.status === 'due_soon'))
  }
  // Có mã máy / khách cụ thể -> giữ nguyên mọi máy khớp kèm trạng thái (kể cả đã nhập)
  list.sort((a, b) => (a._st.status === 'overdue' ? 0 : 1) - (b._st.status === 'overdue' ? 0 : 1) || a._st.days - b._st.days)

  const chotLbl = (mc: any) => mc.chot_so_cuoi_thang ? 'Cuối tháng' : (mc.chot_so_ngay ? `Ngày ${mc.chot_so_ngay}` : '—')
  const rows = list.map(mc => ({ khach: mc.ten_khach_hang || '—', ma_may: mc.ma_may || '—', loai_hd: mc.loai_hd || '—', chot: chotLbl(mc), trang_thai: label(mc._st) }))
  const dayLbl = day != null ? ` chốt số ngày ${day}` : ''
  const summary = rows.length === 0
    ? ((qMa || terms.length) ? 'Không tìm thấy máy thuê/CPC nào khớp.' : `Không có máy thuê/CPC nào cần lấy counter${dayLbl} (tới ${today}).`)
    : `${rows.length} máy${dayLbl}: ${rows.map(r => `${r.ma_may} (${r.khach}, ${r.chot}) - ${r.trang_thai}`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B5: Thống kê / liệt kê công việc theo thời gian + loại việc + trạng thái + khách =====
async function congViec(ngay: string, thang: string, loaiViec: string, tinhTrang: string, terms: string[][]): Promise<ToolResult> {
  const columns = [
    { key: 'ngay', label: 'Ngày' }, { key: 'khach', label: 'Khách hàng' }, { key: 'ma_may', label: 'Mã máy' },
    { key: 'loai_cong_viec', label: 'Loại việc' }, { key: 'ket_qua', label: 'Trạng thái' }, { key: 'ktv', label: 'KTV' }, { key: 'report', label: 'Số phiếu' },
  ]
  const sel = 'id, ngay, loai_cong_viec, ket_qua, report, ma_may, soct_khach_hang ( ten_khach_hang, dia_chi ), soct_users!ktv_id ( full_name )'
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(ngay || '')
  const th = /^\d{4}-\d{2}$/.test(thang || '') ? thang : new Date().toISOString().slice(0, 7)
  const [y, m] = th.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`

  const data = await selectAll((from, to) => {
    let q = supabaseAdmin.from('soct_cong_viec').select(sel)
    if (isDay) q = q.eq('ngay', ngay)
    else q = q.gte('ngay', `${th}-01`).lt('ngay', next)
    if (loaiViec) q = q.ilike('loai_cong_viec', `%${loaiViec}%`)
    // chưa xong = chưa Hoàn thành; đã xong = Hoàn thành
    if (tinhTrang === 'chua_xong') q = q.neq('ket_qua', 'Hoàn thành')
    else if (tinhTrang === 'da_xong') q = q.eq('ket_qua', 'Hoàn thành')
    return q.order('ngay', { ascending: false }).range(from, to)
  })

  let list = data as any[]
  if (terms.length) list = list.filter(t => hitAny(norm(t.soct_khach_hang?.ten_khach_hang) + ' ' + norm(t.soct_khach_hang?.dia_chi) + ' ' + norm(t.ma_may), terms))
  const rows = list.map(t => ({
    ngay: t.ngay, khach: t.soct_khach_hang?.ten_khach_hang || '—', ma_may: t.ma_may || '—',
    loai_cong_viec: t.loai_cong_viec || '—', ket_qua: t.ket_qua || '—', ktv: t.soct_users?.full_name || '—', report: t.report || '—',
  }))
  const kyLabel = isDay ? `ngày ${ngay}` : `tháng ${th}`
  const loaiLabel = loaiViec ? ` loại "${loaiViec}"` : ''
  const ttLabel = tinhTrang === 'chua_xong' ? ' (chưa xong)' : tinhTrang === 'da_xong' ? ' (đã xong)' : ''
  const summary = rows.length === 0 ? `Không có phiếu công việc nào${loaiLabel}${ttLabel} trong ${kyLabel}.`
    : `${kyLabel}${loaiLabel}${ttLabel}: có ${rows.length} phiếu — ${rows.slice(0, 40).map(r => `${r.report} ${r.khach} (${r.loai_cong_viec}, ${r.ket_qua}${r.ma_may !== '—' ? ', máy ' + r.ma_may : ''})`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B6: Tra thông tin khách hàng / điểm máy theo tên =====
async function khachHang(terms: string[][], loai: string, maMay: string, model: string): Promise<ToolResult> {
  const columns = [{ key: 'khach', label: 'Khách hàng' }, { key: 'dia_chi', label: 'Địa chỉ' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'model', label: 'Model' }, { key: 'loai_hd', label: 'Loại HĐ' }]
  const qMa = (maMay || '').trim(), qModel = (model || '').trim()
  // Hỏi CHUNG CHUNG "xem thông tin khách / địa chỉ hóa đơn / MST ở đâu?" (không nêu khách cụ thể)
  // -> trả HƯỚNG DẪN điều hướng thay vì báo trượt.
  if (terms.length === 0 && !qMa && !qModel) return {
    summary: 'Thông tin khách hàng xem tại **Quản lý › Khách hàng**:\n'
      + '• Tab **Điểm máy** — địa chỉ, mã máy, model, loại HĐ, lịch bảo trì của từng điểm máy.\n'
      + '• Tab **Khách cụm** — **địa chỉ xuất hóa đơn, mã số thuế, email nhận hóa đơn** (gộp nhiều điểm máy về một đầu hóa đơn).\n'
      + 'Bạn cũng có thể gõ thẳng **tên khách** hoặc **mã máy** để tôi tra giúp (VD: "công ty A dùng máy gì", "địa chỉ của văn phòng B", "mã máy 36114 của khách nào").',
    rows: [], columns,
  }
  const customers = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang').select('ten_khach_hang, dia_chi, ma_may, model, hang, loai_hd').range(from, to))
  const qLoai = norm(loai || '')
  const rows = (customers as any[])
    .filter(c => terms.length === 0 || hitAny(norm(c.ten_khach_hang) + ' ' + norm(c.dia_chi) + ' ' + norm(c.ma_may) + ' ' + norm(c.model), terms))
    // "Mã máy 12345 của khách nào?" -> mã máy khớp CHÍNH XÁC; "máy 958" -> khớp model
    .filter(c => !qMa || maMayEq(c.ma_may, qMa))
    .filter(c => !qModel || modelHit(c.model, qModel))
    // Lọc thêm theo LOẠI HĐ nếu câu hỏi có nêu ("máy có HĐBT của khách X")
    .filter(c => !qLoai || norm(c.loai_hd).includes(qLoai))
    .map(c => ({ khach: c.ten_khach_hang || '—', dia_chi: c.dia_chi || '—', ma_may: c.ma_may || '—', model: c.model || '—', loai_hd: c.loai_hd || '—' }))
    .slice(0, 50)
  const loaiLbl = qLoai ? ` loại HĐ "${loai}"` : ''
  const summary = rows.length === 0 ? `Không tìm thấy máy/khách hàng nào khớp${loaiLbl}.`
    : `Có ${rows.length} kết quả${loaiLbl}: ${rows.map(r => `${r.khach} — ${r.dia_chi}${r.ma_may !== '—' ? ` (máy ${r.ma_may}, ${r.model}, ${r.loai_hd})` : ''}`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B7: Lịch sử thay vật tư — theo MÃ MÁY / MODEL / KHÁCH =====
async function vatTuMay(maMay: string, model: string, terms: string[][], ganNhat: string): Promise<ToolResult> {
  const columns = [{ key: 'ngay', label: 'Ngày' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'khach', label: 'Khách hàng' }, { key: 'vat_tu', label: 'Vật tư đã thay' }, { key: 'loai_cong_viec', label: 'Loại việc' }, { key: 'report', label: 'Số phiếu' }]
  const qMa = (maMay || '').trim(), qModel = (model || '').trim()
  if (!qMa && !qModel && terms.length === 0) return { summary: 'Chưa rõ máy / khách cần tra.', rows: [], columns }

  // Khoanh tập máy cần tra: mã máy (chính xác) / model (thiếu tiền tố vẫn khớp) / khách
  const customers = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang').select('ma_may, model, ten_khach_hang, dia_chi').range(from, to))
  let mays = (customers as any[]).filter(c => c.ma_may)
  if (qMa) mays = mays.filter(c => maMayEq(c.ma_may, qMa))
  if (qModel) mays = mays.filter(c => modelHit(c.model, qModel))
  if (terms.length) mays = mays.filter(c => hitAny(norm(c.ten_khach_hang) + ' ' + norm(c.dia_chi), terms))
  if (mays.length === 0) return { summary: 'Không tìm thấy máy / khách nào khớp yêu cầu.', rows: [], columns }

  const codes = [...new Set(mays.map(c => c.ma_may))]
  const khachByMa = new Map(mays.map(c => [c.ma_may, c.ten_khach_hang]))

  const sel = 'ngay, loai_cong_viec, report, ma_may, soct_chi_tiet_vat_tu ( so_luong, ma_hang, soct_kho_hang ( ten_hang ) )'
  const data = await selectAll((from, to) => supabaseAdmin.from('soct_cong_viec')
    .select(sel).in('ma_may', codes).order('ngay', { ascending: false }).range(from, to))

  const all = (data as any[])
    .filter(t => (t.soct_chi_tiet_vat_tu || []).length > 0)
    .map(t => ({
      ngay: t.ngay, ma_may: t.ma_may || '—', khach: khachByMa.get(t.ma_may) || '—',
      vat_tu: (t.soct_chi_tiet_vat_tu || []).map((v: any) => `${v.soct_kho_hang?.ten_hang || v.ma_hang}${(Number(v.so_luong) || 0) > 1 ? ' x' + v.so_luong : ''}`).join(', '),
      loai_cong_viec: t.loai_cong_viec || '—', report: t.report || '—',
    }))

  // Phân biệt "máy không có trong dữ liệu" vs "có máy nhưng chưa lần nào thay vật tư"
  if (all.length === 0) {
    return {
      summary: `Máy ${codes.slice(0, 5).join(', ')}${codes.length > 5 ? '…' : ''} có trong dữ liệu (${(data as any[]).length} phiếu) nhưng CHƯA phiếu nào kèm vật tư — tức chưa từng thay vật tư.`,
      rows: [], columns,
    }
  }

  // "gần nhất / lần gần nhất / mới nhất" -> chỉ 2 lần gần ngày hỏi nhất
  const rows = ganNhat === '1' ? all.slice(0, 2) : all.slice(0, 30)
  if (ganNhat === '1') {
    const a = rows[0]
    const summary = `Lần gần nhất: ngày ${a.ngay} — máy ${a.ma_may} (${a.khach}) thay ${a.vat_tu} [phiếu ${a.report}].`
      + (rows[1] ? ` Trước đó: ngày ${rows[1].ngay} thay ${rows[1].vat_tu} [phiếu ${rows[1].report}].` : '')
      + ` (Tổng cộng ${all.length} lần thay vật tư.)`
    return { summary, rows, columns }
  }
  const summary = `Có ${all.length} lần thay vật tư`
    + (all.length > rows.length ? ` (hiện ${rows.length} lần gần nhất)` : '')
    + `: ${rows.map(r => `${r.ngay} — máy ${r.ma_may} (${r.khach}): ${r.vat_tu} [phiếu ${r.report}]`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B8: Giá BÁN vật tư cho khách (lấy từ vật tư đã xuất trên phiếu) =====
async function giaBan(maHang: string, terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'ngay', label: 'Ngày' }, { key: 'khach', label: 'Khách hàng' }, { key: 'ten_hang', label: 'Vật tư' }, { key: 'so_luong', label: 'SL' }, { key: 'don_gia', label: 'Đơn giá' }, { key: 'vat', label: 'VAT%' }]
  const q = (maHang || '').trim()
  if (!q) return { summary: 'Chưa rõ vật tư cần tra giá.', rows: [], columns }

  const items = await findKhoItems(q)
  if (items.length === 0) return { summary: `Không tìm thấy mặt hàng nào khớp "${q}".`, rows: [], columns }
  const codes = items.map((i: any) => i.ma_hang)
  const tenByMa = new Map(items.map((i: any) => [i.ma_hang, i.ten_hang]))

  const data = await selectAll((from, to) => supabaseAdmin
    .from('soct_chi_tiet_vat_tu')
    .select('ma_hang, so_luong, don_gia, vat, soct_cong_viec ( ngay, soct_khach_hang ( ten_khach_hang, dia_chi ) )')
    .in('ma_hang', codes)
    .range(from, to))

  const banHet = (data as any[]).filter(v => (Number(v.don_gia) || 0) > 0)
  // Khớp theo CẢ tên khách lẫn địa chỉ (khách hay kèm cơ quan chủ quản ở địa chỉ).
  let list = banHet
  let khongDungKhach = false
  if (terms.length) {
    const loc = banHet.filter(v => hitAny(norm(v.soct_cong_viec?.soct_khach_hang?.ten_khach_hang) + ' ' + norm(v.soct_cong_viec?.soct_khach_hang?.dia_chi), terms))
    // Fallback: chưa từng bán cho đúng khách hỏi -> trả giá bán gần nhất cho khách khác
    // (mục đích tra giá tham khảo nội bộ), có ghi chú rõ để không hiểu nhầm.
    if (loc.length === 0 && banHet.length > 0) { khongDungKhach = true } else { list = loc }
  }
  list.sort((a, b) => String(b.soct_cong_viec?.ngay || '').localeCompare(String(a.soct_cong_viec?.ngay || '')))

  const rows = list.slice(0, 30).map(v => ({
    ngay: v.soct_cong_viec?.ngay || '', khach: v.soct_cong_viec?.soct_khach_hang?.ten_khach_hang || '—',
    ten_hang: tenByMa.get(v.ma_hang) || v.ma_hang, so_luong: Number(v.so_luong) || 0,
    don_gia: fmtVnd(v.don_gia), vat: Number(v.vat) || 0,
  }))
  const note = khongDungKhach ? ' (CHƯA thấy bán cho đúng khách được hỏi — đây là giá bán gần nhất cho khách khác, chỉ để tham khảo)' : ''
  const summary = rows.length === 0
    ? `Chưa có lần bán nào có giá cho "${q}"${terms.length ? ' với khách này' : ''}.`
    : `Giá bán gần nhất: ${rows[0].don_gia} đ (${rows[0].ngay}, ${rows[0].khach})${note}. ${rows.length} lần bán gần đây: ${rows.map(r => `${r.ngay} ${r.khach} - ${r.ten_hang} x${r.so_luong} @ ${r.don_gia} đ (VAT ${r.vat}%)`).join('; ')}.`
  return { summary, rows, columns }
}

// ===== Tool B9: Counter ĐÃ GHI của một máy (bảo trì + phiếu công việc + thuê/CPC) =====
async function counterMay(maMay: string, model: string, thang: string, terms: string[][]): Promise<ToolResult> {
  const columns = [{ key: 'ngay', label: 'Thời điểm' }, { key: 'ma_may', label: 'Mã máy' }, { key: 'model', label: 'Model' }, { key: 'khach', label: 'Khách hàng' }, { key: 'counter', label: 'Counter' }, { key: 'nguon', label: 'Nguồn' }]
  const qMa = (maMay || '').trim(), qModel = (model || '').trim()
  if (!qMa && !qModel && terms.length === 0) return { summary: 'Chưa rõ máy cần tra counter.', rows: [], columns }

  const customers = await selectAll((from, to) => supabaseAdmin
    .from('soct_khach_hang').select('id, ma_may, model, ten_khach_hang').range(from, to))
  const all = (customers as any[]).filter(c => c.ma_may)
  const byMa = qMa ? all.filter(c => maMayEq(c.ma_may, qMa)) : all
  const byModel = qModel ? all.filter(c => modelHit(c.model, qModel)) : all
  const byKh = terms.length ? all.filter(c => hitAny(norm(c.ten_khach_hang), terms)) : all
  const modelSet = new Set(byModel.map(c => c.id)), khSet = new Set(byKh.map(c => c.id))
  const mays = byMa.filter(c => modelSet.has(c.id) && khSet.has(c.id))

  // Không có máy nào thỏa hết -> nói rõ lệch ở đâu (đỡ tưởng trợ lý hỏng)
  if (mays.length === 0) {
    if (terms.length && byKh.length > 0) {
      const s = byKh.slice(0, 15).map(c => `${c.ma_may}${c.model ? ` (${c.model})` : ''}`).join(', ')
      const what = qModel ? `model "${qModel}"` : qMa ? `mã máy "${qMa}"` : ''
      return { summary: `Khách được hỏi có các máy: ${s}${what ? ` — không máy nào khớp ${what}` : ''}.`, rows: [], columns }
    }
    if (qMa && byMa.length > 0) {
      const s = byMa.slice(0, 5).map(c => `${c.ma_may} — ${c.ten_khach_hang}`).join('; ')
      return { summary: `Mã máy "${qMa}" thuộc: ${s} — không khớp phần còn lại của câu hỏi.`, rows: [], columns }
    }
    if (qModel && byModel.length > 0) {
      const s = byModel.slice(0, 8).map(c => `${c.ma_may} — ${c.ten_khach_hang}`).join('; ')
      return { summary: `Model "${qModel}" có ở: ${s} — không khớp phần còn lại của câu hỏi.`, rows: [], columns }
    }
    return { summary: `Không tìm thấy máy nào khớp${qMa ? ` mã máy "${qMa}"` : ''}${qModel ? ` model "${qModel}"` : ''}.`, rows: [], columns }
  }

  const codes = mays.map(c => c.ma_may)
  const ids = mays.map(c => c.id)
  const khachByMa = new Map(mays.map(c => [c.ma_may, c.ten_khach_hang]))
  const modelByMa = new Map(mays.map(c => [c.ma_may, c.model || '—']))
  const maById = new Map(mays.map(c => [c.id, c.ma_may]))

  const [bt, cv, tc] = await Promise.all([
    supabaseAdmin.from('soct_bao_tri').select('ma_may, thang_nam, counter').in('ma_may', codes).not('counter', 'is', null),
    supabaseAdmin.from('soct_cong_viec').select('ma_may, ngay, counter').in('ma_may', codes).not('counter', 'is', null),
    supabaseAdmin.from('soct_thue_cpc_counter').select('id_khach_hang, thang_nam, so_bw, so_mau').in('id_khach_hang', ids),
  ])

  const rows: any[] = []
  for (const r of (bt.data || []) as any[]) rows.push({ ngay: r.thang_nam, ma_may: r.ma_may, model: modelByMa.get(r.ma_may) || '—', khach: khachByMa.get(r.ma_may) || '—', counter: Number(r.counter).toLocaleString('vi-VN'), nguon: 'Bảo trì' })
  for (const r of (cv.data || []) as any[]) rows.push({ ngay: r.ngay, ma_may: r.ma_may, model: modelByMa.get(r.ma_may) || '—', khach: khachByMa.get(r.ma_may) || '—', counter: Number(r.counter).toLocaleString('vi-VN'), nguon: 'Phiếu công việc' })
  for (const r of (tc.data || []) as any[]) {
    const ma = maById.get(r.id_khach_hang) || '—'
    const parts = [r.so_bw != null ? `đen ${Number(r.so_bw).toLocaleString('vi-VN')}` : '', r.so_mau != null ? `màu ${Number(r.so_mau).toLocaleString('vi-VN')}` : ''].filter(Boolean)
    if (parts.length) rows.push({ ngay: r.thang_nam, ma_may: ma, model: modelByMa.get(ma) || '—', khach: khachByMa.get(ma) || '—', counter: parts.join(' / '), nguon: 'Thuê/CPC' })
  }
  rows.sort((a, b) => String(b.ngay).localeCompare(String(a.ngay)))

  // Hỏi 1 tháng cụ thể ("counter tháng 7 là bao nhiêu") -> lọc đúng tháng đó
  const th = /^\d{4}-\d{2}$/.test(thang || '') ? thang : ''
  const inThang = th ? rows.filter(r => String(r.ngay).startsWith(th)) : rows
  const thLbl = th ? ` tháng ${th}` : ''

  if (th && inThang.length === 0) {
    const gan = rows.slice(0, 5).map(r => `${r.ngay}: ${r.counter} [${r.nguon}]`).join('; ')
    return {
      summary: `Máy ${codes.slice(0, 3).join(', ')} chưa ghi counter${thLbl}.${gan ? ` Các lần ghi gần nhất: ${gan}.` : ' Máy này chưa ghi counter lần nào.'}`,
      rows: [], columns,
    }
  }

  const top = inThang.slice(0, 30)
  const summary = top.length === 0
    ? `Máy khớp (${codes.slice(0, 5).join(', ')}) nhưng chưa ghi counter lần nào.`
    : `Counter gần nhất${thLbl}: ${top[0].counter} (${top[0].ngay}, máy ${top[0].ma_may}, nguồn ${top[0].nguon}). Lịch sử: ${top.map(r => `${r.ngay} máy ${r.ma_may}: ${r.counter} [${r.nguon}]`).join('; ')}.`
  return { summary, rows: top, columns }
}

// ===== Tool B10: Tra cứu theo SỐ PHIẾU (report) — tổng tiền, đã lên hóa đơn chưa =====
async function phieu(soPhieu: string): Promise<ToolResult> {
  const columns = [
    { key: 'report', label: 'Số phiếu' }, { key: 'ngay', label: 'Ngày' }, { key: 'khach', label: 'Khách hàng' },
    { key: 'ma_may', label: 'Mã máy' }, { key: 'loai_cong_viec', label: 'Loại việc' }, { key: 'ktv', label: 'KTV' },
    { key: 'ket_qua', label: 'Trạng thái' }, { key: 'hoa_don', label: 'Hóa đơn' }, { key: 'tong_tien', label: 'Tổng (chưa VAT)' },
  ]
  const q = (soPhieu || '').replace(/\D/g, '').trim()
  if (!q) return { summary: 'Chưa rõ số phiếu cần tra.', rows: [], columns }

  const sel = `id, ngay, report, ma_may, loai_cong_viec, ket_qua, trang_thai_hd,
    soct_khach_hang ( ten_khach_hang ), soct_users!ktv_id ( full_name ),
    soct_chi_tiet_vat_tu ( ma_hang, so_luong, don_gia, vat, soct_kho_hang ( ten_hang ) )`
  const { data } = await supabaseAdmin.from('soct_cong_viec').select(sel).eq('report', q)
  const list = (data || []) as any[]
  if (list.length === 0) return { summary: `Không tìm thấy phiếu số "${q}". Kiểm tra lại số phiếu, hoặc tra trực tiếp trong **Sổ công tác › Giao việc** (ô tìm **Số phiếu**).`, rows: [], columns }

  const rows = list.map(j => {
    const vt = j.soct_chi_tiet_vat_tu || []
    const truocVat = vt.reduce((s: number, v: any) => s + (Number(v.don_gia) || 0) * (Number(v.so_luong) || 0), 0)
    const tienVat = vt.reduce((s: number, v: any) => s + (Number(v.don_gia) || 0) * (Number(v.so_luong) || 0) * (Number(v.vat) || 0) / 100, 0)
    return {
      report: j.report, ngay: j.ngay, khach: j.soct_khach_hang?.ten_khach_hang || '—', ma_may: j.ma_may || '—',
      loai_cong_viec: j.loai_cong_viec || '—', ktv: j.soct_users?.full_name || '—', ket_qua: j.ket_qua || '—',
      hoa_don: j.trang_thai_hd || 'Chưa hóa đơn',
      tong_tien: fmtVnd(truocVat),
      _truocVat: truocVat, _sauVat: truocVat + tienVat,
      _vt: vt.map((v: any) => `${v.soct_kho_hang?.ten_hang || v.ma_hang} x${Number(v.so_luong) || 0} @ ${fmtVnd(v.don_gia)} đ`).join(', '),
    }
  })

  const summary = rows.map(r =>
    `Phiếu ${r.report} (ngày ${r.ngay}, khách ${r.khach}, máy ${r.ma_may}, ${r.loai_cong_viec}, KTV ${r.ktv}): `
    + `trạng thái việc "${r.ket_qua}", hóa đơn "${r.hoa_don}", tổng tiền ${fmtVnd(r._truocVat)} đ chưa VAT `
    + `(${fmtVnd(r._sauVat)} đ đã gồm VAT).${r._vt ? ` Vật tư: ${r._vt}.` : ' Phiếu không có vật tư.'}`
  ).join(' ')
  return { summary, rows, columns }
}

// ===== Orchestration =====
const CLASSIFY_SYSTEM = `Bạn là bộ phân loại câu hỏi cho phần mềm quản lý dịch vụ máy photocopy (tiếng Việt).
Chọn 1 công cụ và rút tham số:
- tonKho: hỏi TỒN KHO / còn bao nhiêu, HOẶC hỏi MÃ HÀNG của một vật tư/bộ phận. Vật tư có thể nêu bằng MÃ (S6704G) hoặc MÔ TẢ kèm model máy (VD "mực c227i", "trống máy c301i", "cụm sấy 6120", "hộp mực thải máy 6120"). -> điền ma_hang = NGUYÊN cụm mô tả/mã người dùng nói (giữ cả tên bộ phận lẫn model).
- datHang: hỏi ĐẶT HÀNG đã về chưa / về mấy hộp của MỘT vật tư cụ thể (nêu bằng mã hoặc mô tả + model như trên) -> điền ma_hang tương tự.
- donHang: hỏi LIỆT KÊ đơn đặt hàng theo THỜI GIAN hoặc theo NHÀ CUNG CẤP, KHÔNG gắn mã hàng cụ thể (VD "tháng này có đơn đặt hàng nào", "các đơn đặt hàng tháng 6", "đơn hàng gửi BVN còn hàng nào chưa về", "đặt của nhà cung cấp X đã về chưa") -> nếu rõ tháng thì điền thang dạng YYYY-MM ("tháng này"/"gần đây" để thang rỗng); nếu nêu NHÀ CUNG CẤP thì điền nha_cung_cap (giữ nguyên tên/chữ viết tắt người dùng nói); nếu hỏi CÒN HÀNG NÀO CHƯA VỀ / chưa nhận đủ thì điền tinh_trang="chua_ve". LƯU Ý: hỏi theo nhà cung cấp thì dùng donHang, KHÔNG dùng datHang.
- congNo: hỏi CÔNG NỢ / còn nợ bao nhiêu của một KHÁCH -> điền khach.
- giamDinh: hỏi GIÁM ĐỊNH chưa thay / còn giám định nào của một KHÁCH -> điền khach.
- baoTri: hỏi về BẢO TRÌ ở một KHÁCH/NƠI (có máy nào bảo trì, máy nào chưa bảo trì, máy thuộc diện bảo trì, "sổ" hoặc "số" cần bảo trì tháng này/hôm nay) -> điền khach (và/hoặc dia_chi nếu là nơi chốn). QUAN TRỌNG: Lịch bảo trì chỉ quản lý theo tháng. Nếu hỏi số lượng/danh sách bảo trì chung chung, hỏi theo ngày cụ thể hoặc khoảng ngày (VD "bao nhiêu sổ cần bảo trì từ 1/8 đến 10/8", "các máy chưa bảo trì hôm nay") -> điền thang là tháng tương ứng (YYYY-MM) và để ngay trống.
- thueCpc: hỏi DANH SÁCH MÁY THUÊ / MÁY CPC ở đâu / của ai (KHÔNG hỏi về counter) -> điền dia_chi (nơi chốn) hoặc khach, và loai nếu rõ.
- counter: hỏi VIỆC LẤY COUNTER máy thuê-CPC — máy nào CẦN LẤY / SẮP đến hạn / QUÁ HẠN, "khách X đã lấy counter chưa" -> tinh_trang="qua_han" nếu chỉ hỏi quá hạn; điền khach/ma_may nếu hỏi cụ thể. QUAN TRỌNG: nếu hỏi theo NGÀY CHỐT SỐ ("máy nào cần lấy counter ngày 25") -> điền ngay = ngày đó (YYYY-MM-DD, tháng/năm của hôm nay).
- counterMay: hỏi CHỈ SỐ COUNTER ĐÃ GHI của một máy là bao nhiêu (VD "counter máy 958 ở vp tw đảng" -> model="958"; "mã máy 36114 counter bao nhiêu" -> ma_may="36114"; "máy Y có counter tháng 7 là bao nhiêu") -> điền model HOẶC ma_may theo quy tắc phân biệt bên dưới, kèm khach nếu có; hỏi 1 THÁNG cụ thể thì điền thang (YYYY-MM). (Khác counter: bên kia hỏi CÓ CẦN LẤY không, bên này hỏi SỐ LÀ BAO NHIÊU.)
- phieu: hỏi về MỘT SỐ PHIẾU / SỐ REPORT cụ thể — tổng tiền của phiếu, phiếu đã LÊN HÓA ĐƠN chưa, phiếu của khách nào/ngày nào/ai làm (VD "tổng tiền của phiếu 958020 là bao nhiêu", "số phiếu 958021 đã lên hóa đơn chưa", "report 958015 của khách nào") -> điền so_phieu = dãy số phiếu đó.
- giaBan: hỏi GIÁ BÁN / bán bao nhiêu tiền của một VẬT TƯ (có thể kèm khách) (VD "mực im2500 phòng tccb bán giá bao nhiêu", "giá bán trống c301i", "mực máy 2500 bán bao nhiêu") -> điền ma_hang = mô tả vật tư, khach nếu có nêu khách.
- congViec: THỐNG KÊ / LIỆT KÊ phiếu công việc theo THỜI GIAN và/hoặc LOẠI VIỆC và/hoặc TRẠNG THÁI và/hoặc khách (VD "ngày 16/7 có bao nhiêu phiếu sửa chữa", "hôm nay có phiếu nào chưa xong", "hôm nay lắp mấy máy") -> điền ngay (YYYY-MM-DD) nếu hỏi 1 ngày, hoặc thang (YYYY-MM) nếu hỏi tháng; loai_viec = loại công việc (Sửa máy, Thay vật tư, Lắp máy, Bảo trì, Giao mực, Bảo hành...) nếu có; tinh_trang = "chua_xong" nếu hỏi phiếu công việc CHƯA XONG/chưa hoàn thành/còn dở (không áp dụng cho bảo trì định kỳ), "da_xong" nếu hỏi ĐÃ XONG/hoàn thành, để rỗng nếu không nói; khach nếu giới hạn 1 khách. LƯU Ý: nếu hỏi "sổ bảo trì" hoặc "số cần bảo trì" -> phân loại về baoTri chứ không phải congViec.
- vatTuMay: hỏi LỊCH SỬ THAY VẬT TƯ / linh kiện / lấy mực — của một MÃ MÁY, một MODEL, hoặc một KHÁCH (VD "máy 36114 đã thay vật tư gì" -> ma_may; "phòng pv06 gần đây thay gì" -> khach; "máy 958 thay linh kiện gì" -> model; "lần gần nhất thay vật tư cho máy 35778") -> điền ma_may / model / khach tùy cách hỏi.
- khachHang: tra THÔNG TIN khách hàng/điểm máy — địa chỉ ở đâu, model máy gì, KHÁCH DÙNG MÁY GÌ, LIỆT KÊ MÁY của một khách, hoặc "MÃ MÁY 12345 CỦA KHÁCH NÀO" (VD "công ty X địa chỉ ở đâu", "khách Y dùng máy gì", "liệt kê các máy có hdbt của vp tw đảng", "mã máy 36114 của khách nào") -> điền khach nếu có; điền ma_may khi hỏi "mã máy ..."; điền model khi hỏi "máy <model>"; nếu câu nêu LOẠI HĐ (HĐBT, MF, Máy thuê, Máy CPC) thì điền loai.
- none: không thuộc các loại trên.
ma_hang có thể là MÃ (chuỗi chữ-số như 1T02NK0AX0, S6704G) HOẶC MÔ TẢ vật tư kèm model máy (như "mực c227i", "trống c301i"). "khach" là mảnh tên khách/phòng/đơn vị người dùng nói.
PHÂN BIỆT MÃ MÁY vs MODEL MÁY (rất quan trọng):
- Chỉ điền "ma_may" khi người dùng NÓI RÕ là mã máy: "mã máy 12345", "máy mã 12345", "mã 12345".
- Nếu chỉ nói "máy <số/chuỗi>" mà KHÔNG có chữ "mã" (VD "máy 958", "máy c227i", "máy 301i", "máy bizhub 958") -> đó là MODEL máy -> điền "model" (giữ nguyên phần người dùng nói, họ hay lược tiền tố bizhub/DCIV/DCV/Apeos).
- KHÔNG bao giờ tự suy mã máy từ vài chữ số cuối; người dùng luôn gõ mã máy đầy đủ và chính xác.
"gan_nhat": điền "1" khi người dùng hỏi LẦN GẦN NHẤT / GẦN ĐÂY NHẤT / MỚI NHẤT / LẦN CUỐI (chỉ muốn 1-2 lần mới nhất tính từ hôm nay), ngược lại để rỗng. Riêng "gần đây" chung chung (không có "nhất") thì để RỖNG.
QUY ĐỔI NGÀY theo dòng "Hôm nay là YYYY-MM-DD" ở đầu: "hôm nay"/"nay" -> ngay = hôm nay; "hôm qua" -> hôm trước; "16/7" hoặc "ngày 16/7" -> ngay theo NĂM của hôm nay; "tháng này" -> thang của hôm nay; "tháng 6"/"đầu tháng 6" -> thang=YYYY-06 (năm hôm nay). TUYỆT ĐỐI KHÔNG bịa năm khác.
Quan trọng: nếu "khach" có VIẾT TẮT hoặc tên rút gọn, điền dạng ĐẦY ĐỦ vào "khach_mo_rong"
(VD "tccb" -> "tổ chức cán bộ"; "pv06" -> "cục hồ sơ nghiệp vụ"; "vp" -> "văn phòng"; "tw" -> "trung ương";
"vp tw đảng" -> "văn phòng trung ương đảng"; "ct" -> "công ty"; "bca" -> "bộ công an"; "btp" -> "bộ tư pháp").
Không rút được thì để rỗng.
Chỉ trả JSON đúng schema.`

const CLASSIFY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    tool: { type: 'STRING', enum: ['tonKho', 'datHang', 'donHang', 'congNo', 'giamDinh', 'baoTri', 'thueCpc', 'counter', 'counterMay', 'giaBan', 'phieu', 'congViec', 'vatTuMay', 'khachHang', 'none'] },
    ma_hang: { type: 'STRING' }, khach: { type: 'STRING' }, khach_mo_rong: { type: 'STRING' },
    dia_chi: { type: 'STRING' }, loai: { type: 'STRING' }, thang: { type: 'STRING' },
    ngay: { type: 'STRING' }, loai_viec: { type: 'STRING' }, tinh_trang: { type: 'STRING' }, ma_may: { type: 'STRING' }, model: { type: 'STRING' }, so_phieu: { type: 'STRING' }, gan_nhat: { type: 'STRING' }, nha_cung_cap: { type: 'STRING' },
  },
  required: ['tool', 'ma_hang', 'khach', 'khach_mo_rong', 'dia_chi', 'loai', 'thang', 'ngay', 'loai_viec', 'tinh_trang', 'ma_may', 'model', 'so_phieu', 'gan_nhat', 'nha_cung_cap'],
}

const PHRASE_SYSTEM = `Bạn là trợ lý nội bộ công ty dịch vụ máy photocopy. Trả lời NGẮN GỌN bằng tiếng Việt,
CHỈ dựa trên "Dữ liệu" được cung cấp — TUYỆT ĐỐI không bịa thêm số liệu.
QUY TẮC BẮT BUỘC:
- Nếu "Số mục tìm được" > 0 (Dữ liệu không rỗng): PHẢI khẳng định là CÓ và tóm tắt/liệt kê kết quả.
  TUYỆT ĐỐI KHÔNG nói "không tìm thấy" / "không có" khi Dữ liệu có mục.
- Chỉ nói "không tìm thấy" khi "Số mục tìm được" = 0.
- Dữ liệu đã được lọc đúng theo câu hỏi; hãy tin và trình bày, không tự phủ nhận.
Tiền hiển thị dạng phân tách nghìn kèm "đ"; số lượng/tồn kho để nguyên.`

type Cls = { tool: string; ma_hang: string; khach: string; khach_mo_rong: string; dia_chi: string; loai: string; thang: string; ngay: string; loai_viec: string; tinh_trang: string; ma_may: string; model: string; so_phieu: string; gan_nhat: string; nha_cung_cap: string }

const TOOL_LABEL: Record<string, string> = {
  tonKho: 'Tồn kho', datHang: 'Đặt hàng', donHang: 'Đơn đặt hàng', congNo: 'Công nợ', giamDinh: 'Giám định', baoTri: 'Bảo trì', thueCpc: 'Thuê / CPC', counter: 'Lấy counter', counterMay: 'Counter máy', giaBan: 'Giá bán', phieu: 'Số phiếu', congViec: 'Công việc', vatTuMay: 'Vật tư máy', khachHang: 'Khách hàng',
}

// allow(tool): trợ lý chỉ trả lời module mà người dùng có quyền xem (admin luôn true).
export async function runAssistant(question: string, opts?: { allow?: (tool: string) => boolean }): Promise<{ answer: string; rows: any[]; columns: { key: string; label: string }[]; tool: string; params: any }> {
  // Tiêm NGÀY HÔM NAY (giờ VN) để AI quy đổi "hôm nay/16-7/đầu tháng 6..." đúng, khỏi đoán bừa.
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
  const c = await geminiJSON<Cls>(CLASSIFY_SYSTEM, `Hôm nay là ${today}.\nCâu hỏi: ${question}`, CLASSIFY_SCHEMA)
  // Tham số AI rút ra (bỏ trường rỗng) — để soi trong Nhật ký khi trả lời sai.
  const params: any = {}
  for (const k of ['ma_hang', 'khach', 'khach_mo_rong', 'dia_chi', 'loai', 'thang', 'ngay', 'loai_viec', 'tinh_trang', 'ma_may', 'model', 'so_phieu', 'gan_nhat', 'nha_cung_cap'] as const) if (c[k]) params[k] = c[k]

  if (c.tool !== 'none' && opts?.allow && !opts.allow(c.tool)) {
    return { answer: `Bạn không có quyền xem dữ liệu ${TOOL_LABEL[c.tool] || 'này'} nên trợ lý không thể trả lời câu hỏi này.`, rows: [], columns: [], tool: c.tool, params }
  }

  let result: ToolResult
  if (c.tool === 'tonKho') result = await tonKho(c.ma_hang)
  else if (c.tool === 'datHang') result = await datHang(c.ma_hang)
  else if (c.tool === 'donHang') result = await donHang(c.thang, c.nha_cung_cap, c.tinh_trang)
  else if (c.tool === 'congViec') { const terms = await buildTerms(c.khach, c.khach_mo_rong, ''); result = await congViec(c.ngay, c.thang, c.loai_viec, c.tinh_trang, terms) }
  else if (c.tool === 'vatTuMay') { const terms = await buildTerms(c.khach, c.khach_mo_rong, c.dia_chi); result = await vatTuMay(c.ma_may, c.model, terms, c.gan_nhat) }
  else if (c.tool === 'counter') { const terms = await buildTerms(c.khach, c.khach_mo_rong, c.dia_chi); result = await counter(c.tinh_trang, c.ngay, c.ma_may, c.model, terms) }
  else if (c.tool === 'counterMay') { const terms = await buildTerms(c.khach, c.khach_mo_rong, c.dia_chi); result = await counterMay(c.ma_may, c.model, c.thang, terms) }
  else if (c.tool === 'giaBan') { const terms = await buildTerms(c.khach, c.khach_mo_rong, ''); result = await giaBan(c.ma_hang, terms) }
  else if (c.tool === 'phieu') result = await phieu(c.so_phieu)
  else if (c.tool === 'khachHang') { const terms = await buildTerms(c.khach, c.khach_mo_rong, c.dia_chi); result = await khachHang(terms, c.loai, c.ma_may, c.model) }
  else if (c.tool === 'congNo' || c.tool === 'giamDinh' || c.tool === 'baoTri' || c.tool === 'thueCpc') {
    const terms = await buildTerms(c.khach, c.khach_mo_rong, c.dia_chi)
    if (c.tool === 'congNo') result = await congNo(terms)
    else if (c.tool === 'giamDinh') result = await giamDinh(terms)
    else if (c.tool === 'baoTri') result = await baoTri(terms)
    else result = await thueCpc(terms, c.loai)
  } else return {
    answer: 'Tôi chưa hiểu câu hỏi của bạn / hoặc bạn chưa có quyền khai thác dữ liệu liên quan đến câu hỏi.',
    rows: [], columns: [], tool: 'none', params,
  }

  const answer = await geminiText(PHRASE_SYSTEM, `Câu hỏi: ${question}\n\nSố mục tìm được: ${result.rows.length}\n\nDữ liệu:\n${result.summary}`)
  return { answer: answer || result.summary, rows: result.rows, columns: result.columns, tool: c.tool, params }
}
