import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { onAirFromFob, isExpired, vnTodayISO, parseBhDateISO } from '@/lib/bao-hanh'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type Body = Record<string, unknown>

const str = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  return s || null
}
const strUpper = (v: unknown): string | null => {
  const s = String(v ?? '').trim().toUpperCase()
  return s || null
}
const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1

const LEGACY_BOOL_KEYS = [
  'judg_install', 'judg_tech', 'judg_goods', 'judg_info',
  'att_invoice', 'att_mhc', 'att_faulty', 'att_sample', 'att_po', 'att_license',
] as const

const DATE_FIELDS: { key: string; label: string }[] = [
  { key: 'ngay', label: 'Ngày lập' },
  { key: 'fob_date', label: 'Ngày FOB' },
  { key: 'defect_date', label: 'Ngày hỏng' },
  { key: 'goods_received_date', label: 'Ngày hàng về' },
  { key: 'ngay_hen_tra', label: 'Ngày hẹn trả' },
]

// Dựng payload ghi DB từ body (chỉ field hợp lệ). Tự tính on_air từ fob_date.
function buildPayload(b: Body): { payload?: Record<string, unknown>; error?: string } {
  const dates: Record<string, string | null> = {}
  for (const df of DATE_FIELDS) {
    const raw = b[df.key]
    if (raw != null && String(raw).trim() !== '') {
      const parsed = parseBhDateISO(raw)
      if (!parsed) return { error: `${df.label} không hợp lệ: "${String(raw)}"` }
      dates[df.key] = parsed
    } else {
      dates[df.key] = null
    }
  }

  const fob = dates.fob_date
  const payload: Record<string, unknown> = {
    ngay: dates.ngay,
    ktv: str(b.ktv),
    serial: str(b.serial),
    item_no: str(b.item_no),
    model: str(b.model),
    fob_date: fob,
    invoice_no: str(b.invoice_no),
    do_no: str(b.do_no),
    on_air: onAirFromFob(fob) || null,
    product_code: strUpper(b.product_code),
    ten_claim: str(b.ten_claim),
    don_vi: str(b.don_vi),
    defect_date: dates.defect_date,
    contents: str(b.contents),
    possible_cause: str(b.possible_cause),
    tinh_trang_vi: str(b.tinh_trang_vi),
    nguyen_nhan_vi: str(b.nguyen_nhan_vi),
    co_claim: bool(b.co_claim),
    co_ban_giao: bool(b.co_ban_giao),
    claim_sent: bool(b.claim_sent),
    fbvn_claim_no: strUpper(b.fbvn_claim_no),
    goods_received: bool(b.goods_received),
    goods_received_date: dates.goods_received_date,
    ma_tra_ve: strUpper(b.ma_tra_ve),
    back_to_customer: bool(b.back_to_customer),
    customer: str(b.customer),
    dia_chi: str(b.dia_chi),
    nguoi_lien_he: str(b.nguoi_lien_he),
    dien_thoai: str(b.dien_thoai),
    counter: str(b.counter),
    huong_giai_quyet: str(b.huong_giai_quyet),
    ngay_hen_tra: dates.ngay_hen_tra,
    ghi_chu: str(b.ghi_chu),
  }

  // Chỉ ghi các cột judg_*/att_* cũ nếu client thực sự truyền lên (tránh ghi đè false lên dữ liệu lịch sử).
  for (const k of LEGACY_BOOL_KEYS) {
    if (k in b) payload[k] = bool(b[k])
  }

  return { payload }
}

// Chặn lập claim khi NGÀY LẬP CLAIM (p.ngay, mặc định hôm nay) đã quá On-air — chỉ khi có mặt Claim.
function expiredError(p: Record<string, unknown>): string | null {
  const onAir = typeof p.on_air === 'string' ? p.on_air : ''
  if (p.co_claim && onAir) {
    const claimRef = (typeof p.ngay === 'string' && p.ngay) ? p.ngay : vnTodayISO()
    if (isExpired(onAir, claimRef)) {
      return `Ngày lập claim (${claimRef}) đã quá hạn bảo hành (On-air ${onAir}) — không lập claim được.`
    }
  }
  return null
}

// Cột cho DANH SÁCH Sổ bảo hành: ĐỦ để hiển thị bảng + lọc/tìm + CSV + nút thao tác.
const LIST_COLS = 'id, ngay, ktv, serial, model, product_code, on_air, so_form_a, so_bb, fbvn_claim_no, customer, ten_claim, ma_tra_ve, goods_received_date, claim_sent, goods_received, back_to_customer, co_claim, co_ban_giao, lap_tra, lap_tra_ma, lap_tra_sl, lap_tra_luc'

export async function GET(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (id) {
      const { data, error } = await supabaseAdmin.from('soct_bh_fbvn').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      if (!data) return NextResponse.json({ error: 'Không tìm thấy ca bảo hành' }, { status: 404 })
      return NextResponse.json({ data })
    }

    const rows = await selectAll<Record<string, unknown>>((from, to) =>
      supabaseAdmin.from('soct_bh_fbvn').select(LIST_COLS).order('id', { ascending: false }).range(from, to))
    return NextResponse.json({ data: rows || [] })
  } catch (error: unknown) {
    console.error('Error GET bh/fbvn:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const built = buildPayload(b)
    if (built.error || !built.payload) return NextResponse.json({ error: built.error || 'Dữ liệu không hợp lệ' }, { status: 400 })
    const p = built.payload

    if (!p.co_claim && !p.co_ban_giao) {
      return NextResponse.json({ error: 'Cần bật ít nhất 1 mặt: Claim hãng hoặc Bàn giao khách.' }, { status: 400 })
    }
    if (!p.serial && !p.customer) {
      return NextResponse.json({ error: 'Bản ghi rỗng — cần ít nhất Serial hoặc Khách hàng.' }, { status: 400 })
    }
    const err = expiredError(p)
    if (err) return NextResponse.json({ error: err }, { status: 400 })

    p.created_by = session.full_name || null
    const { data, error } = await supabaseAdmin.from('soct_bh_fbvn').insert(p).select('id').single()
    if (error) throw error

    await logAudit(session, 'Thêm ca bảo hành FBVN', `serial ${String(p.serial || '-')}${p.customer ? ` · ${String(p.customer)}` : ''}`)
    return NextResponse.json({ success: true, id: data?.id })
  } catch (error: unknown) {
    console.error('Error POST bh/fbvn:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const id = b.id
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const built = buildPayload(b)
    if (built.error || !built.payload) return NextResponse.json({ error: built.error || 'Dữ liệu không hợp lệ' }, { status: 400 })
    const p = built.payload

    if (!p.co_claim && !p.co_ban_giao) {
      return NextResponse.json({ error: 'Cần bật ít nhất 1 mặt: Claim hãng hoặc Bàn giao khách.' }, { status: 400 })
    }
    const err = expiredError(p)
    if (err) return NextResponse.json({ error: err }, { status: 400 })

    p.updated_at = new Date().toISOString()
    const { data, error } = await supabaseAdmin
      .from('soct_bh_fbvn')
      .update(p)
      .eq('id', id)
      .select('id, serial, customer')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Không tìm thấy ca bảo hành' }, { status: 404 })

    await logAudit(session, 'Sửa ca bảo hành FBVN', `serial ${data.serial || '-'} · id ${String(id)}`)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT bh/fbvn:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_bh_fbvn')
      .delete()
      .eq('id', id)
      .select('id, serial, customer, so_form_a')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Không tìm thấy ca bảo hành' }, { status: 404 })

    const desc = [data.so_form_a, data.serial ? `serial ${data.serial}` : null, data.customer].filter(Boolean).join(' · ') || `id ${id}`
    await logAudit(session, 'Xóa ca bảo hành FBVN', desc)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE bh/fbvn:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
