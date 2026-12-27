import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastJobsChanged, broadcastThueCpcChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { kyLabel, tinhBangKeGop, KhungBilling } from '@/lib/thue-cpc'
import { lineMath, roundDec } from '@/lib/invoice-math'
import { todayIsoVN } from '@/lib/bao-tri'
import { getCauHinh } from '@/lib/config'
import { resolveDefaultVat } from '@/lib/vat-config'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// POST { id }: sinh 1 PHIẾU giao việc từ bảng kê Thuê/CPC -> đẩy vào Kanban (cột "Chờ lên hóa đơn")
// cho kthc lên hóa đơn. Dòng vật tư = dịch vụ thuê máy + số bản (đen/màu) [+ card reader nếu gộp].
// - rieng: 1 máy, giá theo máy. gop: hợp đồng khung, giá cấp khung, tên người mua = tên hợp đồng.
// - Phiếu đánh dấu nguon='thue_cpc' (ẩn khỏi Sổ công tác). Vẫn xuất Word bảng kê song song.

type Line = { ma_hang: string; ten: string; dvt: string; sl: number; dg: number }

type KhCtJoin = {
  id: string
  ten_khach_hang?: string | null
  ma_may?: string | null
  model?: string | null
  ten_may_hd?: string | null
  kieu_ky?: string | null
  chot_so_ngay?: number | null
  chot_so_cuoi_thang?: boolean | null
  don_gia_bw?: number | null
  don_gia_mau?: number | null
  phi_thue_thang?: number | null
  ma_so_thue?: string | null
  dia_chi?: string | null
  ma_khach_cum?: string | null
}

type BkCtRow = {
  id: string
  id_khach_hang: string
  so_bw_dau_ky: number | null
  so_bw_cuoi_ky: number | null
  so_mau_dau_ky: number | null
  so_mau_cuoi_ky: number | null
  so_bw_tinh_phi: number | null
  so_mau_tinh_phi: number | null
  phi_thue_co_dinh: number | null
  soct_khach_hang?: KhCtJoin | null
}

type KhungJoin = KhungBilling & {
  ten_hop_dong?: string | null
  ten_dv_thue_may?: string | null
  ten_dv_dau_doc?: string | null
}

// Chọn 1 máy đại diện ổn định (ưu tiên máy có MST + địa chỉ, rồi ma_khach_cum, rồi ma_may nhỏ nhất)
function pickRepresentativeRow(rows: BkCtRow[]): BkCtRow {
  const score = (r: BkCtRow) => {
    const kh = r.soct_khach_hang
    return (kh?.ma_so_thue ? 4 : 0) + (kh?.dia_chi ? 2 : 0) + (kh?.ma_khach_cum ? 1 : 0)
  }
  return [...rows].sort((a, b) => {
    const diff = score(b) - score(a)
    if (diff !== 0) return diff
    return String(a.soct_khach_hang?.ma_may || a.id_khach_hang).localeCompare(
      String(b.soct_khach_hang?.ma_may || b.id_khach_hang),
      'vi'
    )
  })[0]
}

export async function POST(request: Request) {
  let createdPhieuId: string | null = null
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu id bảng kê' }, { status: 400 })

    const { data: bk, error } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select(
        '*, soct_thue_cpc_hop_dong_khung(ten_hop_dong, phi_co_ban, don_gia_bw, don_gia_mau, mien_phi_bw, mien_phi_mau, card_reader, ten_dv_thue_may, ten_dv_dau_doc)'
      )
      .eq('id', id)
      .single()
    if (error) throw error

    // Chống đẩy trùng: nếu đã có phiếu liên kết còn tồn tại -> chặn.
    if (bk.id_cong_viec) {
      const { data: existed } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id, report')
        .eq('id', bk.id_cong_viec)
        .maybeSingle()
      if (existed) {
        return NextResponse.json(
          { error: 'Bảng kê này đã đẩy sang Kanban rồi. Thu hồi/xóa phiếu cũ nếu muốn đẩy lại.' },
          { status: 409 }
        )
      }
    }

    const { data: ct, error: ctErr } = await supabaseAdmin
      .from('soct_thue_cpc_bk_ct')
      .select(
        '*, soct_khach_hang(id, ten_khach_hang, ma_may, model, ten_may_hd, kieu_ky, chot_so_ngay, chot_so_cuoi_thang, don_gia_bw, don_gia_mau, phi_thue_thang, ma_so_thue, dia_chi, ma_khach_cum)'
      )
      .eq('id_bk', id)
    if (ctErr) throw ctErr
    const rows = ((ct || []) as unknown as BkCtRow[]).sort((a, b) =>
      String(a.soct_khach_hang?.ma_may || a.id_khach_hang).localeCompare(
        String(b.soct_khach_hang?.ma_may || b.id_khach_hang),
        'vi'
      )
    )
    if (rows.length === 0) return NextResponse.json({ error: 'Bảng kê không có dòng nào' }, { status: 400 })

    const repRow = pickRepresentativeRow(rows)
    const repKh = repRow.soct_khach_hang || ({} as KhCtJoin)
    const kyLbl = kyLabel(bk.thang_nam, repKh.kieu_ky, repKh.chot_so_ngay, !!repKh.chot_so_cuoi_thang)
    const vat = bk.vat_rate != null ? Number(bk.vat_rate) : resolveDefaultVat(await getCauHinh(), bk.thang_nam)

    const lines: Line[] = []
    let idKhachHang: string
    let tenKhachHd: string | null = null

    if (bk.loai === 'gop') {
      const khung = (bk.soct_thue_cpc_hop_dong_khung || {}) as KhungJoin
      // Dùng chung 1 nguồn chân lý tinhBangKeGop (kẹp sử dụng mỗi máy >= 0)
      const gop = tinhBangKeGop(
        rows.map(r => ({
          so_bw_dau_ky: r.so_bw_dau_ky,
          so_bw_cuoi_ky: r.so_bw_cuoi_ky,
          so_mau_dau_ky: r.so_mau_dau_ky,
          so_mau_cuoi_ky: r.so_mau_cuoi_ky,
          phi_thue_thang: r.soct_khach_hang?.phi_thue_thang,
        })),
        khung,
        vat
      )
      const tenThue = (khung.ten_dv_thue_may && String(khung.ten_dv_thue_may).trim()) || 'Dịch vụ thuê máy'
      const tenCard = (khung.ten_dv_dau_doc && String(khung.ten_dv_dau_doc).trim()) || 'Dịch vụ đầu đọc thẻ'
      if (gop.giaThue > 0) lines.push({ ma_hang: 'DVTM', ten: `${tenThue} ${kyLbl}`.replace(/\s+/g, ' ').trim(), dvt: 'Tháng', sl: 1, dg: gop.giaThue })
      if (gop.cardReader > 0) lines.push({ ma_hang: 'DVCR', ten: `${tenCard} ${kyLbl}`.replace(/\s+/g, ' ').trim(), dvt: 'Chiếc', sl: 1, dg: gop.cardReader })
      if (gop.tpBw > 0) lines.push({ ma_hang: 'DVBDT', ten: 'Số bản sử dụng đen trắng trong kỳ', dvt: 'Bản', sl: gop.tpBw, dg: gop.dgBw })
      if (gop.tpMau > 0) lines.push({ ma_hang: 'DVBM', ten: 'Số bản sử dụng màu trong kỳ', dvt: 'Bản', sl: gop.tpMau, dg: gop.dgMau })
      idKhachHang = repRow.id_khach_hang
      tenKhachHd = khung.ten_hop_dong || null
    } else {
      const r = rows[0]
      const kh = r.soct_khach_hang || ({} as KhCtJoin)
      const tenMay = (kh.ten_may_hd && String(kh.ten_may_hd).trim()) || kh.model || ''
      if (Number(r.phi_thue_co_dinh) > 0) {
        lines.push({ ma_hang: 'DVTM', ten: `Dịch vụ thuê máy ${tenMay} ${kyLbl}`.replace(/\s+/g, ' ').trim(), dvt: 'Tháng', sl: 1, dg: Number(r.phi_thue_co_dinh) })
      }
      if (Number(r.so_bw_tinh_phi) > 0) {
        lines.push({ ma_hang: 'DVBDT', ten: 'Số bản sử dụng đen trắng trong kỳ', dvt: 'Bản', sl: Number(r.so_bw_tinh_phi), dg: Number(kh.don_gia_bw || 0) })
      }
      if (Number(r.so_mau_tinh_phi) > 0) {
        lines.push({ ma_hang: 'DVBM', ten: 'Số bản sử dụng màu trong kỳ', dvt: 'Bản', sl: Number(r.so_mau_tinh_phi), dg: Number(kh.don_gia_mau || 0) })
      }
      idKhachHang = r.id_khach_hang
    }

    if (lines.length === 0) {
      return NextResponse.json({ error: 'Bảng kê không có khoản tính phí (toàn 0đ) — không cần hóa đơn.' }, { status: 400 })
    }

    const ngay = todayIsoVN()
    const hdLo = `lo_${randomUUID()}`
    const { data: phieu, error: pErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .insert({
        ngay,
        id_khach_hang: idKhachHang,
        loai_cong_viec: 'Thuê/CPC',
        ket_qua: 'Hoàn thành',
        trang_thai_hd: 'Chờ xuất HĐ',
        nguon: 'thue_cpc',
        hd_lo: hdLo,
        ten_khach_hd: tenKhachHd,
        report: `TC-${bk.thang_nam}-${String(idKhachHang).slice(0, 6)}`,
        so_luong: 1,
        created_by: session.id,
        telegram_sent: true,
      })
      .select('id')
      .single()
    if (pErr) throw pErr
    createdPhieuId = phieu.id

    // Giữ nguyên đơn giá thập phân (roundDec) & tính thành tiền theo chuẩn M-Invoice lineMath
    const vatTuInserts = lines.map((l, idx) => {
      const sl = Math.max(1, Math.round(l.sl))
      const dg = roundDec(l.dg)
      const { thanhTien } = lineMath(sl, dg, vat)
      return {
        id_cong_viec: phieu.id,
        ma_hang: l.ma_hang,
        so_luong: sl,
        don_gia: dg,
        vat,
        thanh_tien: thanhTien,
        hoa_don: false,
        ten_hang_hd: l.ten,
        don_vi_tinh: l.dvt,
        thu_tu: idx,
      }
    })
    const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(vatTuInserts)
    if (vtErr) throw vtErr

    // Liên kết bảng kê -> phiếu (chống đẩy trùng + truy vết)
    const { error: linkErr } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .update({ id_cong_viec: phieu.id })
      .eq('id', id)
    if (linkErr) throw linkErr

    createdPhieuId = null
    await logAudit(session, 'Đẩy bảng kê Thuê/CPC sang Kanban', `bảng kê ${id} (${bk.thang_nam}) -> phiếu ${phieu.id}`)
    await broadcastJobsChanged()
    await broadcastThueCpcChanged()
    return NextResponse.json({ success: true, id_cong_viec: phieu.id })
  } catch (error) {
    // Rollback phiếu mồ côi nếu tạo chi tiết vật tư hoặc liên kết thất bại
    if (createdPhieuId) {
      await supabaseAdmin.from('soct_chi_tiet_vat_tu').delete().eq('id_cong_viec', createdPhieuId)
      await supabaseAdmin.from('soct_cong_viec').delete().eq('id', createdPhieuId)
    }
    console.error('Error day-kanban thue-cpc:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
