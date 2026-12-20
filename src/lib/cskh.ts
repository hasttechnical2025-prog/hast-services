import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { getCauHinh } from '@/lib/config'
import { monthsSince, autoPhanLoai, laLoaiPhucVuCSKH, stripPhieuPrefix } from './cskh-utils'

export { monthsSince, autoPhanLoai, laLoaiPhucVuCSKH }

// Chia lô mảng lớn khi query .in(...) để tránh lỗi 414 URI Too Long của PostgREST.
export async function selectInChunks<T>(
  values: string[],
  chunkSize: number,
  runChunk: (chunk: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize)
    if (!chunk.length) continue
    const rows = await selectAll<T>((from, to) => runChunk(chunk, from, to))
    out.push(...rows)
  }
  return out
}

// Ngưỡng (tháng) phân loại — cấu hình qua soct_cau_hinh, mặc định 6 / 12.
export async function nguongPhanLoai(): Promise<{ nguyco: number; mat: number }> {
  const cfg = await getCauHinh()
  const nguyco = Math.max(1, Number(cfg['cskh_nguong_nguyco']) || 6)
  const mat = Math.max(nguyco + 1, Number(cfg['cskh_nguong_mat']) || 12)
  return { nguyco, mat }
}

interface PhieuVatTuRaw {
  ma_hang?: string | null
  so_luong?: number | null
  ten_hang_hd?: string | null
  da_tra?: boolean | null
  soct_kho_hang?: { ten_hang?: string | null } | { ten_hang?: string | null }[] | null
}

interface PhieuCskhRaw {
  id: string
  ma_may?: string | null
  ngay?: string | null
  report?: string | null
  loai_cong_viec?: string | null
  mien_phi?: boolean | null
  soct_chi_tiet_vat_tu?: PhieuVatTuRaw[] | null
}

// Đồng bộ CSKH từ PHIẾU GIAO VIỆC đã Hoàn thành (nguồn sống). maList rỗng/thiếu = toàn bộ.
// Quy tắc: 1 phiếu = 1 lượt phục vụ (gộp toàn bộ vật tư không trả kho của phiếu đó vào 1 dòng lịch sử).
// Idempotent: xóa lịch sử nguon='phieu' trong phạm vi rồi tái tạo; KHÔNG đụng dòng nguon='import'.
export async function syncCskhFromPhieu(maList?: string[]): Promise<{ may: number; lichsu_them: number; tao_moi: number }> {
  const scoped = Array.isArray(maList) && maList.length > 0
  const sel = 'id, ma_may, ngay, report, loai_cong_viec, mien_phi, soct_chi_tiet_vat_tu(ma_hang, so_luong, ten_hang_hd, da_tra, soct_kho_hang(ten_hang))'

  const phieu: PhieuCskhRaw[] = scoped
    ? await selectInChunks<PhieuCskhRaw>(maList as string[], 150, (chunk, f, t) =>
        supabaseAdmin.from('soct_cong_viec').select(sel).eq('ket_qua', 'Hoàn thành').in('ma_may', chunk).range(f, t)
      )
    : await selectAll<PhieuCskhRaw>((f, t) =>
        supabaseAdmin.from('soct_cong_viec').select(sel).eq('ket_qua', 'Hoàn thành').not('ma_may', 'is', null).range(f, t)
      )

  // Gom lịch sử theo máy: 1 phiếu hợp lệ = 1 lượt.
  const perMa = new Map<string, { thang: string; ngay: string; report: string; vat_tu: string; id_cong_viec: string }[]>()
  for (const p of phieu || []) {
    if (p.mien_phi) continue
    if (!laLoaiPhucVuCSKH(p.loai_cong_viec)) continue
    const ma = String(p.ma_may || '').trim()
    const ngay = String(p.ngay || '').slice(0, 10)
    const thang = ngay.slice(0, 7)
    if (!ma || !/^\d{4}-\d{2}$/.test(thang)) continue
    const ddmm = ngay.length === 10 ? `${ngay.slice(8, 10)}/${ngay.slice(5, 7)}` : ''

    const vts = (p.soct_chi_tiet_vat_tu || []).filter(v => !v.da_tra)
    const vtNames = vts
      .map(v => {
        const khoTen = Array.isArray(v.soct_kho_hang) ? v.soct_kho_hang[0]?.ten_hang : v.soct_kho_hang?.ten_hang
        const ten = (v.ten_hang_hd || khoTen || v.ma_hang || '').trim()
        if (!ten) return ''
        const sl = Number(v.so_luong) || 0
        return sl > 1 ? `${ten} x${sl}` : ten
      })
      .filter(Boolean)

    const body = vtNames.length
      ? vtNames.join(', ')
      : `Dịch vụ: ${String(p.loai_cong_viec || 'phục vụ').trim()}`
    const vat_tu = ddmm ? `[${ddmm}] ${body}` : body

    const arr = perMa.get(ma) || []
    arr.push({ thang, ngay, report: String(p.report || '').trim(), vat_tu, id_cong_viec: p.id })
    perMa.set(ma, arr)
  }

  const scope = scoped ? [...new Set(maList as string[])] : [...perMa.keys()]
  if (scope.length === 0) return { may: 0, lichsu_them: 0, tao_moi: 0 }

  // Xóa lịch sử nguon='phieu' cũ trong phạm vi -> tái tạo (idempotent).
  for (let i = 0; i < scope.length; i += 150) {
    const { error } = await supabaseAdmin
      .from('soct_cskh_lichsu')
      .delete()
      .eq('nguon', 'phieu')
      .in('ma_may', scope.slice(i, i + 150))
    if (error) throw error
  }

  // Khóa đã tồn tại (import + sót) -> chia chunk chống 414 URI Too Long.
  const existLs = await selectInChunks<{ ma_may: string; thang: string; vat_tu: string | null }>(
    scope,
    150,
    (chunk, f, t) => supabaseAdmin.from('soct_cskh_lichsu').select('ma_may, thang, vat_tu').in('ma_may', chunk).range(f, t)
  )
  const seen = new Set<string>(existLs.map(l => `${l.ma_may}|${l.thang}|${l.vat_tu || ''}`))

  const scopeSet = new Set(scope)
  const toIns: { ma_may: string; thang: string; vat_tu: string; nguon: string; id_cong_viec: string }[] = []
  for (const [ma, items] of perMa) {
    if (scoped && !scopeSet.has(ma)) continue
    for (const it of items) {
      let vt = it.vat_tu
      let key = `${ma}|${it.thang}|${vt}`
      // Nếu cùng ngày có 2 phiếu trùng y hệt vật tư -> kèm số phiếu để không bị nuốt mất lượt.
      if (seen.has(key) && it.report) {
        vt = it.ngay.length === 10
          ? `[${it.ngay.slice(8, 10)}/${it.ngay.slice(5, 7)} · #${it.report}] ${stripPhieuPrefix(vt)}`
          : `[#${it.report}] ${vt}`
        key = `${ma}|${it.thang}|${vt}`
      }
      if (seen.has(key)) continue
      seen.add(key)
      toIns.push({ ma_may: ma, thang: it.thang, vat_tu: vt, nguon: 'phieu', id_cong_viec: it.id_cong_viec })
    }
  }
  for (let i = 0; i < toIns.length; i += 500) {
    const { error } = await supabaseAdmin.from('soct_cskh_lichsu').insert(toIns.slice(i, i + 500))
    if (error) throw error
  }

  // Máy đã có trong CSKH? (chia chunk)
  const exMay = await selectInChunks<{ ma_may: string }>(
    scope,
    150,
    (chunk, f, t) => supabaseAdmin.from('soct_cskh_may').select('ma_may').in('ma_may', chunk).range(f, t)
  )
  const exSet = new Set<string>(exMay.map(m => String(m.ma_may)))

  // Tự tạo máy mới (có phiếu nhưng chưa trong CSKH) — khớp điểm máy.
  let taoMoi = 0
  const byMa = await layMapDiemMay()
  const newMay = [...perMa.keys()]
    .filter(ma => scopeSet.has(ma) && !exSet.has(ma))
    .map(ma => {
      const app = byMa.get(ma)
      return {
        ma_may: ma,
        ten_khach_hang: app?.ten_khach_hang || null,
        ma_khach_cum: app?.ma_khach_cum || null,
        ten_cum: app?.ten_cum || null,
        model: app?.model || null,
        dia_chi: app?.dia_chi || null,
        khop_diem_may: !!app,
      }
    })
  if (newMay.length) {
    for (let i = 0; i < newMay.length; i += 500) {
      const { error } = await supabaseAdmin
        .from('soct_cskh_may')
        .upsert(newMay.slice(i, i + 500), { onConflict: 'ma_may', ignoreDuplicates: true })
      if (error) throw error
    }
    taoMoi = newMay.length
    for (const n of newMay) exSet.add(n.ma_may)
  }

  // Tính lại lan_cuoi / so_lan_lay (1 phiếu = 1 lần) / vat_tu_gan_nhat từ TOÀN BỘ lịch sử (import + phiếu).
  const allLs = await selectInChunks<{ ma_may: string; thang: string; vat_tu: string | null; nguon?: string | null; id_cong_viec?: string | null }>(
    scope,
    150,
    (chunk, f, t) =>
      supabaseAdmin.from('soct_cskh_lichsu').select('ma_may, thang, vat_tu, nguon, id_cong_viec').in('ma_may', chunk).range(f, t)
  )
  const byMaLs = new Map<string, { max: string; nonPhieuCount: number; phieuIds: Set<string>; vtMax: string }>()
  for (const l of allLs) {
    const ma = String(l.ma_may)
    const o = byMaLs.get(ma) || { max: '', nonPhieuCount: 0, phieuIds: new Set<string>(), vtMax: '' }
    if (l.nguon === 'phieu' && l.id_cong_viec) {
      o.phieuIds.add(String(l.id_cong_viec))
    } else {
      o.nonPhieuCount++
    }
    if ((l.thang || '') >= o.max) {
      o.max = l.thang || ''
      o.vtMax = stripPhieuPrefix(l.vat_tu)
    }
    byMaLs.set(ma, o)
  }
  const upMay = [...byMaLs.entries()]
    .filter(([ma]) => exSet.has(ma))
    .map(([ma, o]) => ({
      ma_may: ma,
      lan_cuoi: o.max || null,
      so_lan_lay: o.nonPhieuCount + o.phieuIds.size,
      vat_tu_gan_nhat: o.vtMax || null,
      updated_at: new Date().toISOString(),
    }))
  for (let i = 0; i < upMay.length; i += 500) {
    const { error } = await supabaseAdmin.from('soct_cskh_may').upsert(upMay.slice(i, i + 500), { onConflict: 'ma_may' })
    if (error) throw error
  }

  return { may: byMaLs.size, lichsu_them: toIns.length, tao_moi: taoMoi }
}

// Tra điểm máy (app) theo ma_may -> tên khách/model/địa chỉ/cụm chuẩn. Dùng chung GET/POST/import.
export async function layMapDiemMay() {
  const [mays, cums] = await Promise.all([
    selectAll<{ ma_may: string; ten_khach_hang?: string | null; model?: string | null; dia_chi?: string | null; ma_khach_cum?: string | null }>((f, t) =>
      supabaseAdmin.from('soct_khach_hang').select('ma_may, ten_khach_hang, model, dia_chi, ma_khach_cum').not('ma_may', 'is', null).range(f, t)
    ),
    selectAll<{ ma_khach_hang: string; ten_khach_hang?: string | null }>((f, t) =>
      supabaseAdmin.from('soct_khach_cum').select('ma_khach_hang, ten_khach_hang').range(f, t)
    ),
  ])
  const cumTen = new Map<string, string>()
  for (const c of cums || []) cumTen.set(String(c.ma_khach_hang), c.ten_khach_hang || '')
  const byMa = new Map<string, { ten_khach_hang: string; model: string; dia_chi: string; ma_khach_cum: string; ten_cum: string }>()
  for (const m of mays || []) {
    const k = String(m.ma_may).trim()
    if (k && !byMa.has(k)) {
      byMa.set(k, {
        ten_khach_hang: m.ten_khach_hang || '',
        model: m.model || '',
        dia_chi: m.dia_chi || '',
        ma_khach_cum: m.ma_khach_cum || '',
        ten_cum: m.ma_khach_cum ? (cumTen.get(String(m.ma_khach_cum)) || '') : '',
      })
    }
  }
  return byMa
}
