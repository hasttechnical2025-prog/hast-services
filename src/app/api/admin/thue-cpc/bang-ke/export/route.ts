import { NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'
import PizZip from 'pizzip'
import Docxtemplater from 'docxtemplater'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { docSoTien } from '@/lib/report/bao-gia'
import { chotSoLabel, kyNgayHoaDon, tinhBangKeGop, KhungBilling } from '@/lib/thue-cpc'
import { getCauHinh } from '@/lib/config'
import { resolveDefaultVat } from '@/lib/vat-config'
import { errMsg } from '@/lib/err-msg'
import { INVOICE_MAX_DECIMALS } from '@/lib/invoice-math'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const TEN_CONG_TY = 'Công ty CP Siêu Thanh Hà Nội'

const money = (v: unknown) => Math.round(Number(v) || 0).toLocaleString('vi-VN')
const num = (v: unknown) => (v === null || v === undefined || v === '' ? '' : (Number(v) || 0).toLocaleString('vi-VN'))
// Số/tiền = 0 (hoặc rỗng) -> để TRỐNG (tránh in "0" gây rối cho máy chỉ có bản đen trắng)
const numB = (v: unknown) => (Number(v) > 0 ? Number(v).toLocaleString('vi-VN', { maximumFractionDigits: INVOICE_MAX_DECIMALS }) : '')
const moneyB = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v)).toLocaleString('vi-VN') : '')
const priceB = (v: unknown) => (Number(v) > 0 ? Number(v).toLocaleString('vi-VN', { maximumFractionDigits: INVOICE_MAX_DECIMALS }) : '')
// Hiển thị '-' khi bằng 0 (cột số bản tính phí / thành tiền, giống mẫu giấy)
const dash = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v)).toLocaleString('vi-VN') : '-')

const fmtDMY = (d: unknown) => {
  if (!d) return ''
  const dt = new Date(String(d))
  if (Number.isNaN(dt.getTime())) return String(d)
  return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()}`
}

const dinhMuc = (mienPhi: unknown, camKet: unknown) => (Number(camKet) > 0 ? Number(camKet) : Number(mienPhi) || 0)

// Ngày lập bảng kê theo giờ VN (UTC+7), tránh lệch 1 ngày sau 17h trên Vercel UTC
const ngayLapBangKe = (created: unknown) => {
  const ms = Date.parse(String(created || ''))
  const d = new Date((Number.isNaN(ms) ? Date.now() : ms) + 7 * 3600 * 1000)
  return `Hà Nội, ngày ${String(d.getUTCDate()).padStart(2, '0')} tháng ${String(d.getUTCMonth() + 1).padStart(2, '0')} năm ${d.getUTCFullYear()}`
}

function render(templateFile: string, data: Record<string, unknown>): Buffer {
  const tplPath = path.join(process.cwd(), 'src', 'lib', 'report', templateFile)
  const zip = new PizZip(fs.readFileSync(tplPath))
  const doc = new Docxtemplater(zip, { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true, nullGetter: () => '' })
  doc.render(data)
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' })
}

type KhExportJoin = {
  ten_khach_hang?: string | null
  dia_chi?: string | null
  ma_may?: string | null
  model?: string | null
  vi_tri_dat_may?: string | null
  nguoi_lien_he?: string | null
  email?: string | null
  ngay_lap_may?: string | null
  ngay_chot_so?: string | null
  chot_so_ngay?: number | null
  chot_so_cuoi_thang?: boolean | null
  don_gia_bw?: number | null
  don_gia_mau?: number | null
  dinh_muc_mien_phi_bw?: number | null
  dinh_muc_mien_phi_mau?: number | null
  cam_ket_toi_thieu_bw?: number | null
  cam_ket_toi_thieu_mau?: number | null
  phi_thue_thang?: number | null
}

type CtExportRow = {
  id_khach_hang: string
  so_bw_dau_ky: number | null
  so_bw_cuoi_ky: number | null
  so_mau_dau_ky: number | null
  so_mau_cuoi_ky: number | null
  so_bw_tinh_phi: number | null
  so_mau_tinh_phi: number | null
  phi_thue_co_dinh: number | null
  soct_khach_hang?: KhExportJoin | null
}

type KhungExportJoin = KhungBilling & { ten_hop_dong?: string | null }

// GET ?id=&chan_trang=1|0 : xuất bảng kê .docx (rieng -> đơn máy, gop -> đa máy)
export async function GET(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    const chanTrang = searchParams.get('chan_trang') !== '0'
    if (!id) return NextResponse.json({ error: 'Thiếu id bảng kê' }, { status: 400 })

    const { data: bk, error } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select('*, soct_thue_cpc_hop_dong_khung(ten_hop_dong, phi_co_ban, don_gia_bw, don_gia_mau, mien_phi_bw, mien_phi_mau, card_reader)')
      .eq('id', id)
      .single()
    if (error) throw error

    const { data: ct, error: ctErr } = await supabaseAdmin
      .from('soct_thue_cpc_bk_ct')
      .select(`*, soct_khach_hang(
        ten_khach_hang, dia_chi, ma_may, model, vi_tri_dat_may, nguoi_lien_he, email, ngay_lap_may,
        ngay_chot_so, chot_so_ngay, chot_so_cuoi_thang, don_gia_bw, don_gia_mau, dinh_muc_mien_phi_bw, dinh_muc_mien_phi_mau,
        cam_ket_toi_thieu_bw, cam_ket_toi_thieu_mau, phi_thue_thang
      )`)
      .eq('id_bk', id)
    if (ctErr) throw ctErr

    const rows = ((ct || []) as unknown as CtExportRow[]).sort((a, b) =>
      String(a.soct_khach_hang?.ma_may || a.id_khach_hang).localeCompare(
        String(b.soct_khach_hang?.ma_may || b.id_khach_hang),
        'vi'
      )
    )
    const [nam, thang] = String(bk.thang_nam).split('-')
    const common = {
      THANG: String(Number(thang)),
      NAM: nam,
      TEN_CONG_TY,
      NGAY_LAP_BANG_KE: ngayLapBangKe(bk.created_at),
      BANG_CHU: docSoTien(Math.round(Number(bk.tong_sau_vat) || 0)),
      HIEN_CHAN_TRANG: chanTrang,
      VAT: num(bk.vat_rate),
      TONG_TRUOC_VAT: money(bk.tong_truoc_vat),
      TONG_SAU_VAT: money(bk.tong_sau_vat),
    }

    let buf: Buffer
    let tenFile: string

    if (bk.loai === 'gop') {
      // ---- MẪU B: đa máy (dùng chung 1 nguồn chân lý tinhBangKeGop) ----
      const khung = (bk.soct_thue_cpc_hop_dong_khung || {}) as KhungExportJoin
      const kh0 = rows[0]?.soct_khach_hang || ({} as KhExportJoin)
      const ds = rows.map((r, i) => {
        const kh = r.soct_khach_hang || ({} as KhExportJoin)
        const kn = kyNgayHoaDon(bk.thang_nam, kh.chot_so_ngay, !!kh.chot_so_cuoi_thang)
        const sdDen = Math.max((r.so_bw_cuoi_ky || 0) - (r.so_bw_dau_ky || 0), 0)
        const sdMau = Math.max((r.so_mau_cuoi_ky || 0) - (r.so_mau_dau_ky || 0), 0)
        return {
          stt: String(i + 1),
          ma: kh.ma_may || '',
          ten: kh.model || '',
          dk_ngay: kn.dau,
          dk_den: numB(r.so_bw_dau_ky),
          dk_mau: numB(r.so_mau_dau_ky),
          ck_ngay: kn.cuoi,
          ck_den: numB(r.so_bw_cuoi_ky),
          ck_mau: numB(r.so_mau_cuoi_ky),
          sd_den: numB(sdDen),
          sd_mau: numB(sdMau),
        }
      })
      const gop = tinhBangKeGop(
        rows.map(r => ({
          so_bw_dau_ky: r.so_bw_dau_ky,
          so_bw_cuoi_ky: r.so_bw_cuoi_ky,
          so_mau_dau_ky: r.so_mau_dau_ky,
          so_mau_cuoi_ky: r.so_mau_cuoi_ky,
          phi_thue_thang: r.soct_khach_hang?.phi_thue_thang,
        })),
        khung,
        bk.vat_rate != null ? Number(bk.vat_rate) : resolveDefaultVat(await getCauHinh(), bk.thang_nam)
      )
      const data = {
        ...common,
        TEN_KH: khung.ten_hop_dong || '',
        DIA_CHI: kh0.dia_chi || '',
        DIA_CHI_MAY: kh0.vi_tri_dat_may || '',
        GIA_THUE: priceB(gop.giaThue) || '0',
        TONG_SD_DEN: numB(gop.sumBw),
        TONG_SD_MAU: numB(gop.sumMau),
        MP_DEN: numB(gop.mpBw),
        MP_MAU: numB(gop.mpMau),
        TP_DEN: dash(gop.tpBw),
        TP_MAU: dash(gop.tpMau),
        DG_DEN: numB(gop.dgBw),
        DG_MAU: numB(gop.dgMau),
        CARD: priceB(gop.cardReader),
        TT_DEN: dash(gop.ttBw),
        TT_MAU: dash(gop.ttMau),
        TT_MAY_BC: money(gop.ttMayBc),
        VAT_TIEN: money(Number(bk.tong_sau_vat) - Number(bk.tong_truoc_vat)),
        TONG_CONG: money(bk.tong_sau_vat),
        ds,
      }
      buf = render('bang-ke-da-may.docx', data)
      tenFile = `Bang-ke-thue-may-${data.TEN_KH || 'KH'}-${bk.thang_nam}`
    } else {
      // ---- MẪU A: đơn máy ----
      const r = rows[0] || ({} as CtExportRow)
      const kh = r.soct_khach_hang || ({} as KhExportJoin)
      const tienDen = (r.so_bw_tinh_phi || 0) * (kh.don_gia_bw || 0)
      const tienMau = (r.so_mau_tinh_phi || 0) * (kh.don_gia_mau || 0)
      const kn = kyNgayHoaDon(bk.thang_nam, kh.chot_so_ngay, !!kh.chot_so_cuoi_thang)
      const data = {
        ...common,
        TEN_KH: (kh.ten_khach_hang || '').toUpperCase(),
        DIA_CHI: kh.dia_chi || '',
        VI_TRI_DAT_MAY: kh.vi_tri_dat_may || '',
        NGAY_CHOT: chotSoLabel(kh.chot_so_ngay, !!kh.chot_so_cuoi_thang) || kh.ngay_chot_so || '',
        MA_MAY: kh.ma_may || '',
        NGUOI_LIEN_HE: kh.nguoi_lien_he || '',
        MODEL: kh.model || '',
        EMAIL: kh.email || '',
        EOD: fmtDMY(kh.ngay_lap_may),
        DON_GIA_BW: numB(kh.don_gia_bw),
        DON_GIA_MAU: numB(kh.don_gia_mau),
        NGAY_DAU: kn.dau,
        NGAY_CUOI: kn.cuoi,
        DEN_SO_DAU: numB(r.so_bw_dau_ky),
        DEN_SO_CUOI: numB(r.so_bw_cuoi_ky),
        DEN_SD: numB(Math.max((r.so_bw_cuoi_ky || 0) - (r.so_bw_dau_ky || 0), 0)),
        DEN_MF: numB(dinhMuc(kh.dinh_muc_mien_phi_bw, kh.cam_ket_toi_thieu_bw)),
        DEN_TP: dash(r.so_bw_tinh_phi),
        DEN_DG: numB(kh.don_gia_bw),
        DEN_TT: dash(tienDen),
        MAU_SO_DAU: numB(r.so_mau_dau_ky),
        MAU_SO_CUOI: numB(r.so_mau_cuoi_ky),
        MAU_SD: numB(Math.max((r.so_mau_cuoi_ky || 0) - (r.so_mau_dau_ky || 0), 0)),
        MAU_MF: numB(dinhMuc(kh.dinh_muc_mien_phi_mau, kh.cam_ket_toi_thieu_mau)),
        MAU_TP: dash(r.so_mau_tinh_phi),
        MAU_DG: numB(kh.don_gia_mau),
        MAU_TT: dash(tienMau),
        PHI_TOI_THIEU_THANG: priceB(r.phi_thue_co_dinh),
      }
      buf = render('bang-ke-don-may.docx', data)
      tenFile = `Bang-ke-ban-chup-${data.TEN_KH || 'KH'}-${bk.thang_nam}`
    }

    const ascii = tenFile
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/\s+/g, '-')
    const utf8 = encodeURIComponent(`${tenFile}.docx`)

    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${ascii}.docx"; filename*=UTF-8''${utf8}`,
      },
    })
  } catch (error) {
    console.error('Error exporting bang-ke docx:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
