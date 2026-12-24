import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab } from '@/lib/session'
import { broadcastGiamDinhChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { todayIsoVN } from '@/lib/bao-tri'
import { errMsg as getErrMsg } from '@/lib/err-msg'

function isoDaysAgoVN(days: number): string {
  const vnNow = new Date(Date.now() + 7 * 3600_000)
  vnNow.setUTCDate(vnNow.getUTCDate() - days)
  return vnNow.toISOString().slice(0, 10)
}

interface VatTuInput {
  ma_hang?: unknown
  so_luong?: unknown
  ghi_chu?: unknown
  trang_thai?: unknown
  ngay_thay?: unknown
  so_report?: unknown
}

interface ItemUpdateInput {
  id?: unknown
  trang_thai?: unknown
  ngay_thay?: unknown
  so_report?: unknown
}

const VALID_VT_STATUS = new Set(['cho_thay', 'da_thay', 'khong_thay'])

// Lấy danh sách biên bản giám định kèm vật tư đề xuất
export async function GET(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.giam_dinh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const ma_may = searchParams.get('ma_may')?.trim() || ''
    const chuaThay = searchParams.get('chua_thay') // '1' -> legacy param: chỉ lấy biên bản chưa thay
    const status = searchParams.get('status') || '' // 'cho_thay' | 'da_thay' | 'all' | ''
    const daysParam = searchParams.get('days') || '' // số ngày giới hạn cho lịch sử đã thay, hoặc 'all'
    const withCounts = searchParams.get('with_counts') === '1'

    // ?count=1 : chỉ trả SỐ biên bản CHƯA THAY (badge sidebar) — nhẹ, không kèm quan hệ.
    if (searchParams.get('count') === '1') {
      const { count } = await supabaseAdmin.from('soct_giam_dinh').select('id', { count: 'exact', head: true }).eq('da_thay', false)
      return NextResponse.json({ count: count || 0 })
    }

    // ?suggest_reports=1&ma_may=... : gợi ý các phiếu sửa chữa/thay vật tư gần đây của đúng máy để đóng nhanh BBGĐ.
    if (searchParams.get('suggest_reports') === '1') {
      if (!ma_may) return NextResponse.json({ data: [] })
      const { data: jobs, error } = await supabaseAdmin
        .from('soct_cong_viec')
        .select(`
          id, ngay, report, loai_cong_viec, ket_qua,
          soct_chi_tiet_vat_tu ( ma_hang, so_luong, da_tra, soct_kho_hang ( ten_hang ) )
        `)
        .eq('ma_may', ma_may)
        .not('report', 'is', null)
        .neq('report', '')
        .order('ngay', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(10)
      if (error) throw error
      return NextResponse.json({ data: jobs || [] })
    }

    // Xác định cửa sổ ngày áp dụng cho biên bản ĐÃ THAY (giảm egress khi xem lịch sử).
    const daysNum = daysParam && daysParam !== 'all' ? Math.max(1, parseInt(daysParam, 10) || 0) : 0
    const cutoffIso = daysNum > 0 ? isoDaysAgoVN(daysNum) : ''

    const dataPromise = selectAll((from, to) => {
      let query = supabaseAdmin
        .from('soct_giam_dinh')
        .select(`
          id, ma_may, id_khach_hang, ngay_giam_dinh, ktv_giam_dinh, vi_tri, so_dem, tinh_trang_may, da_bao_gia, da_thay, ngay_thay, so_report, ghi_chu,
          soct_khach_hang ( ten_khach_hang, dia_chi, model ),
          soct_giam_dinh_vat_tu (
            id, ma_hang, so_luong, ghi_chu, trang_thai, ngay_thay, so_report,
            soct_kho_hang ( ten_hang, model, ton_kho )
          )
        `)
        .order('ngay_giam_dinh', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .range(from, to)

      if (ma_may) query = query.eq('ma_may', ma_may)
      if (chuaThay === '1' || status === 'cho_thay') {
        query = query.eq('da_thay', false)
      } else if (status === 'da_thay') {
        query = query.eq('da_thay', true)
        if (cutoffIso) {
          query = query.or(`ngay_thay.gte.${cutoffIso},ngay_giam_dinh.gte.${cutoffIso}`)
        }
      } else if (status === 'all' && cutoffIso) {
        // Xem Tất cả: luôn lấy toàn bộ Chờ thay + Đã thay trong khoảng days ngày gần nhất
        query = query.or(`da_thay.eq.false,ngay_thay.gte.${cutoffIso},ngay_giam_dinh.gte.${cutoffIso}`)
      }
      return query
    })

    if (!withCounts) {
      const data = await dataPromise
      return NextResponse.json({ data })
    }

    const [data, choThayRes, daThayRes, chuaBgRes, daBgRes] = await Promise.all([
      dataPromise,
      supabaseAdmin.from('soct_giam_dinh').select('id', { count: 'exact', head: true }).eq('da_thay', false),
      supabaseAdmin.from('soct_giam_dinh').select('id', { count: 'exact', head: true }).eq('da_thay', true),
      supabaseAdmin.from('soct_giam_dinh').select('id', { count: 'exact', head: true }).eq('da_thay', false).eq('da_bao_gia', false),
      supabaseAdmin.from('soct_giam_dinh').select('id', { count: 'exact', head: true }).eq('da_thay', false).eq('da_bao_gia', true),
    ])

    const choThay = choThayRes.count || 0
    const daThay = daThayRes.count || 0
    return NextResponse.json({
      data,
      counts: {
        total: choThay + daThay,
        choThay,
        daThay,
        chuaBaoGia: chuaBgRes.count || 0,
        daBaoGia: daBgRes.count || 0,
      },
    })
  } catch (error: unknown) {
    console.error('Error fetching giam_dinh:', error)
    return NextResponse.json({ error: getErrMsg(error) }, { status: 500 })
  }
}

// Tạo biên bản giám định mới (kèm các dòng vật tư đề xuất)
export async function POST(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.giam_dinh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const {
      ma_may, id_khach_hang, ngay_giam_dinh, ktv_giam_dinh, vi_tri,
      so_dem, tinh_trang_may, da_bao_gia, ghi_chu, vat_tu
    } = body

    const cleanMaMay = String(ma_may || '').trim()
    if (!cleanMaMay) {
      return NextResponse.json({ error: 'Thiếu mã máy' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_giam_dinh')
      .insert({
        ma_may: cleanMaMay,
        id_khach_hang: id_khach_hang || null,
        ngay_giam_dinh: ngay_giam_dinh || todayIsoVN(),
        ktv_giam_dinh: String(ktv_giam_dinh || '').trim() || null,
        vi_tri: String(vi_tri || '').trim() || null,
        so_dem: so_dem ? parseInt(String(so_dem).replace(/\D/g, ''), 10) || null : null,
        tinh_trang_may: String(tinh_trang_may || '').trim() || null,
        da_bao_gia: !!da_bao_gia,
        ghi_chu: String(ghi_chu || '').trim() || null,
      })
      .select()
      .single()

    if (error) throw error

    try {
      await insertVatTu(data.id, vat_tu)
    } catch (vtErr) {
      // Rollback biên bản vừa tạo nếu lỗi lưu vật tư để không sinh biên bản rỗng
      await supabaseAdmin.from('soct_giam_dinh').delete().eq('id', data.id)
      throw vtErr
    }

    const vtCount = Array.isArray(vat_tu) ? vat_tu.filter((v: VatTuInput) => String(v?.ma_hang || '').trim()).length : 0
    await logAudit(session, 'giam_dinh.tao', `Máy ${cleanMaMay} · ngày ${data.ngay_giam_dinh} · ${vtCount} vật tư`)
    await broadcastGiamDinhChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error creating giam_dinh:', error)
    return NextResponse.json({ error: getErrMsg(error) }, { status: 500 })
  }
}

// Cập nhật biên bản: sửa thông tin, đóng (đã thay), mở lại, và/hoặc thay danh sách vật tư
export async function PUT(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.giam_dinh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const { id, vat_tu, item_updates, ...fields } = body
    if (!id) {
      return NextResponse.json({ error: 'Thiếu ID biên bản' }, { status: 400 })
    }

    // Luồng mới (mig 127): cập nhật trạng thái từng dòng vật tư và tự động đồng bộ trạng thái đóng/mở BBGĐ
    if (Array.isArray(item_updates) && item_updates.length > 0) {
      const { data: gdRow, error: gdFetchErr } = await supabaseAdmin
        .from('soct_giam_dinh')
        .select('id, ma_may')
        .eq('id', id)
        .single()
      if (gdFetchErr || !gdRow) {
        return NextResponse.json({ error: 'Không tìm thấy biên bản giám định' }, { status: 404 })
      }

      for (const raw of item_updates as ItemUpdateInput[]) {
        const itemId = String(raw?.id || '').trim()
        const st = String(raw?.trang_thai || '').trim()
        if (!itemId || !VALID_VT_STATUS.has(st)) continue
        const patch =
          st === 'da_thay'
            ? {
                trang_thai: 'da_thay',
                ngay_thay: String(raw?.ngay_thay || '').trim() || todayIsoVN(),
                so_report: String(raw?.so_report || '').trim() || null,
              }
            : {
                trang_thai: st,
                ngay_thay: null,
                so_report: null,
              }
        const { error: uErr } = await supabaseAdmin
          .from('soct_giam_dinh_vat_tu')
          .update(patch)
          .eq('id', itemId)
          .eq('id_giam_dinh', id)
        if (uErr) throw uErr
      }

      const { data: allItems, error: allErr } = await supabaseAdmin
        .from('soct_giam_dinh_vat_tu')
        .select('id, ma_hang, trang_thai, ngay_thay, so_report')
        .eq('id_giam_dinh', id)
      if (allErr) throw allErr

      const items = allItems || []
      const pendingCount = items.filter((x) => (x.trang_thai || 'cho_thay') === 'cho_thay').length
      const replacedItems = items.filter((x) => x.trang_thai === 'da_thay')
      const cancelledCount = items.filter((x) => x.trang_thai === 'khong_thay').length

      const shouldClose = items.length > 0 && pendingCount === 0
      const reports = Array.from(
        new Set(replacedItems.map((x) => String(x.so_report || '').trim()).filter(Boolean))
      )
      const dates = replacedItems
        .map((x) => String(x.ngay_thay || '').trim())
        .filter(Boolean)
        .sort()

      const parentPatch = shouldClose
        ? {
            da_thay: true,
            so_report: reports.length > 0 ? reports.join(', ') : cancelledCount > 0 ? 'Khách không thay' : null,
            ngay_thay: dates.length > 0 ? dates[dates.length - 1] : todayIsoVN(),
          }
        : {
            da_thay: false,
            so_report: null,
            ngay_thay: null,
          }

      const { data: updatedGd, error: pErr } = await supabaseAdmin
        .from('soct_giam_dinh')
        .update(parentPatch)
        .eq('id', id)
        .select()
        .single()
      if (pErr) throw pErr

      const auditAction = shouldClose ? 'giam_dinh.dong' : 'giam_dinh.cap_nhat_vt'
      const auditDetail = shouldClose
        ? `Máy ${gdRow.ma_may} · đóng (${replacedItems.length} thay${cancelledCount > 0 ? `, ${cancelledCount} không thay` : ''})${reports.length ? ` · phiếu ${reports.join(', ')}` : ''}`
        : `Máy ${gdRow.ma_may} · tiến độ ${items.length - pendingCount}/${items.length} vật tư${reports.length ? ` · phiếu ${reports.join(', ')}` : ''}`
      await logAudit(session, auditAction, auditDetail)
      await broadcastGiamDinhChanged()
      return NextResponse.json({
        data: updatedGd,
        summary: {
          closed: shouldClose,
          total: items.length,
          pending: pendingCount,
          replaced: replacedItems.length,
          cancelled: cancelledCount,
        },
      })
    }

    if (fields.ma_may !== undefined && !String(fields.ma_may || '').trim()) {
      return NextResponse.json({ error: 'Mã máy không được để trống' }, { status: 400 })
    }

    const allowed = ['ma_may', 'id_khach_hang', 'ngay_giam_dinh', 'ktv_giam_dinh', 'vi_tri', 'so_dem', 'tinh_trang_may', 'da_bao_gia', 'da_thay', 'ngay_thay', 'so_report', 'ghi_chu']
    const updates: Record<string, unknown> = {}
    for (const k of allowed) {
      if (fields[k] === undefined) continue
      if (k === 'so_dem') updates[k] = fields[k] ? parseInt(String(fields[k]).replace(/\D/g, ''), 10) || null : null
      else if (k === 'da_bao_gia' || k === 'da_thay') updates[k] = !!fields[k]
      else if (typeof fields[k] === 'string') updates[k] = fields[k].trim() || null
      else updates[k] = fields[k] || null
    }

    // Khi mở lại biên bản (da_thay = false) mà không gửi kèm ngay_thay/so_report -> xóa sạch dấu vết đã thay
    if (updates.da_thay === false) {
      if (fields.ngay_thay === undefined) updates.ngay_thay = null
      if (fields.so_report === undefined) updates.so_report = null
    }
    if (updates.da_thay === true && !updates.ngay_thay) {
      updates.ngay_thay = todayIsoVN()
    }

    const { data, error } = await supabaseAdmin
      .from('soct_giam_dinh')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    // Nếu gửi kèm danh sách vật tư -> thay toàn bộ dòng cũ (có kiểm tra lỗi đầy đủ)
    if (Array.isArray(vat_tu)) {
      const { error: delErr } = await supabaseAdmin.from('soct_giam_dinh_vat_tu').delete().eq('id_giam_dinh', id)
      if (delErr) throw delErr
      await insertVatTu(id, vat_tu)
    } else if (updates.da_thay === true) {
      // Đóng nhanh cả biên bản: đồng bộ các dòng đang chờ thay sang da_thay (giữ nguyên dòng đã có số phiếu riêng hoặc khách không thay)
      await supabaseAdmin
        .from('soct_giam_dinh_vat_tu')
        .update({
          trang_thai: 'da_thay',
          ngay_thay: data.ngay_thay || todayIsoVN(),
          so_report: data.so_report || null,
        })
        .eq('id_giam_dinh', id)
        .eq('trang_thai', 'cho_thay')
    } else if (updates.da_thay === false) {
      // Mở lại toàn bộ biên bản: trả toàn bộ dòng vật tư về cho_thay
      await supabaseAdmin
        .from('soct_giam_dinh_vat_tu')
        .update({ trang_thai: 'cho_thay', ngay_thay: null, so_report: null })
        .eq('id_giam_dinh', id)
    }

    // Phân loại hành động ghi audit rõ ràng
    let action = 'giam_dinh.sua'
    let detail = `Máy ${data.ma_may}`
    if (updates.da_thay === true) {
      action = 'giam_dinh.dong'
      detail = `Máy ${data.ma_may} · phiếu ${data.so_report || '-'} · ngày thay ${data.ngay_thay || '-'}`
    } else if (updates.da_thay === false) {
      action = 'giam_dinh.mo_lai'
      detail = `Mở lại biên bản máy ${data.ma_may}`
    } else if (Object.keys(updates).length === 1 && updates.da_bao_gia !== undefined && !Array.isArray(vat_tu)) {
      action = 'giam_dinh.bao_gia'
      detail = `Máy ${data.ma_may} → ${updates.da_bao_gia ? 'Đã báo giá' : 'Chưa báo giá'}`
    } else if (Array.isArray(vat_tu)) {
      const vtCount = vat_tu.filter((v: VatTuInput) => String(v?.ma_hang || '').trim()).length
      detail = `Sửa biên bản máy ${data.ma_may} (${vtCount} vật tư)`
    }
    await logAudit(session, action, detail)

    await broadcastGiamDinhChanged()
    return NextResponse.json({ data })
  } catch (error: unknown) {
    console.error('Error updating giam_dinh:', error)
    return NextResponse.json({ error: getErrMsg(error) }, { status: 500 })
  }
}

// Xóa biên bản giám định (kéo theo vật tư nhờ ON DELETE CASCADE)
export async function DELETE(request: Request) {
  try {
    const session = await requireTab('theo_doi_may', 'theo_doi_may.giam_dinh')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) {
      return NextResponse.json({ error: 'Thiếu ID biên bản' }, { status: 400 })
    }

    const { data: existing } = await supabaseAdmin
      .from('soct_giam_dinh')
      .select('ma_may, ngay_giam_dinh, so_report')
      .eq('id', id)
      .maybeSingle()

    const { error } = await supabaseAdmin.from('soct_giam_dinh').delete().eq('id', id)
    if (error) throw error

    await logAudit(
      session,
      'giam_dinh.xoa',
      existing ? `Máy ${existing.ma_may} · GĐ ${existing.ngay_giam_dinh || '-'}${existing.so_report ? ` · phiếu ${existing.so_report}` : ''}` : `ID ${id}`,
    )

    await broadcastGiamDinhChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error deleting giam_dinh:', error)
    return NextResponse.json({ error: getErrMsg(error) }, { status: 500 })
  }
}

async function insertVatTu(id_giam_dinh: string, vat_tu: unknown) {
  if (!Array.isArray(vat_tu)) return
  const valid = (vat_tu as VatTuInput[]).filter((v) => String(v?.ma_hang || '').trim())
  if (valid.length === 0) return
  const rows = valid.map((v) => {
    const st = VALID_VT_STATUS.has(String(v.trang_thai || '')) ? String(v.trang_thai) : 'cho_thay'
    return {
      id_giam_dinh,
      ma_hang: String(v.ma_hang).trim(),
      so_luong: Math.max(1, parseInt(String(v.so_luong ?? '1'), 10) || 1),
      ghi_chu: String(v.ghi_chu || '').trim() || null,
      trang_thai: st,
      ngay_thay: st === 'da_thay' ? String(v.ngay_thay || '').trim() || null : null,
      so_report: st === 'da_thay' ? String(v.so_report || '').trim() || null : null,
    }
  })
  const { error } = await supabaseAdmin.from('soct_giam_dinh_vat_tu').insert(rows)
  if (error) {
    console.error('Lỗi thêm vật tư giám định:', error)
    throw new Error(`Không lưu được danh sách vật tư giám định: ${error.message}`)
  }
}
