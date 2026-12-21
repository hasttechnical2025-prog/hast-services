import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { thuVN, fmtNgayVN, khoangGio, nextMonthStart } from '@/lib/ot'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const YM = /^\d{4}-\d{2}$/
const SEL =
  'id, nhan_vien_id, ngay, tu_gio, den_gio, dia_diem, dau_viec, ket_qua, ghi_chu, soct_users!nhan_vien_id ( full_name )'

type UserJoin = { full_name?: string | null }
interface OtExportRow {
  id: string
  nhan_vien_id: string
  ngay: string
  tu_gio: string | null
  den_gio: string | null
  dia_diem: string | null
  dau_viec: string | null
  ket_qua: string | null
  ghi_chu: string | null
  soct_users: UserJoin | UserJoin[] | null
}

function oneUser(u: UserJoin | UserJoin[] | null | undefined): UserJoin | null {
  if (!u) return null
  return Array.isArray(u) ? (u[0] ?? null) : u
}

function renderPhieu(tplBuf: Buffer, thang: string, hoTen: string, rows: OtExportRow[]): Buffer {
  const zip = new PizZip(tplBuf)
  const doc = new Docxtemplater(zip, {
    delimiters: { start: '{{', end: '}}' },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  })
  const [nam, mm] = thang.split('-')
  doc.render({
    THANG: String(Number(mm)),
    NAM: nam,
    HOTEN: hoTen,
    ds: rows.map(r => ({
      NGAY: fmtNgayVN(r.ngay),
      THU: thuVN(r.ngay),
      TGIAN: khoangGio(r.tu_gio, r.den_gio),
      DIADIEM: r.dia_diem || '',
      DAUVIEC: r.dau_viec || '',
      KETQUA: r.ket_qua || 'Hoàn thành',
    })),
  })
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const ascii = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .replace(/\s+/g, '-') || 'Nhan-vien'

// GET ?thang=YYYY-MM (bắt buộc) &nv=<id>|all : xuất Phiếu đăng ký làm thêm giờ (.docx / .zip).
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.lam_them_gio')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const sp = new URL(request.url).searchParams
    const thang = (sp.get('thang') || '').trim()
    const nv = (sp.get('nv') || '').trim()
    if (!YM.test(thang)) return NextResponse.json({ error: 'Thiếu/sai tham số tháng (YYYY-MM)' }, { status: 400 })

    const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', 'phieu-dang-ky-ot.docx')
    if (!fs.existsSync(tplPath)) {
      return NextResponse.json({ error: 'Không tìm thấy file mẫu Phiếu đăng ký OT trên server.' }, { status: 500 })
    }
    const tplBuf = fs.readFileSync(tplPath)

    const start = `${thang}-01`
    const end = nextMonthStart(thang)
    const data = (await selectAll<unknown>((from, to) => {
      let q = supabaseAdmin.from('soct_ot').select(SEL).gte('ngay', start).lt('ngay', end)
      if (nv && nv !== 'all') q = q.eq('nhan_vien_id', nv)
      return q.order('ngay', { ascending: true }).order('created_at', { ascending: true }).range(from, to)
    })) as unknown as OtExportRow[]

    if (!data.length) return NextResponse.json({ error: 'Tháng này chưa có ca OT nào.' }, { status: 404 })

    // Gom theo người (giữ thứ tự ngày đã sort).
    const groups = new Map<string, { name: string; rows: OtExportRow[] }>()
    for (const r of data) {
      const u = oneUser(r.soct_users)
      const g = groups.get(r.nhan_vien_id) || { name: u?.full_name || 'Nhân viên', rows: [] }
      g.rows.push(r)
      groups.set(r.nhan_vien_id, g)
    }

    // 1 người -> .docx; nhiều người -> .zip mỗi người 1 phiếu.
    if (groups.size === 1) {
      const g = [...groups.values()][0]
      const buf = renderPhieu(tplBuf, thang, g.name, g.rows)
      const name = `Phieu-dang-ky-OT-${ascii(g.name)}-${thang}`
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="${name}.docx"; filename*=UTF-8''${encodeURIComponent(name)}.docx`,
          'Content-Length': String(buf.length),
        },
      })
    }

    const zip = new PizZip()
    const seen = new Set<string>()
    for (const g of [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'))) {
      const base = ascii(g.name)
      let fn = `${base}.docx`
      let i = 2
      while (seen.has(fn)) {
        fn = `${base}-${i++}.docx`
      }
      seen.add(fn)
      zip.file(fn, renderPhieu(tplBuf, thang, g.name, g.rows))
    }
    const zbuf = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' })
    const zname = `Phieu-dang-ky-OT-${thang}`
    return new NextResponse(new Uint8Array(zbuf), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zname}.zip"; filename*=UTF-8''${encodeURIComponent(zname)}.zip`,
        'Content-Length': String(zbuf.length),
      },
    })
  } catch (error: unknown) {
    console.error('Error export ot:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
