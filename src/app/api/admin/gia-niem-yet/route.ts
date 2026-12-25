import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab, requireRole } from '@/lib/session'
import { broadcastKhoChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import { parseDecMoney } from '@/ui/format'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface KhoGiaRow {
  ma_hang: string
  ten_hang?: string | null
  model?: string | null
  hang?: string | null
  ton_kho?: number | null
  ngung_su_dung?: boolean | string | null
  ma_thay_the?: string | null
  gia_niem_yet?: number | null
  gia_nhan_vien?: number | null
  gia_quan_ly?: number | null
}

interface GiaOutRow {
  ma_hang: string
  ten_hang: string | null
  model: string | null
  hang: string | null
  ton_kho: number
  ngung_su_dung: boolean
  ma_thay_the: string | null
  gia_niem_yet?: number | null
  gia_nhan_vien?: number | null
  gia_quan_ly?: number | null
}

interface PriceUpdatePayload {
  gia_niem_yet?: number | null
  gia_nhan_vien?: number | null
  gia_quan_ly?: number | null
}

// Cột giá role được XEM. admin: cả 3. tech_admin: cả 3. staff: niêm yết + nhân viên. kthc/kinh_doanh: chỉ niêm yết.
function priceCols(role: string) {
  if (role === 'admin' || role === 'tech_admin') return { niem_yet: true, nhan_vien: true, quan_ly: true }
  if (role === 'staff') return { niem_yet: true, nhan_vien: true, quan_ly: false }
  return { niem_yet: true, nhan_vien: false, quan_ly: false }
}

function isNgung(v: boolean | string | null | undefined): boolean {
  return v === true || String(v).toLowerCase() === 'true'
}

function parsePrice(v: unknown): number | null {
  if (v === '' || v == null) return null
  const n = typeof v === 'number' ? v : parseDecMoney(String(v))
  if (n == null || !Number.isFinite(n) || n < 0) return null
  return roundDec(n, INVOICE_MAX_DECIMALS)
}

// GET: danh sách vật tư + giá (đã lọc cột theo role).
// Non-admin: ẩn hàng ngưng sử dụng & chỉ trả mã có >= 1 cột giá được phép xem (≠ null). Giữ cột tồn kho để tra cứu.
export async function GET() {
  try {
    const session = await requireTab('kho_hang', 'kho_hang.gia_niem_yet')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    const isAdmin = session.role === 'admin'
    const cols = priceCols(session.role)

    const rows = await selectAll<KhoGiaRow>((from, to) =>
      supabaseAdmin
        .from('soct_kho_hang')
        .select('ma_hang, ten_hang, model, hang, ton_kho, ngung_su_dung, ma_thay_the, gia_niem_yet, gia_nhan_vien, gia_quan_ly')
        .order('ma_hang', { ascending: true })
        .range(from, to),
    )

    const list: GiaOutRow[] = []
    for (const r of rows || []) {
      const ngung = isNgung(r.ngung_su_dung)
      if (!isAdmin && ngung) continue
      const o: GiaOutRow = {
        ma_hang: r.ma_hang,
        ten_hang: r.ten_hang ?? null,
        model: r.model ?? null,
        hang: r.hang ?? null,
        ton_kho: Number(r.ton_kho) || 0,
        ngung_su_dung: ngung,
        ma_thay_the: r.ma_thay_the ?? null,
      }
      if (cols.niem_yet) o.gia_niem_yet = r.gia_niem_yet ?? null
      if (cols.nhan_vien) o.gia_nhan_vien = r.gia_nhan_vien ?? null
      if (cols.quan_ly) o.gia_quan_ly = r.gia_quan_ly ?? null
      if (!isAdmin) {
        const hasAny =
          (cols.niem_yet && o.gia_niem_yet != null) ||
          (cols.nhan_vien && o.gia_nhan_vien != null) ||
          (cols.quan_ly && o.gia_quan_ly != null)
        if (!hasAny) continue
      }
      list.push(o)
    }

    return NextResponse.json({ data: list, cols, canEdit: isAdmin })
  } catch (error: unknown) {
    console.error('Error GET gia-niem-yet:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi tải giá niêm yết' },
      { status: 500 },
    )
  }
}

// PUT: nhập/sửa giá — CHỈ admin.
// Hỗ trợ đơn lẻ { ma_hang, gia_niem_yet?, gia_nhan_vien?, gia_quan_ly? } hoặc hàng loạt { items: [...] }.
// So khớp ma_hang không phân biệt hoa/thường với soct_kho_hang để tránh bỏ sót mã cũ viết thường.
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được nhập giá niêm yết' }, { status: 401 })
    const b = (await request.json()) as {
      items?: Array<{ ma_hang?: unknown; gia_niem_yet?: unknown; gia_nhan_vien?: unknown; gia_quan_ly?: unknown }>
      ma_hang?: unknown
      gia_niem_yet?: unknown
      gia_nhan_vien?: unknown
      gia_quan_ly?: unknown
    }

    // BULK: chỉ UPDATE mã đã có trong kho (không tạo mã mới). Nếu dán trùng mã trong cùng lần -> lấy dòng cuối.
    if (Array.isArray(b.items)) {
      const existingRows = await selectAll<{ ma_hang: string }>((from, to) =>
        supabaseAdmin.from('soct_kho_hang').select('ma_hang').range(from, to),
      )
      const canonicalByUpper = new Map<string, string>()
      for (const r of existingRows || []) {
        if (r?.ma_hang) canonicalByUpper.set(r.ma_hang.trim().toUpperCase(), r.ma_hang)
      }

      const mergedByCanonical = new Map<string, PriceUpdatePayload>()
      for (const it of b.items) {
        const raw = String(it?.ma_hang || '').trim()
        if (!raw) continue
        const canonical = canonicalByUpper.get(raw.toUpperCase())
        if (!canonical) continue
        const prev = mergedByCanonical.get(canonical) || {}
        const next: PriceUpdatePayload = { ...prev }
        if (it.gia_niem_yet !== undefined) next.gia_niem_yet = parsePrice(it.gia_niem_yet)
        if (it.gia_nhan_vien !== undefined) next.gia_nhan_vien = parsePrice(it.gia_nhan_vien)
        if (it.gia_quan_ly !== undefined) next.gia_quan_ly = parsePrice(it.gia_quan_ly)
        if (Object.keys(next).length > 0) mergedByCanonical.set(canonical, next)
      }

      let count = 0
      for (const [ma, updates] of mergedByCanonical) {
        const { data, error } = await supabaseAdmin
          .from('soct_kho_hang')
          .update(updates)
          .eq('ma_hang', ma)
          .select('ma_hang')
        if (error) throw error
        if (data && data.length) count++
      }

      await logAudit(session, 'Import giá niêm yết', `${count} mã`)
      await broadcastKhoChanged()
      return NextResponse.json({ success: true, count })
    }

    const maRaw = String(b.ma_hang || '').trim()
    if (!maRaw) return NextResponse.json({ error: 'Thiếu mã hàng' }, { status: 400 })
    const updates: PriceUpdatePayload = {}
    if (b.gia_niem_yet !== undefined) updates.gia_niem_yet = parsePrice(b.gia_niem_yet)
    if (b.gia_nhan_vien !== undefined) updates.gia_nhan_vien = parsePrice(b.gia_nhan_vien)
    if (b.gia_quan_ly !== undefined) updates.gia_quan_ly = parsePrice(b.gia_quan_ly)
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Không có giá để cập nhật' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_kho_hang')
      .update(updates)
      .eq('ma_hang', maRaw)
      .select('ma_hang')
    if (error) throw error

    if (!data || data.length === 0) {
      return NextResponse.json({ error: `Không tìm thấy mã hàng "${maRaw}" trong kho` }, { status: 404 })
    }

    await logAudit(session, 'Sửa giá niêm yết', maRaw)
    await broadcastKhoChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT gia-niem-yet:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lỗi lưu giá niêm yết' },
      { status: 500 },
    )
  }
}
