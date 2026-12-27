import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { tinhDongMay, tinhTongBangKe, tinhBangKeGop, kyTruoc, MayBilling, KhungBilling, CounterKy } from '@/lib/thue-cpc'
import { broadcastThueCpcChanged, broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { getCauHinh } from '@/lib/config'
import { resolveThueCpcVat } from '@/lib/vat-config'
import { errMsg } from '@/lib/err-msg'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const MAY_BILLING_SELECT =
  'id, ten_khach_hang, ma_may, model, dia_chi, don_gia_bw, don_gia_mau, ' +
  'dinh_muc_mien_phi_bw, dinh_muc_mien_phi_mau, cam_ket_toi_thieu_bw, cam_ket_toi_thieu_mau, ' +
  'phi_thue_thang, vat_thue_cpc'

type MayRow = MayBilling & {
  ten_khach_hang?: string | null
  ma_may?: string | null
  model?: string | null
  dia_chi?: string | null
}

type KhungRow = KhungBilling & {
  id: string
  ten_hop_dong: string
}

type CounterRow = {
  id_khach_hang: string
  thang_nam: string
  so_bw: number | null
  so_mau: number | null
}

// GET: danh sách bảng kê (?thang_nam) hoặc chi tiết 1 bảng kê (?id)
export async function GET(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (id) {
      const { data: bk, error } = await supabaseAdmin
        .from('soct_thue_cpc_bk')
        .select(
          '*, soct_khach_hang(ten_khach_hang, ma_may, model), ' +
          'soct_thue_cpc_hop_dong_khung(ten_hop_dong, phi_co_ban, vat_thue_cpc, don_gia_bw, don_gia_mau, mien_phi_bw, mien_phi_mau, card_reader), ' +
          'soct_cong_viec:id_cong_viec(trang_thai_hd, so_hoa_don)'
        )
        .eq('id', id)
        .single()
      if (error) throw error

      const { data: ct, error: ctErr } = await supabaseAdmin
        .from('soct_thue_cpc_bk_ct')
        .select(
          '*, soct_khach_hang(ten_khach_hang, ma_may, model, phi_thue_thang, don_gia_bw, don_gia_mau, dinh_muc_mien_phi_bw, dinh_muc_mien_phi_mau, cam_ket_toi_thieu_bw, cam_ket_toi_thieu_mau)'
        )
        .eq('id_bk', id)
      if (ctErr) throw ctErr

      const bkObj = (bk && typeof bk === 'object' ? bk : {}) as Record<string, unknown>
      return NextResponse.json({ data: { ...bkObj, ct: ct || [] } })
    }

    const thang_nam = searchParams.get('thang_nam')
    let q = supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select(
        'id, thang_nam, loai, id_khach_hang, id_hop_dong_khung, tong_truoc_vat, vat_rate, tong_sau_vat, ' +
        'so_hoa_don_ke_toan, id_cong_viec, created_at, ' +
        'soct_khach_hang(ten_khach_hang, ma_may), ' +
        'soct_thue_cpc_hop_dong_khung(ten_hop_dong), ' +
        'soct_cong_viec:id_cong_viec(trang_thai_hd, so_hoa_don)'
      )
      .order('created_at', { ascending: false })
    if (thang_nam) q = q.eq('thang_nam', thang_nam)
    const { data, error } = await q
    if (error) throw error
    return NextResponse.json({ data: data || [] })
  } catch (error) {
    console.error('Error fetching bang-ke:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: tính & lưu bảng kê. Body { thang_nam, loai:'rieng'|'gop', id_khach_hang?|id_hop_dong_khung?, so_hoa_don_ke_toan?, replace?: boolean }
export async function POST(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })

    const body = (await request.json()) as Record<string, unknown>
    const thang_nam = String(body.thang_nam || '').trim()
    const loai = String(body.loai || '').trim()
    const replace = body.replace === true
    if (!/^\d{4}-\d{2}$/.test(thang_nam)) return NextResponse.json({ error: 'Tháng không hợp lệ (YYYY-MM)' }, { status: 400 })
    if (loai !== 'rieng' && loai !== 'gop') return NextResponse.json({ error: 'Loại bảng kê không hợp lệ' }, { status: 400 })

    const idKhachHang = body.id_khach_hang ? String(body.id_khach_hang) : ''
    const idHopDongKhung = body.id_hop_dong_khung ? String(body.id_hop_dong_khung) : ''
    if (loai === 'rieng' && !idKhachHang) return NextResponse.json({ error: 'Thiếu khách hàng' }, { status: 400 })
    if (loai === 'gop' && !idHopDongKhung) return NextResponse.json({ error: 'Thiếu hợp đồng khung' }, { status: 400 })

    // 0. Kiểm tra trùng bảng kê cùng kỳ (Option 3.A):
    //    - Đã đẩy Kanban (và phiếu còn tồn tại) -> chặn cứng 409 (DUPLICATE_PUSHED).
    //    - Chưa đẩy Kanban -> nếu !replace trả 409 (DUPLICATE_UNPUSHED) để UI hỏi xác nhận thay thế.
    let dupQ = supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select('id, id_cong_viec')
      .eq('thang_nam', thang_nam)
      .eq('loai', loai)
    dupQ = loai === 'rieng' ? dupQ.eq('id_khach_hang', idKhachHang) : dupQ.eq('id_hop_dong_khung', idHopDongKhung)
    const { data: existingList, error: dupErr } = await dupQ
    if (dupErr) throw dupErr

    const unpushedIds: string[] = []
    for (const ex of (existingList || []) as { id: string; id_cong_viec: string | null }[]) {
      if (ex.id_cong_viec) {
        const { data: phieu } = await supabaseAdmin
          .from('soct_cong_viec')
          .select('id')
          .eq('id', ex.id_cong_viec)
          .maybeSingle()
        if (phieu) {
          return NextResponse.json(
            {
              code: 'DUPLICATE_PUSHED',
              existing_id: ex.id,
              error: 'Kỳ này đã lập bảng kê và đẩy sang Kanban rồi. Thu hồi phiếu ở Kanban trước nếu muốn lập lại.',
            },
            { status: 409 }
          )
        }
      }
      unpushedIds.push(ex.id)
    }

    if (unpushedIds.length > 0 && !replace) {
      return NextResponse.json(
        {
          code: 'DUPLICATE_UNPUSHED',
          existing_id: unpushedIds[0],
          error: 'Kỳ này đã có bảng kê (chưa đẩy Kanban). Xác nhận để cập nhật thay thế bảng kê cũ?',
        },
        { status: 409 }
      )
    }

    const prev = kyTruoc(thang_nam)
    const appCfg = await getCauHinh()

    // Cho phép ghi đè mức VAT thủ công cho riêng bảng kê này (body.vat_rate tùy chọn)
    let vatOverride: number | null = null
    if (body.vat_rate !== undefined && body.vat_rate !== null && String(body.vat_rate).trim() !== '') {
      const parsed = parseFloat(String(body.vat_rate).trim().replace(',', '.'))
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        return NextResponse.json({ error: 'Thuế suất VAT phải trong khoảng 0–100%' }, { status: 400 })
      }
      vatOverride = parsed
    }

    // 1. Lấy danh sách máy cần tính + vat_rate + phí cơ bản (nếu gộp)
    let mays: MayRow[] = []
    let vatRate = resolveThueCpcVat(null, appCfg, thang_nam)
    let phiCoBan = 0
    let khung: KhungRow | null = null
    let targetLabel = ''
    const headerBase: Record<string, unknown> = {
      thang_nam,
      loai,
      so_hoa_don_ke_toan: typeof body.so_hoa_don_ke_toan === 'string' && body.so_hoa_don_ke_toan.trim() ? body.so_hoa_don_ke_toan.trim() : null,
      created_by: session.id,
    }

    if (loai === 'rieng') {
      const { data: mayData, error } = await supabaseAdmin.from('soct_khach_hang').select(MAY_BILLING_SELECT).eq('id', idKhachHang).single()
      if (error) throw error
      const may = mayData as unknown as MayRow
      mays = [may]
      vatRate = vatOverride !== null ? vatOverride : resolveThueCpcVat(may.vat_thue_cpc, appCfg, thang_nam)
      headerBase.id_khach_hang = idKhachHang
      targetLabel = `${may.ma_may || ''} ${may.ten_khach_hang || ''}`.trim()
    } else {
      const { data: khungData, error: kErr } = await supabaseAdmin.from('soct_thue_cpc_hop_dong_khung').select('*').eq('id', idHopDongKhung).single()
      if (kErr) throw kErr
      khung = khungData as unknown as KhungRow
      vatRate = vatOverride !== null ? vatOverride : resolveThueCpcVat(khung.vat_thue_cpc, appCfg, thang_nam)
      phiCoBan = Number(khung.phi_co_ban ?? 0)
      const { data: list, error: lErr } = await supabaseAdmin
        .from('soct_khach_hang')
        .select(MAY_BILLING_SELECT)
        .eq('id_hop_dong_khung', idHopDongKhung)
        .order('ma_may')
      if (lErr) throw lErr
      mays = (list || []) as unknown as MayRow[]
      headerBase.id_hop_dong_khung = idHopDongKhung
      targetLabel = khung.ten_hop_dong || idHopDongKhung
    }

    if (mays.length === 0) return NextResponse.json({ error: 'Không có máy nào để lập bảng kê' }, { status: 400 })

    // 2. Lấy counter kỳ này + kỳ trước cho các máy
    const mayIds = mays.map(m => m.id)
    const { data: counters, error: cErr } = await supabaseAdmin
      .from('soct_thue_cpc_counter')
      .select('id_khach_hang, thang_nam, so_bw, so_mau')
      .in('id_khach_hang', mayIds)
      .in('thang_nam', [thang_nam, prev])
    if (cErr) throw cErr
    const thisMap = new Map<string, CounterKy>()
    const prevMap = new Map<string, CounterKy>()
    for (const c of (counters || []) as CounterRow[]) {
      if (c.thang_nam === thang_nam) thisMap.set(c.id_khach_hang, { so_bw: c.so_bw, so_mau: c.so_mau })
      else prevMap.set(c.id_khach_hang, { so_bw: c.so_bw, so_mau: c.so_mau })
    }

    // 3. Tính từng dòng (đầu/cuối/sử dụng theo máy) — dùng chung 1 nguồn chân lý
    const dongList = mays.map(m => tinhDongMay(m, thisMap.get(m.id) || null, prevMap.get(m.id) || null))
    let tong_truoc_vat = 0
    let tong_sau_vat = 0
    if (loai === 'rieng') {
      const r = tinhTongBangKe(dongList, vatRate, phiCoBan)
      tong_truoc_vat = r.tong_truoc_vat
      tong_sau_vat = r.tong_sau_vat
    } else {
      const gop = tinhBangKeGop(
        dongList.map((d, i) => ({
          so_bw_dau_ky: d.so_bw_dau_ky,
          so_bw_cuoi_ky: d.so_bw_cuoi_ky,
          so_mau_dau_ky: d.so_mau_dau_ky,
          so_mau_cuoi_ky: d.so_mau_cuoi_ky,
          phi_thue_thang: mays[i].phi_thue_thang,
        })),
        khung || {},
        vatRate
      )
      tong_truoc_vat = gop.tongTruocVat
      tong_sau_vat = gop.tongSauVat
    }

    // 4. Lưu header mới trước (an toàn: chỉ xóa bản cũ sau khi lưu mới thành công)
    const { data: header, error: hErr } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .insert({ ...headerBase, tong_truoc_vat, vat_rate: vatRate, tong_sau_vat })
      .select('id')
      .single()
    if (hErr) throw hErr

    // 5. Lưu dòng chi tiết — rollback header nếu lỗi
    const ctRows = mays.map((m, i) => ({
      id_bk: header.id,
      id_khach_hang: m.id,
      so_bw_dau_ky: dongList[i].so_bw_dau_ky,
      so_bw_cuoi_ky: dongList[i].so_bw_cuoi_ky,
      so_mau_dau_ky: dongList[i].so_mau_dau_ky,
      so_mau_cuoi_ky: dongList[i].so_mau_cuoi_ky,
      so_bw_tinh_phi: dongList[i].so_bw_tinh_phi,
      so_mau_tinh_phi: dongList[i].so_mau_tinh_phi,
      tien_ban_in: Math.round(dongList[i].tien_ban_in),
      phi_thue_co_dinh: Math.round(dongList[i].phi_thue_co_dinh),
      thanh_tien: Math.round(dongList[i].thanh_tien),
    }))
    const { error: ctErr } = await supabaseAdmin.from('soct_thue_cpc_bk_ct').insert(ctRows)
    if (ctErr) {
      await supabaseAdmin.from('soct_thue_cpc_bk').delete().eq('id', header.id)
      throw ctErr
    }

    // 6. Nếu là thay thế (replace=true) -> xóa các bản nháp cũ chưa đẩy
    if (replace && unpushedIds.length > 0) {
      await supabaseAdmin.from('soct_thue_cpc_bk').delete().in('id', unpushedIds)
    }

    await logAudit(
      session,
      replace && unpushedIds.length > 0 ? 'Cập nhật bảng kê Thuê/CPC' : 'Lập bảng kê Thuê/CPC',
      `${thang_nam} · ${loai === 'gop' ? 'Gộp' : 'Riêng'} · ${targetLabel} (${tong_sau_vat.toLocaleString('vi-VN')}đ)`
    )
    await broadcastThueCpcChanged()
    return NextResponse.json({ data: { id: header.id, tong_truoc_vat, tong_sau_vat, vat_rate: vatRate } })
  } catch (error) {
    console.error('Error creating bang-ke:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: cập nhật số hóa đơn kế toán và/hoặc mức VAT cho bảng kê nháp (chưa đẩy Kanban).
// Body { id, so_hoa_don_ke_toan?, vat_rate? }
export async function PUT(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const body = (await request.json()) as Record<string, unknown>
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu ID bảng kê' }, { status: 400 })

    const { data: existing, error: exErr } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select('id, thang_nam, tong_truoc_vat, vat_rate, id_cong_viec')
      .eq('id', id)
      .single()
    if (exErr || !existing) return NextResponse.json({ error: 'Không tìm thấy bảng kê' }, { status: 404 })

    const updates: Record<string, unknown> = {}
    const auditParts: string[] = [String(existing.thang_nam || '')]

    if (body.so_hoa_don_ke_toan !== undefined) {
      const soHd = typeof body.so_hoa_don_ke_toan === 'string' && body.so_hoa_don_ke_toan.trim() ? body.so_hoa_don_ke_toan.trim() : null
      updates.so_hoa_don_ke_toan = soHd
      auditParts.push(`Số HĐ: ${soHd || '(trống)'}`)
    }

    if (body.vat_rate !== undefined) {
      if (existing.id_cong_viec) {
        return NextResponse.json(
          { error: 'Bảng kê đã đẩy sang Kanban — hãy thu hồi phiếu ở Kanban trước khi đổi thuế VAT.' },
          { status: 409 },
        )
      }
      const vat = parseFloat(String(body.vat_rate).trim().replace(',', '.'))
      if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
        return NextResponse.json({ error: 'Thuế suất VAT phải trong khoảng 0–100%' }, { status: 400 })
      }
      const tongTruoc = Number(existing.tong_truoc_vat) || 0
      const tongSau = Math.round(tongTruoc * (1 + vat / 100))
      updates.vat_rate = vat
      updates.tong_sau_vat = tongSau
      auditParts.push(`VAT ${vat}% → ${tongSau.toLocaleString('vi-VN')}đ`)
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Không có thay đổi nào để cập nhật' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .update(updates)
      .eq('id', id)
      .select('id, thang_nam, so_hoa_don_ke_toan, vat_rate, tong_sau_vat')
      .single()
    if (error) throw error
    await logAudit(session, 'Cập nhật bảng kê Thuê/CPC', auditParts.join(' · '))
    await broadcastThueCpcChanged()
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error updating bang-ke:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE ?id : xóa bảng kê (ct tự CASCADE)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('tai_chinh', 'tai_chinh.thue_cpc')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id bảng kê' }, { status: 400 })

    // Bảng kê ĐÃ ĐẨY (có phiếu Kanban): đồng bộ để không mồ côi phiếu.
    //  - Phiếu còn ở 'Chờ xuất HĐ' (kthc CHƯA xử lý) -> xóa luôn phiếu (thu hồi) rồi xóa bảng kê.
    //  - Phiếu đã sang KT-HC/đã lên HĐ/đã thanh toán -> CHẶN xóa (kthc đang/đã xử lý, phải thu hồi ở Kanban trước).
    const { data: bk } = await supabaseAdmin
      .from('soct_thue_cpc_bk')
      .select('id_cong_viec, thang_nam, loai, tong_sau_vat')
      .eq('id', id)
      .single()
    if (bk?.id_cong_viec) {
      const { data: phieu } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('trang_thai_hd')
        .eq('id', bk.id_cong_viec)
        .maybeSingle()
      if (phieu && phieu.trang_thai_hd !== 'Chờ xuất HĐ') {
        return NextResponse.json(
          { error: 'Bảng kê đã đẩy và kế toán đang/đã xử lý hóa đơn — không xóa được. Hãy Thu hồi phiếu ở Kanban trước.' },
          { status: 409 }
        )
      }
      if (phieu) await supabaseAdmin.from('soct_cong_viec').delete().eq('id', bk.id_cong_viec)
    }

    const { error } = await supabaseAdmin.from('soct_thue_cpc_bk').delete().eq('id', id)
    if (error) throw error
    await logAudit(
      session,
      'Xóa bảng kê Thuê/CPC',
      `${bk?.thang_nam || ''} · ${bk?.loai || ''} · ${Math.round(Number(bk?.tong_sau_vat || 0)).toLocaleString('vi-VN')}đ`
    )
    await broadcastThueCpcChanged()
    await broadcastJobsChanged()
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting bang-ke:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
