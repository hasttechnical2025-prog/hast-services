import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireKtvPerm } from '@/lib/ktv-kho-auth'
import { logAudit } from '@/lib/audit'

const ALL_FIELDS = [
  'khach_hang', 'dia_chi', 'to_kt', 'nv_kd', 'ly_do',
  'model', 'code', 'serial', 'counter', 'ins_date',
  'options', 'machine_condition',
  'toner_k', 'toner_c', 'toner_m', 'toner_y',
  'drum_k', 'drum_c', 'drum_m', 'drum_y',
  'dev_k', 'dev_c', 'dev_m', 'dev_y',
  'fuse', 'belt', 'roller',
  'feed0', 'feed1', 'feed2', 'feed_df', 'feed_du',
  'finisher', 'others', 'date',
] as const

const REQUIRED_FIELDS: [string, string][] = [
  ['khach_hang', 'Khách hàng'],
  ['dia_chi', 'Địa chỉ'],
  ['ly_do', 'Lý do nhập về'],
  ['model', 'Model'],
  ['serial', 'Số serial'],
  ['counter', 'Số counter'],
  ['machine_condition', 'Tình trạng máy'],
  ['toner_k', 'Hộp mực Đen K'],
  ['drum_k', 'Cụm trống Đen K'],
  ['fuse', 'Cụm sấy'],
  ['feed1', 'Kéo giấy Khay 1'],
  ['feed2', 'Kéo giấy Khay 2'],
  ['feed_df', 'DADF (kéo giấy)'],
  ['date', 'Ngày lập'],
]

type KhRow = {
  ma_may?: string | null
  serial?: string | null
  ten_khach_hang?: string | null
  dia_chi?: string | null
  vi_tri_dat_may?: string | null
  model?: string | null
  nv_kinh_doanh?: string | null
}

// GET ?serial=...  -> kiểm tra serial đã có BBGĐ trong bảng inspections chưa (cảnh báo, không chặn).
// GET ?suggest=1   -> danh sách gợi ý khách hàng/máy + NV kinh doanh từ dữ liệu thật của HAST.
export async function GET(request: Request) {
  try {
    const auth = await requireKtvPerm('can_bbgd_thue')
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const { searchParams } = new URL(request.url)
    const serial = (searchParams.get('serial') || '').trim()

    if (serial) {
      const { data: rows, error } = await supabaseAdmin
        .from('inspections')
        .select('created_at, khach_hang, data')
        .ilike('serial', serial)
        .order('created_at', { ascending: false })
        .limit(5)
      if (error) throw error
      const list = rows || []
      const latest = list[0]
      return NextResponse.json({
        serialCheck: {
          count: list.length,
          latest: latest
            ? {
                created_at: latest.created_at,
                khach_hang: latest.khach_hang || '',
                ktv: String((latest.data as Record<string, unknown> | null)?.ktv || ''),
              }
            : null,
        },
      })
    }

    if (searchParams.get('suggest') === '1') {
      const [customers, dmSales] = await Promise.all([
        selectAll<KhRow>((from, to) => supabaseAdmin
          .from('soct_khach_hang')
          .select('ma_may, serial, ten_khach_hang, dia_chi, vi_tri_dat_may, model, nv_kinh_doanh')
          .order('ten_khach_hang')
          .range(from, to) as PromiseLike<{ data: KhRow[] | null; error: unknown }>),
        supabaseAdmin
          .from('soct_danh_muc')
          .select('gia_tri')
          .eq('nhom', 'nv_kinh_doanh')
          .eq('active', true)
          .order('thu_tu'),
      ])

      const salesSet = new Set<string>()
      for (const r of (dmSales.data || []) as { gia_tri?: string | null }[]) {
        const v = String(r.gia_tri || '').trim()
        if (v) salesSet.add(v)
      }
      for (const c of customers) {
        const v = String(c.nv_kinh_doanh || '').trim()
        if (v) salesSet.add(v)
      }
      const sales = Array.from(salesSet).sort((a, b) => a.localeCompare(b, 'vi'))

      const compactCustomers = customers.map((c) => ({
        code: c.ma_may || '',
        serial: c.serial || '',
        name: c.ten_khach_hang || '',
        address: c.vi_tri_dat_may || c.dia_chi || '',
        model: c.model || '',
        nv_kd: c.nv_kinh_doanh || '',
      }))

      return NextResponse.json({ customers: compactCustomers, sales })
    }

    return NextResponse.json({ error: 'Thiếu tham số truy vấn' }, { status: 400 })
  } catch (error: unknown) {
    console.error('Error GET ktv giam-dinh-thue:', error)
    const msg = error instanceof Error ? error.message : 'Lỗi tải dữ liệu'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// POST: Lưu biên bản giám định máy thuê mới thẳng vào bảng `inspections` (dùng chung với Kho máy thuê HAST).
// KTV không tải .docx; văn phòng mở /qlkt/kho-hang/may-thue để xem, chỉnh sửa và xuất Word khi cần in.
export async function POST(request: Request) {
  try {
    const auth = await requireKtvPerm('can_bbgd_thue')
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const body = await request.json()
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Dữ liệu phiếu không hợp lệ' }, { status: 400 })
    }

    const clean: Record<string, string> = {}
    for (const k of ALL_FIELDS) {
      clean[k] = String(body[k] ?? '').trim()
    }
    clean.serial = clean.serial.toUpperCase()
    clean.code = clean.code.toUpperCase()
    clean.ktv = auth.session.full_name

    const missing = REQUIRED_FIELDS.filter(([k]) => !clean[k]).map(([, label]) => label)
    if (missing.length > 0) {
      return NextResponse.json(
        { error: `Vui lòng nhập đủ mục bắt buộc: ${missing.join(', ')}` },
        { status: 400 },
      )
    }

    const tgNum = auth.telegram_id && /^\d+$/.test(auth.telegram_id.trim())
      ? Number(auth.telegram_id.trim())
      : null

    const { data: inserted, error } = await supabaseAdmin
      .from('inspections')
      .insert({
        telegram_user_id: tgNum,
        serial: clean.serial || null,
        model: clean.model || null,
        khach_hang: clean.khach_hang || null,
        data: clean,
      })
      .select('id')
      .single()

    if (error) throw error

    await logAudit(
      auth.session,
      'Lập BBGĐ máy thuê',
      `Serial ${clean.serial} · ${clean.model} · KH: ${clean.khach_hang}`,
    )

    return NextResponse.json({ success: true, id: inserted?.id })
  } catch (error: unknown) {
    console.error('Error POST ktv giam-dinh-thue:', error)
    const msg = error instanceof Error ? error.message : 'Lỗi lưu biên bản'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
