import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { parseBhDateISO } from '@/lib/bao-hanh'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type Body = Record<string, unknown>

const PL_COLS = 'id, do_no, item_no, serial, model, fob_date, invoice_no'

type PlPayload = {
  do_no: string | null
  item_no: string | null
  serial: string
  model: string | null
  fob_date: string | null
  invoice_no: string | null
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&')
}

function mapPlRow(it: Body): { row?: PlPayload; error?: string } {
  const serial = String(it.serial ?? '').trim()
  const rawFob = it.fob_date
  let fobDate: string | null = null
  if (rawFob != null && String(rawFob).trim() !== '') {
    fobDate = parseBhDateISO(rawFob)
    if (!fobDate) return { error: `Ngày FOB không hợp lệ (${serial || 'trống'}): "${String(rawFob)}"` }
  }
  return {
    row: {
      do_no: String(it.do_no ?? '').trim() || null,
      item_no: String(it.item_no ?? '').trim() || null,
      serial,
      model: String(it.model ?? '').trim() || null,
      fob_date: fobDate,
      invoice_no: String(it.invoice_no ?? '').trim() || null,
    },
  }
}

// GET: ?serial= -> tra 1 dòng theo serial (không phân biệt hoa/thường). Không có serial -> danh sách đầy đủ.
export async function GET(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const serial = (new URL(request.url).searchParams.get('serial') || '').trim()
    if (serial) {
      const { data, error } = await supabaseAdmin
        .from('soct_bh_plinvoice')
        .select(PL_COLS)
        .ilike('serial', escapeLike(serial))
        .order('id', { ascending: false })
        .limit(1)
      if (error) throw error
      return NextResponse.json({ data: (data && data[0]) || null })
    }

    const rows = await selectAll<Record<string, unknown>>((from, to) =>
      supabaseAdmin.from('soct_bh_plinvoice').select(PL_COLS).order('id', { ascending: false }).range(from, to))
    return NextResponse.json({ data: rows || [] })
  } catch (error: unknown) {
    console.error('Error GET bh/plinvoice:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: thêm 1 dòng hoặc bulk { items: [...] } — UPSERT theo serial (cập nhật dòng cũ nếu trùng serial, thêm mới nếu chưa có).
export async function POST(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const rawItems = Array.isArray(b.items) ? (b.items as Body[]) : [b]

    // Gộp trùng serial trong cùng file dán (dòng sau ghi đè dòng trước, không phân biệt hoa/thường).
    const dedup = new Map<string, PlPayload>()
    for (const it of rawItems) {
      const mapped = mapPlRow(it)
      if (mapped.error) return NextResponse.json({ error: mapped.error }, { status: 400 })
      if (mapped.row && mapped.row.serial) {
        dedup.set(mapped.row.serial.toUpperCase(), mapped.row)
      }
    }
    const rows = Array.from(dedup.values())
    if (!rows.length) return NextResponse.json({ error: 'Không có dòng hợp lệ (thiếu serial)' }, { status: 400 })

    // Tra các serial đã có (chỉ lấy id, serial) để cập nhật thay vì chèn trùng.
    const existing = await selectAll<{ id: number; serial: string }>((from, to) =>
      supabaseAdmin.from('soct_bh_plinvoice').select('id, serial').order('id', { ascending: false }).range(from, to))
    const existingBySerial = new Map<string, number>()
    for (const ex of existing) {
      const k = String(ex.serial || '').trim().toUpperCase()
      if (k && !existingBySerial.has(k)) existingBySerial.set(k, ex.id)
    }

    const toInsert: PlPayload[] = []
    const toUpdate: { id: number; row: PlPayload }[] = []
    for (const row of rows) {
      const existId = existingBySerial.get(row.serial.toUpperCase())
      if (existId != null) toUpdate.push({ id: existId, row })
      else toInsert.push(row)
    }

    if (toInsert.length > 0) {
      const { error } = await supabaseAdmin.from('soct_bh_plinvoice').insert(toInsert)
      if (error) throw error
    }

    // Cập nhật song song theo lô 10 để không vượt giới hạn kết nối Postgres.
    const BATCH = 10
    for (let i = 0; i < toUpdate.length; i += BATCH) {
      const chunk = toUpdate.slice(i, i + BATCH)
      const results = await Promise.all(
        chunk.map(({ id, row }) =>
          supabaseAdmin.from('soct_bh_plinvoice').update(row).eq('id', id))
      )
      const firstErr = results.find(r => r.error)?.error
      if (firstErr) throw firstErr
    }

    await logAudit(
      session,
      'Nhập PL-Invoice (BH)',
      `${rows.length} dòng (thêm ${toInsert.length}, cập nhật ${toUpdate.length})`,
    )
    return NextResponse.json({ success: true, count: rows.length, inserted: toInsert.length, updated: toUpdate.length })
  } catch (error: unknown) {
    console.error('Error POST bh/plinvoice:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: sửa 1 dòng PL-Invoice theo id.
export async function PUT(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const b = (await request.json()) as Body
    const id = b.id
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const mapped = mapPlRow(b)
    if (mapped.error) return NextResponse.json({ error: mapped.error }, { status: 400 })
    if (!mapped.row || !mapped.row.serial) return NextResponse.json({ error: 'Thiếu Serial' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_bh_plinvoice')
      .update(mapped.row)
      .eq('id', id)
      .select('id, serial, model')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Không tìm thấy dòng PL-Invoice' }, { status: 404 })

    await logAudit(session, 'Sửa PL-Invoice (BH)', `serial ${data.serial}${data.model ? ` · ${data.model}` : ''}`)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT bh/plinvoice:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE: ?id= xóa 1 dòng.
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data, error } = await supabaseAdmin
      .from('soct_bh_plinvoice')
      .delete()
      .eq('id', id)
      .select('id, serial, model')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Không tìm thấy dòng PL-Invoice' }, { status: 404 })

    await logAudit(session, 'Xóa dòng PL-Invoice (BH)', `serial ${data.serial || '-'}${data.model ? ` · ${data.model}` : ''}`)
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE bh/plinvoice:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
