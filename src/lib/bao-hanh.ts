// Helper dùng chung module Bảo hành hãng (server + client). Không import gì phía server.

// On-air (hạn bảo hành) = NGÀY CUỐI THÁNG, FOB + 12 tháng. Chu kỳ luôn 12 tháng.
// Vd FOB 2025-03-28 -> 2026-03-31 ; 2025-09-27 -> 2026-09-30 ; 2025-12-15 -> 2026-12-31.
// Nhận chuỗi 'YYYY-MM-DD' (hoặc Date) -> trả 'YYYY-MM-DD' hoặc '' nếu không hợp lệ.
export function onAirFromFob(fob: string | Date | null | undefined): string {
  if (!fob) return ''
  let s = typeof fob === 'string' ? fob.trim() : fob.toISOString()
  // Chấp nhận dd/mm/yyyy (dữ liệu dán Excel) -> đổi về yyyy-mm-dd trước khi tính.
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)
  if (dmy) s = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return ''
  const y = parseInt(m[1], 10), mon = parseInt(m[2], 10) // mon: 1..12
  // Ngày cuối tháng (mon) của năm y+1 = ngày 0 của tháng kế (mon+1) -> dùng new Date(y+1, mon, 0) (mon 1-based = index tháng kế).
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

// ─── Kho hàng bảo hành: tồn tính ĐỘNG từ Sổ bảo hành, gộp theo NHÓM mã tương đương ───
// Trước đây route dmhang quét LẠI toàn bảng soct_bh_fbvn để tính. Giờ client TÁI DÙNG danh sách
// ca đã tải sẵn (list) → KHÔNG đọc bảng fbvn lần 2 (giảm egress). Công thức GIỮ NGUYÊN y server:
// tồn = Σ(hàng về +1) − Σ(trả khách −1) theo mã THỰC NHẬN (ma_tra_ve || product_code); lắp trả
// (mig 109): mã mượn +SL, mã lắp −SL; gộp nhóm tương đương theo ma_thay_the (union-find, 2 chiều).
export type KhoBHCase = {
  product_code?: string | null; ma_tra_ve?: string | null
  goods_received?: boolean | null; back_to_customer?: boolean | null
  lap_tra?: boolean | null; lap_tra_ma?: string | null; lap_tra_sl?: number | null
}
export type KhoBHResult = {
  data: (Record<string, any> & { ton: number; nhom_other: string[]; ton_nhom: number; chi_tiet: { ma: string; ton: number }[] })[]
  orphan: { ma_hang: string; ton_nhom: number }[]
}

export function buildKhoBH(catalog: any[], cases: KhoBHCase[]): KhoBHResult {
  const norm = (s: any) => String(s ?? '').trim().toUpperCase()
  const eqList = (s: any) => String(s ?? '').split(',').map(norm).filter(Boolean)

  // 1) Delta tồn theo mã thực nhận; lắp trả hoàn mã mượn + trừ mã lắp.
  const delta: Record<string, number> = {}
  const add = (code: string, d: number) => { if (code && d) delta[code] = (delta[code] || 0) + d }
  for (const c of cases || []) {
    const sent = norm(c.product_code)
    const rcode = norm(c.ma_tra_ve) || sent
    if (!rcode) continue
    if (c.goods_received) add(rcode, 1)
    if (c.back_to_customer) add(rcode, -1)
    if (c.lap_tra) {
      const sl = Number(c.lap_tra_sl) || 1
      add(sent, sl)
      add(norm(c.lap_tra_ma) || rcode, -sl)
    }
  }

  // 2) Union-Find gộp nhóm tương đương theo ma_thay_the (2 chiều).
  const parent: Record<string, string> = {}
  const ensure = (x: string) => { if (!(x in parent)) parent[x] = x }
  const find = (x: string): string => { ensure(x); while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x] } return x }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb }
  for (const k of Object.keys(delta)) ensure(k)
  for (const row of catalog || []) {
    const m = norm(row.ma_hang); ensure(m)
    for (const eq of eqList(row.ma_thay_the)) union(m, eq)
  }

  // 3) Tồn nhóm + chi tiết từng mã.
  const groupTon: Record<string, number> = {}
  const groupDetail: Record<string, { ma: string; ton: number }[]> = {}
  for (const [code, d] of Object.entries(delta)) {
    const r = find(code)
    groupTon[r] = (groupTon[r] || 0) + d
    ;(groupDetail[r] = groupDetail[r] || []).push({ ma: code, ton: d })
  }
  const hasCat: Record<string, boolean> = {}
  for (const row of catalog || []) { const r = find(norm(row.ma_hang)); hasCat[r] = true; if (!(r in groupTon)) groupTon[r] = 0 }

  // 3b) Thành viên nhóm theo gốc (hiển thị ≡ 2 chiều).
  const groupMembers: Record<string, string[]> = {}
  for (const code of Object.keys(parent)) { const r = find(code); (groupMembers[r] = groupMembers[r] || []).push(code) }

  // 4) Làm giàu dòng danh mục.
  const data = (catalog || []).map((row: any) => {
    const m = norm(row.ma_hang)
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
  const orphan: { ma_hang: string; ton_nhom: number }[] = []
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

export const BH_STATUS_META: Record<BhStatus, { label: string; dot: string; bg: string; fg: string; done?: boolean }> = {
  nhap:     { label: 'Nháp / chưa gửi',  dot: '#888780', bg: '#F1EFE8', fg: '#444441' },
  da_gui:   { label: 'Đã gửi, chờ hàng', dot: '#EF9F27', bg: '#FAEEDA', fg: '#633806' },
  hang_ve:  { label: 'Hàng về, chưa trả', dot: '#D85A30', bg: '#FAECE7', fg: '#712B13' },
  hoan_tat: { label: 'Hoàn tất',          dot: '#639922', bg: '#EAF3DE', fg: '#27500A', done: true },
}
