import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastJobsChanged } from '@/lib/realtime'
import { aggVatTu, calcInvoiceTotals } from '@/lib/invoice-math'
import { docSoTien } from '@/lib/report/bao-gia'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import fs from 'fs'
import path from 'path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const money = (v: unknown) => Math.round(Number(v) || 0).toLocaleString('vi-VN')
const fmtDMY = (s: unknown) => {
  const raw = String(s || '').slice(0, 10)
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (m) return `${m[3]}/${m[2]}/${m[1]}`
  return ''
}

interface DnttVatTuRow {
  id: string
  ma_hang: string
  so_luong: number
  don_gia: number
  vat: number
  da_tra?: boolean
  ten_hang_hd?: string | null
  thu_tu?: number | null
  don_vi_tinh?: string | null
  soct_kho_hang?: { ten_hang: string } | null
}

interface DnttTicketRow {
  id: string
  so_dntt?: string | null
  ngay?: string | null
  ngay_xuat_hd?: string | null
  id_khach_hang?: string | null
  lam_tron?: number | null
  dntt_lan?: number | null
  ten_khach_hd?: string | null
  soct_khach_hang?: {
    ten_khach_hang?: string | null
    soct_khach_cum?: { ten_khach_hang?: string | null } | null
  } | null
  soct_chi_tiet_vat_tu?: DnttVatTuRow[] | null
}

function render(templateFile: string, data: Record<string, string>) {
  const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', templateFile)
  const zip = new PizZip(fs.readFileSync(tplPath))
  const doc = new Docxtemplater(zip, { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true, nullGetter: () => '' })
  doc.render(data)
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// GET ?so_hd=<số hóa đơn> : xuất Đề nghị thanh toán .docx cho 1 hóa đơn (1 HĐ = 1 tờ).
// Số ĐNTT tự tăng theo năm "{YY}-{seq}"; lần đầu cấp số + lưu, xuất lại giữ nguyên số.
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const so_hd = (new URL(request.url).searchParams.get('so_hd') || '').trim()
    if (!so_hd) return NextResponse.json({ error: 'Thiếu số hóa đơn' }, { status: 400 })

    const { data: tickets, error } = await supabaseAdmin
      .from('soct_cong_viec')
      .select(`id, so_dntt, ngay, ngay_xuat_hd, id_khach_hang, lam_tron, dntt_lan, ten_khach_hd,
        soct_khach_hang ( ten_khach_hang, soct_khach_cum ( ten_khach_hang ) ),
        soct_chi_tiet_vat_tu ( id, ma_hang, so_luong, don_gia, vat, da_tra, ten_hang_hd, thu_tu, don_vi_tinh, soct_kho_hang ( ten_hang ) )`)
      .eq('so_hoa_don', so_hd)
    if (error) throw error
    if (!tickets || tickets.length === 0) return NextResponse.json({ error: 'Không tìm thấy phiếu của hóa đơn này' }, { status: 404 })

    const typedTickets = tickets as unknown as DnttTicketRow[]

    // Tổng tiền sau VAT chuẩn từng dòng M-Invoice (aggVatTu + calcInvoiceTotals + lam_tron),
    // khớp 100% Kanban, tờ hóa đơn xem trước và Excel công nợ.
    const allVt = typedTickets.flatMap((t) => t.soct_chi_tiet_vat_tu || [])
    const lamTron = typedTickets.reduce((s, t) => s + (Number(t.lam_tron) || 0), 0)
    const tong = calcInvoiceTotals(aggVatTu(allVt), lamTron).tong

    // Số ĐNTT: dùng lại nếu đã cấp; chưa thì cấp mới theo năm (atomic qua RPC) rồi lưu cho mọi phiếu.
    const now = new Date(Date.now() + 7 * 3600 * 1000)
    const nam = now.getUTCFullYear()
    let so_dntt = typedTickets.map((t) => t.so_dntt).find(Boolean)
    if (!so_dntt) {
      const { data: seq, error: e2 } = await supabaseAdmin.rpc('next_dntt_seq', { p_nam: nam })
      if (e2) throw e2
      so_dntt = `${String(nam).slice(-2)}-${seq}`
      await supabaseAdmin.from('soct_cong_viec').update({ so_dntt }).eq('so_hoa_don', so_hd)
    }

    const t0 = typedTickets[0]
    const kh0 = t0.soct_khach_hang
    const tenKh = String(t0.ten_khach_hd || kh0?.soct_khach_cum?.ten_khach_hang || kh0?.ten_khach_hang || '').trim().toUpperCase()
    // ĐỒNG NHẤT: ngày trên thư (Hà Nội, ngày…) + ngày trong bảng đều = NGÀY XUẤT HÓA ĐƠN (ngay_xuat_hd).
    const rawHd = String(t0.ngay_xuat_hd || t0.ngay || '').slice(0, 10)
    const [hdY, hdM, hdD] = rawHd.split('-')
    const ngayHd = fmtDMY(rawHd)

    const buf = render('dntt.docx', {
      SO_DNTT: so_dntt,
      NGAY: hdD || String(now.getUTCDate()).padStart(2, '0'),
      THANG: hdM || String(now.getUTCMonth() + 1).padStart(2, '0'),
      NAM: hdY || String(nam),
      TEN_KH: tenKh,
      NGAY_HD: ngayHd, SO_HD: so_hd,
      TIEN: money(tong), CONG: money(tong), TONG: money(tong),
      GHI_CHU: '',                 // để trống — tech_admin/staff điền tay
      BANG_CHU: docSoTien(tong),
    })

    // Đóng dấu thời gian xuất gần nhất + TĂNG số lần xuất (badge "đã xuất DD-M (N)").
    const newLan = Math.max(0, ...typedTickets.map((t) => Number(t.dntt_lan) || 0)) + 1
    await supabaseAdmin.from('soct_cong_viec').update({ dntt_luc: new Date().toISOString(), dntt_lan: newLan }).eq('so_hoa_don', so_hd)
    await logAudit(session, 'Xuất ĐNTT', `HĐ ${so_hd} · số ${so_dntt}`)
    await broadcastJobsChanged()

    const fname = `DNTT-${so_dntt}-HD${so_hd}.docx`
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(fname)}"`,
      },
    })
  } catch (error: unknown) {
    console.error('Error export DNTT:', error)
    return NextResponse.json({ error: 'Lỗi xuất ĐNTT: ' + (error instanceof Error ? error.message : '') }, { status: 500 })
  }
}
