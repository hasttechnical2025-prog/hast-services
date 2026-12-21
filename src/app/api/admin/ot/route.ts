import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import {
  isValidIsoDate,
  normalizeTimeHHMM,
  nextMonthStart,
  fmtNgayVN,
  khoangGio,
  type OtRow,
} from '@/lib/ot'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const YM = /^\d{4}-\d{2}$/
// soct_ot có 2 FK -> soct_users (nhan_vien_id, nguoi_tao): PHẢI chỉ rõ !nhan_vien_id khi embed.
const SEL =
  'id, nhan_vien_id, ngay, tu_gio, den_gio, dia_diem, dau_viec, ket_qua, ghi_chu, created_at, soct_users!nhan_vien_id ( full_name )'

type UserJoin = { full_name?: string | null }
interface OtDbRow {
  id: string
  nhan_vien_id: string
  ngay: string
  tu_gio: string | null
  den_gio: string | null
  dia_diem: string | null
  dau_viec: string | null
  ket_qua: string | null
  ghi_chu: string | null
  created_at?: string
  soct_users: UserJoin | UserJoin[] | null
}

function oneUser(u: UserJoin | UserJoin[] | null | undefined): UserJoin | null {
  if (!u) return null
  return Array.isArray(u) ? (u[0] ?? null) : u
}

function normalizeRow(r: OtDbRow): OtRow {
  const u = oneUser(r.soct_users)
  return {
    id: r.id,
    nhan_vien_id: r.nhan_vien_id,
    ngay: r.ngay,
    tu_gio: r.tu_gio,
    den_gio: r.den_gio,
    dia_diem: r.dia_diem,
    dau_viec: r.dau_viec,
    ket_qua: r.ket_qua,
    ghi_chu: r.ghi_chu,
    soct_users: u ? { full_name: u.full_name || '' } : null,
  }
}

function cleanText(v: unknown): string | null {
  const s = String(v ?? '').trim()
  return s || null
}

async function fetchUserNames(ids: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (!ids.length) return map
  const { data } = await supabaseAdmin.from('soct_users').select('id, full_name').in('id', ids)
  for (const u of (data || []) as { id: string; full_name: string | null }[]) {
    map.set(u.id, u.full_name || u.id)
  }
  return map
}

// GET ?thang=YYYY-MM (bắt buộc) &nv=<id> (tùy chọn): danh sách ca OT trong tháng.
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.lam_them_gio')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const sp = new URL(request.url).searchParams
    const thang = (sp.get('thang') || '').trim()
    const nv = (sp.get('nv') || '').trim()
    if (!YM.test(thang)) return NextResponse.json({ error: 'Thiếu/sai tham số tháng (YYYY-MM)' }, { status: 400 })

    const start = `${thang}-01`
    const end = nextMonthStart(thang)
    const raw = (await selectAll<unknown>((from, to) => {
      let q = supabaseAdmin.from('soct_ot').select(SEL).gte('ngay', start).lt('ngay', end)
      if (nv && nv !== 'all') q = q.eq('nhan_vien_id', nv)
      return q.order('ngay', { ascending: true }).order('created_at', { ascending: true }).range(from, to)
    })) as unknown as OtDbRow[]

    return NextResponse.json({ data: raw.map(normalizeRow) })
  } catch (error: unknown) {
    console.error('Error GET ot:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

interface OtBodyItem {
  nhan_vien_id?: unknown
  ngay?: unknown
  tu_gio?: unknown
  den_gio?: unknown
  dia_diem?: unknown
  dau_viec?: unknown
  ket_qua?: unknown
  ghi_chu?: unknown
}

// POST: thêm (1 hoặc nhiều KTV) / sửa 1 ca OT / nhập hàng loạt (admin). Chỉ admin + tech_admin (kthc chỉ xem + xuất).
export async function POST(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.lam_them_gio')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    if (!['admin', 'tech_admin'].includes(session.role)) {
      return NextResponse.json({ error: 'Chỉ Tech Admin / Admin được nhập ca OT' }, { status: 403 })
    }

    const b = (await request.json()) as OtBodyItem & {
      id?: unknown
      nhan_vien_ids?: unknown
      items?: unknown
    }

    // BULK (admin): { items: [{ nhan_vien_id, ngay, tu_gio?, ... }] } — nhập danh sách OT từ Excel.
    if (Array.isArray(b.items)) {
      if (session.role !== 'admin') {
        return NextResponse.json({ error: 'Chỉ Admin được nhập hàng loạt' }, { status: 403 })
      }
      const rows: {
        nhan_vien_id: string
        ngay: string
        tu_gio: string | null
        den_gio: string | null
        dia_diem: string | null
        dau_viec: string | null
        ket_qua: string
        ghi_chu: string | null
        nguoi_tao: string
      }[] = []
      const invalidIdx: number[] = []
      for (let i = 0; i < b.items.length; i++) {
        const it = b.items[i] as OtBodyItem | null
        const nvId = typeof it?.nhan_vien_id === 'string' ? it.nhan_vien_id.trim() : ''
        const ngay = typeof it?.ngay === 'string' ? it.ngay.trim() : ''
        const tu = normalizeTimeHHMM(it?.tu_gio)
        const den = normalizeTimeHHMM(it?.den_gio)
        if (!nvId || !isValidIsoDate(ngay) || tu === undefined || den === undefined) {
          invalidIdx.push(i + 1)
          continue
        }
        rows.push({
          nhan_vien_id: nvId,
          ngay,
          tu_gio: tu,
          den_gio: den,
          dia_diem: cleanText(it?.dia_diem),
          dau_viec: cleanText(it?.dau_viec),
          ket_qua: cleanText(it?.ket_qua) || 'Hoàn thành',
          ghi_chu: cleanText(it?.ghi_chu),
          nguoi_tao: session.id,
        })
      }
      if (!rows.length) {
        return NextResponse.json(
          { error: 'Không có dòng hợp lệ (kiểm tra nhân viên, ngày hợp lệ và định dạng giờ HH:MM)' },
          { status: 400 }
        )
      }
      const { error } = await supabaseAdmin.from('soct_ot').insert(rows)
      if (error) throw error
      const months = [...new Set(rows.map(r => r.ngay.slice(0, 7)))].sort()
      await logAudit(
        session,
        'Nhập OT hàng loạt',
        `${rows.length} ca (${months.join(', ')})${invalidIdx.length ? ` · bỏ qua ${invalidIdx.length} dòng lỗi` : ''}`
      )
      return NextResponse.json({ success: true, count: rows.length, skipped: invalidIdx.length })
    }

    const ngay = typeof b.ngay === 'string' ? b.ngay.trim() : ''
    if (!isValidIsoDate(ngay)) {
      return NextResponse.json({ error: 'Thiếu hoặc sai ngày (YYYY-MM-DD)' }, { status: 400 })
    }
    const tu_gio = normalizeTimeHHMM(b.tu_gio)
    const den_gio = normalizeTimeHHMM(b.den_gio)
    if (tu_gio === undefined || den_gio === undefined) {
      return NextResponse.json({ error: 'Định dạng giờ không hợp lệ (HH:MM)' }, { status: 400 })
    }

    const common = {
      ngay,
      tu_gio,
      den_gio,
      dia_diem: cleanText(b.dia_diem),
      dau_viec: cleanText(b.dau_viec),
      ket_qua: cleanText(b.ket_qua) || 'Hoàn thành',
      ghi_chu: cleanText(b.ghi_chu),
    }

    const editId = typeof b.id === 'string' ? b.id.trim() : ''
    const gioLbl = khoangGio(tu_gio, den_gio)

    if (editId) {
      const nvId = typeof b.nhan_vien_id === 'string' ? b.nhan_vien_id.trim() : ''
      if (!nvId) return NextResponse.json({ error: 'Thiếu nhân viên' }, { status: 400 })
      const { data: updated, error } = await supabaseAdmin
        .from('soct_ot')
        .update({ nhan_vien_id: nvId, ...common })
        .eq('id', editId)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!updated) return NextResponse.json({ error: 'Ca OT không tồn tại' }, { status: 404 })
      const names = await fetchUserNames([nvId])
      await logAudit(
        session,
        'Sửa ca OT',
        `${names.get(nvId) || nvId} · ${fmtNgayVN(ngay)}${gioLbl ? ` (${gioLbl})` : ''}${common.dia_diem ? ` · ${common.dia_diem}` : ''}`
      )
      return NextResponse.json({ success: true, count: 1 })
    }

    // Thêm mới: hỗ trợ cả 1 KTV (`nhan_vien_id`) lẫn nhiều KTV cùng lúc (`nhan_vien_ids`).
    const rawIds: string[] = Array.isArray(b.nhan_vien_ids)
      ? b.nhan_vien_ids.map(x => String(x ?? '').trim()).filter(Boolean)
      : typeof b.nhan_vien_id === 'string' && b.nhan_vien_id.trim()
        ? [b.nhan_vien_id.trim()]
        : []
    const uniqueIds = [...new Set(rawIds)]
    if (!uniqueIds.length) {
      return NextResponse.json({ error: 'Chưa chọn nhân viên' }, { status: 400 })
    }

    const insertRows = uniqueIds.map(nvId => ({
      nhan_vien_id: nvId,
      ...common,
      nguoi_tao: session.id,
    }))
    const { error } = await supabaseAdmin.from('soct_ot').insert(insertRows)
    if (error) throw error

    const names = await fetchUserNames(uniqueIds)
    const nameList = uniqueIds.map(id => names.get(id) || id).join(', ')
    await logAudit(
      session,
      uniqueIds.length > 1 ? `Thêm ${uniqueIds.length} ca OT` : 'Thêm ca OT',
      `${nameList} · ${fmtNgayVN(ngay)}${gioLbl ? ` (${gioLbl})` : ''}${common.dia_diem ? ` · ${common.dia_diem}` : ''}`
    )
    return NextResponse.json({ success: true, count: insertRows.length })
  } catch (error: unknown) {
    console.error('Error POST ot:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE ?id= : xóa 1 ca OT. Chỉ admin + tech_admin.
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.lam_them_gio')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    if (!['admin', 'tech_admin'].includes(session.role)) {
      return NextResponse.json({ error: 'Chỉ Tech Admin / Admin được xóa ca OT' }, { status: 403 })
    }

    const id = new URL(request.url).searchParams.get('id')?.trim()
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: existing, error: gErr } = await supabaseAdmin
      .from('soct_ot')
      .select('id, nhan_vien_id, ngay, tu_gio, den_gio, dia_diem, soct_users!nhan_vien_id ( full_name )')
      .eq('id', id)
      .maybeSingle()
    if (gErr) throw gErr
    if (!existing) return NextResponse.json({ error: 'Ca OT không tồn tại' }, { status: 404 })

    const { error } = await supabaseAdmin.from('soct_ot').delete().eq('id', id)
    if (error) throw error

    const row = existing as unknown as OtDbRow
    const u = oneUser(row.soct_users)
    const gioLbl = khoangGio(row.tu_gio, row.den_gio)
    await logAudit(
      session,
      'Xóa ca OT',
      `${u?.full_name || row.nhan_vien_id} · ${fmtNgayVN(row.ngay)}${gioLbl ? ` (${gioLbl})` : ''}${row.dia_diem ? ` · ${row.dia_diem}` : ''}`
    )
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE ot:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
