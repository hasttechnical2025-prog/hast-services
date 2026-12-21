import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import { requireTab } from '@/lib/session'
import { buildReportData, type ManualFields } from '@/lib/report/bao-cao'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const THANG_RE = /^\d{4}-\d{2}$/

interface DocxErrorLike {
  message?: string
  properties?: { errors?: Array<{ message?: string }> }
}

// Xem trước số liệu (JSON) để hiển thị trên màn hình trước khi xuất
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.bao_cao')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const thang = (new URL(request.url).searchParams.get('thang') || '').trim()
    if (!THANG_RE.test(thang)) return NextResponse.json({ error: 'Thiếu hoặc sai tháng (YYYY-MM)' }, { status: 400 })

    const data = await buildReportData(thang)
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error building report preview:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tính số liệu báo cáo' }, { status: 500 })
  }
}

// Xuất file .docx đã điền dữ liệu (không lưu)
export async function POST(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.bao_cao')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as { thang?: string; manual?: ManualFields }
    const thang = String(body.thang || '').trim()
    const manual: ManualFields = body.manual || {}
    if (!THANG_RE.test(thang)) return NextResponse.json({ error: 'Thiếu hoặc sai tháng (YYYY-MM)' }, { status: 400 })

    const data = await buildReportData(thang, manual)

    const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', 'template.docx')
    if (!fs.existsSync(tplPath)) {
      return NextResponse.json({ error: 'Không tìm thấy file mẫu template.docx trong hệ thống.' }, { status: 404 })
    }
    const content = fs.readFileSync(tplPath)
    const zip = new PizZip(content)
    const doc = new Docxtemplater(zip, {
      delimiters: { start: '{{', end: '}}' },
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => '',
    })
    doc.render(data)
    const out = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })

    const [y, m] = thang.split('-')
    return new NextResponse(new Uint8Array(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="Bao-cao-thang-${m}-${y}.docx"`,
        'Content-Length': String(out.length),
      },
    })
  } catch (error: unknown) {
    console.error('Error exporting report:', error)
    const errObj = error as DocxErrorLike
    const msg = errObj?.properties?.errors?.map(e => e.message).filter(Boolean).join('; ')
      || (error instanceof Error ? error.message : 'Lỗi xuất báo cáo tháng')
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
