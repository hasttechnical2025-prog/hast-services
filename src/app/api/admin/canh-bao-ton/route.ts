import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Mốc 12 tháng gần nhất (gồm tháng hiện tại): 'YYYY-MM'.
function cutoff12(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000)
  d.setUTCMonth(d.getUTCMonth() - 11)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function chunkArray<T>(arr: T[], size = 150): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size))
  }
  return chunks
}

interface KhoAlertRow {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  hang?: string | null
  ton_kho?: number | string | null
  nguong_dat?: number | string | null
  ngung_su_dung?: boolean | string | null
  ma_thay_the?: string | null
}

interface NhapMaRow {
  ma_hang: string | null
}

interface DatHangCtJoinRow {
  ma_hang: string
  sl_dat: number | string | null
  soct_hang_ve_dot?: Array<{ so_luong_nhan?: number | string | null }> | null
}

interface AlertMember {
  ma_hang: string
  ton_kho: number
  ngung_su_dung: boolean
}

// Xây đồ thị nhóm tương đương (thành phần liên thông của ma_thay_the, hỗ trợ nhiều mã cách nhau dấu phẩy).
function buildEquivGroups(rows: Array<{ ma_hang: string; ma_thay_the?: string | null }>) {
  const canonicalByUpper = new Map<string, string>()
  const parent = new Map<string, string>()
  for (const r of rows) {
    if (!r?.ma_hang) continue
    canonicalByUpper.set(String(r.ma_hang).trim().toUpperCase(), r.ma_hang)
    parent.set(r.ma_hang, r.ma_hang)
  }
  const ufFind = (x: string): string => {
    let r = x
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!
    let c = x
    while ((parent.get(c) ?? c) !== c) { const nx = parent.get(c)!; parent.set(c, r); c = nx }
    return r
  }
  const ufUnion = (a: string, b: string) => { const ra = ufFind(a), rb = ufFind(b); if (ra !== rb) parent.set(ra, rb) }
  for (const r of rows) {
    if (!r?.ma_hang) continue
    const tokens = String(r.ma_thay_the || '')
      .split(',')
      .map(t => t.trim().toUpperCase())
      .filter(Boolean)
    for (const tok of tokens) {
      const target = canonicalByUpper.get(tok)
      if (target && target !== r.ma_hang) ufUnion(r.ma_hang, target)
    }
  }
  const membersByRoot = new Map<string, string[]>()
  for (const ma of parent.keys()) {
    const root = ufFind(ma)
    const arr = membersByRoot.get(root)
    if (arr) arr.push(ma)
    else membersByRoot.set(root, [ma])
  }
  return { canonicalByUpper, ufFind, membersByRoot }
}

const KHO_COLS = 'ma_hang, ten_hang, model, hang, ton_kho, nguong_dat, ngung_su_dung, ma_thay_the'
const notNgung = (k: KhoAlertRow) => !k.ngung_su_dung && String(k.ngung_su_dung).toLowerCase() !== 'true'

// GET: danh sách ỨNG VIÊN cảnh báo tồn (mọi hãng), gồm:
//   - hàng đã từng nhập trong 12 tháng gần nhất, VÀ
//   - hàng ĐÃ đặt ngưỡng (nguong_dat != null) — dù nhập đã lâu, vẫn ở lại danh sách + vẫn cảnh báo.
// Mỗi mặt hàng kèm: tồn kho, hãng, model, ngưỡng đã đặt (nguong_dat), số lượng ĐANG CHỜ VỀ (đơn đã đặt, chưa nhận đủ).
// Client tự lọc "cần cảnh báo" = nguong_dat > 0 && ton_kho < nguong_dat (ngưỡng = mức tối thiểu).
// ?find=<từ khóa>: tra TOÀN kho theo mã/tên (không giới hạn 12 tháng) để thêm ngưỡng cho mặt hàng cũ.
export async function GET(request: Request) {
  try {
    let session = await requireTab('kho_hang', 'kho_hang.thong_ke')
    if (!session) session = await requireTab('kho_hang', 'kho_hang.dat_hang')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const find = (new URL(request.url).searchParams.get('find') || '').replace(/[%,()]/g, ' ').trim()

    const kho: KhoAlertRow[] = []
    const seen = new Set<string>()
    const addKho = (rows: KhoAlertRow[] | null) => {
      for (const k of (rows || [])) {
        if (!notNgung(k) || !k.ma_hang || seen.has(k.ma_hang)) continue
        seen.add(k.ma_hang); kho.push(k)
      }
    }

    if (find) {
      // (B) Tra toàn kho theo mã/tên — để chọn mặt hàng nhập đã lâu mà đặt ngưỡng.
      const like = `%${find}%`
      const found = await selectAll<KhoAlertRow>((from, to) => supabaseAdmin
        .from('soct_kho_hang')
        .select(KHO_COLS)
        .or(`ma_hang.ilike.${like},ten_hang.ilike.${like}`)
        .range(from, to))
      addKho((found || []).slice(0, 200))
    } else {
      // (1) Mã hàng đã nhập trong 12 tháng gần nhất.
      const nhap = await selectAll<NhapMaRow>((from, to) => supabaseAdmin
        .from('soct_nhap_hang_thang')
        .select('ma_hang')
        .gte('thang_nam', cutoff12())
        .gt('so_luong_nhap', 0)
        .range(from, to))
      const maNhap = [...new Set((nhap || []).map(r => r.ma_hang).filter((v): v is string => Boolean(v)))]
      // (2) Trong số đó, lấy hàng trong kho (mọi hãng). Chunk để tránh vượt giới hạn URL PostgREST.
      for (const batch of chunkArray(maNhap, 150)) {
        addKho(await selectAll<KhoAlertRow>((from, to) => supabaseAdmin
          .from('soct_kho_hang')
          .select(KHO_COLS)
          .in('ma_hang', batch)
          .range(from, to)))
      }
      // (A) Thêm MỌI hàng đã đặt ngưỡng (nguong_dat != null) dù nhập đã lâu -> ở lại danh sách + vẫn cảnh báo.
      addKho(await selectAll<KhoAlertRow>((from, to) => supabaseAdmin
        .from('soct_kho_hang')
        .select(KHO_COLS)
        .not('nguong_dat', 'is', null)
        .range(from, to)))
    }

    if (kho.length === 0) return NextResponse.json({ items: [] })

    // Số lượng ĐANG CHỜ VỀ (đơn đã ĐẶT, dòng CHƯA hoàn thành -> sl_dat trừ đã nhận) cho 1 tập mã.
    const computeChoVe = async (mas: string[]): Promise<Record<string, number>> => {
      const choVe: Record<string, number> = {}
      for (const batch of chunkArray(mas, 150)) {
        const cts = await selectAll<DatHangCtJoinRow>((from, to) => supabaseAdmin
          .from('soct_dat_hang_ct')
          .select('ma_hang, sl_dat, soct_dat_hang!inner ( da_dat ), soct_hang_ve_dot ( so_luong_nhan )')
          .in('ma_hang', batch).eq('hoan_thanh', false).eq('soct_dat_hang.da_dat', true).range(from, to))
        for (const c of (cts || [])) {
          const daNhan = (c.soct_hang_ve_dot || []).reduce((s, r) => s + (Number(r.so_luong_nhan) || 0), 0)
          const conVe = Math.max(0, (Number(c.sl_dat) || 0) - daNhan)
          if (conVe > 0) choVe[c.ma_hang] = (choVe[c.ma_hang] || 0) + conVe
        }
      }
      return choVe
    }

    // Chế độ FIND (tra để ĐẶT/SỬA ngưỡng từng mã): trả PER-ITEM, KHÔNG gộp nhóm — để nhắm đúng 1 mã.
    if (find) {
      const choVe = await computeChoVe(kho.map(k => k.ma_hang))
      const items = kho.map(k => ({
        ma_hang: k.ma_hang, ten_hang: k.ten_hang, model: k.model, hang: k.hang,
        ton_kho: Number(k.ton_kho) || 0,
        nguong_dat: k.nguong_dat == null ? null : Number(k.nguong_dat),
        cho_ve: choVe[k.ma_hang] || 0,
      }))
      return NextResponse.json({ items })
    }

    // === GỘP NHÓM TƯƠNG ĐƯƠNG (chuỗi ma_thay_the): cảnh báo theo TỒN GỘP + ngưỡng MAX của nhóm ===
    // Nạp TOÀN kho (nhẹ) để cộng tồn mọi thành viên — kể cả mã mới chưa là ứng viên / mã ngưng dùng còn tồn.
    const allKho = await selectAll<KhoAlertRow>((from, to) => supabaseAdmin
      .from('soct_kho_hang').select(KHO_COLS).range(from, to))
    const info = new Map<string, KhoAlertRow>()
    for (const r of (allKho || [])) {
      if (!r?.ma_hang) continue
      info.set(r.ma_hang, r)
    }
    const { ufFind, membersByRoot } = buildEquivGroups(allKho || [])
    // Đại diện nhóm (đặt hàng + gắn badge): ưu tiên mã CÒN DÙNG, rồi TỒN cao nhất, rồi mã lớn nhất.
    const pickRep = (members: string[]): string => {
      let best = members[0], bs: [number, number, string] = [-1, -1, '']
      for (const m of members) {
        const mi = info.get(m); if (!mi) continue
        const s: [number, number, string] = [mi.ngung_su_dung ? 0 : 1, Number(mi.ton_kho) || 0, m]
        if (s[0] > bs[0] || (s[0] === bs[0] && (s[1] > bs[1] || (s[1] === bs[1] && s[2] > bs[2])))) { best = m; bs = s }
      }
      return best
    }
    // Chỉ phát nhóm chứa ÍT NHẤT 1 ứng viên (kho). Dedup theo gốc union-find.
    const emitRoots = new Set<string>(kho.map(k => ufFind(k.ma_hang)))
    const emitMas = new Set<string>()
    for (const r of emitRoots) for (const m of (membersByRoot.get(r) || [r])) emitMas.add(m)
    const choVe = await computeChoVe([...emitMas])

    const items = [...emitRoots].map(root => {
      const members = membersByRoot.get(root) || [root]
      const repMa = pickRep(members)
      const rep: Partial<KhoAlertRow> = info.get(repMa) || {}
      let ton = 0, choVeSum = 0, nguong: number | null = null
      const memberList: AlertMember[] = []
      for (const m of members) {
        const mi = info.get(m); if (!mi) continue
        const mt = Number(mi.ton_kho) || 0
        ton += mt; choVeSum += choVe[m] || 0
        const ng = mi.nguong_dat == null ? null : Number(mi.nguong_dat)
        if (ng != null && Number.isFinite(ng)) nguong = nguong == null ? ng : Math.max(nguong, ng)
        if (m !== repMa) memberList.push({ ma_hang: m, ton_kho: mt, ngung_su_dung: !!mi.ngung_su_dung })
      }
      return {
        ma_hang: repMa, ten_hang: rep.ten_hang, model: rep.model, hang: rep.hang,
        ton_kho: ton,             // TỒN GỘP cả nhóm
        nguong_dat: nguong,       // MAX ngưỡng các mã trong nhóm
        cho_ve: choVeSum,
        members: memberList,      // mã tương đương khác trong nhóm -> hiển thị ≡ + chẩn
      }
    })
    return NextResponse.json({ items })
  } catch (error: unknown) {
    console.error('Error GET canh-bao-ton:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải cảnh báo tồn' }, { status: 500 })
  }
}

// PUT { items: [{ ma_hang, nguong_dat }] }: lưu ngưỡng đặt lại hàng (từng mặt hàng / đại diện nhóm).
// nguong_dat rỗng/null = xóa ngưỡng (không cảnh báo). Khi mã thuộc nhóm tương đương (ma_thay_the),
// đồng thời xóa nguong_dat trên các mã phụ khác cùng nhóm để tránh ngưỡng cũ của mã phụ kéo ngược MAX(nguong_dat).
export async function PUT(request: Request) {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.thong_ke')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const { items } = await request.json()
    if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: 'Không có dòng nào để lưu' }, { status: 400 })

    // Tải đồ thị mã tương đương nhẹ (chỉ 2 cột) để đồng bộ sạch ngưỡng trong nhóm.
    const equivRows = await selectAll<{ ma_hang: string; ma_thay_the?: string | null }>((from, to) => supabaseAdmin
      .from('soct_kho_hang')
      .select('ma_hang, ma_thay_the')
      .range(from, to))
    const { canonicalByUpper, ufFind, membersByRoot } = buildEquivGroups(equivRows || [])

    // Validate trước và gom các mã được gửi lên rõ ràng (last-write-wins).
    const parsed: Array<{ ma_hang: string; value: number | null }> = []
    const explicitSet = new Set<string>()
    for (const it of items) {
      const raw = String(it?.ma_hang || '').trim()
      if (!raw) continue
      const canonical = canonicalByUpper.get(raw.toUpperCase()) || raw
      const v = it.nguong_dat === '' || it.nguong_dat == null ? null : Number(it.nguong_dat)
      if (v != null && (!Number.isFinite(v) || v < 0)) return NextResponse.json({ error: `Ngưỡng không hợp lệ (${canonical})` }, { status: 400 })
      parsed.push({ ma_hang: canonical, value: v })
      explicitSet.add(canonical)
    }

    let saved = 0
    const siblingsToClear = new Set<string>()
    for (const { ma_hang, value } of parsed) {
      const { error } = await supabaseAdmin.from('soct_kho_hang').update({ nguong_dat: value }).eq('ma_hang', ma_hang)
      if (error) throw error
      saved++
      if (canonicalByUpper.has(ma_hang.toUpperCase())) {
        const root = ufFind(ma_hang)
        for (const mem of (membersByRoot.get(root) || [])) {
          if (mem !== ma_hang && !explicitSet.has(mem)) siblingsToClear.add(mem)
        }
      }
    }

    // Xóa nguong_dat ở các mã phụ cùng nhóm tương đương để ngưỡng nhóm chỉ giữ 1 nguồn sự thật.
    if (siblingsToClear.size > 0) {
      for (const batch of chunkArray([...siblingsToClear], 150)) {
        const { error } = await supabaseAdmin
          .from('soct_kho_hang')
          .update({ nguong_dat: null })
          .in('ma_hang', batch)
        if (error) throw error
      }
    }

    await logAudit(session, 'Lưu ngưỡng cảnh báo tồn kho', `${saved} mặt hàng`)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true, saved })
  } catch (error: unknown) {
    console.error('Error PUT canh-bao-ton:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi lưu ngưỡng cảnh báo tồn' }, { status: 500 })
  }
}
