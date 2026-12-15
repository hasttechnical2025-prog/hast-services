import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { LOAI_HD_BAO_TRI, demThangHieuLuc } from '@/lib/bao-tri'

export const runtime = 'nodejs'

const sanitize = (s: string) => String(s || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)

// POST { so_hddv, nam, ten_dong, kieu?, dvt?, tien_to?, so_luong?, don_gia? }: gom mọi máy HĐBT/MF cùng
// Số HĐDV -> 1 phiếu billing phí bảo trì (nguon='phi_bao_tri') đẩy vào Kanban cột "Chờ xuất HĐ".
// Bốn dạng dòng (mẫu hóa đơn thật):
//   • "theo_may": mọi máy ĐỒNG GIÁ -> ĐVT "Máy", SL = số máy, đơn giá = đơn giá/máy, thành tiền = SL×đơn giá (1 dòng).
//   • "gop":      LỆCH GIÁ (hoặc staff chọn gộp) -> ĐVT "Năm", SL = 1, đơn giá = thành tiền = TỔNG (Σ máy) (1 dòng).
//   • "moi_may":  MỖI MÁY 1 DÒNG -> ĐVT "Máy", SL = 1, tên = `tien_to + model` (fallback mã máy), thành tiền = tiền/máy.
//                 Phần dư làm tròn dồn vào DÒNG CUỐI để Σ dòng = TỔNG khít tới đồng. Dùng cho khách đòi tách dòng.
//   • "tuy_chinh": 1 DÒNG NHẬP TAY -> ĐVT/SL/đơn giá tự do (vd "Lần" × 4 × 90.000), thành tiền = SL×đơn giá.
//                 KHÔNG dựa don_gia_bt per-máy; chỉ cần HĐ có ≥1 máy để neo khách. Phủ các ca lạ (Lần/Quý/Tháng…).
// Nếu không gửi `kieu`, server TỰ nhận: đồng giá -> theo_may, lệch -> gop. Chống lập trùng report PBT-<năm>-<hddv>.
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const so_hddv = String(body.so_hddv || '').trim()
    const nam = parseInt(String(body.nam || ''), 10)
    const ten_dong = String(body.ten_dong || '').trim()
    const tien_to = String(body.tien_to || '').trim()
    const kieuReq = (body.kieu === 'theo_may' || body.kieu === 'gop' || body.kieu === 'moi_may' || body.kieu === 'tuy_chinh') ? body.kieu : null
    if (!so_hddv) return NextResponse.json({ error: 'Thiếu Số HĐDV' }, { status: 400 })
    if (!/^\d{4}$/.test(String(nam))) return NextResponse.json({ error: 'Năm không hợp lệ' }, { status: 400 })
    // "moi_may" cần tiền tố (ghép với model); các dạng còn lại cần nội dung dòng.
    if (kieuReq === 'moi_may') { if (!tien_to) return NextResponse.json({ error: 'Thiếu tiền tố dòng dịch vụ (mỗi máy 1 dòng)' }, { status: 400 }) }
    else if (!ten_dong) return NextResponse.json({ error: 'Thiếu nội dung dòng dịch vụ' }, { status: 400 })

    // Dạng "Tùy chỉnh": ĐVT + SL + đơn giá nhập tay (độc lập với đơn giá per-máy).
    const isTuyChinh = kieuReq === 'tuy_chinh'
    const tcDvt = String(body.dvt || '').trim()
    const tcSl = Number(body.so_luong)
    const tcDg = Number(body.don_gia)
    if (isTuyChinh) {
      if (!tcDvt) return NextResponse.json({ error: 'Thiếu ĐVT (dạng Tùy chỉnh)' }, { status: 400 })
      if (!Number.isFinite(tcSl) || tcSl <= 0) return NextResponse.json({ error: 'Số lượng phải > 0 (dạng Tùy chỉnh)' }, { status: 400 })
      if (!Number.isFinite(tcDg) || tcDg <= 0) return NextResponse.json({ error: 'Đơn giá phải > 0 (dạng Tùy chỉnh)' }, { status: 400 })
    }

    // Gom máy cùng Số HĐDV (chỉ HĐBT/MF), chỉ máy có đơn giá > 0.
    const { data: mays, error: mErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select(`id, model, ma_may, don_gia_bt, so_thang_bt, loai_hd, ngay_ky_hddv,
        thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang,
        tam_hoan_cum_tu_thang, tam_hoan_cum_den_thang`)
      .eq('so_hddv', so_hddv)
      .in('loai_hd', LOAI_HD_BAO_TRI)
    if (mErr) throw mErr
    const list = (mays || []).filter((m: any) => Number(m.don_gia_bt) > 0)
    // Tùy chỉnh: KHÔNG bắt máy phải có đơn giá >0 (tiền đến từ ô nhập), chỉ cần HĐ có ≥1 máy để neo khách.
    if (isTuyChinh) {
      if (!mays || mays.length === 0) return NextResponse.json({ error: 'HĐ này chưa có máy nào để neo khách.' }, { status: 400 })
    } else if (list.length === 0) {
      return NextResponse.json({ error: 'HĐ này chưa có máy nào có đơn giá phí BT (>0).' }, { status: 400 })
    }

    const anchorList = isTuyChinh ? (mays || []) : list
    const soMay = anchorList.length
    const idKhachHang = anchorList[0].id
    // Số tháng/máy: so_thang_bt là SỐ -> ÉP TAY; NULL -> TỰ SUY theo lịch (12 tháng kể từ tháng ký HĐ).
    // Thành tiền máy (chính xác) = đơn giá × số tháng / 12. Đơn giá có thể LẺ.
    const startKy = (m: any) => { const s = String(m.ngay_ky_hddv || '').slice(0, 7); return /^\d{4}-\d{2}$/.test(s) ? s : '' }
    const thangOf = (m: any) => {
      if (m.so_thang_bt != null) { const t = parseInt(String(m.so_thang_bt), 10); return Number.isFinite(t) ? Math.min(12, Math.max(0, t)) : 12 }
      const sk = startKy(m); return sk ? demThangHieuLuc(m, sk) : 12
    }
    const ttOf = (m: any) => Number(m.don_gia_bt) * thangOf(m) / 12
    const giaSet = new Set(list.map((m: any) => Math.round(Number(m.don_gia_bt)))) // so sánh đồng giá (làm tròn)
    const allFull = list.every((m: any) => thangOf(m) === 12) // mọi máy đủ 12 tháng
    // TỔNG = LÀM TRÒN tổng thành tiền chính xác (Σ số lẻ rồi mới làm tròn) để khớp office tới từng đồng.
    const donGong = Math.round(list.reduce((s: number, m: any) => s + ttOf(m), 0))

    // Dạng dòng: "Theo máy" (SL = số máy, đơn giá nguyên) chỉ hợp lệ khi ĐỒNG GIÁ và MỌI máy đủ 12 tháng.
    // Lệch giá hoặc có máy thiếu tháng -> thành tiền mỗi máy khác nhau -> phải Gộp cả kỳ.
    const theoMayOk = giaSet.size === 1 && allFull
    const kieu = kieuReq ?? (theoMayOk ? 'theo_may' : 'gop')
    if (kieu === 'theo_may' && !theoMayOk) {
      return NextResponse.json({ error: 'Đơn giá lệch hoặc có máy không đủ 12 tháng — chọn dạng "Gộp cả kỳ".' }, { status: 400 })
    }
    // "moi_may" không ràng buộc đồng giá/đủ tháng — thành tiền tính riêng từng máy.

    const report = `PBT-${nam}-${sanitize(so_hddv)}`
    const { data: existed } = await supabaseAdmin.from('soct_cong_viec').select('id').eq('report', report).maybeSingle()
    if (existed) return NextResponse.json({ error: `HĐ số ${so_hddv} đã lập phí bảo trì cho năm ${nam} rồi (thu hồi phiếu cũ nếu muốn lập lại).` }, { status: 409 })

    const ngay = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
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

    // Dòng vật tư theo dạng.
    let thanhTienTong: number
    if (kieu === 'moi_may') {
      // Mỗi máy 1 dòng: ĐVT "Máy", SL 1, tên = tiền tố + model (fallback mã máy). Thành tiền = tiền/máy (làm tròn).
      const vtRows = list.map((m: any, i: number) => {
        const tt = Math.round(ttOf(m))
        const ten = `${tien_to} ${String(m.model || m.ma_may || '').trim()}`.trim()
        return { id_cong_viec: phieu.id, ma_hang: 'PHIBT', so_luong: 1, don_gia: tt, vat: 8, thanh_tien: tt, hoa_don: false, ten_hang_hd: ten, don_vi_tinh: 'Máy', thu_tu: i }
      })
      // KHÔNG dồn phần dư: để máy cùng model = cùng đơn giá (khớp HĐ mẫu khách). TỔNG = Σ dòng làm tròn
      // (sum-of-rounds) — đúng cách M-invoice cộng, có thể lệch 1đ so với round-của-tổng, chấp nhận.
      const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(vtRows)
      if (vtErr) throw vtErr
      thanhTienTong = vtRows.reduce((s, r) => s + r.thanh_tien, 0)
    } else if (kieu === 'tuy_chinh') {
      // 1 dòng nhập tay: ĐVT/SL/đơn giá tự do. Thành tiền = SL × đơn giá (làm tròn).
      const tt = Math.round(tcSl * tcDg)
      const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert({
        id_cong_viec: phieu.id, ma_hang: 'PHIBT', so_luong: tcSl, don_gia: tcDg, vat: 8,
        thanh_tien: tt, hoa_don: false, ten_hang_hd: ten_dong, don_vi_tinh: tcDvt, thu_tu: 0,
      })
      if (vtErr) throw vtErr
      thanhTienTong = tt
    } else {
      // 1 dòng (theo_may | gop).
      let soLuong: number, donGia: number, thanhTien: number, dvt: string
      if (kieu === 'theo_may') {
        soLuong = soMay
        donGia = Number(list[0].don_gia_bt)        // giữ nguyên thập phân cho đồng-giá (vd 1666666.667)
        thanhTien = Math.round(soMay * donGia)      // thành tiền làm tròn tới đồng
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

    await logAudit(session, 'Đẩy phí bảo trì sang Kanban', `HĐ ${so_hddv} năm ${nam} [${kieu}]: ${soMay} máy, tổng ${thanhTienTong.toLocaleString('vi-VN')} -> phiếu ${phieu.id}`)
    await broadcastJobsChanged()
    return NextResponse.json({ success: true, id_cong_viec: phieu.id, so_may: soMay, kieu, thanh_tien: thanhTienTong })
  } catch (error: any) {
    console.error('Error day-kanban phi-bao-tri:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
