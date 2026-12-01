"use client"

import { useState, useEffect, useCallback } from "react"
import { Check, X, CalendarClock, RefreshCw, UploadCloud, Trash2, PlugZap } from "lucide-react"
import { useRealtimeRefetch } from "@/lib/useRealtime"
import { LEAVE_TOPIC, LEAVE_EVENT } from "@/lib/realtime"
import { LOAI_LABEL, moTaKhoang, type LoaiNghi, type Buoi } from "@/lib/nghi-phep"

type Don = {
  id: string
  loai: LoaiNghi
  tu_ngay: string
  den_ngay: string
  buoi: Buoi
  so_ngay: number
  ly_do: string | null
  trang_thai: string
  ghi_chu_duyet: string | null
  soct_users?: { full_name?: string } | null
}

const loaiBadge = (l: LoaiNghi) =>
  l === 'om' ? 'bg-rose-50 text-rose-700 border-rose-100'
    : l === 'viec_rieng' ? 'bg-amber-50 text-amber-700 border-amber-100'
      : 'bg-emerald-50 text-emerald-700 border-emerald-100'

const TT_LABEL: Record<string, string> = { cho_duyet: 'Chờ duyệt', da_duyet: 'Đã duyệt', tu_choi: 'Từ chối' }
const ttBadge = (t: string) =>
  t === 'da_duyet' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : t === 'tu_choi' ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-amber-50 text-amber-700 border-amber-200'
const FILTERS: [string, string][] = [['all', 'Tất cả'], ['cho_duyet', 'Chờ duyệt'], ['da_duyet', 'Đã duyệt'], ['tu_choi', 'Từ chối']]

export default function NghiPhepDuyet({ notify, onPending, isAdmin }: {
  notify?: (type: 'success' | 'error', msg: string) => void
  onPending?: (n: number) => void
  isAdmin?: boolean  // chỉ admin thấy nút Xóa đơn (dọn rác)
}) {
  const [pending, setPending] = useState<Don[]>([])
  const [all, setAll] = useState<Don[]>([])
  const [filter, setFilter] = useState<string>('all')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [reject, setReject] = useState<Don | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [del, setDel] = useState<Don | null>(null)   // đơn đang chờ xác nhận XÓA (admin)
  const [syncing, setSyncing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkRes, setCheckRes] = useState<{ target: string; reachable: boolean; ping_err: string | null; ktv_total: number; ktv_thieu_ma: string[] } | null>(null)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/nghi-phep')
      const j = await res.json()
      if (res.ok) {
        setPending(j.pending || [])
        setAll(j.all || [])
        onPending?.((j.pending || []).length)
      }
    } catch { /* giữ dữ liệu cũ */ } finally { setLoading(false) }
  }, [onPending])

  useEffect(() => { fetchData() }, [fetchData])
  // Realtime "tự lành": đơn nghỉ đăng ký/duyệt từ nơi khác -> màn duyệt tự cập nhật
  useRealtimeRefetch(LEAVE_TOPIC, LEAVE_EVENT, () => fetchData())

  const decide = async (id: string, action: 'duyet' | 'tu_choi', ghi_chu?: string) => {
    setBusy(id)
    try {
      const res = await fetch('/api/admin/nghi-phep', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, ghi_chu }),
      })
      const j = await res.json()
      if (res.ok) {
        if (action === 'duyet') {
          const s = j.sync_chamcong
          if (s && !s.ok) notify?.('error', `Đã duyệt, nhưng CHƯA đồng bộ chấm công: ${s.err || 'lỗi'}. Bấm nút đồng bộ để thử lại.`)
          else if (s && s.ok) notify?.('success', 'Đã duyệt đơn nghỉ + đồng bộ chấm công.')
          else notify?.('success', 'Đã duyệt đơn nghỉ.')
        } else notify?.('success', 'Đã từ chối đơn nghỉ.')
        fetchData()
      }
      else notify?.('error', j.error || 'Không xử lý được')
    } catch { notify?.('error', 'Lỗi kết nối!') } finally { setBusy(null) }
  }

  // ADMIN xóa đơn lỗi (dọn rác). Đơn đã duyệt -> server tự gỡ chấm công + báo Telegram.
  const doDelete = async (d: Don) => {
    setBusy(d.id)
    try {
      const res = await fetch(`/api/admin/nghi-phep?id=${d.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) { notify?.('success', 'Đã xóa đơn nghỉ.'); fetchData() }
      else notify?.('error', j.error || 'Không xóa được')
    } catch { notify?.('error', 'Lỗi kết nối!') } finally { setBusy(null) }
  }

  // ĐỒNG BỘ LẠI toàn bộ nghỉ phép đã duyệt sang app Chấm công (self-heal khi lỡ đẩy lẻ).
  const doSync = async () => {
    setSyncing(true)
    try {
      const res = await fetch('/api/admin/nghi-phep/dong-bo', { method: 'POST' })
      const j = await res.json()
      if (res.ok) notify?.('success', `Đồng bộ chấm công: ${j.upserted} ngày / ${j.don} đơn${j.deleted ? `, xóa ${j.deleted} mồ côi` : ''}${j.loi ? `, ${j.loi} đơn lỗi` : ''}.`)
      else notify?.('error', j.error || 'Không đồng bộ được')
    } catch { notify?.('error', 'Lỗi kết nối!') } finally { setSyncing(false) }
  }

  // KIỂM TRA KẾT NỐI (preflight): đích hiện tại + webhook phản hồi + KTV chưa gắn mã.
  const TARGET_LABEL: Record<string, string> = { webhook: 'App Chấm công 2027', legacy: 'App Chấm công cũ', none: 'Chưa cấu hình' }
  const doCheck = async () => {
    setChecking(true)
    try {
      const res = await fetch('/api/admin/nghi-phep/kiem-tra')
      const j = await res.json()
      if (res.ok) {
        setCheckRes(j)
        const tgt = TARGET_LABEL[j.target] || j.target
        if (j.target === 'none') notify?.('error', 'Chưa cấu hình đích đồng bộ chấm công trên server.')
        else if (!j.reachable) notify?.('error', `${tgt}: kết nối LỖI${j.ping_err ? ` — ${j.ping_err}` : ''}.`)
        else if (j.ktv_thieu_ma?.length) notify?.('error', `${tgt}: kết nối OK, nhưng ${j.ktv_thieu_ma.length} KTV chưa gắn mã.`)
        else notify?.('success', `${tgt}: kết nối OK, cả ${j.ktv_total} KTV đã gắn mã.`)
      } else notify?.('error', j.error || 'Không kiểm tra được')
    } catch { notify?.('error', 'Lỗi kết nối!') } finally { setChecking(false) }
  }

  const DonCard = ({ d, actionable, status }: { d: Don; actionable: boolean; status?: boolean }) => (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="font-semibold text-slate-800 text-sm">{d.soct_users?.full_name || '—'}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          {status && <span className={`px-2 py-0.5 rounded t2 font-semibold border ${ttBadge(d.trang_thai)}`}>{TT_LABEL[d.trang_thai] || d.trang_thai}</span>}
          <span className={`px-2 py-0.5 rounded t2 font-semibold border ${loaiBadge(d.loai)}`}>{LOAI_LABEL[d.loai]}</span>
        </div>
      </div>
      <div className="text-xs text-slate-600 mt-1 flex items-center gap-1">
        <CalendarClock className="w-3.5 h-3.5 text-slate-400" /> {moTaKhoang(d.tu_ngay, d.den_ngay, d.buoi)}
      </div>
      {d.ly_do && <div className="text-xs text-slate-500 mt-1">Lý do: {d.ly_do}</div>}
      {d.ghi_chu_duyet && <div className="text-xs text-slate-400 mt-0.5">Ghi chú duyệt: {d.ghi_chu_duyet}</div>}
      {actionable && (
        <div className="flex gap-2 mt-2.5">
          <button
            onClick={() => decide(d.id, 'duyet')}
            disabled={busy === d.id}
            className="flex-1 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
          ><Check className="w-4 h-4" /> Duyệt</button>
          <button
            onClick={() => { setReject(d); setRejectReason("") }}
            disabled={busy === d.id}
            className="flex-1 h-9 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50"
          ><X className="w-4 h-4" /> Từ chối</button>
        </div>
      )}
      {isAdmin && (
        <div className="flex justify-end mt-2">
          <button
            onClick={() => setDel(d)}
            disabled={busy === d.id}
            title="Xóa đơn lỗi (dọn rác). Đơn đã duyệt sẽ gỡ luôn ngày P bên Chấm công."
            className="inline-flex items-center gap-1 text-xs text-rose-500 hover:text-rose-700 border border-rose-200 rounded px-2 py-1 hover:bg-rose-50 disabled:opacity-50"
          ><Trash2 className="w-3.5 h-3.5" /> Xóa đơn</button>
        </div>
      )}
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-700">Đơn chờ duyệt {pending.length > 0 && <span className="ml-1 text-rose-600">({pending.length})</span>}</h3>
        <div className="flex items-center gap-1.5">
          {/* Kiểm tra kết nối + Đồng bộ chấm công: CHỈ admin (tech_admin/staff ẩn) */}
          {isAdmin && (
            <>
              <button onClick={doCheck} disabled={checking} className="h-9 w-9 p-0 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40" title="Kiểm tra kết nối app Chấm công (đích, phản hồi, KTV thiếu mã)"><PlugZap className={`w-4 h-4 ${checking ? 'animate-pulse' : ''}`} /></button>
              <button onClick={doSync} disabled={syncing} className="h-9 w-9 p-0 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40" title="Đồng bộ nghỉ phép đã duyệt sang app Chấm công (tự chấm P)"><UploadCloud className={`w-4 h-4 ${syncing ? 'animate-pulse' : ''}`} /></button>
            </>
          )}
          <button onClick={fetchData} className="h-9 px-3 gap-1.5 text-xs font-medium inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600" title="Tải lại"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại</button>
        </div>
      </div>

      {checkRes && (() => {
        const ok = checkRes.target !== 'none' && checkRes.reachable && (checkRes.ktv_thieu_ma?.length || 0) === 0
        const warn = checkRes.target !== 'none' && checkRes.reachable && (checkRes.ktv_thieu_ma?.length || 0) > 0
        const tone = ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : warn ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-rose-50 border-rose-200 text-rose-800'
        return (
          <div className={`rounded-xl border p-3 text-xs ${tone} flex items-start justify-between gap-2`}>
            <div className="space-y-1">
              <div className="font-semibold">Đích: {TARGET_LABEL[checkRes.target] || checkRes.target} · {checkRes.target === 'none' ? 'chưa cấu hình' : checkRes.reachable ? 'kết nối OK' : `kết nối LỖI${checkRes.ping_err ? ` (${checkRes.ping_err})` : ''}`}</div>
              {checkRes.target !== 'none' && (
                (checkRes.ktv_thieu_ma?.length || 0) === 0
                  ? <div>Cả {checkRes.ktv_total} KTV đang hoạt động đã gắn mã chấm công.</div>
                  : <div>{checkRes.ktv_thieu_ma.length}/{checkRes.ktv_total} KTV <b>chưa gắn mã</b>: {checkRes.ktv_thieu_ma.join(', ')}</div>
              )}
            </div>
            <button onClick={() => setCheckRes(null)} className="shrink-0 text-current/60 hover:text-current" title="Đóng"><X className="w-4 h-4" /></button>
          </div>
        )
      })()}

      {loading && pending.length === 0 ? (
        <div className="text-center text-sm text-slate-400 py-8"><RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />Đang tải đơn nghỉ phép...</div>
      ) : pending.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-400">Không có đơn nào chờ duyệt.</div>
      ) : (
        <div className="space-y-2">{pending.map(d => <DonCard key={d.id} d={d} actionable />)}</div>
      )}

      <div>
        <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
          <h3 className="text-sm font-bold text-slate-700">Toàn bộ đơn nghỉ ({all.length})</h3>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
            {FILTERS.map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs transition ${filter === k ? 'bg-white text-emerald-700 font-bold shadow-sm ring-1 ring-emerald-300' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 font-medium'}`}>{label}</button>
            ))}
          </div>
        </div>
        {(() => {
          const list = filter === 'all' ? all : all.filter(d => d.trang_thai === filter)
          return list.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200 p-4 text-center text-xs text-slate-400">Không có đơn nào.</div>
          ) : (
            <div className="space-y-2">{list.map(d => <DonCard key={d.id} d={d} actionable={false} status />)}</div>
          )
        })()}
      </div>

      {/* Modal từ chối */}
      {reject && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="text-base font-bold text-rose-600 flex items-center gap-2"><X className="w-5 h-5" /> Từ chối đơn nghỉ</h3>
              <p className="text-sm text-slate-600">{reject.soct_users?.full_name} — {LOAI_LABEL[reject.loai]}: {moTaKhoang(reject.tu_ngay, reject.den_ngay, reject.buoi)}</p>
              <textarea
                rows={3}
                className="w-full p-3 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-rose-400 outline-none"
                placeholder="Lý do từ chối (gửi cho người đăng ký, không bắt buộc)"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <button onClick={() => setReject(null)} className="px-3 h-9 rounded-lg border border-slate-200 text-slate-600 text-sm">Đóng</button>
              <button
                onClick={() => { const d = reject; setReject(null); decide(d.id, 'tu_choi', rejectReason.trim() || undefined) }}
                className="px-3 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >Xác nhận từ chối</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal XÓA đơn (admin) */}
      {del && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="text-base font-bold text-rose-600 flex items-center gap-2"><Trash2 className="w-5 h-5" /> Xóa đơn nghỉ</h3>
              <p className="text-sm text-slate-600">{del.soct_users?.full_name} — {LOAI_LABEL[del.loai]}: {moTaKhoang(del.tu_ngay, del.den_ngay, del.buoi)}</p>
              {del.trang_thai === 'da_duyet' && (
                <p className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2 leading-snug">
                  Đơn này <b>đã duyệt</b> — xóa sẽ <b>gỡ luôn ngày nghỉ (P)</b> bên app Chấm công. Không hoàn tác được.
                </p>
              )}
              <p className="text-xs text-slate-400">Hệ thống sẽ báo Telegram cho người đăng ký.</p>
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <button onClick={() => setDel(null)} className="px-3 h-9 rounded-lg border border-slate-200 text-slate-600 text-sm">Đóng</button>
              <button
                onClick={() => { const d = del; setDel(null); doDelete(d) }}
                className="px-3 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >Xác nhận xóa</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
