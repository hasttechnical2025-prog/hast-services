import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { ktvHasPerm } from '@/lib/ktv-kho-auth'
import { LOAI_HD_BAO_TRI } from '@/lib/bao-tri'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const H = 3600 * 1000

// Chuẩn hóa mã máy quét: NFKC + bỏ ký tự điều khiển/zero-width/BOM (iOS hay chèn) + trim.
// KHÔNG bỏ gạch/khoảng trắng để còn khớp đúng chuỗi trong DB — chỉ chống ký tự ẩn gây #NA GIẢ trên iPhone.
function cleanMa(s: string): string {
  return String(s || '')
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[​-‍﻿ ]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F-\x9F]/g, '')
    .trim()
}

// Mốc đầu tháng này (giờ VN) 'YYYY-MM-DD' để lọc phiếu "đã bảo trì trong tháng".
function dauThangVN(): string {
  const vn = new Date(Date.now() + 7 * H)
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}-01`
}

// GET ?ma_may=... : tra SỐNG 1 mã máy quét từ Sổ bảo trì (dữ liệu tươi, không dùng snapshot client).
// status: 'ok'      = có & còn HĐ bảo trì (HĐBT/MF) -> tạo phiếu được
//         'khac_hd' = có trong hệ thống nhưng KHÔNG còn HĐ bảo trì -> không tạo phiếu bảo trì
//         'khong_co'= không tìm thấy mã máy
// ?bt=1 (luồng KTV quét-hoàn-thành): kèm cờ { daThangNay, phieuMo } cho máy 'ok'.
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'ktv')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    if (session.role === 'ktv' && !(await ktvHasPerm(session.id, 'can_quet_bao_tri'))) {
      return NextResponse.json({ error: 'Bạn chưa được cấp quyền Quét sổ bảo trì.' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const raw = cleanMa(searchParams.get('ma_may') || '')
    if (!raw) return NextResponse.json({ error: 'Thiếu mã máy' }, { status: 400 })
    const wantBaoTri = searchParams.get('bt') === '1'

    // Khớp không phân biệt hoa/thường; escape ký tự wildcard của ilike để tránh sai lệch.
    const pattern = raw.replace(/[%_\\]/g, (m) => '\\' + m)
    const { data, error } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, ten_khach_hang, dia_chi, vi_tri_dat_may, model, loai_hd, km_mac_dinh')
      .ilike('ma_may', pattern)
      .limit(10)
    if (error) throw error

    const rows = data || []
    if (rows.length === 0) return NextResponse.json({ status: 'khong_co' })
    // Ưu tiên bản ghi còn HĐ bảo trì (một mã hiếm khi trùng, nhưng chọn đúng loại cho chắc).
    const bt = rows.find((r: any) => LOAI_HD_BAO_TRI.includes(String(r.loai_hd || '').trim()))
    if (!bt) return NextResponse.json({ status: 'khac_hd', customer: rows[0] })

    let baoTri: { daThangNay: boolean; phieuMo: boolean; addrHomNay: boolean } | undefined
    if (wantBaoTri) {
      // 1 câu nhỏ: lấy vài phiếu Bảo trì gần nhất của mã này rồi suy 2 cờ (đã HT trong tháng / có phiếu mở).
      const { data: phieu } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('ket_qua, ngay')
        .eq('ma_may', bt.ma_may)
        .eq('loai_cong_viec', 'Bảo trì')
        .order('ngay', { ascending: false })
        .limit(50)
      const list = phieu || []
      const dau = dauThangVN()
      // "Đã bảo trì tháng này" = phiếu Bảo trì HT tháng này HOẶC đã có bản ghi sổ (soct_bao_tri) tháng này.
      const { data: soRec } = await supabaseAdmin
        .from('soct_bao_tri')
        .select('id')
        .eq('ma_may', bt.ma_may)
        .eq('thang_nam', dau.slice(0, 7))
        .limit(1)
      // addrHomNay: ĐỊA CHỈ này hôm nay đã có phiếu Bảo trì chưa -> máy quét lẻ tiếp theo sẽ GỘP (không CTP mới).
      let addrHomNay = false
      const field = String(bt.vi_tri_dat_may || '').trim() ? 'vi_tri_dat_may' : 'dia_chi'
      const val = field === 'vi_tri_dat_may' ? bt.vi_tri_dat_may : bt.dia_chi
      if (val) {
        const { data: sib } = await supabaseAdmin.from('soct_khach_hang').select('id').eq(field, val).limit(200)
        const ids = (sib || []).map((s: any) => s.id)
        if (ids.length) {
          const today = new Date(Date.now() + 7 * H).toISOString().slice(0, 10)
          const { data: ph } = await supabaseAdmin.from('soct_cong_viec').select('id')
            .in('id_khach_hang', ids).eq('loai_cong_viec', 'Bảo trì').eq('ket_qua', 'Hoàn thành').eq('ngay', today).limit(1)
          addrHomNay = !!(ph && ph.length)
        }
      }
      baoTri = {
        daThangNay: (soRec && soRec.length > 0) || list.some((p: any) => p.ket_qua === 'Hoàn thành' && String(p.ngay || '') >= dau),
        phieuMo: list.some((p: any) => p.ket_qua !== 'Hoàn thành'),
        addrHomNay,
      }
    }
    return NextResponse.json({ status: 'ok', customer: bt, baoTri })
  } catch (error: any) {
    console.error('Error scan-lookup:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
