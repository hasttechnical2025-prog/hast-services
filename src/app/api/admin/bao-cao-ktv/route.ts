import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/

const asciiFile = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'ktv'

interface TrangThaiRow {
  ktv_id: string
  ngay_bao_cao: string
  da_nop: boolean
  thoi_gian_nop: string | null
}

interface KhachRef {
  ten_khach_hang?: string | null
  dia_chi?: string | null
}

interface JobRow {
  id: string
  ngay: string
  ktv_id: string | null
  ktv2_id: string | null
  ma_may: string | null
  loai_cong_viec: string | null
  ket_qua: string | null
  counter: number | null
  ghi_chu_ktv: string | null
  so_phut_xu_ly: number | null
  soct_khach_hang: KhachRef | KhachRef[] | null
}

interface LuotRow {
  id: string
  id_cong_viec: string | null
  ngay: string
  ktv_id: string | null
  ktv2_id: string | null
  ma_may: string | null
  loai_cong_viec: string | null
  ket_qua_luot: string | null
  counter: number | null
  ghi_chu_ktv: string | null
  so_phut: number | null
  ten_khach_hang: string | null
  dia_chi: string | null
}

interface ExtraRow {
  id: string
  ktv_id: string
  ngay: string
  noi_dung: string
  created_at: string
}

interface DocxJobItem {
  stt: string
  ten_khach_hang: string
  loai_cong_viec: string
  ghi_chu_ktv: string
}

function unwrapKhach(ref: KhachRef | KhachRef[] | null | undefined): KhachRef | null {
  if (!ref) return null
  return Array.isArray(ref) ? (ref[0] ?? null) : ref
}

// GET: Lấy danh sách báo cáo nhật ký KTV cho Quản lý
export async function GET(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.nhat_ky')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const ktv_id = (searchParams.get('ktv_id') || '').trim()
    const tuNgayRaw = (searchParams.get('tu_ngay') || '').trim()
    const denNgayRaw = (searchParams.get('den_ngay') || '').trim()
    const tuNgay = RE_DATE.test(tuNgayRaw) ? tuNgayRaw : ''
    const denNgay = RE_DATE.test(denNgayRaw) ? denNgayRaw : ''

    // Chạy song song 4 truy vấn độc lập (giảm độ trễ ~3-4 lần) và dùng selectAll tránh cắt 1.000 dòng
    const [ttList, rawJobs, rawLuot, extras] = await Promise.all([
      selectAll<TrangThaiRow>((from, to) => {
        let q = supabaseAdmin
          .from('soct_trang_thai_bao_cao')
          .select('ktv_id, ngay_bao_cao, da_nop, thoi_gian_nop')
          .order('ngay_bao_cao', { ascending: false })
          .range(from, to)
        if (ktv_id) q = q.eq('ktv_id', ktv_id)
        if (tuNgay) q = q.gte('ngay_bao_cao', tuNgay)
        if (denNgay) q = q.lte('ngay_bao_cao', denNgay)
        return q
      }),
      selectAll<unknown>((from, to) => {
        let q = supabaseAdmin
          .from('soct_cong_viec')
          .select(`
            id, ngay, ktv_id, ktv2_id, ma_may, loai_cong_viec, ket_qua, counter, ghi_chu_ktv, so_phut_xu_ly,
            soct_khach_hang ( ten_khach_hang )
          `)
          .in('ket_qua', ['Hoàn thành', 'Đang làm', 'Chưa hoàn thành'])
          .is('nguon', null) // loại phiếu tổng hợp (thue_cpc/tach_hd/phi_bao_tri) — không phải việc KTV
          .order('ngay', { ascending: false })
          .range(from, to)
        if (ktv_id) q = q.or(`ktv_id.eq.${ktv_id},ktv2_id.eq.${ktv_id}`)
        if (tuNgay) q = q.gte('ngay', tuNgay)
        if (denNgay) q = q.lte('ngay', denNgay)
        return q
      }),
      selectAll<LuotRow>((from, to) => {
        let q = supabaseAdmin
          .from('soct_cong_viec_luot')
          .select('id, id_cong_viec, ngay, ktv_id, ktv2_id, ma_may, loai_cong_viec, ket_qua_luot, counter, ghi_chu_ktv, so_phut, ten_khach_hang, dia_chi')
          .order('ngay', { ascending: false })
          .range(from, to)
        if (ktv_id) q = q.or(`ktv_id.eq.${ktv_id},ktv2_id.eq.${ktv_id}`)
        if (tuNgay) q = q.gte('ngay', tuNgay)
        if (denNgay) q = q.lte('ngay', denNgay)
        return q
      }),
      selectAll<ExtraRow>((from, to) => {
        let q = supabaseAdmin
          .from('soct_nhat_ky_ktv')
          .select('id, ktv_id, ngay, noi_dung, created_at')
          .order('ngay', { ascending: false })
          .order('created_at', { ascending: true })
          .range(from, to)
        if (ktv_id) q = q.eq('ktv_id', ktv_id)
        if (tuNgay) q = q.gte('ngay', tuNgay)
        if (denNgay) q = q.lte('ngay', denNgay)
        return q
      }),
    ])

    const jobs = (rawJobs as unknown as JobRow[]).map(j => ({
      ...j,
      soct_khach_hang: unwrapKhach(j.soct_khach_hang),
    }))

    // Reshape các LƯỢT đã đóng băng (buổi dở đã "Làm tiếp") thành cùng cấu trúc job để UI hiển thị thống nhất
    const luotAsJobs = (rawLuot || []).map(l => ({
      id: 'luot_' + l.id,
      ngay: l.ngay,
      ktv_id: l.ktv_id,
      ktv2_id: l.ktv2_id,
      ma_may: l.ma_may,
      loai_cong_viec: l.loai_cong_viec,
      ket_qua: l.ket_qua_luot,
      counter: l.counter,
      ghi_chu_ktv: l.ghi_chu_ktv,
      so_phut_xu_ly: l.so_phut,
      soct_khach_hang: { ten_khach_hang: l.ten_khach_hang, dia_chi: l.dia_chi },
      _luot: true,
    }))

    return NextResponse.json({
      data: {
        trang_thai: ttList || [],
        jobs: [...jobs, ...luotAsJobs],
        extras: extras || [],
      },
    })
  } catch (error: unknown) {
    console.error('Error fetching admin KTV report:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi tải báo cáo KTV' }, { status: 500 })
  }
}

// POST: Xuất file Word (.docx) báo cáo ngày của 1 KTV
export async function POST(request: Request) {
  try {
    const session = await requireTab('quan_ly', 'quan_ly.nhat_ky')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const body = (await request.json()) as { ktv_id?: string; ngay?: string }
    const ktv_id = String(body.ktv_id || '').trim()
    const ngay = String(body.ngay || '').trim()
    if (!ktv_id || !RE_DATE.test(ngay)) {
      return NextResponse.json({ error: 'Thiếu thông tin KTV hoặc ngày không hợp lệ' }, { status: 400 })
    }

    // 1. Kiểm tra trạng thái nộp báo cáo & thông tin KTV song song
    const [{ data: ttReport }, { data: ktv }] = await Promise.all([
      supabaseAdmin
        .from('soct_trang_thai_bao_cao')
        .select('da_nop')
        .eq('ktv_id', ktv_id)
        .eq('ngay_bao_cao', ngay)
        .maybeSingle(),
      supabaseAdmin
        .from('soct_users')
        .select('full_name')
        .eq('id', ktv_id)
        .maybeSingle(),
    ])

    if (!ttReport || !ttReport.da_nop) {
      return NextResponse.json({ error: 'Báo cáo ngày này chưa được KTV chốt nộp. Không thể xuất báo cáo!' }, { status: 400 })
    }
    if (!ktv) {
      return NextResponse.json({ error: 'Không tìm thấy kỹ thuật viên' }, { status: 404 })
    }

    // 2. Lấy đồng thời 3 nguồn việc trong ngày của KTV (phiếu sổ công tác, lượt đóng băng, việc ngoài luồng)
    const [jobsRes, luotRes, extrasRes] = await Promise.all([
      supabaseAdmin
        .from('soct_cong_viec')
        .select(`
          id, ma_may, loai_cong_viec, counter, ghi_chu_ktv, ktv2_id,
          soct_khach_hang ( ten_khach_hang, dia_chi )
        `)
        .eq('ngay', ngay)
        .or(`ktv_id.eq.${ktv_id},ktv2_id.eq.${ktv_id}`)
        .in('ket_qua', ['Hoàn thành', 'Đang làm', 'Chưa hoàn thành'])
        .is('nguon', null)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('soct_cong_viec_luot')
        .select('ma_may, loai_cong_viec, ghi_chu_ktv, ten_khach_hang, dia_chi, ktv2_id')
        .eq('ngay', ngay)
        .or(`ktv_id.eq.${ktv_id},ktv2_id.eq.${ktv_id}`)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('soct_nhat_ky_ktv')
        .select('noi_dung')
        .eq('ktv_id', ktv_id)
        .eq('ngay', ngay)
        .order('created_at', { ascending: true }),
    ])

    if (jobsRes.error) throw jobsRes.error
    if (luotRes.error) throw luotRes.error
    if (extrasRes.error) throw extrasRes.error

    // 3. Tách YYYY-MM-DD trực tiếp từ chuỗi (không qua Date local -> không lệch múi giờ)
    const [YYYY, MM, DD] = ngay.split('-')

    // 4. Dựng danh sách jobs gộp cho mẫu Word
    const jobsList: DocxJobItem[] = []
    let stt = 1

    const dbJobs = (jobsRes.data || []) as unknown as Array<{
      ktv2_id: string | null
      loai_cong_viec: string | null
      ghi_chu_ktv: string | null
      soct_khach_hang: KhachRef | KhachRef[] | null
    }>
    for (const j of dbJobs) {
      const isKtv2 = j.ktv2_id === ktv_id
      const kh = unwrapKhach(j.soct_khach_hang)
      const khName = kh?.ten_khach_hang || '—'
      const khAddr = kh?.dia_chi || ''
      jobsList.push({
        stt: String(stt++),
        ten_khach_hang: khAddr ? `${khName}\n${khAddr}` : khName,
        loai_cong_viec: (j.loai_cong_viec || '') + (isKtv2 ? ' (kèm)' : ''),
        ghi_chu_ktv: j.ghi_chu_ktv || '—',
      })
    }

    const dbLuot = (luotRes.data || []) as Array<{
      ktv2_id: string | null
      ten_khach_hang: string | null
      dia_chi: string | null
      loai_cong_viec: string | null
      ghi_chu_ktv: string | null
    }>
    for (const l of dbLuot) {
      const isKtv2 = l.ktv2_id === ktv_id
      const khName = l.ten_khach_hang || '—'
      jobsList.push({
        stt: String(stt++),
        ten_khach_hang: l.dia_chi ? `${khName}\n${l.dia_chi}` : khName,
        loai_cong_viec: (l.loai_cong_viec || '') + (isKtv2 ? ' (kèm)' : ''),
        ghi_chu_ktv: l.ghi_chu_ktv || '—',
      })
    }

    const dbExtras = (extrasRes.data || []) as Array<{ noi_dung: string }>
    for (const e of dbExtras) {
      jobsList.push({
        stt: String(stt++),
        ten_khach_hang: e.noi_dung,
        loai_cong_viec: 'Hỗ trợ',
        ghi_chu_ktv: '—',
      })
    }

    // 5. Nạp template Word
    const templatePath = path.join(process.cwd(), 'src', 'lib', 'report', 'bao-cao-ktv-template.docx')
    if (!fs.existsSync(templatePath)) {
      return NextResponse.json({ error: 'Không tìm thấy file mẫu bao-cao-ktv-template.docx trong hệ thống. Vui lòng kiểm tra lại.' }, { status: 404 })
    }

    const zip = new PizZip(fs.readFileSync(templatePath))
    const doc = new Docxtemplater(zip, {
      delimiters: { start: '{{', end: '}}' },
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => '',
    })

    doc.render({
      ten_ktv: ktv.full_name,
      DD,
      MM,
      YYYY,
      jobs: jobsList,
    })

    const buffer = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })
    const asciiName = asciiFile(ktv.full_name)
    const utf8Name = encodeURIComponent(`Bao-cao-KTV-${ktv.full_name}-${ngay}.docx`)

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename=Bao-cao-KTV-${asciiName}-${ngay}.docx; filename*=UTF-8''${utf8Name}`,
        'Content-Length': String(buffer.length),
      },
    })
  } catch (error: unknown) {
    console.error('Error exporting KTV daily report:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi xuất báo cáo KTV' }, { status: 500 })
  }
}
