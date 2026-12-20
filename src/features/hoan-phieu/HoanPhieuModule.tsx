'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardList, AlertTriangle, Users, Send, ClipboardCheck, Loader2, RefreshCw } from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialog'
import { JOBS_TOPIC, JOBS_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { useSession } from '@/features/_shell/SessionProvider'
import { StatCard, StatRow, DataTable, type Column, Card, DateText, SearchInput, fmtDate } from '@/ui'
import { listPhieuCung, togglePhieu, submitAllPhieu, remindPhieu, type PhieuCungRow } from './api'

// Tính số ngày tồn theo lịch giờ Việt Nam (tránh lệch 1 ngày quanh mốc 0h UTC).
function daysOfVN(ngayISO: string): number {
  const todayStr = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
  const t0 = Date.parse(`${todayStr}T00:00:00Z`)
  const t1 = Date.parse(`${String(ngayISO || '').slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return 0
  return Math.max(0, Math.floor((t0 - t1) / 86400000))
}

export function HoanPhieuModule({ notify }: { notify: (type: 'success' | 'error', msg: string) => void }) {
  const { user, config } = useSession()
  const role = user?.role || ''
  const nguongNgay = parseInt(config.phieu_cung_canh_bao_ngay || '3', 10) || 3
  const { confirm, confirmNode } = useConfirm()

  const [list, setList] = useState<PhieuCungRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [fKtv, setFKtv] = useState('')
  const [fChuaNop, setFChuaNop] = useState(true)
  const [busy, setBusy] = useState<'remind' | 'all' | null>(null)
  const [busyRowId, setBusyRowId] = useState<string | null>(null)

  // Chống đua request khi người dùng đổi bộ lọc/tìm kiếm liên tục
  const loadSeq = useRef(0)
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const seq = ++loadSeq.current
    try {
      const data = await listPhieuCung({ report: search, chuaNop: fChuaNop })
      if (seq !== loadSeq.current) return
      setList(data)
    } catch (e: unknown) {
      if (seq !== loadSeq.current) return
      const msg = e instanceof Error ? e.message : 'Lỗi tải danh sách'
      if (msg !== 'UNAUTH') notify('error', msg)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [notify, search, fChuaNop])

  // Lần đầu tải có spinner; đổi ô tìm hoặc tick "Chỉ chưa nộp" -> nạp lại ngầm có debounce
  const firstRef = useRef(true)
  useEffect(() => {
    const first = firstRef.current
    const t = setTimeout(() => {
      load(!first)
      firstRef.current = false
    }, first ? 0 : 250)
    return () => clearTimeout(t)
  }, [load])
  useRealtimeRefetch(JOBS_TOPIC, JOBS_EVENT, () => load(true), true, 0)

  const ktvs = useMemo(
    () => Array.from(new Map(list.filter(r => r.ktv_id).map(r => [r.ktv_id!, r.soct_users?.full_name || '—'])).entries()),
    [list]
  )
  const chuaNop = useMemo(() => list.filter(r => !r.da_nop_phieu), [list])
  const quaHan = useMemo(() => chuaNop.filter(r => daysOfVN(r.ngay) >= nguongNgay), [chuaNop, nguongNgay])
  const ktvNo = useMemo(() => new Set(chuaNop.filter(r => r.ktv_id).map(r => r.ktv_id)).size, [chuaNop])

  // Đang tìm số phiếu -> BỎ QUA "chỉ chưa nộp" để tra ra cả phiếu đã nộp.
  const searching = !!search.trim()
  const filtered = useMemo(
    () =>
      list.filter(r => {
        if (fChuaNop && !searching && r.da_nop_phieu) return false
        if (fKtv === 'none' && r.ktv_id) return false
        if (fKtv && fKtv !== 'none' && r.ktv_id !== fKtv) return false
        return true
      }),
    [list, fChuaNop, fKtv, searching]
  )

  const selectedKtvId = fKtv && fKtv !== 'none' ? fKtv : undefined
  const selectedKtvName = selectedKtvId ? ktvs.find(([id]) => id === selectedKtvId)?.[1] || 'KTV' : ''
  const selectedKtvUnreturned = selectedKtvId ? chuaNop.filter(r => r.ktv_id === selectedKtvId).length : 0

  const filterActive = searching || !!fKtv || !fChuaNop
  const clearAll = () => {
    setSearch('')
    setFKtv('')
    setFChuaNop(true)
  }

  const toggle = async (r: PhieuCungRow) => {
    if (busyRowId) return
    if (r.da_nop_phieu) {
      const ok = await confirm(`Bỏ đánh dấu ĐÃ NỘP cho phiếu ${r.report || ''} (đưa lại danh sách chưa nộp)?`, {
        confirmLabel: 'Bỏ đánh dấu nộp',
        danger: false,
      })
      if (!ok) return
    }
    setBusyRowId(r.id)
    try {
      await togglePhieu(r.id, !r.da_nop_phieu)
      await load(true)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi cập nhật')
    } finally {
      setBusyRowId(null)
    }
  }

  const remind = async () => {
    const confirmMsg = selectedKtvId
      ? `Gửi tin nhắn Telegram nhắc riêng ${selectedKtvName} nộp ${selectedKtvUnreturned} phiếu cứng?`
      : `Gửi tin nhắn Telegram nhắc toàn bộ ${ktvNo} KTV còn nợ phiếu cứng?`
    const ok = await confirm(confirmMsg, { confirmLabel: 'Gửi nhắc Telegram', danger: false })
    if (!ok) return

    setBusy('remind')
    try {
      const r = await remindPhieu(selectedKtvId)
      if (r.message) {
        notify('success', r.message)
      } else if (r.sent > 0) {
        notify('success', `Đã nhắc ${r.sent} KTV qua Telegram${r.skipped ? ` (bỏ qua/lỗi ${r.skipped})` : ''}.`)
      } else {
        notify('error', `Không gửi được tin nhắc nào${r.skipped ? ` (${r.skipped} KTV chưa liên kết Telegram hoặc lỗi gửi)` : ''}.`)
      }
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi gửi nhắc')
    } finally {
      setBusy(null)
    }
  }

  const submitAll = async () => {
    if (!(await confirm(`Đánh dấu ĐÃ NỘP cho toàn bộ ${chuaNop.length} phiếu chưa nộp?`, { confirmLabel: 'Nộp tất cả', danger: false }))) return
    setBusy('all')
    try {
      const n = await submitAllPhieu()
      notify('success', `Đã đánh dấu nộp ${n} phiếu.`)
      await load(true)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi')
    } finally {
      setBusy(null)
    }
  }

  const columns: Column<PhieuCungRow>[] = [
    { key: 'ngay', header: 'Ngày', sortValue: r => r.ngay, tdClassName: 'whitespace-nowrap', render: r => <DateText value={r.ngay} /> },
    { key: 'report', header: 'Số phiếu', sortValue: r => r.report || '', render: r => <span className="font-medium text-slate-800">{r.report || '—'}</span> },
    { key: 'khach', header: 'Khách hàng', sortValue: r => r.soct_khach_hang?.ten_khach_hang || '', render: r => r.soct_khach_hang?.ten_khach_hang || '—' },
    { key: 'loai', header: 'Loại việc', sortValue: r => r.loai_cong_viec, render: r => r.loai_cong_viec },
    { key: 'ktv', header: 'KTV', sortValue: r => r.soct_users?.full_name || '', render: r => r.soct_users?.full_name || <span className="text-amber-600 italic">Chưa giao</span> },
    {
      key: 'ton',
      header: 'Tồn (ngày)',
      align: 'center',
      sortValue: r => (r.da_nop_phieu ? -1 : daysOfVN(r.ngay)),
      render: r => {
        const d = daysOfVN(r.ngay)
        const tre = !r.da_nop_phieu && d >= nguongNgay
        return <span className={`font-semibold ${tre ? 'text-red-600' : 'text-slate-500'}`}>{r.da_nop_phieu ? '—' : `${d}${tre ? ' ⚠️' : ''}`}</span>
      },
    },
    {
      key: 'nop',
      header: 'Đã nộp',
      align: 'center',
      sortValue: r => (r.da_nop_phieu ? 1 : 0),
      render: r => {
        const rowBusy = busyRowId === r.id
        return r.da_nop_phieu ? (
          <button
            onClick={() => toggle(r)}
            disabled={rowBusy}
            className="inline-block whitespace-nowrap px-2 py-0.5 rounded-full t2 font-semibold border bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 disabled:opacity-50"
            title={r.ngay_nop_phieu ? `Đã nộp ngày ${fmtDate(r.ngay_nop_phieu)} — bấm để bỏ đánh dấu` : 'Bấm để bỏ đánh dấu nộp'}
          >
            {rowBusy ? '…' : 'Đã nộp'}
          </button>
        ) : (
          <button
            onClick={() => toggle(r)}
            disabled={rowBusy}
            className="inline-block whitespace-nowrap px-2 py-0.5 rounded-full t2 font-semibold border bg-slate-100 text-slate-500 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 disabled:opacity-50"
          >
            {rowBusy ? '…' : 'Đánh dấu nộp'}
          </button>
        )
      },
    },
  ]

  const selCls = 'h-9 pl-2.5 pr-7 min-w-[148px] text-xs rounded-md border border-slate-200 bg-white outline-none focus:border-blue-500 whitespace-nowrap'
  const canRemind = selectedKtvId ? selectedKtvUnreturned > 0 : ktvNo > 0

  return (
    <div className="space-y-4">
      <StatRow>
        <StatCard label="Chưa nộp" value={chuaNop.length.toLocaleString('vi-VN')} sub="phiếu cần thu" tone="blue" icon={ClipboardList} />
        <StatCard label="Quá hạn" value={quaHan.length.toLocaleString('vi-VN')} sub={`tồn ≥ ${nguongNgay} ngày`} tone="rose" icon={AlertTriangle} />
        <StatCard label="KTV còn nợ" value={ktvNo.toLocaleString('vi-VN')} sub="kỹ thuật viên" tone="amber" icon={Users} />
      </StatRow>

      <Card>
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Tìm số phiếu..." className="w-full sm:w-56" />
          <select value={fKtv} onChange={e => setFKtv(e.target.value)} className={selCls}>
            <option value="">KTV: Tất cả</option>
            <option value="none">Chưa giao</option>
            {ktvs.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <label
            className={`flex items-center gap-1.5 text-xs select-none ${searching ? 'text-slate-400 cursor-not-allowed' : 'text-slate-600 cursor-pointer'}`}
            title={searching ? 'Đang tìm số phiếu nên bỏ qua bộ lọc này' : 'Bỏ tick để xem thêm phiếu đã nộp trong 60 ngày gần nhất'}
          >
            <input
              type="checkbox"
              checked={fChuaNop && !searching}
              disabled={searching}
              onChange={e => setFChuaNop(e.target.checked)}
              className="w-4 h-4 accent-blue-600 disabled:opacity-50"
            />{' '}
            Chỉ chưa nộp
          </label>
          {filterActive && (
            <button onClick={clearAll} className="text-xs text-rose-600 hover:underline font-medium">
              Bỏ lọc
            </button>
          )}
          <span className="text-xs text-slate-500 ml-auto whitespace-nowrap">{filtered.length} phiếu</span>
          {role === 'admin' && (
            <button
              onClick={submitAll}
              disabled={busy === 'all' || chuaNop.length === 0}
              title="Nộp toàn bộ phiếu chưa nộp"
              className="h-9 px-3 rounded-md border border-emerald-300 text-emerald-700 text-xs font-medium hover:bg-emerald-50 disabled:opacity-50 flex items-center gap-1.5"
            >
              {busy === 'all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardCheck className="w-4 h-4" />} Nộp toàn bộ
            </button>
          )}
          <button
            onClick={remind}
            disabled={busy === 'remind' || !canRemind}
            title={selectedKtvId ? `Nhắc riêng ${selectedKtvName} qua Telegram` : 'Nhắc tất cả KTV còn nợ phiếu qua Telegram'}
            className="h-9 px-3 rounded-md border border-slate-200 text-slate-600 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            {busy === 'remind' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {selectedKtvId ? `Nhắc ${selectedKtvName}` : 'Nhắc KTV'}
          </button>
        </div>
        <DataTable
          columns={columns}
          rows={filtered}
          rowKey={r => r.id}
          loading={loading}
          loadingText="Đang tải phiếu..."
          defaultSort={{ key: 'ngay', asc: false }}
          empty="Không có phiếu."
        />
      </Card>
      {confirmNode}
    </div>
  )
}
