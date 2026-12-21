import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/session'
import { sendPushToKthc } from '@/lib/push'
import { errMsg } from '@/lib/err-msg'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Gửi THỬ thông báo hóa đơn tới các máy kthc đã bật (giả lập bàn giao Kanban). CHỈ admin.
export async function POST() {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được gửi thử' }, { status: 401 })
    const sent = await sendPushToKthc('Có hóa đơn cần xuất', 'Thử nghiệm thông báo · Công ty ABC', '/qlkt/kanban')
    return NextResponse.json({ success: true, sent })
  } catch (error: unknown) {
    console.error('Error POST push/test:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
