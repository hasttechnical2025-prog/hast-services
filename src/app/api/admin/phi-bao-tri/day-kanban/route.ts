import { randomUUID } from 'crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastBaoTriChanged, broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { demThangHieuLucKy, todayIsoVN } from '@/lib/bao-tri'
import { errMsg } from '@/lib/err-msg'
import {
  buildPhiBtInvoiceLines,
  isTheoMayEligible,
  parsePhiBtVat,
  phiBtCandidateReports,
  type PhiBtKieu,
} from '@/lib/phi-bao-tri'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

interface HdbtMayJoin {
  id: string
  id_khach_hang: string
  ma_may: string
  thang_bao_tri: string | null
  bat_dau_tu_thang: string | null
  tam_dung_tu_thang: string | null
  tam_dung_den_thang: string | null
  don_gia_bt: number | null
  so_thang_bt: number | null
  soct_khach_hang:
    | { id: string; model?: string | null; ma_may?: string | null; ma_khach_cum?: string | null; ma_so_thue?: string | null; dia_chi?: string | null }
    | { id: string; model?: string | null; ma_may?: string | null; ma_khach_cum?: string | null; ma_so_thue?: string | null; dia_chi?: string | null }[]
    | null
}

function pickKh(m: HdbtMayJoin) {
  return Array.isArray(m.soct_khach_hang) ? m.soct_khach_hang[0] : m.soct_khach_hang
}

// Chọn máy neo khách ổn định: ưu tiên máy thuộc cụm / có đủ MST + địa chỉ -> có địa chỉ -> máy đầu sau khi sort mã máy.
function pickAnchorCustomerId(sortedList: HdbtMayJoin[]): string {
  const best =
    sortedList.find(m => {
      const kh = pickKh(m)
      return !!(kh?.ma_khach_cum || (kh?.ma_so_thue && kh?.dia_chi))
    }) ||
    sortedList.find(m => !!pickKh(m)?.dia_chi) ||
    sortedList[0]
  return best.id_khach_hang
}

// POST { hdbt_id, ten_dong, kieu?, vat?, dvt?, tien_to?, so_luong?, don_gia? }:
// Đẩy 1 Hợp đồng HĐBT (từ bảng soct_hdbt) sang Kanban cột "Chờ xuất HĐ".
// Mã report duy nhất theo ID kỳ HĐ (`PBT-HD-<id8>`) -> không bao giờ bị trùng/nhầm giữa 2 năm khi HĐ vắt năm!
// Vẫn kiểm tra trùng cả mã report cũ (`PBT-<year>-<so_hddv>`) để chống xuất hóa đơn 2 lần cho các HĐ đã đẩy trước mig 119.
export async function POST(request: Request) {
  let createdJobId: string | null = null
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const hdbt_id = String(body.hdbt_id || '').trim()
    const ten_dong = String(body.ten_dong || '').trim()
    const tien_to = String(body.tien_to || '').trim()
    const dvtReq = String(body.dvt || '').trim()
    const vat = parsePhiBtVat(body.vat)
    if (vat === null) {
      return NextResponse.json({ error: 'Thuế suất VAT không hợp lệ (chỉ nhận 0%, 5%, 8%, 10%)' }, { status: 400 })
    }

    const kieuReq: PhiBtKieu | null =
      body.kieu === 'theo_may' || body.kieu === 'gop' || body.kieu === 'moi_may' || body.kieu === 'tuy_chinh'
        ? body.kieu
        : null

    if (!hdbt_id) return NextResponse.json({ error: 'Thiếu mã hợp đồng (hdbt_id)' }, { status: 400 })
    if (kieuReq === 'moi_may') {
      if (!tien_to) return NextResponse.json({ error: 'Thiếu tiền tố dòng dịch vụ (mỗi máy 1 dòng)' }, { status: 400 })
    } else if (!ten_dong) {
      return NextResponse.json({ error: 'Thiếu nội dung dòng dịch vụ' }, { status: 400 })
    }

    const isTuyChinh = kieuReq === 'tuy_chinh'
    const tcSl = Number(body.so_luong)
    const tcDg = Number(body.don_gia)
    if (isTuyChinh) {
      if (!dvtReq) return NextResponse.json({ error: 'Thiếu ĐVT (dạng Tùy chỉnh)' }, { status: 400 })
      if (!Number.isFinite(tcSl) || tcSl <= 0) return NextResponse.json({ error: 'Số lượng phải > 0 (dạng Tùy chỉnh)' }, { status: 400 })
      if (!Number.isFinite(tcDg) || tcDg <= 0) return NextResponse.json({ error: 'Đơn giá phải > 0 (dạng Tùy chỉnh)' }, { status: 400 })
    }

    const { data: hd, error: hdErr } = await supabaseAdmin
      .from('soct_hdbt')
      .select(`
        id, loai_hd, so_hddv, ngay_bat_dau, ngay_ket_thuc, tam_hoan_tu_thang, tam_hoan_den_thang,
        soct_hdbt_may (
          id, id_khach_hang, ma_may, thang_bao_tri, bat_dau_tu_thang,
          tam_dung_tu_thang, tam_dung_den_thang, don_gia_bt, so_thang_bt,
          soct_khach_hang ( id, model, ma_may, ma_khach_cum, ma_so_thue, dia_chi )
        )
      `)
      .eq('id', hdbt_id)
      .maybeSingle()
    if (hdErr) throw hdErr
    if (!hd) return NextResponse.json({ error: 'Không tìm thấy hợp đồng' }, { status: 404 })
    if (hd.loai_hd !== 'HĐBT') return NextResponse.json({ error: 'Hợp đồng MF miễn phí không đẩy lên hóa đơn' }, { status: 400 })
    const so_hddv = String(hd.so_hddv || '').trim()
    if (!so_hddv) return NextResponse.json({ error: 'Cần nhập Số HĐDV trước khi đẩy sang Kanban' }, { status: 400 })

    const rawMays = [...((hd.soct_hdbt_may || []) as HdbtMayJoin[])].sort((a, b) =>
      String(a.ma_may || '').localeCompare(String(b.ma_may || ''), 'vi', { numeric: true })
    )
    const list = rawMays.filter(m => Number(m.don_gia_bt) > 0)

    if (isTuyChinh) {
      if (rawMays.length === 0) return NextResponse.json({ error: 'HĐ này chưa có máy nào để neo khách.' }, { status: 400 })
    } else if (list.length === 0) {
      return NextResponse.json({ error: 'HĐ này chưa có máy nào có đơn giá phí BT (>0).' }, { status: 400 })
    }

    const anchorList = isTuyChinh ? rawMays : list
    const soMay = anchorList.length
    const idKhachHang = pickAnchorCustomerId(anchorList)

    const thangOf = (m: HdbtMayJoin) => {
      if (m.so_thang_bt != null) {
        const t = parseInt(String(m.so_thang_bt), 10)
        return Number.isFinite(t) ? Math.min(24, Math.max(0, t)) : 12
      }
      return demThangHieuLucKy(
        {
          ma_may: m.ma_may,
          loai_hd: hd.loai_hd,
          thang_bao_tri: m.thang_bao_tri,
          bat_dau_tu_thang: m.bat_dau_tu_thang,
          tam_dung_tu_thang: m.tam_dung_tu_thang,
          tam_dung_den_thang: m.tam_dung_den_thang,
          tam_hoan_cum_tu_thang: hd.tam_hoan_tu_thang,
          tam_hoan_cum_den_thang: hd.tam_hoan_den_thang,
        },
        hd.ngay_bat_dau,
        hd.ngay_ket_thuc
      )
    }

    const pricedMathInputs = list.map(m => {
      const kh = pickKh(m)
      return {
        ma_may: m.ma_may,
        model: kh?.model || null,
        don_gia_bt: m.don_gia_bt != null ? Number(m.don_gia_bt) : null,
        so_thang: thangOf(m),
      }
    })

    const theoMayOk = isTheoMayEligible(pricedMathInputs)
    const kieu: PhiBtKieu = kieuReq ?? (theoMayOk ? 'theo_may' : 'gop')
    if (kieu === 'theo_may' && !theoMayOk) {
      return NextResponse.json({ error: 'Đơn giá lệch hoặc có máy không đủ 12 tháng — chọn dạng "Gộp cả kỳ".' }, { status: 400 })
    }

    const built = buildPhiBtInvoiceLines({
      kieu,
      pricedMays: pricedMathInputs,
      vat,
      ten_dong,
      tien_to,
      dvt: dvtReq,
      tcSl,
      tcDonGia: tcDg,
    })
    if (built.lines.length === 0) {
      return NextResponse.json({ error: 'Không tạo được dòng dịch vụ hợp lệ.' }, { status: 400 })
    }

    const report = `PBT-HD-${hd.id.slice(0, 8).toUpperCase()}`
    const candidateReports = phiBtCandidateReports(hd.id, so_hddv, hd.ngay_bat_dau, hd.ngay_ket_thuc)
    const { data: existed } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, report')
      .eq('nguon', 'phi_bao_tri')
      .in('report', candidateReports)
      .limit(1)
    if (existed && existed.length > 0) {
      return NextResponse.json(
        { error: `HĐ số ${so_hddv} kỳ này đã lập phí bảo trì rồi (thu hồi phiếu cũ nếu muốn lập lại).` },
        { status: 409 }
      )
    }

    const ngay = todayIsoVN()
    const hd_lo = `lo_${randomUUID()}`
    const { data: phieu, error: pErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .insert({
        ngay,
        id_khach_hang: idKhachHang,
        loai_cong_viec: 'Phí bảo trì',
        ket_qua: 'Hoàn thành',
        trang_thai_hd: 'Chờ xuất HĐ',
        nguon: 'phi_bao_tri',
        report,
        hd_lo,
        so_luong: 1,
        created_by: session.id,
        telegram_sent: true,
      })
      .select('id')
      .single()
    if (pErr) throw pErr
    createdJobId = phieu.id

    const vtRows = built.lines.map((ln, idx) => ({
      id_cong_viec: phieu.id,
      ma_hang: 'PHIBT',
      so_luong: ln.so_luong,
      don_gia: ln.don_gia,
      vat: ln.vat,
      thanh_tien: ln.thanh_tien,
      hoa_don: false,
      ten_hang_hd: ln.ten_hang_hd,
      don_vi_tinh: ln.don_vi_tinh,
      thu_tu: idx,
    }))
    const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(vtRows)
    if (vtErr) throw vtErr

    // Insert thành công -> không rollback nữa
    createdJobId = null

    await logAudit(
      session,
      'Đẩy phí bảo trì sang Kanban',
      `HĐ ${so_hddv} (${hd.ngay_bat_dau}→${hd.ngay_ket_thuc}) [${kieu} · VAT ${vat}%]: ${soMay} máy, trước VAT ${built.truocVat.toLocaleString('vi-VN')}, sau VAT ${built.sauVat.toLocaleString('vi-VN')} -> phiếu ${phieu.id}`
    )
    await Promise.all([broadcastJobsChanged(), broadcastBaoTriChanged()])
    return NextResponse.json({
      success: true,
      id_cong_viec: phieu.id,
      hd_lo,
      so_may: soMay,
      kieu,
      vat,
      thanh_tien: built.truocVat,
      tien_vat: built.tienVat,
      tong_sau_vat: built.sauVat,
      report,
    })
  } catch (error: unknown) {
    if (createdJobId) {
      await supabaseAdmin.from('soct_chi_tiet_vat_tu').delete().eq('id_cong_viec', createdJobId)
      await supabaseAdmin.from('soct_cong_viec').delete().eq('id', createdJobId)
    }
    console.error('Error day-kanban phi-bao-tri:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
