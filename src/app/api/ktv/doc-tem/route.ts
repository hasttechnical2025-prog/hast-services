import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/session'
import { requireKtvPerm } from '@/lib/ktv-kho-auth'
import { geminiVisionText, GeminiNoKeyError } from '@/lib/ai/gemini'

export const runtime = 'nodejs'
export const maxDuration = 30

const MAX_BYTES = 6 * 1024 * 1024
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])

const PROMPT_PART =
  'Đây là ảnh chụp tem/nhãn linh kiện máy photocopy. Đọc MÃ HÀNG / part number in trên tem ' +
  '(thường là dãy chữ-số cạnh mã vạch). Chỉ trả về DUY NHẤT mã hàng, không thêm chữ nào khác. ' +
  'Nếu không đọc được, trả về đúng định dạng: NONE | <mô tả ngắn>.'

const PROMPT_MACHINE =
  'Đây là ảnh tem/nhãn serial của một máy photocopy. Đọc và trả về JSON thuần ' +
  '{"model": "...", "serial": "...", "code": "..."} với: model (tên model), ' +
  'serial (số serial/Serial No), code (mã máy/Machine code nếu có). ' +
  'Trường nào không đọc được thì để chuỗi rỗng. Chỉ trả JSON, không thêm chữ.'

// POST FormData { file: File, kind: 'part' | 'machine' }
// Dùng Gemini Vision đọc ảnh tem linh kiện (tra kho) hoặc tem serial máy (lập BBGĐ).
export async function POST(request: Request) {
  try {
    // Kiểm tra đăng nhập KTV TRƯỚC khi đọc body FormData
    const session = await requireRole('ktv')
    if (!session) return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })

    const form = await request.formData()
    const file = form.get('file')
    const kind = String(form.get('kind') || '').trim()

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Thiếu ảnh cần đọc' }, { status: 400 })
    }
    if (kind !== 'part' && kind !== 'machine') {
      return NextResponse.json({ error: 'Loại đọc tem không hợp lệ' }, { status: 400 })
    }

    // Kiểm đúng quyền tương ứng: tem linh kiện -> can_tra_kho; tem serial -> can_bbgd_thue
    const auth = await requireKtvPerm(kind === 'part' ? 'can_tra_kho' : 'can_bbgd_thue')
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })
    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json({ error: 'Ảnh quá lớn (tối đa 6MB). Vui lòng chụp lại.' }, { status: 400 })
    }

    const mimeType = ALLOWED_MIME.has(file.type) ? file.type : 'image/jpeg'
    const base64 = Buffer.from(await file.arrayBuffer()).toString('base64')

    if (kind === 'part') {
      const raw = await geminiVisionText(base64, mimeType, PROMPT_PART)
      if (!raw || /^none\b/i.test(raw)) {
        const note = raw.includes('|') ? raw.split('|').slice(1).join('|').trim() : ''
        return NextResponse.json({ data: { code: null, note: note || 'Không đọc rõ mã trên tem' } })
      }
      const code = raw.split('\n')[0].replace(/[`*]/g, '').trim()
      return NextResponse.json({ data: { code: code || null } })
    }

    // kind === 'machine'
    const raw = await geminiVisionText(base64, mimeType, PROMPT_MACHINE)
    const cleaned = raw.replace(/^```(?:json)?\n?/i, '').replace(/\n?```$/i, '').trim()
    let parsed: { model?: string; serial?: string; code?: string } = {}
    try {
      parsed = JSON.parse(cleaned)
    } catch {
      const m = cleaned.match(/\{[\s\S]*\}/)
      if (m) {
        try { parsed = JSON.parse(m[0]) } catch { parsed = {} }
      }
    }
    return NextResponse.json({
      data: {
        model: String(parsed.model || '').trim(),
        serial: String(parsed.serial || '').trim().toUpperCase(),
        code: String(parsed.code || '').trim().toUpperCase(),
      },
    })
  } catch (error: unknown) {
    if (error instanceof GeminiNoKeyError) {
      return NextResponse.json({ error: 'Chưa cấu hình AI đọc ảnh trên máy chủ.' }, { status: 503 })
    }
    const msg = error instanceof Error ? error.message : 'Không đọc được ảnh tem'
    console.error('Error ktv doc-tem:', error)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
