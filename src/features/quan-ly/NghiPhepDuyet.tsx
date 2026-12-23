"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Check, X, CalendarClock, RefreshCw, UploadCloud, Trash2, PlugZap, ChevronUp, ChevronDown, Users, Lock } from "lucide-react"
import { useRealtimeRefetch } from "@/lib/useRealtime"
import { LEAVE_TOPIC, LEAVE_EVENT } from "@/lib/realtime"
import { LOAI_LABEL, moTaKhoang, type LoaiNghi, type Buoi } from "@/lib/nghi-phep"
import { useConfirm } from "@/components/ConfirmDialog"
import { SearchInput, ClearFilters, usePaged, Pagination, compareVi } from "@/ui"
import { PhanCongDuyetModal } from "./PhanCongDuyetModal"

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
  created_at?: string | null
  decided_at?: string | null
  soct_users?: { full_name?: string } | null
  nguoi_duyet?: { full_name?: string } | null
  can_approve?: boolean
  nguoi_phu_trach?: { id: string; full_name: string } | null
}

type CheckRes = {
  target: string
  reachable: boolean
  ping_err: string | null
  ktv_total: number
  ktv_thieu_ma: string[]
}

const loaiBadge = (l: LoaiNghi) =>
  l === 'om'
    ? 'bg-rose-50 text-rose-700 border-rose-200'
    : l === 'viec_rieng'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : 'bg-emerald-50 text-emerald-700 border-emerald-200'

const TT_LABEL: Record<string, string> = {
  cho_duyet: 'Chờ duyệt',
  da_duyet: 'Đã duyệt',
  tu_choi: 'Từ chối',
}

const ttBadge = (t: string) =>
  t === 'da_duyet'
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : t === 'tu_choi'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-amber-50 text-amber-700 border-amber-200'

const FILTERS: [string, string][] = [
  ['all', 'Tất cả'],
  ['cho_duyet', 'Chờ duyệt'],
  ['da_duyet', 'Đã duyệt'],
  ['tu_choi', 'Từ chối'],
]

const TARGET_LABEL: Record<string, string> = {
  webhook: 'App Chấm công 2027',
  legacy: 'App Chấm công cũ',
  none: 'Chưa cấu hình',
}

function normSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
}

function fmtDays(n: number): string {
  const num = Number(n) || 0
  return num.toLocaleString('vi-VN', { maximumFractionDigits: 1 })
}

function fmtDecidedVN(iso?: string | null): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return ''
  const d = new Date(ms + 7 * 3600_000)
  const dd = String(d.getUTCDate()).padStart(2, '0')
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = d.getUTCFullYear()
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mi = String(d.getUTCMinutes()).padStart(2, '0')
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`
}

function fmtDmy(ymd: string): string {
  const [y, m, d] = ymd.split('-')
  return y && m && d ? `${d}/${m}/${y}` : ymd
}

// ĐƠN CHỜ DUYỆT: 1 dòng full-width — thông tin dồn trái, nút hành động dồn phải (lấp hết chiều ngang)
function PendingRow({
  d,
  isAdmin,
  busy,
  onApprove,
  onOpenReject,
  onOpenDelete,
}: {
  d: Don
  isAdmin?: boolean
  busy: boolean
  onApprove: (id: string) => void
  onOpenReject: (d: Don) => void
  onOpenDelete: (d: Don) => void
}) {
  const canApprove = d.can_approve !== false
  return (
    <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap min-w-0 flex-1">
        <span className="font-medium text-slate-800 text-sm whitespace-nowrap">{d.soct_users?.full_name || '—'}</span>
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${loaiBadge(d.loai)}`}>
          {LOAI_LABEL[d.loai]}
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 whitespace-nowrap">
          <CalendarClock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          {moTaKhoang(d.tu_ngay, d.den_ngay, d.buoi)}
          <span className="text-slate-400">· {fmtDays(d.so_ngay)} ngày</span>
        </span>
        {d.ly_do && (
          <span className="text-xs text-slate-400 truncate min-w-0" title={d.ly_do}>
            Lý do: {d.ly_do}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {canApprove ? (
          <>
            <button
              type="button"
              onClick={() => onApprove(d.id)}
              disabled={busy}
              className="flex-1 sm:flex-none h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" /> Duyệt
            </button>
            <button
              type="button"
              onClick={() => onOpenReject(d)}
              disabled={busy}
              className="flex-1 sm:flex-none h-9 px-3.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-sm font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <X className="w-4 h-4" /> Từ chối
            </button>
          </>
        ) : (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-slate-50 text-slate-600"
            title={
              d.nguoi_phu_trach?.full_name
                ? `Đơn này thuộc phạm vi duyệt của ${d.nguoi_phu_trach.full_name} (hoặc Admin)`
                : 'Nhân sự chưa được phân công — chỉ Admin duyệt'
            }
          >
            <Lock className="w-3 h-3 text-slate-400 shrink-0" />
            {d.nguoi_phu_trach?.full_name ? `Phụ trách: ${d.nguoi_phu_trach.full_name}` : 'Chỉ Admin duyệt'}
          </span>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => onOpenDelete(d)}
            disabled={busy}
            title="Xóa đơn lỗi (dọn rác). Đơn đã duyệt sẽ gỡ luôn ngày P bên Chấm công."
            className="h-9 w-9 rounded-lg border border-rose-200 text-rose-500 hover:text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  )
}

// Thẻ gọn cho MOBILE ở bảng "Toàn bộ đơn nghỉ" (chỉ xem + admin xóa)
function DonCard({
  d,
  isAdmin,
  busy,
  onOpenDelete,
}: {
  d: Don
  isAdmin?: boolean
  busy: boolean
  onOpenDelete: (d: Don) => void
}) {
  const decidedText = fmtDecidedVN(d.decided_at)
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="font-medium text-slate-800 text-sm">{d.soct_users?.full_name || '—'}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${ttBadge(d.trang_thai)}`}>
            {TT_LABEL[d.trang_thai] || d.trang_thai}
          </span>
          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${loaiBadge(d.loai)}`}>
            {LOAI_LABEL[d.loai]}
          </span>
        </div>
      </div>
      <div className="text-xs text-slate-600 mt-1 flex items-center gap-1.5 flex-wrap">
        <CalendarClock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span>{moTaKhoang(d.tu_ngay, d.den_ngay, d.buoi)}</span>
        <span className="text-slate-400">· {fmtDays(d.so_ngay)} ngày</span>
      </div>
      {d.ly_do && <div className="text-xs text-slate-500 mt-1">Lý do: {d.ly_do}</div>}
      {d.ghi_chu_duyet && <div className="text-xs text-slate-500 mt-0.5">Ghi chú duyệt: {d.ghi_chu_duyet}</div>}
      {d.trang_thai !== 'cho_duyet' && (d.nguoi_duyet?.full_name || decidedText) && (
        <div className="text-[11px] text-slate-400 mt-1">
          {d.trang_thai === 'da_duyet' ? 'Duyệt bởi' : 'Từ chối bởi'}{' '}
          <span className="font-medium text-slate-600">{d.nguoi_duyet?.full_name || '—'}</span>
          {decidedText ? ` · ${decidedText}` : ''}
        </div>
      )}
      {isAdmin && (
        <div className="flex justify-end mt-2">
          <button
            type="button"
            onClick={() => onOpenDelete(d)}
            disabled={busy}
            title="Xóa đơn lỗi (dọn rác). Đơn đã duyệt sẽ gỡ luôn ngày P bên Chấm công."
            className="inline-flex items-center gap-1 text-xs text-rose-500 hover:text-rose-700 border border-rose-200 rounded px-2 py-1 hover:bg-rose-50 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" /> Xóa đơn
          </button>
        </div>
      )}
    </div>
  )
}

export default function NghiPhepDuyet({
  notify,
  onPending,
  isAdmin,
}: {
  notify?: (type: 'success' | 'error', msg: string) => void
  onPending?: (n: number) => void
  isAdmin?: boolean // chỉ admin thấy nút Kiểm tra, Đồng bộ, Xóa đơn
}) {
  const { confirm, confirmNode } = useConfirm()
  const [pending, setPending] = useState<Don[]>([])
  const [all, setAll] = useState<Don[]>([])
  const [filter, setFilter] = useState<string>('all')
  const [monthFilter, setMonthFilter] = useState<string>('')
  const [search, setSearch] = useState<string>('')
  const [sortCol, setSortCol] = useState<'nhan_su' | 'loai' | 'tu_ngay' | 'so_ngay' | 'trang_thai' | 'nguoi_duyet'>('tu_ngay')
  const [sortAsc, setSortAsc] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [reject, setReject] = useState<Don | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [del, setDel] = useState<Don | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkRes, setCheckRes] = useState<CheckRes | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)
  const seqRef = useRef(0)

  const fetchData = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    try {
      const res = await fetch('/api/admin/nghi-phep')
      const j = await res.json().catch(() => ({}))
      if (seq !== seqRef.current) return
      if (res.ok) {
        const nextPending: Don[] = j.pending || []
        const nextAll: Don[] = j.all || []
        setPending(nextPending)
        setAll(nextAll)
        onPending?.(nextPending.length)
      }
    } catch {
      /* giữ dữ liệu cũ */
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [onPending])

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchData()
    }, 0)
    return () => clearTimeout(t)
  }, [fetchData])

  // Realtime "tự lành": đơn nghỉ đăng ký/duyệt từ nơi khác -> màn duyệt tự cập nhật
  useRealtimeRefetch(LEAVE_TOPIC, LEAVE_EVENT, () => {
    void fetchData()
  })

  const decide = async (id: string, action: 'duyet' | 'tu_choi', ghi_chu?: string) => {
    setBusy(id)
    try {
      const res = await fetch('/api/admin/nghi-phep', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, ghi_chu }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        if (action === 'duyet') {
          const s = j.sync_chamcong as { ok: boolean; err?: string } | undefined
          if (s && !s.ok) {
            notify?.('error', `Đã duyệt, nhưng CHƯA đồng bộ chấm công: ${s.err || 'lỗi'}. Bấm nút Đồng bộ để thử lại.`)
          } else if (s && s.ok) {
            notify?.('success', 'Đã duyệt đơn nghỉ + đồng bộ chấm công.')
          } else {
            notify?.('success', 'Đã duyệt đơn nghỉ.')
          }
        } else {
          notify?.('success', 'Đã từ chối đơn nghỉ.')
        }
        void fetchData()
      } else {
        notify?.('error', j.error || 'Không xử lý được')
      }
    } catch {
      notify?.('error', 'Lỗi kết nối!')
    } finally {
      setBusy(null)
    }
  }

  // ADMIN xóa đơn lỗi (dọn rác). Đơn đã duyệt -> server tự gỡ chấm công + báo Telegram.
  const doDelete = async (d: Don) => {
    setBusy(d.id)
    try {
      const res = await fetch(`/api/admin/nghi-phep?id=${encodeURIComponent(d.id)}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        const u = j.unsync as { ok: boolean; err?: string } | undefined
        if (u && !u.ok) {
          notify?.('error', `Đã xóa đơn nghỉ, nhưng CHƯA gỡ được ngày P bên Chấm công: ${u.err || 'lỗi'}.`)
        } else {
          notify?.('success', 'Đã xóa đơn nghỉ.')
        }
        void fetchData()
      } else {
        notify?.('error', j.error || 'Không xóa được')
      }
    } catch {
      notify?.('error', 'Lỗi kết nối!')
    } finally {
      setBusy(null)
    }
  }

  // ĐỒNG BỘ LẠI nghỉ phép đã duyệt từ đầu năm / 90 ngày gần nhất sang app Chấm công.
  const doSync = async () => {
    const ok = await confirm(
      'Đồng bộ lại toàn bộ đơn nghỉ phép đã duyệt (từ đầu năm nay / 90 ngày gần nhất) sang app Chấm công?\n\nCác kỳ lương năm cũ đã chốt sẽ không bị ảnh hưởng.',
      { confirmLabel: 'Đồng bộ ngay', danger: false }
    )
    if (!ok) return
    setSyncing(true)
    try {
      const res = await fetch('/api/admin/nghi-phep/dong-bo', { method: 'POST' })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        const sinceLbl = typeof j.since === 'string' ? ` (từ ${fmtDmy(j.since)})` : ''
        notify?.(
          j.loi ? 'error' : 'success',
          `Đồng bộ chấm công${sinceLbl}: ${j.upserted} ngày / ${j.don} đơn${j.deleted ? `, xóa ${j.deleted} mồ côi` : ''}${j.loi ? `, ${j.loi} đơn lỗi` : ''}.`
        )
      } else {
        notify?.('error', j.error || 'Không đồng bộ được')
      }
    } catch {
      notify?.('error', 'Lỗi kết nối!')
    } finally {
      setSyncing(false)
    }
  }

  // KIỂM TRA KẾT NỐI (preflight): đích hiện tại + webhook phản hồi + KTV chưa gắn mã.
  const doCheck = async () => {
    setChecking(true)
    try {
      const res = await fetch('/api/admin/nghi-phep/kiem-tra')
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        setCheckRes(j as CheckRes)
        const tgt = TARGET_LABEL[j.target] || j.target
        if (j.target === 'none') notify?.('error', 'Chưa cấu hình đích đồng bộ chấm công trên server.')
        else if (!j.reachable) notify?.('error', `${tgt}: kết nối LỖI${j.ping_err ? ` — ${j.ping_err}` : ''}.`)
        else if (j.ktv_thieu_ma?.length) notify?.('error', `${tgt}: kết nối OK, nhưng ${j.ktv_thieu_ma.length} KTV chưa gắn mã.`)
        else notify?.('success', `${tgt}: kết nối OK, cả ${j.ktv_total} KTV đã gắn mã.`)
      } else {
        notify?.('error', j.error || 'Không kiểm tra được')
      }
    } catch {
      notify?.('error', 'Lỗi kết nối!')
    } finally {
      setChecking(false)
    }
  }

  // Danh sách các tháng có trong dữ liệu (mới nhất trước) cho bộ lọc tháng
  const monthOptions = useMemo(() => {
    const set = new Set<string>()
    for (const d of all) {
      if (d.tu_ngay?.length >= 7) set.add(d.tu_ngay.slice(0, 7))
      if (d.den_ngay?.length >= 7) set.add(d.den_ngay.slice(0, 7))
    }
    return [...set].sort((a, b) => b.localeCompare(a))
  }, [all])

  const filteredAll = useMemo(() => {
    const q = normSearch(search.trim())
    return all.filter(d => {
      if (filter !== 'all' && d.trang_thai !== filter) return false
      if (monthFilter) {
        const startYm = d.tu_ngay.slice(0, 7)
        const endYm = d.den_ngay.slice(0, 7)
        if (monthFilter < startYm || monthFilter > endYm) return false
      }
      if (q) {
        const hay = normSearch(
          [
            d.soct_users?.full_name || '',
            d.nguoi_duyet?.full_name || '',
            d.ly_do || '',
            d.ghi_chu_duyet || '',
            LOAI_LABEL[d.loai] || '',
            fmtDmy(d.tu_ngay),
            fmtDmy(d.den_ngay),
          ].join(' ')
        )
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [all, filter, monthFilter, search])

  const totalApprovedDays = useMemo(
    () => filteredAll.filter(d => d.trang_thai === 'da_duyet').reduce((sum, d) => sum + (Number(d.so_ngay) || 0), 0),
    [filteredAll]
  )

  const toggleSort = (c: typeof sortCol) => {
    if (sortCol === c) setSortAsc(a => !a)
    else { setSortCol(c); setSortAsc(c !== 'tu_ngay') }
  }

  const sortedAll = useMemo(() => {
    const list = [...filteredAll]
    list.sort((a, b) => {
      let cmp = 0
      if (sortCol === 'nhan_su') cmp = compareVi(a.soct_users?.full_name || '', b.soct_users?.full_name || '')
      else if (sortCol === 'loai') cmp = compareVi(LOAI_LABEL[a.loai] || a.loai, LOAI_LABEL[b.loai] || b.loai)
      else if (sortCol === 'tu_ngay') cmp = (a.tu_ngay || '').localeCompare(b.tu_ngay || '')
      else if (sortCol === 'so_ngay') cmp = (Number(a.so_ngay) || 0) - (Number(b.so_ngay) || 0)
      else if (sortCol === 'trang_thai') cmp = compareVi(TT_LABEL[a.trang_thai] || a.trang_thai, TT_LABEL[b.trang_thai] || b.trang_thai)
      else cmp = compareVi(a.nguoi_duyet?.full_name || '', b.nguoi_duyet?.full_name || '')
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filteredAll, sortCol, sortAsc])

  const paged = usePaged(sortedAll, 'nghi-phep-all')
  const hasFilters = filter !== 'all' || monthFilter !== '' || search.trim() !== ''

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-semibold text-slate-700">
          Đơn chờ duyệt {pending.length > 0 && <span className="ml-1 text-rose-600">({pending.length})</span>}
        </h3>
        <div className="flex items-center gap-1.5 flex-wrap">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setAssignOpen(true)}
                className="h-9 px-2.5 gap-1.5 text-xs font-medium inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                title="Phân công người duyệt nghỉ phép cho từng nhân sự"
              >
                <Users className="w-4 h-4 text-blue-600" />
                <span>Phân công duyệt</span>
              </button>
              <button
                type="button"
                onClick={doCheck}
                disabled={checking}
                className="h-9 px-2.5 gap-1.5 text-xs font-medium inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40"
                title="Kiểm tra kết nối app Chấm công (đích, phản hồi, KTV thiếu mã)"
              >
                <PlugZap className={`w-4 h-4 ${checking ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">Kiểm tra</span>
              </button>
              <button
                type="button"
                onClick={doSync}
                disabled={syncing}
                className="h-9 px-2.5 gap-1.5 text-xs font-medium inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 disabled:opacity-40"
                title="Đồng bộ nghỉ phép đã duyệt từ đầu năm / 90 ngày gần nhất sang app Chấm công"
              >
                <UploadCloud className={`w-4 h-4 ${syncing ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{syncing ? 'Đang đồng bộ…' : 'Đồng bộ CC'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void fetchData()}
            className="h-9 px-3 gap-1.5 text-xs font-medium inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
            title="Tải lại"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
          </button>
        </div>
      </div>

      {checkRes && (() => {
        const ok = checkRes.target !== 'none' && checkRes.reachable && (checkRes.ktv_thieu_ma?.length || 0) === 0
        const warn = checkRes.target !== 'none' && checkRes.reachable && (checkRes.ktv_thieu_ma?.length || 0) > 0
        const tone = ok
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : warn
            ? 'bg-amber-50 border-amber-200 text-amber-800'
            : 'bg-rose-50 border-rose-200 text-rose-800'
        return (
          <div className={`rounded-xl border p-3 text-xs ${tone} flex items-start justify-between gap-2`}>
            <div className="space-y-1">
              <div className="font-semibold">
                Đích: {TARGET_LABEL[checkRes.target] || checkRes.target} ·{' '}
                {checkRes.target === 'none'
                  ? 'chưa cấu hình'
                  : checkRes.reachable
                    ? 'kết nối OK'
                    : `kết nối LỖI${checkRes.ping_err ? ` (${checkRes.ping_err})` : ''}`}
              </div>
              {checkRes.target !== 'none' &&
                ((checkRes.ktv_thieu_ma?.length || 0) === 0 ? (
                  <div>Cả {checkRes.ktv_total} KTV đang hoạt động đã gắn mã chấm công.</div>
                ) : (
                  <div>
                    {checkRes.ktv_thieu_ma.length}/{checkRes.ktv_total} KTV <b>chưa gắn mã</b>:{' '}
                    {checkRes.ktv_thieu_ma.join(', ')}
                  </div>
                ))}
            </div>
            <button
              type="button"
              onClick={() => setCheckRes(null)}
              className="shrink-0 text-current/60 hover:text-current"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )
      })()}

      {/* ĐƠN CHỜ DUYỆT: giữ dạng thẻ để duyệt nhanh 1 chạm */}
      {loading && pending.length === 0 && all.length === 0 ? (
        <div className="text-center text-sm text-slate-400 py-8">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
          Đang tải đơn nghỉ phép...
        </div>
      ) : pending.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-5 text-center text-sm text-slate-400">
          Không có đơn nào chờ duyệt.
        </div>
      ) : (
        <div className="space-y-2.5">
          {pending.map(d => (
            <PendingRow
              key={d.id}
              d={d}
              isAdmin={isAdmin}
              busy={busy === d.id}
              onApprove={id => void decide(id, 'duyet')}
              onOpenReject={item => {
                setReject(item)
                setRejectReason('')
              }}
              onOpenDelete={item => setDel(item)}
            />
          ))}
        </div>
      )}

      {/* TOÀN BỘ ĐƠN NGHỈ: bảng gọn trên desktop + thẻ trên mobile, có lọc & phân trang */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-slate-700">
              Toàn bộ đơn nghỉ ({filteredAll.length}
              {filteredAll.length !== all.length ? `/${all.length}` : ''})
            </h3>
            {totalApprovedDays > 0 && (
              <span className="text-xs text-slate-500">
                · Đã duyệt: <span className="font-medium text-emerald-700">{fmtDays(totalApprovedDays)} ngày</span>
              </span>
            )}
          </div>
          <div className="flex gap-1 bg-slate-100 p-1 rounded-lg">
            {FILTERS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs transition ${
                  filter === k
                    ? 'bg-white text-emerald-700 font-semibold shadow-sm ring-1 ring-emerald-300'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 font-medium'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Thanh tìm kiếm & lọc tháng */}
        <div className="flex items-center gap-2 flex-wrap">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm tên KTV, lý do, người duyệt…"
            className="w-full sm:w-64"
          />
          <select
            value={monthFilter}
            onChange={e => setMonthFilter(e.target.value)}
            className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white text-slate-700 outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
            aria-label="Lọc theo tháng"
          >
            <option value="">Tất cả tháng</option>
            {monthOptions.map(ym => {
              const [y, m] = ym.split('-')
              return (
                <option key={ym} value={ym}>
                  Tháng {m}/{y}
                </option>
              )
            })}
          </select>
          <ClearFilters
            show={hasFilters}
            onClear={() => {
              setFilter('all')
              setMonthFilter('')
              setSearch('')
            }}
          />
        </div>

        {filteredAll.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-slate-400">
            Không có đơn nào khớp bộ lọc.
          </div>
        ) : (
          <>
            {/* BẢNG GỌN CHO DESKTOP (md+) */}
            <div className="hidden md:block bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 font-semibold select-none">
                    <tr>
                      <th onClick={() => toggleSort('nhan_su')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 ${sortCol === 'nhan_su' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Nhân sự {sortCol === 'nhan_su' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      <th onClick={() => toggleSort('loai')} className={`px-3 py-2.5 w-28 cursor-pointer hover:bg-slate-100 ${sortCol === 'loai' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Loại {sortCol === 'loai' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      <th onClick={() => toggleSort('tu_ngay')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 ${sortCol === 'tu_ngay' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Thời gian nghỉ {sortCol === 'tu_ngay' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      <th onClick={() => toggleSort('so_ngay')} className={`px-3 py-2.5 text-right w-20 cursor-pointer hover:bg-slate-100 ${sortCol === 'so_ngay' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Số ngày {sortCol === 'so_ngay' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      <th className="px-3 py-2.5">Lý do / Ghi chú</th>
                      <th onClick={() => toggleSort('trang_thai')} className={`px-3 py-2.5 w-28 cursor-pointer hover:bg-slate-100 ${sortCol === 'trang_thai' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Trạng thái {sortCol === 'trang_thai' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      <th onClick={() => toggleSort('nguoi_duyet')} className={`px-3 py-2.5 w-44 cursor-pointer hover:bg-slate-100 ${sortCol === 'nguoi_duyet' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <span className="inline-flex items-center gap-1">Người duyệt {sortCol === 'nguoi_duyet' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}</span>
                      </th>
                      {isAdmin && <th className="px-3 py-2.5 text-right w-16">Xóa</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {paged.pageItems.map(d => {
                      const decidedText = fmtDecidedVN(d.decided_at)
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/70 align-top">
                          <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                            {d.soct_users?.full_name || '—'}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${loaiBadge(d.loai)}`}>
                              {LOAI_LABEL[d.loai]}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                            {moTaKhoang(d.tu_ngay, d.den_ngay, d.buoi)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium text-slate-700 tabular-nums whitespace-nowrap">
                            {fmtDays(d.so_ngay)}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 max-w-xs">
                            {d.ly_do ? <div className="line-clamp-2">{d.ly_do}</div> : <span className="text-slate-300">—</span>}
                            {d.ghi_chu_duyet && (
                              <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                                Ghi chú: {d.ghi_chu_duyet}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${ttBadge(d.trang_thai)}`}>
                              {TT_LABEL[d.trang_thai] || d.trang_thai}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {d.trang_thai === 'cho_duyet' ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <>
                                <div className="font-medium text-slate-700">{d.nguoi_duyet?.full_name || '—'}</div>
                                {decidedText && <div className="text-[11px] text-slate-400 tabular-nums">{decidedText}</div>}
                              </>
                            )}
                          </td>
                          {isAdmin && (
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setDel(d)}
                                disabled={busy === d.id}
                                title="Xóa đơn nghỉ (đơn đã duyệt sẽ gỡ luôn ngày P bên Chấm công)"
                                className="p-1.5 rounded-md text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {paged.pageCount > 1 && (
                <div className="px-3 py-2 border-t border-slate-100 bg-slate-50/40">
                  <Pagination
                    page={paged.page}
                    pageCount={paged.pageCount}
                    total={paged.total}
                    perPage={paged.perPage}
                    onPage={paged.setPage}
                    onPerPage={paged.setPerPage}
                    unit="đơn"
                  />
                </div>
              )}
            </div>

            {/* THẺ CHO MOBILE (< md, gồm cả /m) */}
            <div className="md:hidden space-y-2">
              {paged.pageItems.map(d => (
                <DonCard
                  key={d.id}
                  d={d}
                  isAdmin={isAdmin}
                  busy={busy === d.id}
                  onOpenDelete={item => setDel(item)}
                />
              ))}
              {paged.pageCount > 1 && (
                <div className="pt-1">
                  <Pagination
                    page={paged.page}
                    pageCount={paged.pageCount}
                    total={paged.total}
                    perPage={paged.perPage}
                    onPage={paged.setPage}
                    onPerPage={paged.setPerPage}
                    unit="đơn"
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Modal từ chối */}
      {reject && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="text-base font-semibold text-rose-600 flex items-center gap-2">
                <X className="w-5 h-5" /> Từ chối đơn nghỉ
              </h3>
              <p className="text-sm text-slate-600">
                {reject.soct_users?.full_name} — {LOAI_LABEL[reject.loai]}:{' '}
                {moTaKhoang(reject.tu_ngay, reject.den_ngay, reject.buoi)}
              </p>
              <textarea
                rows={3}
                className="w-full p-3 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-rose-400 outline-none"
                placeholder="Lý do từ chối (gửi cho người đăng ký, không bắt buộc)"
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
              />
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setReject(null)}
                className="px-3 h-9 rounded-lg border border-slate-200 text-slate-600 text-sm"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = reject
                  setReject(null)
                  void decide(d.id, 'tu_choi', rejectReason.trim() || undefined)
                }}
                className="px-3 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal XÓA đơn (admin) */}
      {del && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="text-base font-semibold text-rose-600 flex items-center gap-2">
                <Trash2 className="w-5 h-5" /> Xóa đơn nghỉ
              </h3>
              <p className="text-sm text-slate-600">
                {del.soct_users?.full_name} — {LOAI_LABEL[del.loai]}:{' '}
                {moTaKhoang(del.tu_ngay, del.den_ngay, del.buoi)}
              </p>
              {del.trang_thai === 'da_duyet' && (
                <p className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded px-3 py-2 leading-snug">
                  Đơn này <b>đã duyệt</b> — xóa sẽ <b>gỡ luôn ngày nghỉ (P)</b> bên app Chấm công. Không hoàn tác được.
                </p>
              )}
              <p className="text-xs text-slate-400">Hệ thống sẽ báo Telegram cho người đăng ký.</p>
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDel(null)}
                className="px-3 h-9 rounded-lg border border-slate-200 text-slate-600 text-sm"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = del
                  setDel(null)
                  void doDelete(d)
                }}
                className="px-3 h-9 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        <PhanCongDuyetModal
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          onSaved={() => void fetchData()}
          notify={notify}
        />
      )}

      {confirmNode}
    </div>
  )
}
