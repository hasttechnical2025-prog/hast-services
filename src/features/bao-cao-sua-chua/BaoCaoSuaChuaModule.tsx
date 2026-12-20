'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, ChevronRight, Copy, CheckCircle2, Trash2, RotateCcw, Send } from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialog'
import { JOBS_TOPIC, JOBS_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { normVi, fmtDate, BoxLoading, usePaged, ListFrame, SearchInput, Badge } from '@/ui'
import { listBaoCao, markBaoCao, deleteBaoCao, type BaoCaoRow } from './api'

// Ngày theo giờ Việt Nam (UTC+7) -> YYYYMMDD cho mã BC (tránh lệch 1 ngày trước 7h sáng).
function vnDateCode(iso?: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return String(iso).slice(0, 10).replace(/-/g, '')
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
}

// Ngày giờ giờ Việt Nam (UTC+7) -> DD/MM/YYYY HH:mm (cho dấu vết thời điểm gửi).
function fmtDateTimeVN(iso?: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const vn = new Date(ms + 7 * 3600 * 1000)
  const dd = String(vn.getUTCDate()).padStart(2, '0')
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = vn.getUTCFullYear()
  const hh = String(vn.getUTCHours()).padStart(2, '0')
  const mi = String(vn.getUTCMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`
}

// Copy an toàn (có fallback khi trình duyệt chặn navigator.clipboard).
async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* fallback bên dưới */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

// Ghép nội dung báo cáo mặc định từ bản thô KTV để office gọt & copy gửi khách.
function buildText(r: BaoCaoRow): string {
  const cv = r.soct_cong_viec
  const kh = cv?.soct_khach_hang
  const code = `BC-${vnDateCode(r.created_at)}-${String(r.id || '').slice(0, 4).toUpperCase()}`
  const vt = (cv?.soct_chi_tiet_vat_tu || [])
    .filter(v => !v.da_tra)
    .map(v => `${v.ten_hang_hd || v.soct_kho_hang?.ten_hang || v.ma_hang} x${Number(v.so_luong) || 0}`)
    .join(', ')
  const greeting = kh?.ten_khach_hang ? `Kính gửi Quý khách ${kh.ten_khach_hang},` : 'Kính gửi Quý khách,'
  const lines = [
    '━━━━━━━━━━━━━━━',
    '🔧 HAST · BÁO CÁO KỸ THUẬT',
    `Mã BC: ${code} · ${fmtDate(cv?.ngay)}`,
    '━━━━━━━━━━━━━━━',
    greeting,
    '',
    `- Thiết bị: ${kh?.model || 'N/A'} — Mã máy: ${cv?.ma_may || ''}`,
    kh?.vi_tri_dat_may ? `- Vị trí: ${kh.vi_tri_dat_may}` : '',
    `- Ngày xử lý: ${fmtDate(cv?.ngay)}`,
    `- Kết quả / tình trạng: ${r.noi_dung || ''}`,
    vt ? `- Linh kiện đã thay: ${vt}` : '',
    '',
    '━━━━━━━━━━━━━━━',
    'Báo cáo được hệ thống HAST tổng hợp tự động.',
  ].filter(l => l !== '')
  return lines.join('\n')
}

export function BaoCaoSuaChuaModule({ notify }: { notify: (type: 'success' | 'error', msg: string) => void }) {
  const [tab, setTab] = useState<'cho_gui' | 'da_gui'>('cho_gui')
  const [recentOnly, setRecentOnly] = useState(true) // Tab "Đã gửi": mặc định 60 ngày gần đây
  const [list, setList] = useState<BaoCaoRow[]>([])
  const [choGuiCount, setChoGuiCount] = useState(0)
  const [loading, setLoading] = useState(true)
  // Chỉ lưu các dòng office ĐANG chỉnh sửa trong phiên -> realtime reload KHÔNG làm mất chữ đang gõ!
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const { confirm, confirmNode } = useConfirm()

  const loadSeq = useRef(0)
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const seq = ++loadSeq.current
    try {
      const { data, choGuiCount: count } = await listBaoCao(
        tab,
        tab === 'da_gui' ? { days: recentOnly ? 60 : 'all' } : undefined
      )
      if (seq !== loadSeq.current) return
      setList(data)
      setChoGuiCount(count)
      // Giữ nguyên thẻ đang mở khi realtime cập nhật; chỉ đóng nếu thẻ đó không còn trong danh sách.
      setOpenId(prev => (prev && data.some(r => r.id === prev) ? prev : null))
    } catch (e: unknown) {
      if (seq !== loadSeq.current) return
      const msg = e instanceof Error ? e.message : 'Lỗi tải danh sách'
      if (msg !== 'UNAUTH') notify('error', msg)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [tab, recentOnly, notify])

  useEffect(() => {
    const t = setTimeout(() => {
      void load(false)
    }, 0)
    return () => clearTimeout(t)
  }, [load])

  // Chỉ lắng nghe realtime khi ở tab "Chờ gửi" (tab "Đã gửi" là lịch sử, không cần kéo lại mỗi sự kiện KTV).
  useRealtimeRefetch(JOBS_TOPIC, JOBS_EVENT, () => load(true), tab === 'cho_gui', 0)

  const switchTab = (next: 'cho_gui' | 'da_gui') => {
    if (next === tab) return
    setOpenId(null)
    setTab(next)
  }

  const getText = (r: BaoCaoRow): string => {
    if (drafts[r.id] !== undefined) return drafts[r.id]
    if (r.noi_dung_gui && r.noi_dung_gui.trim()) return r.noi_dung_gui
    return buildText(r)
  }

  const copyOnly = async (r: BaoCaoRow) => {
    const ok = await copyTextSafe(getText(r))
    if (!ok) {
      notify('error', 'Không thể copy tự động — hãy chọn nội dung và bấm Ctrl+C.')
      return false
    }
    setCopied(r.id)
    setTimeout(() => setCopied(prev => (prev === r.id ? null : prev)), 1500)
    notify('success', 'Đã copy — dán vào Zalo/Email khách.')
    return true
  }

  const mark = async (r: BaoCaoRow, action: 'da_gui' | 'cho_gui', copyFirst = false) => {
    if (busy) return
    const textToSave = getText(r)
    if (copyFirst) {
      const ok = await copyTextSafe(textToSave)
      if (!ok) {
        notify('error', 'Không copy được vào clipboard — chưa đánh dấu đã gửi.')
        return
      }
    }
    setBusy(r.id)
    try {
      await markBaoCao(r.id, action, action === 'da_gui' ? textToSave : undefined)
      setDrafts(prev => {
        if (prev[r.id] === undefined) return prev
        const next = { ...prev }
        delete next[r.id]
        return next
      })
      notify(
        'success',
        copyFirst
          ? 'Đã copy & đánh dấu đã gửi — dán vào Zalo/Email khách.'
          : action === 'da_gui'
            ? 'Đã lưu & đánh dấu đã gửi.'
            : 'Đã trả lại chờ gửi.'
      )
      await load(true)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi cập nhật')
    } finally {
      setBusy(null)
    }
  }

  const resetToTemplate = (r: BaoCaoRow) => {
    setDrafts(prev => ({ ...prev, [r.id]: buildText(r) }))
  }

  const remove = async (id: string) => {
    if (busy) return
    if (!(await confirm('Xóa báo cáo này?', { confirmLabel: 'Xóa', danger: true }))) return
    setBusy(id)
    try {
      await deleteBaoCao(id)
      setDrafts(prev => {
        if (prev[id] === undefined) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
      notify('success', 'Đã xóa báo cáo.')
      await load(true)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi xóa báo cáo')
    } finally {
      setBusy(null)
    }
  }

  const shown = useMemo(() => {
    const tokens = normVi(search.trim()).split(/\s+/).filter(Boolean)
    if (!tokens.length) return list
    return list.filter(r => {
      const cv = r.soct_cong_viec
      const kh = cv?.soct_khach_hang
      const hay = normVi(
        `${kh?.ten_khach_hang || ''} ${kh?.dia_chi || ''} ${cv?.ma_may || ''} ${kh?.model || ''} ${r.nguoi_tao_u?.full_name || ''} ${r.nguoi_gui_u?.full_name || ''} ${r.noi_dung || ''} ${r.noi_dung_gui || ''}`
      )
      return tokens.every(t => hay.includes(t))
    })
  }, [list, search])
  const paged = usePaged(shown)

  // Tab con kiểu UNDERLINE (chuẩn chung v2).
  const pill = (k: 'cho_gui' | 'da_gui', label: string, count?: number) => (
    <button
      onClick={() => switchTab(k)}
      className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 inline-flex items-center gap-1.5 ${
        tab === k ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
      }`}
    >
      <span>{label}</span>
      {count !== undefined && count > 0 && (
        <span className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold leading-none ${
          tab === k ? 'bg-blue-600 text-white' : 'bg-rose-500 text-white'
        }`}>
          {count}
        </span>
      )}
    </button>
  )

  return (
    <div className="space-y-4">
      {/* CHỈ thanh tab sticky; toolbar cuộn bình thường */}
      <div className="sticky top-0 z-20 bg-slate-200 -mx-2 px-2 pt-2 flex gap-1 border-b border-slate-200">
        {pill('cho_gui', 'Chờ gửi', choGuiCount)}
        {pill('da_gui', 'Đã gửi')}
      </div>
      <ListFrame
        variant="cards"
        paged={loading && list.length === 0 ? undefined : paged}
        unit="báo cáo"
        aboveTable={
          tab === 'cho_gui' && list.length > 0 ? (
            <div className="rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-xs px-3 py-2 leading-relaxed">
              ℹ️ Báo cáo sửa chữa được gửi từ KTV hiện trường. Chỉnh sửa câu chữ nếu cần rồi bấm <b>Copy &amp; Đã gửi</b> (bản đã sửa sẽ được lưu lại ở tab Đã gửi) và <b>paste</b> vào nhóm Zalo báo cáo khách hàng.
            </div>
          ) : undefined
        }
        toolbar={
          <div className="flex items-center gap-3 flex-wrap">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Tìm khách / mã máy / model / KTV / nội dung…"
              className="w-full sm:w-80"
            />
            {tab === 'da_gui' && (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={recentOnly}
                  onChange={e => setRecentOnly(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-200"
                />
                <span>Chỉ 60 ngày gần đây</span>
              </label>
            )}
            <button
              onClick={() => load(false)}
              className="h-9 px-3 rounded-md text-xs font-medium border border-slate-200 text-slate-600 bg-white hover:bg-blue-50 hover:text-blue-600 inline-flex items-center gap-1.5 ml-auto"
              title="Tải lại"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
            </button>
          </div>
        }
      >
        {loading && list.length === 0 ? (
          <BoxLoading label="Đang tải báo cáo..." />
        ) : shown.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-10 italic">
            {list.length === 0
              ? tab === 'cho_gui'
                ? 'Không có báo cáo nào chờ gửi.'
                : recentOnly
                  ? 'Chưa có báo cáo đã gửi trong 60 ngày gần đây.'
                  : 'Chưa có báo cáo đã gửi.'
              : 'Không khớp tìm kiếm.'}
          </p>
        ) : (
          <div className="space-y-2">
            {paged.pageItems.map(r => {
              const cv = r.soct_cong_viec
              const kh = cv?.soct_khach_hang
              const open = openId === r.id
              const textVal = getText(r)
              const defaultText = buildText(r)
              const isModified = textVal !== defaultText
              const chuaHt = cv?.ket_qua === 'Chưa hoàn thành'
              const sentAt = fmtDateTimeVN(r.da_gui_luc)
              const sender = r.nguoi_gui_u?.full_name

              return (
                <div key={r.id} className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                  <button
                    onClick={() => setOpenId(open ? null : r.id)}
                    className="w-full flex items-center gap-2 px-3.5 py-2.5 text-left hover:bg-slate-50"
                  >
                    <ChevronRight className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="t1 font-semibold text-slate-800 truncate">{kh?.ten_khach_hang || 'Khách lẻ'}</span>
                        {chuaHt && (
                          <Badge tone="amber">
                            Chưa hoàn thành{cv?.ngay_hen ? ` · hẹn ${fmtDate(cv.ngay_hen)}` : ''}
                          </Badge>
                        )}
                        {drafts[r.id] !== undefined && (
                          <span className="text-[11px] font-medium text-blue-600">• đang sửa</span>
                        )}
                      </div>
                      <div className="t2 text-slate-400 truncate">
                        Mã máy {cv?.ma_may || '—'} · {kh?.model || 'N/A'} · {fmtDate(cv?.ngay) || '—'} · KTV {r.nguoi_tao_u?.full_name || '—'}
                      </div>
                    </div>
                    {tab === 'da_gui' && (
                      <div className="text-right shrink-0">
                        <div className="t3 text-emerald-600 font-medium">Đã gửi{sender ? ` · ${sender}` : ''}</div>
                        {sentAt && <div className="text-[11px] text-slate-400">{sentAt}</div>}
                      </div>
                    )}
                  </button>
                  {open && (
                    <div className="px-4 pb-4 space-y-3 border-t border-slate-100 pt-3">
                      <div className="flex items-center gap-2 flex-wrap justify-between">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          {tab === 'da_gui' && r.noi_dung_gui && (
                            <span className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                              Đang hiện bản đã gửi
                            </span>
                          )}
                          {isModified && (
                            <button
                              type="button"
                              onClick={() => resetToTemplate(r)}
                              className="text-xs text-slate-500 hover:text-blue-600 inline-flex items-center gap-1"
                              title="Khôi phục lại nội dung ghép mặc định từ bản thô KTV"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Về mẫu gốc KTV
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap justify-end">
                          <button
                            onClick={() => copyOnly(r)}
                            className="h-9 px-3 rounded-md text-xs font-semibold border border-blue-200 text-blue-700 bg-white hover:bg-blue-50 inline-flex items-center gap-1.5"
                          >
                            <Copy className="w-3.5 h-3.5" /> {copied === r.id ? 'Đã copy' : 'Copy'}
                          </button>
                          {tab === 'cho_gui' ? (
                            <>
                              <button
                                onClick={() => mark(r, 'da_gui', false)}
                                disabled={busy === r.id}
                                className="h-9 px-3 rounded-md text-xs font-semibold border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50"
                                title="Chỉ lưu và đánh dấu đã gửi (không copy)"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Đã gửi
                              </button>
                              <button
                                onClick={() => mark(r, 'da_gui', true)}
                                disabled={busy === r.id}
                                className="h-9 px-3 rounded-md text-xs font-semibold border border-emerald-600 text-white bg-emerald-600 hover:bg-emerald-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <Send className="w-3.5 h-3.5" /> Copy &amp; Đã gửi
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => mark(r, 'cho_gui', false)}
                              disabled={busy === r.id}
                              className="h-9 px-3 rounded-md text-xs font-semibold border border-slate-200 text-slate-600 bg-white hover:bg-slate-50 disabled:opacity-50"
                            >
                              Trả lại chờ gửi
                            </button>
                          )}
                          <button
                            onClick={() => remove(r.id)}
                            disabled={busy === r.id}
                            className="h-9 w-9 p-0 rounded-md text-rose-500 hover:bg-rose-50 inline-flex items-center justify-center disabled:opacity-50"
                            title="Xóa"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <textarea
                        value={textVal}
                        onChange={e => setDrafts(prev => ({ ...prev, [r.id]: e.target.value }))}
                        rows={11}
                        className="w-full text-xs font-mono leading-relaxed rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </ListFrame>
      {confirmNode}
    </div>
  )
}
