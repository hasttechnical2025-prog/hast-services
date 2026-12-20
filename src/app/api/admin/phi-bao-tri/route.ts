import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastBaoTriChanged, broadcastKhachChanged } from '@/lib/realtime'
import { doiChieuKy, monthsInRange, currentYmVN } from '@/lib/bao-tri'
import { mirrorActiveHdbtToKhachHang } from '@/lib/hdbt-mirror'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const sanitize = (s: string) => String(s || '').replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)

interface HdbtRawRow {
  id: string
  ma_khach_cum: string | null
  ten_khach_hien_thi: string | null
  loai_hd: string
  so_hddv: string | null
  ngay_ky_hddv: string | null
  ngay_bat_dau: string
  ngay_ket_thuc: string
  tam_hoan_tu_thang: string | null
  tam_hoan_den_thang: string | null
  ghi_chu: string | null
  trang_thai: 'hieu_luc' | 'ket_thuc'
  soct_khach_cum: { ma_khach_hang?: string | null; ten_khach_hang?: string | null; dia_chi?: string | null } | { ma_khach_hang?: string | null; ten_khach_hang?: string | null; dia_chi?: string | null }[] | null
  soct_hdbt_may: {
    id: string
    id_khach_hang: string
    ma_may: string
    thang_bao_tri: string | null
    bat_dau_tu_thang: string | null
    tam_dung_tu_thang: string | null
    tam_dung_den_thang: string | null
    ghi_chu_bao_tri: string | null
    don_gia_bt: number | null
    so_thang_bt: number | null
    soct_khach_hang: {
      id: string
      ten_khach_hang: string | null
      ma_may: string | null
      model: string | null
      vi_tri_dat_may: string | null
      dia_chi: string | null
    } | {
      id: string
      ten_khach_hang: string | null
      ma_may: string | null
      model: string | null
      vi_tri_dat_may: string | null
      dia_chi: string | null
    }[] | null
  }[] | null
}

// GET: danh sách Hợp đồng loại HĐBT (loại trừ MF miễn phí) kèm tiến độ sổ cứng bảo trì & trạng thái đã lên HĐ.
export async function GET() {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const [contracts, phieu] = await Promise.all([
      selectAll<HdbtRawRow>((from, to) =>
        supabaseAdmin
          .from('soct_hdbt')
          .select(`
            id, ma_khach_cum, ten_khach_hien_thi, loai_hd, so_hddv, ngay_ky_hddv,
            ngay_bat_dau, ngay_ket_thuc, tam_hoan_tu_thang, tam_hoan_den_thang, ghi_chu, trang_thai,
            soct_khach_cum ( ma_khach_hang, ten_khach_hang, dia_chi ),
            soct_hdbt_may (
              id, id_khach_hang, ma_may, thang_bao_tri, bat_dau_tu_thang,
              tam_dung_tu_thang, tam_dung_den_thang, ghi_chu_bao_tri, don_gia_bt, so_thang_bt,
              soct_khach_hang ( id, ten_khach_hang, ma_may, model, vi_tri_dat_may, dia_chi )
            )
          `)
          .eq('loai_hd', 'HĐBT')
          .order('trang_thai', { ascending: true })
          .order('ngay_ket_thuc', { ascending: true })
          .range(from, to)
      ),
      selectAll<{
        report: string | null
        so_hoa_don: string | null
        trang_thai_hd: string | null
        soct_chi_tiet_vat_tu?: { so_luong: number; don_gia: number; da_tra?: boolean }[] | null
      }>((from, to) =>
        supabaseAdmin
          .from('soct_cong_viec')
          .select('report, so_hoa_don, trang_thai_hd, soct_chi_tiet_vat_tu ( so_luong, don_gia, da_tra )')
          .eq('nguon', 'phi_bao_tri')
          .not('report', 'is', null)
          .range(from, to)
      ),
    ])

    // Tải sổ bảo trì trong khoảng [minStartYm, maxEndYm] để đếm tiến độ sổ cứng (da_lam / theo_hd) cho từng HĐ.
    let minYm = ''
    let maxYm = ''
    for (const c of contracts || []) {
      const ms = monthsInRange(c.ngay_bat_dau, c.ngay_ket_thuc)
      if (!ms.length) continue
      if (!minYm || ms[0] < minYm) minYm = ms[0]
      if (!maxYm || ms[ms.length - 1] > maxYm) maxYm = ms[ms.length - 1]
    }
    const doneByMay = new Map<string, Set<string>>()
    if (minYm && maxYm) {
      const btRows = await selectAll<{ ma_may: string; thang_nam: string }>((from, to) =>
        supabaseAdmin
          .from('soct_bao_tri')
          .select('ma_may, thang_nam')
          .gte('thang_nam', minYm)
          .lte('thang_nam', maxYm)
          .range(from, to)
      )
      for (const r of btRows || []) {
        const k = String(r.ma_may || '').toLowerCase()
        if (!k) continue
        if (!doneByMay.has(k)) doneByMay.set(k, new Set())
        doneByMay.get(k)!.add(String(r.thang_nam).slice(0, 7))
      }
    }

    // Bản đồ hóa đơn đã đẩy theo report
    const billedByReport = new Map<string, { report: string; thanh_tien: number; so_hoa_don: string | null; trang_thai_hd: string | null }>()
    for (const p of phieu || []) {
      if (!p.report) continue
      const tt = (p.soct_chi_tiet_vat_tu || [])
        .filter(v => !v.da_tra)
        .reduce((s, v) => s + Math.round((Number(v.so_luong) || 0) * (Number(v.don_gia) || 0)), 0)
      billedByReport.set(p.report, {
        report: p.report,
        thanh_tien: tt,
        so_hoa_don: p.so_hoa_don || null,
        trang_thai_hd: p.trang_thai_hd || null,
      })
    }

    const nowYm = currentYmVN()
    const out = (contracts || []).map(c => {
      const cum = Array.isArray(c.soct_khach_cum) ? c.soct_khach_cum[0] : c.soct_khach_cum
      const months = monthsInRange(c.ngay_bat_dau, c.ngay_ket_thuc)
      let so_da_lam = 0
      let so_theo_hd = 0
      let so_thieu = 0

      const mays = (c.soct_hdbt_may || []).map(m => {
        const kh = Array.isArray(m.soct_khach_hang) ? m.soct_khach_hang[0] : m.soct_khach_hang
        const dc = doiChieuKy(
          {
            ma_may: m.ma_may,
            loai_hd: c.loai_hd,
            thang_bao_tri: m.thang_bao_tri,
            bat_dau_tu_thang: m.bat_dau_tu_thang,
            tam_dung_tu_thang: m.tam_dung_tu_thang,
            tam_dung_den_thang: m.tam_dung_den_thang,
            tam_hoan_cum_tu_thang: c.tam_hoan_tu_thang,
            tam_hoan_cum_den_thang: c.tam_hoan_den_thang,
          },
          months,
          doneByMay.get(String(m.ma_may || '').toLowerCase()) || new Set<string>(),
          nowYm
        )
        so_da_lam += dc.da_lam
        so_theo_hd += dc.theo_hd
        so_thieu += dc.thieu
        return {
          id: m.id,
          id_khach_hang: m.id_khach_hang,
          ma_may: m.ma_may,
          ten_khach_hang: kh?.ten_khach_hang || '',
          model: kh?.model || '',
          vi_tri_dat_may: kh?.vi_tri_dat_may || '',
          thang_bao_tri: m.thang_bao_tri,
          bat_dau_tu_thang: m.bat_dau_tu_thang,
          tam_dung_tu_thang: m.tam_dung_tu_thang,
          tam_dung_den_thang: m.tam_dung_den_thang,
          ghi_chu_bao_tri: m.ghi_chu_bao_tri,
          don_gia_bt: m.don_gia_bt != null ? Number(m.don_gia_bt) : null,
          so_thang_bt: m.so_thang_bt,
          thang_hieu_luc: dc.thang_hieu_luc,
          da_lam: dc.da_lam,
          theo_hd: dc.theo_hd,
        }
      })

      // Kiểm tra HĐ này đã lên Kanban chưa (khớp cả mã mới PBT-HD-<id8> lẫn mã cũ PBT-<năm>-<hddv>).
      const newKey = `PBT-HD-${c.id.slice(0, 8).toUpperCase()}`
      let billInfo = billedByReport.get(newKey) || null
      if (!billInfo && c.so_hddv) {
        const sHd = sanitize(c.so_hddv)
        const yEnd = String(c.ngay_ket_thuc || '').slice(0, 4)
        const yStart = String(c.ngay_bat_dau || '').slice(0, 4)
        billInfo =
          billedByReport.get(`PBT-${yEnd}-${sHd}`) ||
          billedByReport.get(`PBT-${yStart}-${sHd}`) ||
          null
      }

      return {
        id: c.id,
        ma_khach_cum: c.ma_khach_cum,
        ten_khach: cum?.ten_khach_hang || c.ten_khach_hien_thi || mays[0]?.ten_khach_hang || '—',
        dia_chi: cum?.dia_chi || '',
        loai_hd: c.loai_hd,
        so_hddv: c.so_hddv || '',
        ngay_ky_hddv: c.ngay_ky_hddv || '',
        ngay_bat_dau: c.ngay_bat_dau,
        ngay_ket_thuc: c.ngay_ket_thuc,
        tam_hoan_tu_thang: c.tam_hoan_tu_thang,
        tam_hoan_den_thang: c.tam_hoan_den_thang,
        ghi_chu: c.ghi_chu || '',
        trang_thai: c.trang_thai,
        so_thang_ky: months.length,
        so_da_lam,
        so_theo_hd,
        so_thieu,
        billed: billInfo,
        mays,
      }
    })

    return NextResponse.json({ data: out })
  } catch (error: unknown) {
    console.error('Error fetching phi-bao-tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// PUT: Office (có quyền tab tai_chinh.phi_bao_tri) lưu Số HĐDV, Ngày ký HĐ, Đơn giá & Số tháng cho 1 Hợp đồng HĐBT.
// KHÔNG được sửa ngày bắt đầu/kết thúc kỳ, danh sách máy, lịch hay tạm dừng (các cột đó khóa cho Admin).
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = await request.json()
    const hdbt_id = String(body.hdbt_id || '').trim()
    if (!hdbt_id) return NextResponse.json({ error: 'Thiếu mã hợp đồng (hdbt_id)' }, { status: 400 })

    const { data: hd, error: hdErr } = await supabaseAdmin
      .from('soct_hdbt')
      .select('id, loai_hd, trang_thai')
      .eq('id', hdbt_id)
      .maybeSingle()
    if (hdErr) throw hdErr
    if (!hd) return NextResponse.json({ error: 'Không tìm thấy hợp đồng' }, { status: 404 })
    if (hd.loai_hd !== 'HĐBT') return NextResponse.json({ error: 'Chỉ cập nhật phí cho hợp đồng HĐBT' }, { status: 400 })

    const hdUpdates: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if ('so_hddv' in body) hdUpdates.so_hddv = String(body.so_hddv || '').trim() || null
    if ('ngay_ky_hddv' in body) {
      const nk = String(body.ngay_ky_hddv || '').slice(0, 10)
      hdUpdates.ngay_ky_hddv = /^\d{4}-\d{2}-\d{2}$/.test(nk) ? nk : null
    }
    const { error: uHdErr } = await supabaseAdmin.from('soct_hdbt').update(hdUpdates).eq('id', hdbt_id)
    if (uHdErr) throw uHdErr

    const items: { id: string; don_gia_bt?: unknown; so_thang_bt?: unknown }[] = Array.isArray(body.items) ? body.items : []
    let saved = 0
    for (const it of items) {
      if (!it.id) continue
      const v = it.don_gia_bt === '' || it.don_gia_bt == null ? null : Number(it.don_gia_bt)
      if (v != null && (!Number.isFinite(v) || v < 0)) {
        return NextResponse.json({ error: 'Đơn giá không hợp lệ' }, { status: 400 })
      }
      const t = it.so_thang_bt === '' || it.so_thang_bt == null ? null : parseInt(String(it.so_thang_bt), 10)
      if (t != null && (!Number.isInteger(t) || t < 0 || t > 24)) {
        return NextResponse.json({ error: 'Số tháng phải từ 0 đến 24' }, { status: 400 })
      }
      const { error } = await supabaseAdmin
        .from('soct_hdbt_may')
        .update({ don_gia_bt: v, so_thang_bt: t, updated_at: new Date().toISOString() })
        .eq('id', it.id)
        .eq('hdbt_id', hdbt_id)
      if (error) throw error
      saved++
    }

    if (hd.trang_thai === 'hieu_luc') {
      const { data: mRows } = await supabaseAdmin.from('soct_hdbt_may').select('id_khach_hang').eq('hdbt_id', hdbt_id)
      await mirrorActiveHdbtToKhachHang((mRows || []).map(x => String(x.id_khach_hang)))
    }

    await logAudit(session, 'Cập nhật phí bảo trì HĐ', `HĐ ${hdUpdates.so_hddv ?? hdbt_id.slice(0, 8)} (${saved} máy)`)
    await broadcastBaoTriChanged()
    await broadcastKhachChanged()

    return NextResponse.json({ success: true, saved })
  } catch (error: unknown) {
    console.error('Error updating phi-bao-tri:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
