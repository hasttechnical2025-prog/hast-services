import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { reconcileNghiPhep, chamcongConfigured, type DonNghi } from '@/lib/chamcong'
import { computeChamcongSyncSinceDate, type Buoi, type LoaiNghi } from '@/lib/nghi-phep'
import { todayIsoVN } from '@/lib/bao-tri'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

type UserJoin = { full_name?: string | null; ma_cham_cong?: string | null }
interface ApprovedRow {
  id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  soct_users: UserJoin | UserJoin[] | null
}

// POST: ĐỒNG BỘ LẠI nghỉ phép đã duyệt -> app Chấm công trong phạm vi từ đầu năm / 90 ngày gần nhất
// (không chạm các kỳ lương năm cũ đã chốt, chạy song song theo lô tránh timeout).
export async function POST() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền' }, { status: 401 })
    if (!chamcongConfigured()) {
      return NextResponse.json({ error: 'Chưa cấu hình đích đồng bộ chấm công trên server' }, { status: 400 })
    }

    const sinceDate = computeChamcongSyncSinceDate(todayIsoVN(), 90)
    const raw = (await selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_nghi_phep')
        .select('id, loai, tu_ngay, den_ngay, buoi, soct_users!user_id ( full_name, ma_cham_cong )')
        .eq('trang_thai', 'da_duyet')
        .gte('den_ngay', sinceDate)
        .order('tu_ngay', { ascending: true })
        .range(from, to)
    )) as unknown as ApprovedRow[]

    const dons: DonNghi[] = raw.map(r => {
      const u = Array.isArray(r.soct_users) ? r.soct_users[0] : r.soct_users
      return {
        id: r.id,
        loai: r.loai,
        tu_ngay: r.tu_ngay,
        den_ngay: r.den_ngay,
        buoi: r.buoi,
        full_name: u?.full_name || '',
        ma_cham_cong: u?.ma_cham_cong || null,
      }
    })

    const res = await reconcileNghiPhep(dons, sinceDate)
    if (!res.ok) return NextResponse.json({ error: res.err || 'Lỗi đồng bộ' }, { status: 500 })

    await logAudit(
      session,
      'Đồng bộ nghỉ phép → chấm công',
      `từ ${sinceDate}: ${res.upserted} ngày / ${dons.length} đơn, xóa ${res.deleted} mồ côi, lỗi ${res.loi}`
    )
    return NextResponse.json({ success: true, ...res, don: dons.length, since: sinceDate })
  } catch (e: unknown) {
    console.error('Đồng bộ nghỉ phép lỗi:', e)
    return NextResponse.json({ error: errMsg(e) }, { status: 500 })
  }
}
