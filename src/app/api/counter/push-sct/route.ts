import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCrAuth } from '@/lib/counter-reader-server'
import { getNextMonthFirstDate } from '@/lib/counter-reader'
import { broadcastCounterChanged, broadcastThueCpcChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/counter/push-sct
 * Đẩy 1 hoặc nhiều máy từ Counter Reader THẲNG vào bảng soct_thue_cpc_counter của App Sổ công tác!
 * Luôn lấy đúng snapshot cuối cùng nằm TRONG kỳ `month` (soct_cr_readings),
 * tránh lấy nhầm counter mới của tháng sau nếu chốt trễ vào đầu tháng kế tiếp.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireCrAuth('closePeriod')
    if (!auth) return NextResponse.json({ error: 'Không có quyền chốt & đẩy Sổ công tác' }, { status: 401 })

    const body = (await request.json()) as {
      month?: string
      serials?: string[]
    }
    const month = String(body.month || '').trim()
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return NextResponse.json({ error: 'Kỳ không hợp lệ (YYYY-MM)' }, { status: 400 })
    }
    const serials = Array.isArray(body.serials) ? body.serials.map((s) => String(s).trim()).filter(Boolean) : []
    if (serials.length === 0) {
      return NextResponse.json({ error: 'Chưa chọn máy nào để đẩy Sổ công tác' }, { status: 400 })
    }

    const { data: printers, error: pErr } = await supabaseAdmin
      .from('soct_cr_printers')
      .select('id, serial, khach_hang_id, anomaly_note')
      .in('serial', serials)
    if (pErr) throw pErr

    const allPrinters = printers || []
    const linkedPrinters = allPrinters.filter((p) => p.khach_hang_id && !p.anomaly_note)
    const skippedUnlinked = allPrinters.filter((p) => !p.khach_hang_id).length
    let skippedAnomaly = allPrinters.filter((p) => p.khach_hang_id && p.anomaly_note).length

    if (linkedPrinters.length === 0) {
      return NextResponse.json(
        {
          error:
            skippedUnlinked > 0
              ? 'Máy chưa được liên kết với Điểm máy trong Sổ công tác (mở chi tiết máy để gắn liên kết trước).'
              : 'Không có máy hợp lệ để đẩy (kiểm tra cảnh báo tụt counter).',
        },
        { status: 400 }
      )
    }

    const monthStart = `${month}-01`
    const nextMonthStart = getNextMonthFirstDate(month)
    const linkedIds = linkedPrinters.map((p) => p.id)

    const { data: readings, error: rErr } = await supabaseAdmin
      .from('soct_cr_readings')
      .select('id, printer_id, reading_date, bw, color, anomaly_note')
      .in('printer_id', linkedIds)
      .gte('reading_date', monthStart)
      .lt('reading_date', nextMonthStart)
      .order('reading_date', { ascending: false })
    if (rErr) throw rErr

    // Pick the latest reading inside the target month per printer
    const latestByPrinter = new Map<
      string,
      { id: string; bw: number; color: number; anomaly_note: string | null }
    >()
    for (const r of readings || []) {
      const pid = String(r.printer_id)
      if (!latestByPrinter.has(pid)) {
        latestByPrinter.set(pid, {
          id: String(r.id),
          bw: Number(r.bw) || 0,
          color: Number(r.color) || 0,
          anomaly_note: r.anomaly_note ? String(r.anomaly_note) : null,
        })
      }
    }

    const validPairs: Array<{ printerId: string; khachHangId: string; readingId: string; bw: number; color: number }> = []
    let skippedNoReading = 0
    for (const p of linkedPrinters) {
      const snap = latestByPrinter.get(p.id)
      if (!snap) {
        skippedNoReading++
        continue
      }
      if (snap.anomaly_note) {
        skippedAnomaly++
        continue
      }
      validPairs.push({
        printerId: p.id,
        khachHangId: String(p.khach_hang_id),
        readingId: snap.id,
        bw: snap.bw,
        color: snap.color,
      })
    }

    if (validPairs.length === 0) {
      return NextResponse.json(
        {
          error:
            skippedNoReading > 0
              ? `Không có số đọc nào trong kỳ ${month} cho các máy đã chọn.`
              : 'Không có máy hợp lệ để đẩy (kiểm tra cảnh báo tụt counter trong kỳ).',
        },
        { status: 400 }
      )
    }

    const upsertRows = validPairs.map((item) => ({
      id_khach_hang: item.khachHangId,
      thang_nam: month,
      so_bw: item.bw,
      so_mau: item.color,
      ghi_chu: 'Đồng bộ tự động từ Counter Reader',
      nguoi_nhap: auth.session.id,
    }))

    const { error: upErr } = await supabaseAdmin
      .from('soct_thue_cpc_counter')
      .upsert(upsertRows, { onConflict: 'id_khach_hang,thang_nam' })
    if (upErr) throw upErr

    // Mark only the target month's readings as synced
    const readingIds = validPairs.map((item) => item.readingId)
    await supabaseAdmin
      .from('soct_cr_readings')
      .update({ synced_sct_month: month })
      .in('id', readingIds)

    await logAudit(
      auth.session,
      'Đẩy Counter Reader → Sổ công tác',
      `kỳ ${month}: ${validPairs.length} máy`
    )
    await Promise.all([broadcastThueCpcChanged(), broadcastCounterChanged()])

    return NextResponse.json({
      data: {
        pushedCount: validPairs.length,
        skippedUnlinked,
        skippedAnomaly,
        skippedNoReading,
      },
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi đẩy counter sang Sổ công tác' },
      { status: 500 }
    )
  }
}
