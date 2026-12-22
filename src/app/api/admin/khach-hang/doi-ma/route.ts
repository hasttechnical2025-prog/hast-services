import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { broadcastKhachChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'

// Đổi mã điểm máy có CASCADE (chuẩn hóa mã tạm -> mã chuẩn). CHỈ admin.
// Giữ nguyên id điểm máy, đồng bộ ma_may cũ -> mới trên mọi bảng soct_* qua RPC doi_ma_may (mig 122).
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Chỉ quản trị viên mới có quyền đổi mã điểm máy' }, { status: 401 })
    }

    const body = await request.json().catch(() => ({})) as { old?: string; new?: string }
    const maCu = String(body.old ?? '')
    const maMoi = String(body.new ?? '').trim()

    if (!maCu.trim() || !maMoi) {
      return NextResponse.json({ error: 'Thiếu mã cũ hoặc mã mới' }, { status: 400 })
    }
    if (maMoi === maCu) {
      return NextResponse.json({ error: 'Mã mới trùng mã cũ' }, { status: 400 })
    }

    const { data, error } = await supabaseAdmin.rpc('doi_ma_may', { p_old: maCu, p_new: maMoi })
    if (error) {
      // Thông điệp RAISE EXCEPTION từ hàm Postgres (vd: mã mới đã tồn tại, không tìm thấy mã cũ)
      return NextResponse.json({ error: error.message || 'Không đổi được mã điểm máy' }, { status: 400 })
    }

    const res = (data ?? {}) as { ma_cu?: string; ma_moi?: string; tong_dong?: number; chi_tiet?: unknown }
    await logAudit(session, 'Đổi mã điểm máy', `${maCu} → ${maMoi} (${res.tong_dong ?? 0} dòng)`)
    await broadcastKhachChanged()
    return NextResponse.json({ data: res })
  } catch (error: unknown) {
    console.error('Error renaming machine code:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi đổi mã điểm máy' }, { status: 500 })
  }
}
