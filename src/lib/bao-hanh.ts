// Helper dùng chung module Bảo hành hãng (server + client). Không import gì phía server.

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

// Chuẩn hóa ngày về 'YYYY-MM-DD' với kiểm tra lịch thực (chặn 31/02, 2026-13-01...).
// Hỗ trợ: YYYY-MM-DD (hoặc ISO timestamp), DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, Date.
export function parseBhDateISO(v: unknown): string | null {
  if (v == null || v === '') return null
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null
    return v.toISOString().slice(0, 10)
  }
  const s = String(v).trim()
  if (!s) return null
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(s)
  if (iso) {
    const y = parseInt(iso[1], 10), m = parseInt(iso[2], 10), d = parseInt(iso[3], 10)
    return isValidCalendarDate(y, m, d) ? `${iso[1]}-${iso[2]}-${iso[3]}` : null
  }
  const dmy = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(s)
  if (dmy) {
    const d = parseInt(dmy[1], 10), m = parseInt(dmy[2], 10), y = parseInt(dmy[3], 10)
    if (!isValidCalendarDate(y, m, d)) return null
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return null
}

// On-air (hạn bảo hành) = NGÀY CUỐI THÁNG, FOB + 12 tháng. Chu kỳ luôn 12 tháng.
// Vd FOB 2025-03-28 -> 2026-03-31 ; 2025-09-27 -> 2026-09-30 ; 2025-12-15 -> 2026-12-31.
// Nhận chuỗi 'YYYY-MM-DD' / 'DD/MM/YYYY' (hoặc Date) -> trả 'YYYY-MM-DD' hoặc '' nếu không hợp lệ.
export function onAirFromFob(fob: string | Date | null | undefined): string {
  const iso = parseBhDateISO(fob)
  if (!iso) return ''
  const y = parseInt(iso.slice(0, 4), 10)
  const mon = parseInt(iso.slice(5, 7), 10) // mon: 1..12
  // Ngày cuối tháng (mon) của năm y+1 = ngày 0 của tháng kế (mon+1) -> dùng Date.UTC(y+1, mon, 0).
  const d = new Date(Date.UTC(y + 1, mon, 0))
  return d.toISOString().slice(0, 10)
}

// Hôm nay (giờ VN) dạng 'YYYY-MM-DD'.
export function vnTodayISO(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
}

// Máy đã hết hạn bảo hành? (hôm nay > on-air). onAir = 'YYYY-MM-DD'.
export function isExpired(onAir: string | null | undefined, today = vnTodayISO()): boolean {
  if (!onAir) return false
  return today > onAir.slice(0, 10)
}

export type BhStatus = 'nhap' | 'da_gui' | 'hang_ve' | 'hoan_tat'
export type BhRow = { claim_sent?: boolean; goods_received?: boolean; back_to_customer?: boolean }

// Suy trạng thái tiến trình (để tô màu dòng).
export function bhStatus(r: BhRow): BhStatus {
  if (r.back_to_customer) return 'hoan_tat'
  if (r.goods_received) return 'hang_ve'
  if (r.claim_sent) return 'da_gui'
  return 'nhap'
}

// Parse 1 dòng CSV tôn trọng ngoặc kép ("a, b","c ""d""") để không vỡ cột khi tên hàng/model có dấu phẩy.
function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++ }
        else inQuotes = false
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

// Bóc dán Excel (TSV ưu tiên) hoặc CSV chuẩn có hỗ trợ ngoặc kép.
export function parseSpreadsheetPaste(text: string): string[][] {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r/g, '')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => {
      if (l.includes('\t')) {
        return l.split('\t').map(c => c.trim().replace(/^"(.*)"$/, '$1').replace(/""/g, '"').trim())
      }
      return parseCsvLine(l)
    })
}

// ─── Kho hàng bảo hành: tồn tính ĐỘNG từ Sổ bảo hành, gộp theo NHÓM mã tương đương ───
// Tồn = Σ(hàng về +1) − Σ(trả khách −1) theo mã THỰC NHẬN (ma_tra_ve || product_code);
// lắp trả (mig 109): mã mượn +SL, mã lắp −SL; gộp nhóm tương đương theo ma_thay_the (union-find, 2 chiều).
export type KhoBHCase = {
  product_code?: string | null
  ma_tra_ve?: string | null
  goods_received?: boolean | null
  back_to_customer?: boolean | null
  lap_tra?: boolean | null
  lap_tra_ma?: string | null
  lap_tra_sl?: number | null
}

export type KhoBHCatalogItem = {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  ma_thay_the?: string | null
  ngung_su_dung?: boolean | null
  ghi_chu?: string | null
}

export type KhoBHDetail = { ma: string; ton: number }

export type KhoBHRow<T extends KhoBHCatalogItem = KhoBHCatalogItem> = T & {
  ton: number
  nhom_other: string[]
  ton_nhom: number
  chi_tiet: KhoBHDetail[]
}

export type KhoBHOrphan = { ma_hang: string; ton_nhom: number }

export type KhoBHResult<T extends KhoBHCatalogItem = KhoBHCatalogItem> = {
  data: KhoBHRow<T>[]
  orphan: KhoBHOrphan[]
}

const normCode = (s: unknown): string => String(s ?? '').trim().toUpperCase()
const eqList = (s: unknown): string[] => String(s ?? '').split(',').map(normCode).filter(Boolean)

export function buildKhoBH<T extends KhoBHCatalogItem>(catalog: T[], cases: KhoBHCase[]): KhoBHResult<T> {
  // 1) Delta tồn theo mã thực nhận; lắp trả hoàn mã mượn + trừ mã lắp.
  const delta: Record<string, number> = {}
  const add = (code: string, d: number) => { if (code && d) delta[code] = (delta[code] || 0) + d }
  for (const c of cases || []) {
    const sent = normCode(c.product_code)
    const rcode = normCode(c.ma_tra_ve) || sent
    if (!rcode) continue
    if (c.goods_received) add(rcode, 1)
    if (c.back_to_customer) add(rcode, -1)
    if (c.lap_tra) {
      const sl = Number(c.lap_tra_sl) || 1
      add(sent, sl)
      add(normCode(c.lap_tra_ma) || rcode, -sl)
    }
  }

  // 2) Union-Find gộp nhóm tương đương theo ma_thay_the (2 chiều).
  const parent: Record<string, string> = {}
  const ensure = (x: string) => { if (!(x in parent)) parent[x] = x }
  const find = (x: string): string => { ensure(x); while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb }
  for (const k of Object.keys(delta)) ensure(k)
  for (const row of catalog || []) {
    const m = normCode(row.ma_hang); ensure(m)
    for (const eq of eqList(row.ma_thay_the)) union(m, eq)
  }

  // 3) Tồn nhóm + chi tiết từng mã.
  const groupTon: Record<string, number> = {}
  const groupDetail: Record<string, KhoBHDetail[]> = {}
  for (const [code, d] of Object.entries(delta)) {
    const r = find(code)
    groupTon[r] = (groupTon[r] || 0) + d
    ;(groupDetail[r] = groupDetail[r] || []).push({ ma: code, ton: d })
  }
  const hasCat: Record<string, boolean> = {}
  for (const row of catalog || []) { const r = find(normCode(row.ma_hang)); hasCat[r] = true; if (!(r in groupTon)) groupTon[r] = 0 }

  // 3b) Thành viên nhóm theo gốc (hiển thị ≡ 2 chiều).
  const groupMembers: Record<string, string[]> = {}
  for (const code of Object.keys(parent)) { const r = find(code); (groupMembers[r] = groupMembers[r] || []).push(code) }

  // 4) Làm giàu dòng danh mục.
  const data: KhoBHRow<T>[] = (catalog || []).map(row => {
    const m = normCode(row.ma_hang)
    const r = find(m)
    const nhomOther = (groupMembers[r] || []).filter(x => x !== m).sort((a, b) => a.localeCompare(b))
    return {
      ...row,
      ton: delta[m] || 0,                 // tồn THỰC của riêng mã
      nhom_other: nhomOther,              // mã tương đương (2 chiều)
      ton_nhom: groupTon[r] || 0,         // tổng tồn nhóm (tooltip)
      chi_tiet: (groupDetail[r] || []).sort((a, b) => a.ma.localeCompare(b.ma)),
    }
  })

  // 5) Mã ngoài danh mục (có phát sinh nhưng nhóm không chứa mã danh mục nào).
  const orphan: KhoBHOrphan[] = []
  const seenRoot = new Set<string>()
  for (const code of Object.keys(delta)) {
    const r = find(code)
    if (hasCat[r] || seenRoot.has(r)) continue
    seenRoot.add(r)
    orphan.push({ ma_hang: code, ton_nhom: groupTon[r] || 0 })
  }
  orphan.sort((a, b) => a.ma_hang.localeCompare(b.ma_hang))

  return { data, orphan }
}

// Ca đang mượn vật tư dự phòng: đã trả khách TRƯỚC khi hàng hãng về (!goods_received),
// chưa lắp trả (!lap_tra), và mã vật tư đang âm trong kho BH.
// Chặn báo nhầm badge "đang mượn" sang các ca cũ đã hoàn tất đủ 2 chiều (+1/-1 = 0).
export function isCaseDangMuon(r: KhoBHCase, khoTon: Record<string, number>): boolean {
  if (!r.back_to_customer || r.goods_received || r.lap_tra) return false
  const code = normCode(r.ma_tra_ve) || normCode(r.product_code)
  if (!code) return false
  return (khoTon[code] ?? 0) < 0
}

export const BH_STATUS_META: Record<BhStatus, { label: string; dot: string; bg: string; fg: string; done?: boolean }> = {
  nhap:     { label: 'Nháp / chưa gửi',  dot: '#888780', bg: '#F1EFE8', fg: '#444441' },
  da_gui:   { label: 'Đã gửi, chờ hàng', dot: '#EF9F27', bg: '#FAEEDA', fg: '#633806' },
  hang_ve:  { label: 'Hàng về, chưa trả', dot: '#D85A30', bg: '#FAECE7', fg: '#712B13' },
  hoan_tat: { label: 'Hoàn tất',          dot: '#639922', bg: '#EAF3DE', fg: '#27500A', done: true },
}
