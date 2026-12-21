import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import { vnTodayISO } from '@/lib/bao-hanh'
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

const dmy = (s: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''))
  return m ? { d: m[3], m: m[2], y: m[1] } : { d: '', m: '', y: '' }
}

// GET ?id= : xuất Form (A) .docx cho 1 ca. Cấp số HST-{YY}.{nnn} (reset năm) nếu chưa có, lưu lại.
export async function GET(request: Request) {
  try {
    const session = await requireTab('bao_hanh_hang', 'bao_hanh_hang.fbvn')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id' }, { status: 400 })

    const { data: r, error } = await supabaseAdmin.from('soct_bh_fbvn').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    if (!r) return NextResponse.json({ error: 'Không thấy ca bảo hành' }, { status: 404 })
    if (!r.co_claim) return NextResponse.json({ error: 'Ca này không bật mặt Claim hãng (Form A)' }, { status: 400 })

    // Cấp số Form A nếu chưa có: HST-{YY}.{nnn} theo năm của ngày lập (fallback năm hiện tại giờ VN).
    // Chặn race condition bằng điều kiện `.is('so_form_a', null)` khi ghi DB.
    let soForm: string | null = r.so_form_a || null
    if (!soForm) {
      const nam = parseInt(String(r.ngay || '').slice(0, 4), 10) || parseInt(vnTodayISO().slice(0, 4), 10)
      const { data: seq, error: e2 } = await supabaseAdmin.rpc('next_bh_forma_seq', { p_nam: nam })
      if (e2) throw e2
      const candidate = `HST-${String(nam).slice(-2)}.${String(seq).padStart(3, '0')}`
      const { data: updated, error: e3 } = await supabaseAdmin
        .from('soct_bh_fbvn')
        .update({ so_form_a: candidate })
        .eq('id', id)
        .is('so_form_a', null)
        .select('so_form_a')
        .maybeSingle()
      if (e3) throw e3
      if (updated?.so_form_a) {
        soForm = updated.so_form_a
      } else {
        const { data: latest, error: e4 } = await supabaseAdmin
          .from('soct_bh_fbvn')
          .select('so_form_a')
          .eq('id', id)
          .single()
        if (e4) throw e4
        soForm = latest?.so_form_a || candidate
      }
    }

    const soFormStr = String(soForm)
    const soFormShort = soFormStr.replace(/^HST-/, '')
    const fob = dmy(r.fob_date), def = dmy(r.defect_date), ng = dmy(r.ngay)
    const data: Record<string, string> = {
      SO_FORMA: soFormStr,
      NGAY: ng.d ? `${ng.d}/${ng.m}/${ng.y}` : '',
      MODEL: String(r.model || ''),
      SERIAL: String(r.serial || ''),
      CE: String(r.ktv || ''),
      FOB_D: fob.d, FOB_M: fob.m, FOB_Y: fob.y,
      DEF_D: def.d, DEF_M: def.m, DEF_Y: def.y,
      TEN_CLAIM: String(r.ten_claim || ''),
      MA: String(r.product_code || ''),
      DVT: String(r.don_vi || ''),
      CONTENTS: String(r.contents || ''),
      CAUSE: String(r.possible_cause || ''),
    }

    const buf = render('fbvn-form-a.docx', data)
    await logAudit(session, 'Xuất Form (A) FBVN', `${soFormStr} · serial ${String(r.serial || '-')}`)
    const fname = `FormA-${soFormShort.replace('.', '-')}.docx`
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      },
    })
  } catch (error: unknown) {
    console.error('Error GET bh/form-a:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
