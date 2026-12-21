import { NextResponse } from 'next/server'
import { requireTab, requireRole } from '@/lib/session'
import { getCauHinh } from '@/lib/config'
import { roleCanTab } from '@/lib/tabs'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { runAssistant } from '@/lib/ai/tro-ly'
import { GeminiNoKeyError } from '@/lib/ai/gemini'
import { errMsg } from '@/lib/err-msg'
import { sanitizePostgrestSearch, vnDateRangeToUtcIso } from '@/lib/audit-utils'
import { isValidTroLyTool } from '@/lib/tro-ly-validate'

export const runtime = 'nodejs'
export const maxDuration = 30
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Mọi dữ liệu (kể cả Công nợ, Thuê/CPC) KHÔNG cần giấu: ai mở được trợ lý (quyền
// 'tro_ly', admin bật/tắt theo role) là tra được toàn bộ. Chỉ Hệ thống mới bị ẩn,
// mà trợ lý không đụng tới. Để trống -> allow() luôn true.
// (Muốn re-gate tool nào sau này: thêm 'tenTool': ['tab_cha','tab_con'] vào đây.)
const TOOL_TAB: Record<string, [string, string]> = {}

const LOG_COLS = 'id, cau_hoi, tra_loi, tham_so, tool, so_ket_qua, nguoi_hoi, role, created_at'

// Trợ lý AI nội bộ. Quyền MỞ theo tab 'tro_ly' (admin bật/tắt cho từng role);
// quyền TỪNG MODULE vẫn theo tab tương ứng để không lộ dữ liệu ngoài quyền.
export async function POST(request: Request) {
  try {
    const session = await requireTab('tro_ly')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const body = (await request.json().catch(() => ({}))) as { question?: unknown }
    const q = typeof body.question === 'string' ? body.question.trim() : ''
    if (!q) return NextResponse.json({ error: 'Chưa nhập câu hỏi' }, { status: 400 })

    const cfg = await getCauHinh()
    const allow = (tool: string) => {
      if (session.role === 'admin') return true
      const t = TOOL_TAB[tool]
      return t ? roleCanTab(session.role, t[0], cfg.tab_visibility, `${t[0]}.${t[1]}`) : true
    }

    const out = await runAssistant(q, { allow })

    // Ghi nhật ký (không chặn phản hồi nếu lỗi ghi log)
    supabaseAdmin
      .from('soct_tro_ly_log')
      .insert({
        cau_hoi: q,
        tool: out.tool,
        so_ket_qua: out.rows.length,
        tra_loi: out.answer,
        tham_so: JSON.stringify(out.params || {}),
        nguoi_hoi: session.full_name,
        role: session.role,
      })
      .then(
        ({ error }) => {
          if (error) console.error('Ghi log trợ lý AI thất bại:', error.message)
        },
        (e) => {
          console.error('Ghi log trợ lý AI thất bại:', e)
        }
      )

    return NextResponse.json({ answer: out.answer, rows: out.rows, columns: out.columns })
  } catch (error) {
    if (error instanceof GeminiNoKeyError) {
      return NextResponse.json(
        { error: 'Trợ lý AI chưa được cấu hình (thiếu GEMINI_API_KEY).' },
        { status: 503 }
      )
    }
    console.error('Error tro-ly:', error)
    return NextResponse.json({ error: errMsg(error) || 'Lỗi trợ lý AI' }, { status: 500 })
  }
}

// Nhật ký câu hỏi Trợ lý AI — CHỈ admin.
// Hỗ trợ lọc server-side: ?from=YYYY-MM-DD&to=YYYY-MM-DD&q=...&tool=...&miss=1&limit=200
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const miss = searchParams.get('miss') === '1'
    const rawLimit = parseInt(searchParams.get('limit') || '200', 10)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 200

    const { fromIso, toIso } = vnDateRangeToUtcIso(searchParams.get('from'), searchParams.get('to'))
    const toolParam = (searchParams.get('tool') || '').trim()
    const qClean = sanitizePostgrestSearch(searchParams.get('q') || '')

    let query = supabaseAdmin
      .from('soct_tro_ly_log')
      .select(LOG_COLS)
      .order('created_at', { ascending: false })

    if (fromIso) query = query.gte('created_at', fromIso)
    if (toIso) query = query.lte('created_at', toIso)
    if (toolParam && toolParam !== 'all' && isValidTroLyTool(toolParam)) {
      query = query.eq('tool', toolParam)
    }
    if (miss) {
      query = query.or('tool.eq.none,so_ket_qua.eq.0')
    }
    if (qClean) {
      query = query.or(
        `cau_hoi.ilike.%${qClean}%,tra_loi.ilike.%${qClean}%,nguoi_hoi.ilike.%${qClean}%`
      )
    }

    const { data, error } = await query.limit(limit + 1)
    if (error) throw error

    const rows = data || []
    const hasMore = rows.length > limit
    return NextResponse.json({ data: hasMore ? rows.slice(0, limit) : rows, hasMore })
  } catch (error) {
    console.error('Error fetching tro-ly log:', error)
    return NextResponse.json({ error: errMsg(error) || 'Lỗi tải nhật ký' }, { status: 500 })
  }
}
