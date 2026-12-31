import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { evaluateKtvLeaveOnDate, type KtvLeaveLite } from '@/lib/nghi-phep'

export const runtime = 'nodejs'

// Danh sách KTV đang hoạt động (TRỪ chính mình) — cho picker "Chuyển việc" trên app KTV.
// Hỗ trợ ?ngay=YYYY-MM-DD (mặc định hôm nay giờ VN) để đối chiếu đúng ngày thực hiện của phiếu.
export async function GET(request: Request) {
  try {
    const session = await requireRole('ktv')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const sp = new URL(request.url).searchParams
    const rawNgay = (sp.get('ngay') || '').trim()
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(rawNgay)
      ? rawNgay
      : new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)

    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, is_active')
      .eq('role', 'ktv')
      .order('full_name')
    if (error) throw error

    // Đơn nghỉ phủ đúng ngày phiếu (đã duyệt + chờ duyệt) -> khóa đồng nghiệp nghỉ cả ngày đã duyệt,
    // giữ kèm nhãn cho nghỉ nửa buổi / chờ duyệt.
    const { data: leaves } = await supabaseAdmin
      .from('soct_nghi_phep')
      .select('user_id, tu_ngay, den_ngay, buoi, trang_thai')
      .in('trang_thai', ['da_duyet', 'cho_duyet'])
      .lte('tu_ngay', targetDate)
      .gte('den_ngay', targetDate)
    const leaveRows = (leaves || []) as KtvLeaveLite[]

    const list = (data || [])
      .filter((u: any) => u.id !== session.id && u.is_active !== false)
      .map((u: any) => {
        const ev = evaluateKtvLeaveOnDate(leaveRows, targetDate, u.id)
        return {
          id: u.id,
          full_name: u.full_name,
          nghi: ev.status !== 'none',
          blocked: ev.blocked,
          buoi: ev.buoi || '',
          leaveLabel: ev.label,
          leaveStatus: ev.status,
        }
      })
    return NextResponse.json({ data: list })
  } catch (error: any) {
    console.error('Error fetching dong-nghiep:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
