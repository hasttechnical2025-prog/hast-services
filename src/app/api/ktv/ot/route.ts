import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { nextMonthStart } from '@/lib/ot'
import { currentYmVN } from '@/lib/bao-tri'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

const YM = /^\d{4}-\d{2}$/

interface KtvOtRow {
  id: string
  ngay: string
  tu_gio: string | null
  den_gio: string | null
  dia_diem: string | null
  dau_viec: string | null
  ket_qua: string | null
  ghi_chu: string | null
}

// GET ?thang=YYYY-MM : ca OT CỦA CHÍNH MÌNH trong tháng (read-only — KTV không tự đăng ký).
export async function GET(request: Request) {
  try {
    const session = await requireRole()
    if (!session) return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })

    const sp = new URL(request.url).searchParams
    const rawThang = (sp.get('thang') || '').trim()
    const thang = YM.test(rawThang) ? rawThang : currentYmVN()
    const start = `${thang}-01`
    const end = nextMonthStart(thang)

    const data = (await selectAll<unknown>((from, to) =>
      supabaseAdmin
        .from('soct_ot')
        .select('id, ngay, tu_gio, den_gio, dia_diem, dau_viec, ket_qua, ghi_chu')
        .eq('nhan_vien_id', session.id)
        .gte('ngay', start)
        .lt('ngay', end)
        .order('ngay', { ascending: true })
        .order('created_at', { ascending: true })
        .range(from, to)
    )) as unknown as KtvOtRow[]

    return NextResponse.json({ data, thang })
  } catch (error: unknown) {
    console.error('Error GET ktv/ot:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
