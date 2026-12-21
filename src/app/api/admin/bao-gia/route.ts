import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { todayIsoVN } from '@/lib/bao-tri'
import { buildQuoteData, type QuoteInput } from '@/lib/report/bao-gia'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Báo giá dùng chung cho Công nợ VÀ Giám định -> ai thấy MỘT trong hai tab đều được.
async function requireBaoGia() {
  return (await requireTab('tai_chinh', 'tai_chinh.cong_no')) || (await requireTab('theo_doi_may', 'theo_doi_may.giam_dinh'))
}

// GET ?ma_hang=A,B,C -> gợi ý giá BÁN GẦN NHẤT của từng mã hàng (chỉ lấy dòng chưa trả kho).
export async function GET(request: Request) {
  try {
    const session = await requireBaoGia()
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const raw = new URL(request.url).searchParams.get('ma_hang') || ''
    const maHangs = Array.from(new Set(raw.split(',').map(s => s.trim()).filter(Boolean))).slice(0, 50)
    if (maHangs.length === 0) return NextResponse.json({ data: {} })

    const found = await Promise.all(maHangs.map(async (ma) => {
      const { data } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .select('ma_hang, don_gia, vat, created_at')
        .eq('ma_hang', ma)
        .eq('da_tra', false)
        .gt('don_gia', 0)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      return data
    }))

    const out: Record<string, { don_gia: number; vat: number }> = {}
    for (const r of found) {
      if (r?.ma_hang) out[r.ma_hang] = { don_gia: Number(r.don_gia) || 0, vat: Number(r.vat) || 0 }
    }
    return NextResponse.json({ data: out })
  } catch (error: unknown) {
    console.error('Error suggesting prices:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 })
  }
}

// POST: xuất báo giá .docx (4 trang: giá gốc + 3 báo giá cạnh tranh). Không lưu.
export async function POST(request: Request) {
  try {
    const session = await requireBaoGia()
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const input: QuoteInput = {
      khach_hang: body.khach_hang || '',
      dia_chi: body.dia_chi || '',
      nam: String(body.nam || todayIsoVN().slice(0, 4)),
      rows: Array.isArray(body.rows) ? body.rows : [],
      markups: Array.isArray(body.markups) && body.markups.length === 3 ? body.markups : [3, 5, 6],
    }
    if (input.rows.length === 0) return NextResponse.json({ error: 'Không có dòng vật tư nào để báo giá' }, { status: 400 })

    const data = buildQuoteData(input)

    const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', 'bao-gia-template.docx')
    const zip = new PizZip(fs.readFileSync(tplPath))
    const doc = new Docxtemplater(zip, { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true, nullGetter: () => '' })
    doc.render(data)
    const out = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })

    const ascii = (input.khach_hang || 'khach')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'khach'
    const utf8 = encodeURIComponent(`Bao-gia-${input.khach_hang || 'khach'}.docx`)
    return new NextResponse(new Uint8Array(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="Bao-gia-${ascii}.docx"; filename*=UTF-8''${utf8}`,
      },
    })
  } catch (error: unknown) {
    console.error('Error exporting quote:', error)
    const errObj = error as { properties?: { errors?: { message?: string }[] }; message?: string }
    const msg = errObj?.properties?.errors?.map((e) => e.message).join('; ') || (error instanceof Error ? error.message : String(error))
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
