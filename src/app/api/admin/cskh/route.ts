import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastCskhChanged } from '@/lib/realtime'
import { autoPhanLoai, nguongPhanLoai, layMapDiemMay } from '@/lib/cskh'
import { computeLogSummaryByMachine, type CskhLogSlim } from '@/lib/cskh-utils'
import { getCauHinh } from '@/lib/config'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const gate = () => requireTab('cong_viec', 'cong_viec.cham_soc_kh')
const GIAI_DOAN = ['chua_lien_he', 'da_lien_he', 'quan_tam', 'da_quay_lai', 'tu_choi']
const PHAN_LOAI = ['dang_dung', 'nguy_co', 'da_mat']

interface CskhMayRow {
  id: number
  ma_may: string
  ten_khach_hang?: string | null
  ma_khach_cum?: string | null
  ten_cum?: string | null
  model?: string | null
  dia_chi?: string | null
  nguoi_lien_he?: string | null
  dien_thoai?: string | null
  lan_cuoi?: string | null
  so_lan_lay?: number | null
  vat_tu_gan_nhat?: string | null
  phan_loai?: string | null
  phan_loai_tay?: boolean | null
  giai_doan?: string | null
  khop_diem_may?: boolean | null
  ghi_chu?: string | null
  an?: boolean | null
}

// GET: danh sách máy CSKH + lần chăm gần nhất / hẹn chưa xử lý (kể cả quá hạn). Phân loại tự suy (trừ khi sửa tay).
export async function GET() {
  try {
    const session = await gate()
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const [mays, logs, lichsuNguon, { nguyco, mat }, byMa, cfg] = await Promise.all([
      selectAll<CskhMayRow>((f, t) => supabaseAdmin.from('soct_cskh_may').select('*').eq('an', false).range(f, t)),
      selectAll<CskhLogSlim>((f, t) => supabaseAdmin.from('soct_cskh_log').select('id, ma_may, ngay, ngay_hen, created_at').range(f, t)),
      selectAll<{ ma_may: string; nguon?: string | null }>((f, t) => supabaseAdmin.from('soct_cskh_lichsu').select('ma_may, nguon').range(f, t)),
      nguongPhanLoai(),
      layMapDiemMay(), // khớp điểm máy ĐỘNG lúc đọc: thêm máy vào điểm máy xong, Tải lại là khớp lại
      getCauHinh(),
    ])

    // Nguồn lịch sử theo máy (App=phiếu / Import) -> nhãn ở danh sách.
    const nguonMap = new Map<string, { app: boolean; imp: boolean }>()
    for (const l of lichsuNguon || []) {
      const k = String(l.ma_may)
      const o = nguonMap.get(k) || { app: false, imp: false }
      if (l.nguon === 'phieu') o.app = true
      else o.imp = true
      nguonMap.set(k, o)
    }

    // Tổng hợp nhật ký dùng chung công thức với Chuông header (/api/admin/cskh/hen).
    const agg = computeLogSummaryByMachine(logs || [])

    const rows = (mays || []).map(m => {
      const a = agg.get(String(m.ma_may))
      const phan_loai = m.phan_loai_tay && m.phan_loai ? m.phan_loai : autoPhanLoai(m.lan_cuoi, nguyco, mat)
      const giai_doan = m.giai_doan || 'chua_lien_he'
      const closed = giai_doan === 'da_quay_lai' || giai_doan === 'tu_choi'
      const app = byMa.get(String(m.ma_may).trim()) // ưu tiên dữ liệu điểm máy app (nếu đã khớp)
      return {
        id: m.id,
        ma_may: m.ma_may,
        ten_khach_hang: app?.ten_khach_hang || m.ten_khach_hang || '',
        ma_khach_cum: app?.ma_khach_cum || m.ma_khach_cum || '',
        ten_cum: app?.ten_cum || m.ten_cum || '',
        model: app?.model || m.model || '',
        dia_chi: app?.dia_chi || m.dia_chi || '',
        nguoi_lien_he: m.nguoi_lien_he || '',
        dien_thoai: m.dien_thoai || '',
        lan_cuoi: m.lan_cuoi || '',
        so_lan_lay: m.so_lan_lay || 0,
        vat_tu_gan_nhat: m.vat_tu_gan_nhat || '',
        phan_loai,
        phan_loai_tay: !!m.phan_loai_tay,
        giai_doan,
        khop_diem_may: !!app,
        ghi_chu: m.ghi_chu || '',
        lan_cham: a?.lan_cham || null,
        // Máy đã chốt (Đã quay lại / Từ chối) không treo hẹn cũ gây nhiễu.
        hen: closed ? null : (a?.hen || null),
        co_app: !!nguonMap.get(String(m.ma_may))?.app,
        co_import: !!nguonMap.get(String(m.ma_may))?.imp,
      }
    })
    return NextResponse.json({ data: rows, nguong: { nguyco, mat }, sync_luc: cfg['cskh_sync_phieu_luc'] || null })
  } catch (error: unknown) {
    console.error('Error GET cskh:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// POST: thêm MÁY thủ công (tra điểm máy nếu khớp). Nếu mã máy từng bị ẩn (an=true) thì tự khôi phục.
export async function POST(request: Request) {
  try {
    const session = await gate()
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    const b = await request.json()
    const ma_may = String(b.ma_may || '').trim()
    if (!ma_may) return NextResponse.json({ error: 'Nhập mã máy' }, { status: 400 })

    const byMa = await layMapDiemMay()
    const app = byMa.get(ma_may)

    const { data: existing } = await supabaseAdmin
      .from('soct_cskh_may')
      .select('id, an')
      .eq('ma_may', ma_may)
      .maybeSingle()

    if (existing) {
      if (!existing.an) {
        return NextResponse.json({ error: 'Mã máy đã có trong danh sách CSKH' }, { status: 409 })
      }
      const restorePatch: Record<string, unknown> = {
        an: false,
        khop_diem_may: !!app,
        updated_at: new Date().toISOString(),
      }
      if (app) {
        restorePatch.ten_khach_hang = app.ten_khach_hang || null
        restorePatch.ma_khach_cum = app.ma_khach_cum || null
        restorePatch.ten_cum = app.ten_cum || null
        restorePatch.model = app.model || null
        restorePatch.dia_chi = app.dia_chi || null
      }
      const { error } = await supabaseAdmin.from('soct_cskh_may').update(restorePatch).eq('id', existing.id)
      if (error) throw error
      await logAudit(session, 'Khôi phục máy CSKH', ma_may)
      await broadcastCskhChanged()
      return NextResponse.json({ success: true, id: existing.id, restored: true })
    }

    const row: Record<string, unknown> = {
      ma_may,
      ten_khach_hang: app?.ten_khach_hang || String(b.ten_khach_hang || '').trim() || null,
      ma_khach_cum: app?.ma_khach_cum || null,
      ten_cum: app?.ten_cum || null,
      model: app?.model || String(b.model || '').trim() || null,
      dia_chi: app?.dia_chi || String(b.dia_chi || '').trim() || null,
      nguoi_lien_he: String(b.nguoi_lien_he || '').trim() || null,
      dien_thoai: String(b.dien_thoai || '').trim() || null,
      vat_tu_gan_nhat: String(b.vat_tu_gan_nhat || '').trim() || null,
      lan_cuoi: String(b.lan_cuoi || '').slice(0, 7) || null,
      khop_diem_may: !!app,
      created_by: session.id,
    }
    const { data, error } = await supabaseAdmin.from('soct_cskh_may').insert(row).select('id').single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Mã máy đã có trong danh sách CSKH' }, { status: 409 })
      throw error
    }
    await logAudit(session, 'Thêm máy CSKH', ma_may)
    await broadcastCskhChanged()
    return NextResponse.json({ success: true, id: data?.id })
  } catch (error: unknown) {
    console.error('Error POST cskh:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// PUT: sửa máy — đổi giai đoạn, đè phân loại tay, sửa liên hệ/ghi chú.
export async function PUT(request: Request) {
  try {
    const session = await gate()
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    const b = await request.json()
    if (!b.id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    const up: Record<string, unknown> = { updated_at: new Date().toISOString() }
    const changed: string[] = []
    for (const k of ['nguoi_lien_he', 'dien_thoai', 'ghi_chu'] as const) {
      if (b[k] !== undefined) {
        up[k] = String(b[k] ?? '').trim() || null
        changed.push(k)
      }
    }
    if (b.giai_doan !== undefined && GIAI_DOAN.includes(b.giai_doan)) {
      up.giai_doan = b.giai_doan
      changed.push(`giai_doan=${b.giai_doan}`)
    }
    if (b.phan_loai !== undefined) {
      if (b.phan_loai === 'auto') {
        up.phan_loai_tay = false
        up.phan_loai = null
        changed.push('phan_loai=auto')
      } else if (PHAN_LOAI.includes(b.phan_loai)) {
        up.phan_loai_tay = true
        up.phan_loai = b.phan_loai
        changed.push(`phan_loai=${b.phan_loai}`)
      }
    }
    const { data, error } = await supabaseAdmin.from('soct_cskh_may').update(up).eq('id', b.id).select('ma_may').maybeSingle()
    if (error) throw error
    await logAudit(session, 'Cập nhật CSKH', `${data?.ma_may || b.id}${changed.length ? ` (${changed.join(', ')})` : ''}`)
    await broadcastCskhChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT cskh:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// DELETE ?id= : ẩn máy khỏi danh sách (soft, chỉ admin). Không cho xóa toàn bộ danh sách.
export async function DELETE(request: Request) {
  try {
    const session = await gate()
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    if (session.role !== 'admin') {
      return NextResponse.json({ error: 'Chỉ admin được xóa máy khỏi danh sách CSKH' }, { status: 403 })
    }
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })
    const { data, error } = await supabaseAdmin
      .from('soct_cskh_may')
      .update({ an: true, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('ma_may')
      .maybeSingle()
    if (error) throw error
    await logAudit(session, 'Ẩn máy CSKH', data?.ma_may || id)
    await broadcastCskhChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE cskh:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
