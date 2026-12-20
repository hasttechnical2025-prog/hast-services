import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { demThangHieuLucKy, todayIsoVN } from '@/lib/bao-tri'

export const runtime = 'nodejs'

const sanitize = (s: string) => String(s || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)

// POST { hdbt_id, ten_dong, kieu?, dvt?, tien_to?, so_luong?, don_gia? }:
// Đẩy 1 Hợp đồng HĐBT (từ bảng soct_hdbt) sang Kanban cột "Chờ xuất HĐ".
// Mã report duy nhất theo ID kỳ HĐ (`PBT-HD-<id8>`) -> không bao giờ bị trùng/nhầm giữa 2 năm khi HĐ vắt năm!
// Vẫn kiểm tra trùng cả mã report cũ (`PBT-<year>-<so_hddv>`) để chống xuất hóa đơn 2 lần cho các HĐ đã đẩy trước mig 119.
export async function POST(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const hdbt_id = String(body.hdbt_id || '').trim()
    const ten_dong = String(body.ten_dong || '').trim()
    const tien_to = String(body.tien_to || '').trim()
    const kieuReq =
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
    const tcDvt = String(body.dvt || '').trim()
    const tcSl = Number(body.so_luong)
    const tcDg = Number(body.don_gia)
    if (isTuyChinh) {
      if (!tcDvt) return NextResponse.json({ error: 'Thiếu ĐVT (dạng Tùy chỉnh)' }, { status: 400 })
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
          soct_khach_hang ( id, model, ma_may )
        )
      `)
      .eq('id', hdbt_id)
      .maybeSingle()
    if (hdErr) throw hdErr
    if (!hd) return NextResponse.json({ error: 'Không tìm thấy hợp đồng' }, { status: 404 })
    if (hd.loai_hd !== 'HĐBT') return NextResponse.json({ error: 'Hợp đồng MF miễn phí không đẩy lên hóa đơn' }, { status: 400 })
    const so_hddv = String(hd.so_hddv || '').trim()
    if (!so_hddv) return NextResponse.json({ error: 'Cần nhập Số HĐDV trước khi đẩy sang Kanban' }, { status: 400 })

    const rawMays = (hd.soct_hdbt_may || []) as {
      id: string
      id_khach_hang: string
      ma_may: string
      thang_bao_tri: string | null
      bat_dau_tu_thang: string | null
      tam_dung_tu_thang: string | null
      tam_dung_den_thang: string | null
      don_gia_bt: number | null
      so_thang_bt: number | null
      soct_khach_hang: { id: string; model?: string | null; ma_may?: string | null } | { id: string; model?: string | null; ma_may?: string | null }[] | null
    }[]

    const list = rawMays.filter(m => Number(m.don_gia_bt) > 0)
    if (isTuyChinh) {
      if (rawMays.length === 0) return NextResponse.json({ error: 'HĐ này chưa có máy nào để neo khách.' }, { status: 400 })
    } else if (list.length === 0) {
      return NextResponse.json({ error: 'HĐ này chưa có máy nào có đơn giá phí BT (>0).' }, { status: 400 })
    }

    const anchorList = isTuyChinh ? rawMays : list
    const soMay = anchorList.length
    const idKhachHang = anchorList[0].id_khach_hang

    const thangOf = (m: typeof rawMays[number]) => {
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

    const ttOf = (m: typeof rawMays[number]) => Number(m.don_gia_bt) * thangOf(m) / 12
    const giaSet = new Set(list.map(m => Math.round(Number(m.don_gia_bt))))
    const allFull = list.every(m => thangOf(m) === 12)
    const donGong = Math.round(list.reduce((s, m) => s + ttOf(m), 0))

    const theoMayOk = giaSet.size === 1 && allFull
    const kieu = kieuReq ?? (theoMayOk ? 'theo_may' : 'gop')
    if (kieu === 'theo_may' && !theoMayOk) {
      return NextResponse.json({ error: 'Đơn giá lệch hoặc có máy không đủ 12 tháng — chọn dạng "Gộp cả kỳ".' }, { status: 400 })
    }

    const report = `PBT-HD-${hd.id.slice(0, 8).toUpperCase()}`
    const sHd = sanitize(so_hddv)
    const yStart = String(hd.ngay_bat_dau || '').slice(0, 4)
    const yEnd = String(hd.ngay_ket_thuc || '').slice(0, 4)
    const candidateReports = [...new Set([report, `PBT-${yEnd}-${sHd}`, `PBT-${yStart}-${sHd}`])]
    const { data: existed } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, report')
      .eq('nguon', 'phi_bao_tri')
      .in('report', candidateReports)
      .limit(1)
    if (existed && existed.length > 0) {
      return NextResponse.json({ error: `HĐ số ${so_hddv} kỳ này đã lập phí bảo trì rồi (thu hồi phiếu cũ nếu muốn lập lại).` }, { status: 409 })
    }

    const ngay = todayIsoVN()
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
        so_luong: 1,
        created_by: session.id,
        telegram_sent: true,
      })
      .select('id')
      .single()
    if (pErr) throw pErr

    let thanhTienTong: number
    if (kieu === 'moi_may') {
      const vtRows = list.map((m, i) => {
        const tt = Math.round(ttOf(m))
        const kh = Array.isArray(m.soct_khach_hang) ? m.soct_khach_hang[0] : m.soct_khach_hang
        const ten = `${tien_to} ${String(kh?.model || m.ma_may || '').trim()}`.trim()
        return {
          id_cong_viec: phieu.id,
          ma_hang: 'PHIBT',
          so_luong: 1,
          don_gia: tt,
          vat: 8,
          thanh_tien: tt,
          hoa_don: false,
          ten_hang_hd: ten,
          don_vi_tinh: 'Máy',
          thu_tu: i,
        }
      })
      const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(vtRows)
      if (vtErr) throw vtErr
      thanhTienTong = vtRows.reduce((s, r) => s + r.thanh_tien, 0)
    } else if (kieu === 'tuy_chinh') {
      const tt = Math.round(tcSl * tcDg)
      const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert({
        id_cong_viec: phieu.id,
        ma_hang: 'PHIBT',
        so_luong: tcSl,
        don_gia: tcDg,
        vat: 8,
        thanh_tien: tt,
        hoa_don: false,
        ten_hang_hd: ten_dong,
        don_vi_tinh: tcDvt,
        thu_tu: 0,
      })
      if (vtErr) throw vtErr
      thanhTienTong = tt
    } else {
      let soLuong: number
      let donGia: number
      let thanhTien: number
      let dvt: string
      if (kieu === 'theo_may') {
        soLuong = soMay
        donGia = Number(list[0].don_gia_bt)
        thanhTien = Math.round(soMay * donGia)
        dvt = String(body.dvt || '').trim() || 'Máy'
      } else {
        soLuong = 1
        donGia = donGong
        thanhTien = donGong
        dvt = String(body.dvt || '').trim() || 'Năm'
      }
      const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert({
        id_cong_viec: phieu.id,
        ma_hang: 'PHIBT',
        so_luong: soLuong,
        don_gia: donGia,
        vat: 8,
        thanh_tien: thanhTien,
        hoa_don: false,
        ten_hang_hd: ten_dong,
        don_vi_tinh: dvt,
        thu_tu: 0,
      })
      if (vtErr) throw vtErr
      thanhTienTong = thanhTien
    }

    await logAudit(
      session,
      'Đẩy phí bảo trì sang Kanban',
      `HĐ ${so_hddv} (${hd.ngay_bat_dau}→${hd.ngay_ket_thuc}) [${kieu}]: ${soMay} máy, tổng ${thanhTienTong.toLocaleString('vi-VN')} -> phiếu ${phieu.id}`
    )
    await broadcastJobsChanged()
    return NextResponse.json({ success: true, id_cong_viec: phieu.id, so_may: soMay, kieu, thanh_tien: thanhTienTong, report })
  } catch (error: unknown) {
    console.error('Error day-kanban phi-bao-tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
