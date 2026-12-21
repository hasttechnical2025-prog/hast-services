import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import fs from 'fs'
import path from 'path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

function render(templateFile: string, data: Record<string, string>): Buffer {
  const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', templateFile)
  if (!fs.existsSync(tplPath)) {
    throw new Error(`Thiếu file mẫu Word: ${templateFile}`)
  }
  const zip = new PizZip(fs.readFileSync(tplPath))
  const doc = new Docxtemplater(zip, {
    delimiters: { start: '{{', end: '}}' },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  })
  doc.render(data)
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// GET ?id= : xuất BB Bàn giao .docx. Cấp số HST-{năm}.{nnn} (reset năm) nếu chưa có, lưu lại.
// Ngày lập = hôm nay (giờ VN). Người liên hệ/điện thoại CỐ Ý để trống (viết tay).
export async function GET(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: r, error } = await supabaseAdmin.from('soct_bh_fbvn').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!r) return NextResponse.json({ error: 'Không thấy ca bảo hành' }, { status: 404 })
    if (!r.co_ban_giao) return NextResponse.json({ error: 'Ca này không bật mặt Bàn giao khách (BB)' }, { status: 400 })

    const now = new Date(Date.now() + 7 * 3600 * 1000)
    const nam = now.getUTCFullYear()

    let soBb: string | null = r.so_bb || null
    if (!soBb) {
      const { data: seq, error: e2 } = await supabaseAdmin.rpc('next_bh_bb_seq', { p_nam: nam })
      if (e2) throw e2
      const candidate = `HST-${nam}.${String(seq).padStart(3, '0')}`
      const { data: updated, error: e3 } = await supabaseAdmin
        .from('soct_bh_fbvn')
        .update({ so_bb: candidate })
        .eq('id', id)
        .is('so_bb', null)
        .select('so_bb')
        .maybeSingle()
      if (e3) throw e3
      if (updated?.so_bb) {
        soBb = updated.so_bb
      } else {
        const { data: latest, error: e4 } = await supabaseAdmin
          .from('soct_bh_fbvn')
          .select('so_bb')
          .eq('id', id)
          .single()
        if (e4) throw e4
        soBb = latest?.so_bb || candidate
      }
    }

    const soBbStr = String(soBb)
    const data: Record<string, string> = {
      SO_BB: soBbStr,
      KHACH: String(r.customer || ''),
      DIACHI: String(r.dia_chi || ''),
      MODEL: String(r.model || ''),
      SERIAL: String(r.serial || ''),
      COUNTER: String(r.counter || ''),
      HANGHOA: String(r.ten_claim || ''),
      MA: String(r.product_code || ''),
      TINHTRANG: String(r.tinh_trang_vi || ''),
      NGUYENNHAN: String(r.nguyen_nhan_vi || ''),
      HUONG: String(r.huong_giai_quyet || 'Trả hàng bảo hành'),
      NGAY_D: String(now.getUTCDate()),
      NGAY_M: String(now.getUTCMonth() + 1),
      NGAY_Y: String(nam),
    }

    const buf = render('fbvn-bb.docx', data)
    await logAudit(session, 'Xuất BB Bàn giao FBVN', `${soBbStr} · ${String(r.customer || '-')}`)
    const fname = `BB-${soBbStr.replace(/^HST-/, '').replace('.', '-')}.docx`
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      },
    })
  } catch (error: unknown) {
    console.error('Error GET bh/bb:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
