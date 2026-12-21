import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { broadcastKhachChanged } from '@/lib/realtime'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const revalidate = 0

// Đối chiếu danh sách khách CHUẨN từ minVoice (kthc dán vào) với khách trong app:
// - Khách CỤM kỹ thuật (soct_khach_cum) và/hoặc khách Kinh doanh (soct_kh_kinh_doanh).
// Khóa đối chiếu: MST (nếu có) -> fallback tên chuẩn hóa nếu chưa khớp MST (phát hiện cụm thiếu MST).
// So khớp tên (word-by-word, bỏ HOA/thường, giữ dấu, gộp space), địa chỉ, email (theo tập), mã QHNS.

interface MinvoiceInputRow {
  ten?: string
  dia_chi?: string
  mst?: string
  email?: string
  qhns?: string
}

interface AppKhachRec {
  source: 'KT' | 'KD'
  key: string
  ma: string
  ten: string
  dia_chi: string
  mst: string
  email: string
  qhns: string
}

interface CumDbRow {
  ma_khach_hang: string | null
  ten_khach_hang: string | null
  dia_chi: string | null
  ma_so_thue: string | null
  ma_qhns: string | null
  email_ke_toan: string | null
}

interface KdDbRow {
  id: string | null
  ten_khach_hang: string | null
  dia_chi: string | null
  ma_so_thue: string | null
  email_nhan_hd: string | null
}

interface LechItem {
  source: 'KT' | 'KD'
  ma: string
  key: string
  ten_mv: string
  ten_app: string
  ten_lech: boolean
  mst: string
  mst_app: string
  mst_lech: boolean
  dia_chi_mv: string
  dia_chi_app: string
  dia_chi_lech: boolean
  email_mv: string
  email_app: string
  email_thieu: string[]
  qhns_mv: string
  qhns_app: string
  qhns_lech: boolean
}

interface ThieuItem {
  ten: string
  mst: string
  dia_chi: string
  email: string
}

const normName = (s: unknown) => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
// So khớp địa chỉ/tên KHOAN DUNG: chuẩn hóa gạch nối + bỏ dấu câu (. , ; - /) -> coi như space, gộp space.
// Hết báo "lệch giả" do minVoice có dấu chấm cuối / biến thể gạch nối. Vẫn giữ dấu tiếng Việt.
const normLoose = (s: unknown) => normName(s).replace(/[‐-―−]/g, '-').replace(/[.,;/\-]+/g, ' ').replace(/\s+/g, ' ').trim()
const normMst = (s: unknown) => String(s ?? '').replace(/\s+/g, '').trim()
const emailSet = (s: unknown) => new Set(String(s ?? '').toLowerCase().split(/[;,\s]+/).map(x => x.trim()).filter(x => x.includes('@')))

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin', 'kthc')
    if (!session) return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    const b = await request.json()
    const rows: MinvoiceInputRow[] = Array.isArray(b.rows) ? b.rows : []
    const scope = b.scope === 'cum' || b.scope === 'kd' ? b.scope : 'both'
    if (!rows.length) return NextResponse.json({ error: 'Chưa có dòng nào để đối chiếu' }, { status: 400 })

    const recs: AppKhachRec[] = []
    if (scope === 'cum' || scope === 'both') {
      const cum = (await selectAll<unknown>((f, t) =>
        supabaseAdmin.from('soct_khach_cum').select('ma_khach_hang, ten_khach_hang, dia_chi, ma_so_thue, ma_qhns, email_ke_toan').range(f, t)
      )) as unknown as CumDbRow[]
      for (const c of cum || []) {
        recs.push({
          source: 'KT',
          key: c.ma_khach_hang || '',
          ma: c.ma_khach_hang || '',
          ten: c.ten_khach_hang || '',
          dia_chi: c.dia_chi || '',
          mst: c.ma_so_thue || '',
          email: c.email_ke_toan || '',
          qhns: c.ma_qhns || '',
        })
      }
    }
    if (scope === 'kd' || scope === 'both') {
      const kd = (await selectAll<unknown>((f, t) =>
        supabaseAdmin.from('soct_kh_kinh_doanh').select('id, ten_khach_hang, dia_chi, ma_so_thue, email_nhan_hd').eq('an', false).range(f, t)
      )) as unknown as KdDbRow[]
      for (const k of kd || []) {
        recs.push({
          source: 'KD',
          key: k.id || '',
          ma: '',
          ten: k.ten_khach_hang || '',
          dia_chi: k.dia_chi || '',
          mst: k.ma_so_thue || '',
          email: k.email_nhan_hd || '',
          qhns: '',
        })
      }
    }

    // Index theo MST (có giá trị) + theo tên chuẩn hóa (cả chặt lẫn khoan dung)
    const byMst = new Map<string, AppKhachRec[]>()
    const byName = new Map<string, AppKhachRec[]>()
    for (const r of recs) {
      const m = normMst(r.mst)
      if (m) {
        if (!byMst.has(m)) byMst.set(m, [])
        byMst.get(m)!.push(r)
      }
      const n = normLoose(r.ten)
      if (n) {
        if (!byName.has(n)) byName.set(n, [])
        byName.get(n)!.push(r)
      }
    }

    const lech: LechItem[] = []
    const thieu: ThieuItem[] = []
    let khop = 0
    for (const row of rows) {
      const ten = String(row.ten || '').trim()
      const mst = normMst(row.mst)
      // Ưu tiên khớp theo MST; nếu chưa tìm thấy (VD cụm trong app chưa điền MST) -> fallback khớp theo tên.
      const mstHits = mst ? (byMst.get(mst) || []) : []
      const matches = mstHits.length > 0 ? mstHits : (byName.get(normLoose(ten)) || [])
      if (!matches.length) {
        thieu.push({ ten, mst: row.mst || '', dia_chi: row.dia_chi || '', email: row.email || '' })
        continue
      }
      let anyDiff = false
      for (const m of matches) {
        const tenLech = normLoose(ten) !== normLoose(m.ten)
        const diaChiLech = normLoose(row.dia_chi) !== normLoose(m.dia_chi)
        const mstLech = !!mst && normMst(m.mst) !== mst // minVoice có MST mà app trống/khác (khớp theo TÊN)
        const inEmails = emailSet(row.email)
        const appEmails = emailSet(m.email)
        const emailThieu = [...inEmails].filter(e => !appEmails.has(e)) // email minVoice có mà app thiếu
        // QHNS: MỘT CHIỀU (minVoice = chuẩn). Chỉ cụm (KT) có cột ma_qhns. Chỉ báo khi minVoice
        // CÓ mã mà app thiếu/khác -> tránh nhiễu (đa số DN để trống, trống↔trống không báo).
        const qhnsMv = normMst(row.qhns)
        const qhnsLech = m.source === 'KT' && !!qhnsMv && normMst(m.qhns) !== qhnsMv
        if (tenLech || diaChiLech || mstLech || emailThieu.length || qhnsLech) {
          anyDiff = true
          lech.push({
            source: m.source, ma: m.ma, key: m.key,
            ten_mv: ten, ten_app: m.ten, ten_lech: tenLech,
            mst, mst_app: m.mst || '', mst_lech: mstLech,
            dia_chi_mv: row.dia_chi || '', dia_chi_app: m.dia_chi, dia_chi_lech: diaChiLech,
            email_mv: row.email || '', email_app: m.email, email_thieu: emailThieu,
            qhns_mv: String(row.qhns || '').trim(), qhns_app: m.qhns || '', qhns_lech: qhnsLech,
          })
        }
      }
      if (!anyDiff) khop++
    }
    return NextResponse.json({ data: { lech, thieu, tong: rows.length, khop, so_ban_ghi: recs.length, scope } })
  } catch (error: unknown) {
    console.error('Error POST doi-chieu-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi đối chiếu khách hàng' }, { status: 500 })
  }
}

// PUT: ÁP từ minVoice vào bản app (CHỈ admin).
//  - Đơn trường: { source:'KT'|'KD', key, field:'ten'|'dia_chi'|'email'|'mst'|'qhns', value }
//  - Bulk QHNS:  { bulk:'qhns', items:[{ key, value }] } -> áp ma_qhns hàng loạt cho cụm (KT).
// qhns CHỈ có ở KT (soct_khach_cum.ma_qhns); KD không có -> chặn.
const COL: Record<'KT' | 'KD', Record<string, string>> = {
  KT: { ten: 'ten_khach_hang', dia_chi: 'dia_chi', email: 'email_ke_toan', mst: 'ma_so_thue', qhns: 'ma_qhns' },
  KD: { ten: 'ten_khach_hang', dia_chi: 'dia_chi', email: 'email_nhan_hd', mst: 'ma_so_thue' },
}

export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) return NextResponse.json({ error: 'Chỉ admin được áp thông tin' }, { status: 401 })
    const b = await request.json()

    // Nhánh BULK: áp ma_qhns hàng loạt cho cụm (KT).
    if (b.bulk === 'qhns') {
      const items: { key?: string; value?: string }[] = Array.isArray(b.items) ? b.items : []
      let count = 0
      for (const it of items) {
        const key = String(it.key || '').trim()
        if (!key) continue
        const value = String(it.value ?? '').trim() || null
        const { error } = await supabaseAdmin.from('soct_khach_cum').update({ ma_qhns: value }).eq('ma_khach_hang', key)
        if (error) throw error
        count++
      }
      await logAudit(session, 'Áp Mã QHNS từ minVoice', `${count} khách cụm`)
      await broadcastKhachChanged()
      return NextResponse.json({ success: true, count })
    }

    const source: 'KT' | 'KD' | '' = b.source === 'KT' || b.source === 'KD' ? b.source : ''
    const field = ['ten', 'dia_chi', 'email', 'mst', 'qhns'].includes(b.field) ? String(b.field) : ''
    const key = String(b.key || '').trim()
    if (!source || !field || !key) return NextResponse.json({ error: 'Thiếu tham số' }, { status: 400 })
    const col = COL[source][field]
    if (!col) return NextResponse.json({ error: `Trường "${field}" không áp được cho nguồn ${source}` }, { status: 400 })
    const value = String(b.value ?? '').trim() || null
    const table = source === 'KT' ? 'soct_khach_cum' : 'soct_kh_kinh_doanh'
    const whereCol = source === 'KT' ? 'ma_khach_hang' : 'id'
    const { error } = await supabaseAdmin.from(table).update({ [col]: value }).eq(whereCol, key)
    if (error) throw error

    await logAudit(session, 'Áp minVoice vào khách hàng', `${source} ${key} · ${field} = ${value || '(trống)'}`)
    if (source === 'KT') await broadcastKhachChanged()
    return NextResponse.json({ success: true })
  } catch (error: unknown) {
    console.error('Error PUT doi-chieu-khach:', error)
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Lỗi áp thông tin minVoice' }, { status: 500 })
  }
}
