import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { getCoordinatesFromAddress, getDistanceFromOffice } from '@/lib/routing'
import { getCauHinh } from '@/lib/config'
import { broadcastKhachChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { LOAI_HD_BAO_TRI } from '@/lib/bao-tri'

// Cho phép chạy lâu (geocode tuần tự nhiều dòng) trên Vercel
export const maxDuration = 300
export const dynamic = 'force-dynamic'
export const revalidate = 0

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

const BASE_ALLOWED = [
  'ten_khach_hang',
  'dia_chi',
  'vi_tri_dat_may',
  'ma_may',
  'serial',
  'model',
  'hang',
  'km_mac_dinh',
  'loai_hd',
  'ma_so_thue',
  'email_ke_toan',
  'ma_khach_cum',
] as const

const BAO_TRI_FIELDS = [
  'ngay_het_han_hdbt',
  'thang_bao_tri',
  'bat_dau_tu_thang',
  'tam_dung_tu_thang',
  'tam_dung_den_thang',
  'ghi_chu_bao_tri',
] as const

type RawCust = Record<string, unknown>

interface ExistingCust {
  id: string
  ma_may: string | null
  loai_hd: string | null
  serial: string | null
  ten_khach_hang: string | null
}

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ quản trị viên mới có quyền import Excel khách hàng' }, { status: 401 })
    }

    const body = await request.json()
    const customers = body?.customers as RawCust[] | undefined

    if (!Array.isArray(customers) || customers.length === 0) {
      return NextResponse.json({ error: 'Không có dữ liệu để import' }, { status: 400 })
    }

    // 1. Chuẩn hóa & khử trùng theo ma_may trong cùng file (dòng sau ghi đè dòng trước để tránh lỗi Postgres ON CONFLICT).
    const dedupMap = new Map<string, RawCust>()
    for (const c of customers) {
      const maMay = String(c.ma_may ?? '').trim()
      if (!maMay) continue
      dedupMap.set(maMay.toLowerCase(), { ...c, ma_may: maMay })
    }
    const uniqueInputs = [...dedupMap.values()]
    if (uniqueInputs.length === 0) {
      return NextResponse.json({ error: 'Không có dòng nào hợp lệ (thiếu Mã máy)' }, { status: 400 })
    }

    // 2. Kiểm tra trùng serial trong file & so với DB; kiểm tra ma_khach_cum tồn tại; kiểm tra loai_hd hiện có trong DB.
    const seenSerialInFile = new Map<string, string>()
    const incomingSerials: string[] = []
    const incomingCumCodes = new Set<string>()
    const incomingMaMays = uniqueInputs.map((c) => String(c.ma_may))

    for (const c of uniqueInputs) {
      const serial = String(c.serial ?? '').trim()
      if (serial) {
        const key = serial.toLowerCase()
        const prevMa = seenSerialInFile.get(key)
        if (prevMa) {
          return NextResponse.json(
            { error: `Trùng số Serial "${serial}" trong file Excel (Mã máy ${prevMa} và ${String(c.ma_may)}).` },
            { status: 400 }
          )
        }
        seenSerialInFile.set(key, String(c.ma_may))
        incomingSerials.push(serial)
      }
      const cum = String(c.ma_khach_cum ?? '').trim()
      if (cum) incomingCumCodes.add(cum)
    }

    // Tra hiện trạng các mã máy trong DB (để biết máy nào đang là HĐBT/MF -> không ghi đè cột bảo trì)
    const existingChunks = await Promise.all(
      chunkArray(incomingMaMays, 200).map(async (chunk) => {
        const { data } = await supabaseAdmin
          .from('soct_khach_hang')
          .select('id, ma_may, loai_hd, serial, ten_khach_hang')
          .in('ma_may', chunk)
        return (data || []) as ExistingCust[]
      })
    )
    const existingByMa = new Map<string, ExistingCust>()
    for (const r of existingChunks.flat()) {
      if (r.ma_may) existingByMa.set(r.ma_may.toLowerCase(), r)
    }

    // HĐBT/MF bắt buộc gắn Khách cụm: chặn máy bảo trì MỚI không có cụm, hoặc file XÓA cụm máy bảo trì.
    const thieuCum: string[] = []
    for (const c of uniqueInputs) {
      const existing = existingByMa.get(String(c.ma_may).toLowerCase())
      const effLoai = String(c.loai_hd ?? existing?.loai_hd ?? '').trim()
      if (!LOAI_HD_BAO_TRI.includes(effLoai)) continue
      const cumProvided = c.ma_khach_cum !== undefined
      const cumVal = String(c.ma_khach_cum ?? '').trim()
      if (!existing) { if (!cumVal) thieuCum.push(String(c.ma_may)) }   // máy mới bảo trì phải có cụm
      else if (cumProvided && !cumVal) thieuCum.push(String(c.ma_may)) // file để trống cụm -> sẽ xóa cụm máy bảo trì
    }
    if (thieuCum.length > 0) {
      return NextResponse.json(
        { error: `Máy HĐBT/MF bắt buộc gắn Khách cụm — thiếu cụm ở: ${thieuCum.slice(0, 8).join(', ')}${thieuCum.length > 8 ? '…' : ''}` },
        { status: 400 }
      )
    }

    // Kiểm tra trùng serial với điểm máy KHÁC trong DB
    if (incomingSerials.length > 0) {
      const allSerialRows = await selectAll<{ id: string; ma_may: string | null; serial: string | null; ten_khach_hang: string | null }>((from, to) =>
        supabaseAdmin.from('soct_khach_hang').select('id, ma_may, serial, ten_khach_hang').not('serial', 'is', null).range(from, to)
      )
      const dbSerialMap = new Map<string, { ma_may: string | null; ten_khach_hang: string | null }>()
      for (const r of allSerialRows) {
        if (r.serial) dbSerialMap.set(r.serial.trim().toLowerCase(), { ma_may: r.ma_may, ten_khach_hang: r.ten_khach_hang })
      }
      for (const [serialKey, maMay] of seenSerialInFile.entries()) {
        const hit = dbSerialMap.get(serialKey)
        if (hit && (hit.ma_may || '').toLowerCase() !== maMay.toLowerCase()) {
          return NextResponse.json(
            { error: `Serial "${serialKey.toUpperCase()}" (Mã máy ${maMay}) đã tồn tại ở khách hàng: ${hit.ten_khach_hang || hit.ma_may || '?'}` },
            { status: 400 }
          )
        }
      }
    }

    // Kiểm tra mã khách cụm tồn tại trong bảng soct_khach_cum (nếu file có gán cụm)
    if (incomingCumCodes.size > 0) {
      const cumArr = [...incomingCumCodes]
      const validCums = new Set<string>()
      for (const chunk of chunkArray(cumArr, 200)) {
        const { data } = await supabaseAdmin.from('soct_khach_cum').select('ma_khach_hang').in('ma_khach_hang', chunk)
        for (const r of (data || []) as { ma_khach_hang: string }[]) validCums.add(r.ma_khach_hang)
      }
      const missingCums = cumArr.filter((code) => !validCums.has(code))
      if (missingCums.length > 0) {
        return NextResponse.json(
          { error: `Mã khách cụm chưa tồn tại trong hệ thống: ${missingCums.slice(0, 5).join(', ')}${missingCums.length > 5 ? '…' : ''}` },
          { status: 400 }
        )
      }
    }

    // 3. Tọa độ văn phòng (từ cấu hình) để tính KM cho dòng thiếu KM
    const cfg = await getCauHinh()
    const vpLat = parseFloat(cfg.vp_lat || '') || 21.011681
    const vpLng = parseFloat(cfg.vp_lng || '') || 105.809180
    const geocodeOn = (cfg.geocode_import ?? '1') !== '0'

    // Tách 2 batch upsert để BẢO VỆ dữ liệu mirror bảo trì:
    // - baoTriRows (máy HĐBT/MF — kể cả đang là HĐBT/MF trong DB): KHÔNG gửi 6 cột bảo trì -> Postgres giữ nguyên giá trị mirror.
    // - otherRows (máy thuê/CPC/thường): giữ cột ngay_het_han_hdbt (và các cột bảo trì nếu có).
    let geocoded = 0
    const baoTriRows: Record<string, unknown>[] = []
    const otherRows: Record<string, unknown>[] = []

    for (const c of uniqueInputs) {
      const row: Record<string, unknown> = {}
      for (const k of BASE_ALLOWED) {
        if (c[k] !== undefined) {
          if (k === 'serial' || k === 'ma_khach_cum' || k === 'ma_so_thue' || k === 'email_ke_toan' || k === 'vi_tri_dat_may') {
            const s = String(c[k] ?? '').trim()
            row[k] = s || null
          } else {
            row[k] = c[k] === '' ? null : c[k]
          }
        }
      }

      const existing = existingByMa.get(String(c.ma_may).toLowerCase())
      const nextLoai = String(row.loai_hd ?? existing?.loai_hd ?? '').trim()
      const curLoai = String(existing?.loai_hd ?? '').trim()
      const isBaoTri = LOAI_HD_BAO_TRI.includes(nextLoai) || LOAI_HD_BAO_TRI.includes(curLoai)

      if (!isBaoTri) {
        for (const k of BAO_TRI_FIELDS) {
          if (c[k] !== undefined) row[k] = c[k] === '' ? null : c[k]
        }
      }

      const missingKm = row.km_mac_dinh == null || row.km_mac_dinh === ''
      if (geocodeOn && missingKm && typeof row.dia_chi === 'string' && row.dia_chi) {
        const coords = await getCoordinatesFromAddress(row.dia_chi)
        if (coords) {
          row.lat = coords.lat
          row.lng = coords.lng
          const dist = await getDistanceFromOffice(coords.lat, coords.lng, vpLat, vpLng)
          if (dist !== null) row.km_mac_dinh = Math.round(dist * 10) / 10
          geocoded++
        }
        await sleep(1100)
      }

      if (isBaoTri) baoTriRows.push(row)
      else otherRows.push(row)
    }

    let totalUpserted = 0
    if (baoTriRows.length > 0) {
      const { data, error } = await supabaseAdmin
        .from('soct_khach_hang')
        .upsert(baoTriRows, { onConflict: 'ma_may' })
        .select('id')
      if (error) throw error
      totalUpserted += (data || []).length
    }
    if (otherRows.length > 0) {
      const { data, error } = await supabaseAdmin
        .from('soct_khach_hang')
        .upsert(otherRows, { onConflict: 'ma_may' })
        .select('id')
      if (error) throw error
      totalUpserted += (data || []).length
    }

    await logAudit(
      session,
      'Import Excel khách hàng',
      `${totalUpserted} điểm máy${baoTriRows.length ? ` (${baoTriRows.length} máy HĐBT/MF giữ nguyên lịch bảo trì)` : ''}${geocoded ? ` · tự tính KM ${geocoded} dòng` : ''}`
    )
    await broadcastKhachChanged()
    return NextResponse.json({ success: true, count: totalUpserted, geocoded, baoTriProtected: baoTriRows.length })
  } catch (error: unknown) {
    console.error('Lỗi bulk import:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi import khách hàng' }, { status: 500 })
  }
}
