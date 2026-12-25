import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireTab, requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastBaoTriChanged, broadcastKhachChanged } from '@/lib/realtime'
import { LOAI_HD_BAO_TRI } from '@/lib/bao-tri'
import { mirrorActiveHdbtToKhachHang } from '@/lib/hdbt-mirror'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const RE_DATE = /^\d{4}-\d{2}-\d{2}$/
const RE_YM = /^\d{4}-\d{2}$/

interface HdbtMayInput {
  id_khach_hang: string
  ma_may?: string
  thang_bao_tri?: string | null
  bat_dau_tu_thang?: string | null
  tam_dung_tu_thang?: string | null
  tam_dung_den_thang?: string | null
  ghi_chu_bao_tri?: string | null
  don_gia_bt?: number | null
  so_thang_bt?: number | null
}

function cleanYm(v: unknown): string | null {
  const s = String(v ?? '').trim()
  return RE_YM.test(s) ? s : null
}

function cleanDate(v: unknown): string | null {
  const s = String(v ?? '').slice(0, 10)
  return RE_DATE.test(s) ? s : null
}

// GET: danh sách Hợp đồng Bảo trì (kèm danh sách máy trong từng HĐ).
// Mở cho user có quyền tab `theo_doi_may.bao_tri` HOẶC `tai_chinh.phi_bao_tri` HOẶC `quan_ly.khach_hang`.
// ?ma_may= : lọc nhanh các HĐ có chứa 1 mã máy (cho khung Tra cứu 1 máy & Form Điểm máy).
export async function GET(request: Request) {
  try {
    const session =
      (await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')) ||
      (await requireTab('tai_chinh', 'tai_chinh.phi_bao_tri')) ||
      (await requireTab('quan_ly', 'quan_ly.khach_hang'))
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const maMay = (searchParams.get('ma_may') || '').trim()
    const idKhach = (searchParams.get('id_khach_hang') || '').trim()

    let filterHdbtIds: string[] | null = null
    if (maMay || idKhach) {
      let q = supabaseAdmin.from('soct_hdbt_may').select('hdbt_id')
      if (idKhach) q = q.eq('id_khach_hang', idKhach)
      else q = q.ilike('ma_may', maMay.replace(/[%_\\]/g, m => '\\' + m))
      const { data: hits, error: hErr } = await q
      if (hErr) throw hErr
      filterHdbtIds = [...new Set((hits || []).map(x => String(x.hdbt_id)))]
      if (filterHdbtIds.length === 0) return NextResponse.json({ data: [] })
    }

    const contracts = await selectAll<Record<string, unknown>>((from, to) => {
      let q = supabaseAdmin
        .from('soct_hdbt')
        .select(`
          id, ma_khach_cum, ten_khach_hien_thi, loai_hd, so_hddv, ngay_ky_hddv,
          ngay_bat_dau, ngay_ket_thuc, tam_hoan_tu_thang, tam_hoan_den_thang,
          ghi_chu, trang_thai, ky_truoc_id, created_at, updated_at,
          soct_khach_cum ( ma_khach_hang, ten_khach_hang, dia_chi ),
          soct_hdbt_may (
            id, id_khach_hang, ma_may, thang_bao_tri, bat_dau_tu_thang,
            tam_dung_tu_thang, tam_dung_den_thang, ghi_chu_bao_tri, don_gia_bt, so_thang_bt,
            soct_khach_hang ( id, ma_may, ten_khach_hang, model, serial, dia_chi, vi_tri_dat_may, loai_hd, ma_khach_cum )
          )
        `)
        .order('trang_thai', { ascending: true }) // 'hieu_luc' trước 'ket_thuc'
        .order('ngay_ket_thuc', { ascending: true })
        .range(from, to)
      if (filterHdbtIds) q = q.in('id', filterHdbtIds)
      return q
    })

    return NextResponse.json({ data: contracts || [] })
  } catch (error: unknown) {
    console.error('Error GET hdbt:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// POST: Tạo mới Hợp đồng Bảo trì (mọi role có quyền tab Bảo trì / Khách hàng) hoặc Tái ký (chỉ admin).
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const ky_truoc_id = String(body.ky_truoc_id || '').trim() || null
    const session = ky_truoc_id
      ? await requireRole('admin')
      : (await requireTab('theo_doi_may', 'theo_doi_may.bao_tri')) ||
        (await requireTab('quan_ly', 'quan_ly.khach_hang'))
    if (!session) {
      return NextResponse.json(
        { error: ky_truoc_id ? 'Chỉ admin được tái ký hợp đồng bảo trì' : 'Không có quyền tạo hợp đồng bảo trì' },
        { status: 403 }
      )
    }
    const loai_hd = LOAI_HD_BAO_TRI.includes(String(body.loai_hd || '').trim()) ? String(body.loai_hd).trim() : 'HĐBT'
    const ngay_bat_dau = cleanDate(body.ngay_bat_dau)
    const ngay_ket_thuc = cleanDate(body.ngay_ket_thuc)
    if (!ngay_bat_dau || !ngay_ket_thuc) {
      return NextResponse.json({ error: 'Cần chọn đủ Từ ngày và Đến ngày của kỳ hợp đồng' }, { status: 400 })
    }
    if (ngay_ket_thuc < ngay_bat_dau) {
      return NextResponse.json({ error: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu' }, { status: 400 })
    }

    const tam_hoan_tu_thang = cleanYm(body.tam_hoan_tu_thang)
    const tam_hoan_den_thang = tam_hoan_tu_thang ? cleanYm(body.tam_hoan_den_thang) : null
    if (tam_hoan_tu_thang && tam_hoan_den_thang && tam_hoan_den_thang < tam_hoan_tu_thang) {
      return NextResponse.json({ error: 'Tháng kết thúc tạm hoãn phải sau hoặc bằng tháng bắt đầu' }, { status: 400 })
    }

    const rawItems: HdbtMayInput[] = Array.isArray(body.items) ? body.items : []
    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'Cần chọn ít nhất 1 máy trong hợp đồng' }, { status: 400 })
    }

    // Tra ma_may chuẩn từ soct_khach_hang
    const khIds = [...new Set(rawItems.map(x => String(x.id_khach_hang || '').trim()).filter(Boolean))]
    const { data: khRows, error: khErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, ten_khach_hang, ma_khach_cum')
      .in('id', khIds)
    if (khErr) throw khErr
    const khMap = new Map((khRows || []).map(k => [String(k.id), k]))

    // ① Chống "tái ký giả": tạo HĐ MỚI (không phải Tái ký) mà có máy đã nằm trong HĐ cùng loại
    //    đang hiệu lực, kỳ CHỒNG thời gian -> 2 kỳ hiệu lực song song (lập phí/đếm tháng nhân đôi).
    //    Admin được bỏ qua (force=true); non-admin bị chặn, phải dùng Tái ký.
    if (!ky_truoc_id && body.force !== true && khIds.length > 0) {
      const { data: dupRows } = await supabaseAdmin
        .from('soct_hdbt_may')
        .select('ma_may, soct_hdbt!inner ( so_hddv, ngay_bat_dau, ngay_ket_thuc, trang_thai, loai_hd )')
        .in('id_khach_hang', khIds)
      const conflicts = (dupRows || []).filter((r: Record<string, unknown>) => {
        const hd = (Array.isArray(r.soct_hdbt) ? r.soct_hdbt[0] : r.soct_hdbt) as
          | { so_hddv?: string | null; ngay_bat_dau?: string; ngay_ket_thuc?: string; trang_thai?: string; loai_hd?: string }
          | null
        if (!hd || hd.trang_thai !== 'hieu_luc' || hd.loai_hd !== loai_hd) return false
        // Chồng thời gian: [batDau, ketThuc] giao [hd.batDau, hd.ketThuc]
        return (hd.ngay_bat_dau || '') <= ngay_ket_thuc && ngay_bat_dau <= (hd.ngay_ket_thuc || '')
      })
      if (conflicts.length > 0) {
        const canOverride = session.role === 'admin'
        const sample = conflicts.slice(0, 5).map((r: Record<string, unknown>) => {
          const hd = (Array.isArray(r.soct_hdbt) ? r.soct_hdbt[0] : r.soct_hdbt) as { so_hddv?: string | null } | null
          return `${r.ma_may} (HĐ ${hd?.so_hddv || 'chờ số'})`
        })
        return NextResponse.json(
          {
            error:
              `${conflicts.length} máy đã nằm trong HĐ ${loai_hd} đang hiệu lực, kỳ chồng thời gian: ` +
              `${sample.join(', ')}${conflicts.length > 5 ? '…' : ''}. ` +
              `Nếu là gia hạn hãy dùng "Tái ký" để kỳ cũ tự kết thúc. ` +
              (canOverride ? 'Hoặc bỏ qua cảnh báo để vẫn tạo mới.' : 'Hoặc nhờ Admin.'),
            overlap: true,
            canOverride,
          },
          { status: 409 }
        )
      }
    }

    const ma_khach_cum = String(body.ma_khach_cum || '').trim() || null
    const ten_khach_hien_thi =
      String(body.ten_khach_hien_thi || '').trim() ||
      (khRows && khRows[0]?.ten_khach_hang) ||
      null
    const so_hddv = String(body.so_hddv || '').trim() || null
    const ngay_ky_hddv = cleanDate(body.ngay_ky_hddv)

    // HĐ bắt buộc gắn cụm + mọi máy phải CÙNG cụm (chuẩn hóa thông tin hóa đơn; chặn cứng mọi role).
    if (!ma_khach_cum) {
      return NextResponse.json({ error: 'Hợp đồng bắt buộc phải gắn Khách cụm (để chuẩn hóa thông tin hóa đơn).' }, { status: 400 })
    }
    {
      const wrongCum = (khRows || []).filter(
        k => String((k as Record<string, unknown>).ma_khach_cum || '') !== ma_khach_cum
      )
      if (wrongCum.length > 0) {
        const sample = wrongCum
          .slice(0, 5)
          .map(k => String((k as Record<string, unknown>).ma_may || (k as Record<string, unknown>).id))
          .join(', ')
        return NextResponse.json(
          {
            error:
              `Máy không thuộc cụm của hợp đồng: ${sample}${wrongCum.length > 5 ? '…' : ''}. ` +
              `Hãy gán các máy này về đúng Khách cụm (Quản lý › Khách cụm) trước khi thêm vào HĐ.`,
          },
          { status: 400 }
        )
      }
    }

    const { data: created, error: cErr } = await supabaseAdmin
      .from('soct_hdbt')
      .insert({
        ma_khach_cum,
        ten_khach_hien_thi,
        loai_hd,
        so_hddv,
        ngay_ky_hddv,
        ngay_bat_dau,
        ngay_ket_thuc,
        tam_hoan_tu_thang,
        tam_hoan_den_thang,
        ghi_chu: String(body.ghi_chu || '').trim() || null,
        trang_thai: 'hieu_luc',
        ky_truoc_id,
        created_by: session.id,
      })
      .select('id')
      .single()
    if (cErr) throw cErr

    const mayRows = []
    for (const it of rawItems) {
      const kh = khMap.get(String(it.id_khach_hang || '').trim())
      if (!kh) continue
      const tdTu = cleanYm(it.tam_dung_tu_thang)
      const tdDen = tdTu ? cleanYm(it.tam_dung_den_thang) : null
      if (tdTu && tdDen && tdDen < tdTu) {
        return NextResponse.json({ error: `Máy ${kh.ma_may}: tháng kết thúc tạm dừng phải sau hoặc bằng tháng bắt đầu` }, { status: 400 })
      }
      const dg = it.don_gia_bt === null || it.don_gia_bt === undefined || String(it.don_gia_bt) === '' ? null : Number(it.don_gia_bt)
      const st = it.so_thang_bt === null || it.so_thang_bt === undefined || String(it.so_thang_bt) === '' ? null : parseInt(String(it.so_thang_bt), 10)
      mayRows.push({
        hdbt_id: created.id,
        id_khach_hang: kh.id,
        ma_may: String(kh.ma_may || it.ma_may || '').trim(),
        thang_bao_tri: String(it.thang_bao_tri || '').trim() || null,
        bat_dau_tu_thang: cleanYm(it.bat_dau_tu_thang),
        tam_dung_tu_thang: tdTu,
        tam_dung_den_thang: tdDen,
        ghi_chu_bao_tri: String(it.ghi_chu_bao_tri || '').trim() || null,
        don_gia_bt: dg != null && Number.isFinite(dg) && dg >= 0 ? roundDec(dg, INVOICE_MAX_DECIMALS) : null,
        so_thang_bt: st != null && Number.isInteger(st) && st >= 0 && st <= 24 ? st : null,
      })
    }

    if (mayRows.length === 0) {
      await supabaseAdmin.from('soct_hdbt').delete().eq('id', created.id)
      return NextResponse.json({ error: 'Không có máy hợp lệ để lưu' }, { status: 400 })
    }

    const { error: mErr } = await supabaseAdmin.from('soct_hdbt_may').insert(mayRows)
    if (mErr) {
      await supabaseAdmin.from('soct_hdbt').delete().eq('id', created.id)
      throw mErr
    }

    // Nếu là Tái ký từ kỳ cũ -> đánh dấu kỳ cũ sang 'ket_thuc'
    if (ky_truoc_id && body.dong_ky_truoc !== false) {
      await supabaseAdmin
        .from('soct_hdbt')
        .update({ trang_thai: 'ket_thuc', updated_at: new Date().toISOString() })
        .eq('id', ky_truoc_id)
    }

    await mirrorActiveHdbtToKhachHang(mayRows.map(m => m.id_khach_hang))
    await logAudit(
      session,
      ky_truoc_id ? 'Tái ký Hợp đồng bảo trì' : 'Tạo Hợp đồng bảo trì',
      `${so_hddv || '(chờ số)'} · ${loai_hd} · ${ngay_bat_dau}→${ngay_ket_thuc} (${mayRows.length} máy)`
    )
    await broadcastBaoTriChanged()
    await broadcastKhachChanged()

    return NextResponse.json({ success: true, id: created.id, count: mayRows.length })
  } catch (error: unknown) {
    console.error('Error POST hdbt:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// PUT: Cập nhật Hợp đồng Bảo trì + danh sách máy / lịch / tạm dừng — CHỈ ADMIN.
// Giữ nguyên don_gia_bt & so_thang_bt do Office đã nhập trên các máy còn lại trong HĐ!
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được sửa hợp đồng bảo trì' }, { status: 403 })

    const body = await request.json()
    const id = String(body.id || '').trim()
    if (!id) return NextResponse.json({ error: 'Thiếu id hợp đồng' }, { status: 400 })

    // Cho phép đổi nhanh trạng thái hieu_luc <-> ket_thuc
    if (body.only_status && (body.trang_thai === 'hieu_luc' || body.trang_thai === 'ket_thuc')) {
      const { data: oldMays } = await supabaseAdmin.from('soct_hdbt_may').select('id_khach_hang').eq('hdbt_id', id)
      const { error } = await supabaseAdmin
        .from('soct_hdbt')
        .update({ trang_thai: body.trang_thai, updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
      await mirrorActiveHdbtToKhachHang((oldMays || []).map(x => String(x.id_khach_hang)))
      await logAudit(session, 'Đổi trạng thái HĐBT', `${id} -> ${body.trang_thai}`)
      await broadcastBaoTriChanged()
      await broadcastKhachChanged()
      return NextResponse.json({ success: true })
    }

    const loai_hd = LOAI_HD_BAO_TRI.includes(String(body.loai_hd || '').trim()) ? String(body.loai_hd).trim() : 'HĐBT'
    const ngay_bat_dau = cleanDate(body.ngay_bat_dau)
    const ngay_ket_thuc = cleanDate(body.ngay_ket_thuc)
    if (!ngay_bat_dau || !ngay_ket_thuc) {
      return NextResponse.json({ error: 'Cần chọn đủ Từ ngày và Đến ngày' }, { status: 400 })
    }
    if (ngay_ket_thuc < ngay_bat_dau) {
      return NextResponse.json({ error: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu' }, { status: 400 })
    }

    const tam_hoan_tu_thang = cleanYm(body.tam_hoan_tu_thang)
    const tam_hoan_den_thang = tam_hoan_tu_thang ? cleanYm(body.tam_hoan_den_thang) : null
    if (tam_hoan_tu_thang && tam_hoan_den_thang && tam_hoan_den_thang < tam_hoan_tu_thang) {
      return NextResponse.json({ error: 'Tháng kết thúc tạm hoãn phải sau hoặc bằng tháng bắt đầu' }, { status: 400 })
    }

    const rawItems: HdbtMayInput[] = Array.isArray(body.items) ? body.items : []
    if (rawItems.length === 0) {
      return NextResponse.json({ error: 'Hợp đồng phải có ít nhất 1 máy' }, { status: 400 })
    }

    const { data: existingMays, error: exErr } = await supabaseAdmin
      .from('soct_hdbt_may')
      .select('id_khach_hang, don_gia_bt, so_thang_bt')
      .eq('hdbt_id', id)
    if (exErr) throw exErr
    const exMap = new Map((existingMays || []).map(x => [String(x.id_khach_hang), x]))

    const khIds = [...new Set(rawItems.map(x => String(x.id_khach_hang || '').trim()).filter(Boolean))]
    const { data: khRows, error: khErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, ten_khach_hang, ma_khach_cum')
      .in('id', khIds)
    if (khErr) throw khErr
    const khMap = new Map((khRows || []).map(k => [String(k.id), k]))

    const ma_khach_cum = String(body.ma_khach_cum || '').trim() || null
    // HĐ bắt buộc gắn cụm + mọi máy phải CÙNG cụm (chuẩn hóa thông tin hóa đơn; chặn cứng mọi role).
    if (!ma_khach_cum) {
      return NextResponse.json({ error: 'Hợp đồng bắt buộc phải gắn Khách cụm (để chuẩn hóa thông tin hóa đơn).' }, { status: 400 })
    }
    {
      const wrongCum = (khRows || []).filter(
        k => String((k as Record<string, unknown>).ma_khach_cum || '') !== ma_khach_cum
      )
      if (wrongCum.length > 0) {
        const sample = wrongCum
          .slice(0, 5)
          .map(k => String((k as Record<string, unknown>).ma_may || (k as Record<string, unknown>).id))
          .join(', ')
        return NextResponse.json(
          {
            error:
              `Máy không thuộc cụm của hợp đồng: ${sample}${wrongCum.length > 5 ? '…' : ''}. ` +
              `Hãy gán các máy này về đúng Khách cụm (Quản lý › Khách cụm) trước khi thêm vào HĐ.`,
          },
          { status: 400 }
        )
      }
    }
    const ten_khach_hien_thi =
      String(body.ten_khach_hien_thi || '').trim() ||
      (khRows && khRows[0]?.ten_khach_hang) ||
      null
    const so_hddv = String(body.so_hddv || '').trim() || null
    const ngay_ky_hddv = cleanDate(body.ngay_ky_hddv)
    const trang_thai = body.trang_thai === 'ket_thuc' ? 'ket_thuc' : 'hieu_luc'

    const { error: uErr } = await supabaseAdmin
      .from('soct_hdbt')
      .update({
        ma_khach_cum,
        ten_khach_hien_thi,
        loai_hd,
        so_hddv,
        ngay_ky_hddv,
        ngay_bat_dau,
        ngay_ket_thuc,
        tam_hoan_tu_thang,
        tam_hoan_den_thang,
        ghi_chu: String(body.ghi_chu || '').trim() || null,
        trang_thai,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
    if (uErr) throw uErr

    const nowIso = new Date().toISOString()
    const upsertRows = []
    const keptKhIds = new Set<string>()
    for (const it of rawItems) {
      const khId = String(it.id_khach_hang || '').trim()
      const kh = khMap.get(khId)
      if (!kh) continue
      const tdTu = cleanYm(it.tam_dung_tu_thang)
      const tdDen = tdTu ? cleanYm(it.tam_dung_den_thang) : null
      if (tdTu && tdDen && tdDen < tdTu) {
        return NextResponse.json({ error: `Máy ${kh.ma_may}: tháng kết thúc tạm dừng phải sau hoặc bằng tháng bắt đầu` }, { status: 400 })
      }
      keptKhIds.add(khId)
      const old = exMap.get(khId)
      upsertRows.push({
        hdbt_id: id,
        id_khach_hang: kh.id,
        ma_may: String(kh.ma_may || it.ma_may || '').trim(),
        thang_bao_tri: String(it.thang_bao_tri || '').trim() || null,
        bat_dau_tu_thang: cleanYm(it.bat_dau_tu_thang),
        tam_dung_tu_thang: tdTu,
        tam_dung_den_thang: tdDen,
        ghi_chu_bao_tri: String(it.ghi_chu_bao_tri || '').trim() || null,
        // Bảo toàn đơn giá / số tháng do Office đã nhập (trừ khi payload gửi tường minh)
        don_gia_bt: it.don_gia_bt !== undefined ? it.don_gia_bt : (old?.don_gia_bt ?? null),
        so_thang_bt: it.so_thang_bt !== undefined ? it.so_thang_bt : (old?.so_thang_bt ?? null),
        updated_at: nowIso,
      })
    }

    const removedKhIds = [...exMap.keys()].filter(k => !keptKhIds.has(k))
    if (removedKhIds.length > 0) {
      const { error: delErr } = await supabaseAdmin
        .from('soct_hdbt_may')
        .delete()
        .eq('hdbt_id', id)
        .in('id_khach_hang', removedKhIds)
      if (delErr) throw delErr
    }
    if (upsertRows.length > 0) {
      const { error: upErr } = await supabaseAdmin
        .from('soct_hdbt_may')
        .upsert(upsertRows, { onConflict: 'hdbt_id,id_khach_hang' })
      if (upErr) throw upErr
    }

    await mirrorActiveHdbtToKhachHang([...keptKhIds, ...removedKhIds])
    await logAudit(
      session,
      'Cập nhật Hợp đồng bảo trì',
      `${so_hddv || id.slice(0, 8)} · ${loai_hd} · ${ngay_bat_dau}→${ngay_ket_thuc} (${upsertRows.length} máy)`
    )
    await broadcastBaoTriChanged()
    await broadcastKhachChanged()

    return NextResponse.json({ success: true, count: upsertRows.length })
  } catch (error: unknown) {
    console.error('Error PUT hdbt:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}

// DELETE ?id= : Xóa 1 Hợp đồng Bảo trì — CHỈ ADMIN.
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được xóa hợp đồng bảo trì' }, { status: 403 })
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'Thiếu id hợp đồng' }, { status: 400 })

    const { data: hd } = await supabaseAdmin
      .from('soct_hdbt')
      .select('so_hddv, ngay_bat_dau, ngay_ket_thuc')
      .eq('id', id)
      .maybeSingle()
    const { data: oldMays } = await supabaseAdmin.from('soct_hdbt_may').select('id_khach_hang').eq('hdbt_id', id)

    const { error } = await supabaseAdmin.from('soct_hdbt').delete().eq('id', id)
    if (error) throw error

    await mirrorActiveHdbtToKhachHang((oldMays || []).map(x => String(x.id_khach_hang)))
    await logAudit(session, 'Xóa Hợp đồng bảo trì', `${hd?.so_hddv || id.slice(0, 8)} (${hd?.ngay_bat_dau || ''}→${hd?.ngay_ket_thuc || ''})`)
    await broadcastBaoTriChanged()
    await broadcastKhachChanged()

    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error DELETE hdbt:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi máy chủ' }, { status: 500 })
  }
}
