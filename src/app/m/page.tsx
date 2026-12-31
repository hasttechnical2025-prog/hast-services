"use client"

import { useState, useEffect, useMemo } from "react"
import Link from "next/link"
import { Activity, Printer, QrCode, ClipboardList, FileText, Boxes, AlertTriangle, Home, CalendarCheck, Users, MapPin, X, RefreshCw, Palmtree, LayoutGrid, ChevronLeft, ChevronRight, Clock, Plus, Pencil, Trash2, Bell, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import DateField from "@/components/DateField"
import { useConfirm } from "@/components/ConfirmDialog"
import { SearchInput, useDirtyState } from "@/ui"
import { isSameDirtyValue, normDirtyText } from "@/lib/dirty-state"
import AccountSettings from "@/components/AccountSettings"
import AccountSheet from "@/components/AccountSheet"
import AdminMobileConsole from "@/components/AdminMobileConsole"
import NghiPhepDuyet from "@/components/NghiPhepDuyet"
import LamTiepBanner from "@/components/LamTiepBanner"
import { useRealtimeRefetch } from "@/lib/useRealtime"
import { LEAVE_TOPIC, LEAVE_EVENT, DEPLOY_TOPIC, DATA_EVENT } from "@/lib/realtime"
import { fmtThoiLuong } from "@/lib/thoi-gian"
import { thuVN, fmtNgayVN, khoangGio, type OtRow } from "@/lib/ot"
import { evaluateKtvLeaveOnDate, type KtvLeaveLite } from "@/lib/nghi-phep"
import { phieuTaoChip, PHIEU_TAO_TONE } from "@/lib/phieu-tao"
import { haptic } from "@/lib/haptic"
import type { Job } from "@/features/giao-viec/types"
import type { SharedCustomer, SharedUser, DanhMucItem } from "@/features/_shell/SharedDataProvider"

const JOBS_TOPIC = "soct_jobs"
const JOBS_EVENT = "changed"

type User = { id: string, full_name: string, role: string }

const OFFICE_ROLES = ['admin', 'tech_admin'] // bản mobile chỉ cho admin + tech_admin
// Giao việc mobile KHÔNG phát sinh vật tư -> bỏ Giao mực / Thay vật tư
const EXCLUDE_LOAI = ['Giao mực', 'Thay vật tư']
const DEFAULT_LOAI = ['Lắp máy', 'Sửa máy', 'Bảo trì', 'Bảo hành', 'Hỗ trợ thầu', 'Hỗ trợ đại lý', 'Khiếu nại', 'Kiểm tra', 'Khác']

const fmtDate = (s: string) => { if (!s) return ''; const d = new Date(s); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` }

export default function OfficeMobile() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [tab, setTab] = useState<'viec' | 'giao' | 'them'>('viec')
  const [themView, setThemView] = useState<'menu' | 'nghi' | 'kho_thue' | 'ot'>('menu')
  const [leaveCount, setLeaveCount] = useState(0)
  const [canCounter, setCanCounter] = useState(false)
  const [canDeploy, setCanDeploy] = useState(false)
  const [deployCount, setDeployCount] = useState(0)
  const [showSettings, setShowSettings] = useState(false)
  const [showAccount, setShowAccount] = useState(false)
  const [notif, setNotif] = useState<{ type: 'success' | 'error', msg: string } | null>(null)
  const notify = (type: 'success' | 'error', msg: string) => { setNotif({ type, msg }); setTimeout(() => setNotif(null), 4000) }

  const [loginForm, setLoginForm] = useState({ username: "", password: "" })
  const [loginLoading, setLoginLoading] = useState(false)

  const [customers, setCustomers] = useState<SharedCustomer[]>([])
  const [technicians, setTechnicians] = useState<SharedUser[]>([])
  const [loaiOptions, setLoaiOptions] = useState<string[]>(DEFAULT_LOAI.filter(l => !EXCLUDE_LOAI.includes(l)))

  const fetchData = async () => {
    try {
      const [c, u, d] = await Promise.all([
        fetch('/api/admin/khach-hang'), fetch('/api/admin/users'), fetch('/api/admin/danh-muc'),
      ])
      const cj = await c.json(); if (cj.data) setCustomers(cj.data)
      const uj = await u.json(); if (uj.data) setTechnicians(uj.data)
      const dj = await d.json()
      const dm: DanhMucItem[] = Array.isArray(dj.data) ? dj.data : []
      const list = dm.filter(x => x.nhom === 'loai_cong_viec' && x.active !== false).sort((a, b) => a.thu_tu - b.thu_tu).map(x => x.gia_tri)
      setLoaiOptions((list.length ? list : DEFAULT_LOAI).filter((l: string) => !EXCLUDE_LOAI.includes(l)))
    } catch { notify('error', 'Không tải được dữ liệu') }
  }

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/auth/me')
        if (res.ok) {
          const { data } = await res.json()
          if (data.role === 'ktv') { window.location.href = '/ktv'; return }
          if (OFFICE_ROLES.includes(data.role)) {
            setUser(data)
            if (data.role !== 'admin') fetchData()
          }
          else setDenied(true)
        }
      } catch { /* chưa đăng nhập */ } finally { setLoading(false) }
    })()
  }, [])

  // Badge số đơn nghỉ chờ duyệt (realtime qua broadcast soct_leave)
  const fetchLeaveCount = async () => {
    try { const r = await fetch('/api/admin/nghi-phep?count=1'); const j = await r.json(); if (r.ok) setLeaveCount(j.count || 0) } catch { /* bỏ qua */ }
  }
  useEffect(() => { if (user && user.role !== 'admin') fetchLeaveCount() }, [user]) // eslint-disable-line react-hooks/exhaustive-deps
  const fetchDeployStatus = async () => {
    try {
      const r = await fetch('/api/deploy/me', { cache: 'no-store' })
      if (!r.ok) { setCanDeploy(false); setDeployCount(0); return }
      const j = await r.json()
      const p = j?.data?.permissions
      const ok = Boolean(p && (p.createSession || p.viewAllSessions || p.editMachineName || p.exportCsv || p.closeSession))
      setCanDeploy(ok)
      setDeployCount(ok ? (Number(j?.data?.activeSessionCount) || 0) : 0)
    } catch {
      setCanDeploy(false)
      setDeployCount(0)
    }
  }
  useEffect(() => {
    if (!user || user.role === 'admin') { setCanCounter(false); setCanDeploy(false); setDeployCount(0); return }
    let cancelled = false
    fetch('/api/counter/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!cancelled) setCanCounter(Boolean(j?.data?.permissions?.viewCounters)) })
      .catch(() => { if (!cancelled) setCanCounter(false) })
    void fetchDeployStatus()
    return () => { cancelled = true }
  }, [user])
  useRealtimeRefetch(LEAVE_TOPIC, LEAVE_EVENT, () => fetchLeaveCount(), Boolean(user && user.role !== 'admin'))
  useRealtimeRefetch(DEPLOY_TOPIC, DATA_EVENT, () => fetchDeployStatus(), Boolean(user && user.role !== 'admin'))

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault(); setLoginLoading(true)
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(loginForm) })
      const j = await res.json()
      if (!res.ok) { notify('error', j.error || 'Đăng nhập thất bại'); return }
      if (!OFFICE_ROLES.includes(j.data.role)) {
        notify('error', 'Bản mobile chỉ dành cho Admin / Tech Admin.')
        await fetch('/api/auth/logout', { method: 'POST' })
        return
      }
      setUser(j.data); setDenied(false); if (j.data.role !== 'admin') fetchData()
    } catch { notify('error', 'Lỗi kết nối') } finally { setLoginLoading(false) }
  }

  const logout = async () => { await fetch('/api/auth/logout', { method: 'POST' }); window.location.href = '/' }

  const banner = notif && (
    <div className={`fixed top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg shadow text-sm font-medium ${notif.type === 'success' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'}`}>{notif.msg}</div>
  )

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Đang tải...</div>

  if (denied) return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center gap-3">
      <p className="text-slate-700 font-semibold">Bản mobile chỉ dành cho Admin / Tech Admin.</p>
      <Button variant="outline" onClick={logout}>Đăng xuất</Button>
    </div>
  )

  if (!user) return (
    <main className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
      {banner}
      <form onSubmit={handleLogin} data-allow-enter className="w-full max-w-sm bg-white p-6 rounded-xl shadow-sm border border-slate-200 space-y-4">
        <button type="button" onClick={() => { window.location.href = '/' }} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600" title="Về màn hình chọn vai trò">
          <Home className="w-4 h-4" /> Trang chủ
        </button>
        <div className="text-center">
          <h1 className="text-lg font-bold text-slate-800">HAST · Office Mobile</h1>
          <p className="text-xs text-slate-400">Đăng nhập (Admin / Tech Admin)</p>
        </div>
        <Input required placeholder="Tên đăng nhập" value={loginForm.username} onChange={e => setLoginForm({ ...loginForm, username: e.target.value })} />
        <Input required type="password" placeholder="Mật khẩu" value={loginForm.password} onChange={e => setLoginForm({ ...loginForm, password: e.target.value })} />
        <Button type="submit" disabled={loginLoading} className="w-full h-11 font-semibold">{loginLoading ? 'Đang xác thực...' : 'Đăng nhập'}</Button>
        <p className="text-[11px] text-slate-400 text-center">Đăng nhập vân tay / Face ID ở màn hình chọn vai trò (trang chủ).</p>
      </form>
    </main>
  )

  if (user.role === 'admin') {
    return (
      <>
        {banner}
        <AdminMobileConsole user={user} notify={notify} onLogout={logout} />
      </>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {banner}
      <header className="bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between sticky top-0 z-30">
        <div>
          <p className="text-[11px] text-slate-400">Office Mobile · <span className="uppercase">{user.role}</span></p>
          <h1 className="font-bold text-slate-800 text-sm">{user.full_name}</h1>
        </div>
        {/* Chạm avatar → tấm trượt tài khoản (Chuyển vai trò / Cài đặt / Đăng xuất). */}
        <button onClick={() => setShowAccount(true)} title="Tài khoản" className="w-9 h-9 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-semibold text-sm shrink-0">
          {(user.full_name || '?').trim().split(/\s+/).slice(-2).map(w => w[0] || '').join('').toUpperCase() || '?'}
        </button>
      </header>
      {showSettings && <AccountSettings notify={(m, ok) => notify(ok ? 'success' : 'error', m)} onClose={() => setShowSettings(false)} />}
      {showAccount && <AccountSheet accent="blue" notify={(m, ok) => notify(ok ? 'success' : 'error', m)}
        onSettings={() => { setShowAccount(false); setShowSettings(true) }}
        onLock={user.role === 'admin' ? () => { window.location.href = '/khoa' } : undefined}
        onLogout={logout} onClose={() => setShowAccount(false)} />}

      <main className="flex-1 px-4 pt-4 pb-24 max-w-md mx-auto w-full">
        {tab === 'viec' && (
          <div className="space-y-3">
            <LamTiepBanner showNotification={notify} />
            <ViecHomNay isAdmin={user.role === 'admin'} notify={notify} customers={customers} technicians={technicians} loaiOptions={loaiOptions} />
          </div>
        )}

        {tab === 'giao' && (
          <GiaoViecMobile customers={customers} technicians={technicians} loaiOptions={loaiOptions} notify={notify} />
        )}

        {tab === 'them' && (
          themView === 'nghi' ? (
            <div className="space-y-3">
              <button onClick={() => setThemView('menu')} className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ChevronLeft className="w-4 h-4" /> Thêm</button>
              <NghiPhepDuyet notify={notify} onPending={setLeaveCount} isAdmin={user?.role === 'admin'} />
            </div>
          ) : themView === 'ot' ? (
            <div className="space-y-3">
              <button onClick={() => setThemView('menu')} className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ChevronLeft className="w-4 h-4" /> Thêm</button>
              <OtMobile notify={notify} />
            </div>
          ) : themView === 'kho_thue' ? (
            <div className="space-y-3">
              <button onClick={() => setThemView('menu')} className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ChevronLeft className="w-4 h-4" /> Thêm</button>
              <KhoThueMobile notify={notify} />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quản lý
                </div>
                <button onClick={() => setThemView('nghi')} className="w-full bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
                  <Palmtree className="w-6 h-6 text-emerald-600 shrink-0" />
                  <div className="flex-1">
                    <div className="font-semibold text-slate-800 text-sm">Nghỉ phép {leaveCount > 0 && <span className="ml-1 text-[11px] bg-rose-500 text-white px-1.5 py-0.5 rounded-full">{leaveCount}</span>}</div>
                    <div className="text-xs text-slate-500">Duyệt đơn nghỉ phép / ốm của KTV</div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-300" />
                </button>
                <button onClick={() => setThemView('ot')} className="w-full bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
                  <Clock className="w-6 h-6 text-indigo-600 shrink-0" />
                  <div className="flex-1">
                    <div className="font-semibold text-slate-800 text-sm">Làm thêm giờ (OT)</div>
                    <div className="text-xs text-slate-500">Ghi ca OT cho KTV · xem theo tháng</div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-300" />
                </button>
                <button onClick={() => setThemView('kho_thue')} className="w-full bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
                  <Boxes className="w-6 h-6 text-blue-600 shrink-0" />
                  <div className="flex-1">
                    <div className="font-semibold text-slate-800 text-sm">Kho máy thuê</div>
                    <div className="text-xs text-slate-500">Xem tồn máy thuê / CPC</div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-300" />
                </button>
              </div>

              {(canCounter || canDeploy) && (
                <div className="space-y-2">
                  <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Tech Tools
                  </div>
                  {canCounter && (
                    <Link href="/counter/m" className="w-full bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
                      <Activity className="w-6 h-6 text-violet-600 shrink-0" />
                      <div className="flex-1">
                        <div className="font-semibold text-slate-800 text-sm">Đọc Counter tự động</div>
                        <div className="text-xs text-slate-500">Theo dõi sản lượng · chốt số · duyệt Agent từ xa</div>
                      </div>
                      <ChevronRight className="w-5 h-5 text-slate-300" />
                    </Link>
                  )}
                  {canDeploy && (
                    <Link href="/deploy" className="w-full bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3 hover:bg-slate-50 transition text-left">
                      <Printer className="w-6 h-6 text-blue-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-slate-800 text-sm">Triển khai In &amp; Scan SMB</div>
                        <div className="text-xs text-slate-500">Tạo &amp; theo dõi phiên cài in/scan · xuất CSV</div>
                      </div>
                      {deployCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-bold shrink-0">
                          {deployCount} phiên
                        </span>
                      )}
                      <ChevronRight className="w-5 h-5 text-slate-300 shrink-0" />
                    </Link>
                  )}
                </div>
              )}
            </div>
          )
        )}
      </main>

      <nav className="bg-white border-t border-slate-200 grid grid-cols-3 sticky bottom-0 z-30 pb-[env(safe-area-inset-bottom)]">
        {([['viec', 'Việc hôm nay', CalendarCheck], ['giao', 'Giao việc', ClipboardList], ['them', 'Thêm', LayoutGrid]] as const).map(([k, label, Icon]) => (
          <button key={k} onClick={() => { setTab(k); if (k === 'them') setThemView('menu') }} className={`relative py-2.5 flex flex-col items-center gap-0.5 text-[11px] font-medium ${tab === k ? 'text-blue-600' : 'text-slate-400'}`}>
            <Icon className="w-5 h-5" />
            {k === 'them' && (leaveCount + deployCount) > 0 && (
              <span className="absolute top-1 right-1/2 translate-x-4 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">{leaveCount + deployCount}</span>
            )}
            <span className="text-center leading-tight">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

// ── Tab Việc hôm nay (chỉ xem — nắm việc khi đi hiện trường) ────────────
const STATUS_ORDER = ['Chờ nhận', 'Đã nhận', 'Đang làm', 'Chưa hoàn thành', 'Hoàn thành']
const statusOf = (j: Job) => (j.ktv_id ? (j.ket_qua || 'Đã nhận') : 'Chờ nhận')
const statusBadge = (s: string) =>
  s === 'Hoàn thành' ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
    : s === 'Đang làm' ? 'bg-blue-50 text-blue-700 border-blue-100'
      : s === 'Chưa hoàn thành' ? 'bg-amber-50 text-amber-700 border-amber-100'
        : s === 'Đã nhận' ? 'bg-violet-50 text-violet-700 border-violet-100'
          : 'bg-slate-100 text-slate-600 border-slate-200'
const norm = (s: unknown) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')

function ViecHomNay({ isAdmin, notify, customers, technicians, loaiOptions }: {
  isAdmin: boolean,
  notify: (t: 'success' | 'error', m: string) => void,
  customers: SharedCustomer[], technicians: SharedUser[], loaiOptions: string[],
}) {
  const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })()
  const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState("")
  const [groupBy, setGroupBy] = useState<'status' | 'ktv'>('status')
  const [detail, setDetail] = useState<Job | null>(null)
  const [editing, setEditing] = useState<Job | null>(null)
  const [busyDel, setBusyDel] = useState(false)
  const [nhacLuc, setNhacLuc] = useState<Record<string, number>>({})
  const { confirm, confirmNode } = useConfirm()

  // Xóa phiếu (chỉ admin trên mobile). Server tự chặn tech_admin xóa phiếu đã vào việc.
  const handleDelete = async (job: Job) => {
    const ten = job.soct_khach_hang?.ten_khach_hang || '(không rõ khách)'
    if (!(await confirm(`Xóa phiếu "${ten}" · ${job.loai_cong_viec}${job.report ? ` · phiếu ${job.report}` : ''}? Không thể hoàn tác.`, { confirmLabel: 'Xóa', danger: true }))) return
    setBusyDel(true)
    try {
      const res = await fetch(`/api/admin/cong-viec?id=${job.id}`, { method: 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { haptic([10, 40, 10]); notify('success', 'Đã xóa phiếu.'); setDetail(null); fetchJobs() }
      else notify('error', j.error || 'Không xóa được phiếu')
    } catch { notify('error', 'Lỗi kết nối') } finally { setBusyDel(false) }
  }

  // ── Thao tác khẩn (admin) — dùng chung API với PC ──
  // Đưa "Đang làm" → "Đã nhận" (KTV lỡ bấm Đang làm). Xóa mốc bắt đầu.
  const handleRevert = async (job: Job) => {
    if (!(await confirm(`Đưa phiếu${job.ma_may ? ` (máy ${job.ma_may})` : ''} về "Đã nhận"?\nMốc bắt đầu bị xóa, thời gian xử lý tính lại từ đầu.`, { confirmLabel: 'Về Đã nhận' }))) return
    try {
      const res = await fetch('/api/admin/cong-viec', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: job.id, revertDangLam: true }) })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { haptic([10, 40, 10]); notify('success', 'Đã đưa về "Đã nhận".'); setDetail(null); fetchJobs() }
      else notify('error', j.error || 'Lỗi')
    } catch { notify('error', 'Lỗi kết nối') }
  }

  // Chuyển "Chưa hoàn thành" → "Hoàn thành" (VD khách từ chối nhận hàng). Kho sẽ trừ vật tư.
  const handleComplete = async (job: Job) => {
    const coVatTu = Array.isArray(job.soct_chi_tiet_vat_tu) && job.soct_chi_tiet_vat_tu.length > 0
    const warn = coVatTu ? '\n\n⚠️ Kho sẽ TRỪ vật tư trên phiếu. Khách trả hàng thì xử lý "Trả về kho" trên PC.' : ''
    if (!(await confirm(`Chuyển phiếu${job.ma_may ? ` (máy ${job.ma_may})` : ''} sang "Hoàn thành"?${warn}`, { confirmLabel: 'Chuyển Hoàn thành' }))) return
    try {
      const res = await fetch('/api/admin/cong-viec', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: job.id, chuyenHoanThanh: true }) })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { haptic([10, 40, 10]); notify('success', 'Đã chuyển sang "Hoàn thành".'); setDetail(null); fetchJobs() }
      else notify('error', j.error || 'Lỗi')
    } catch { notify('error', 'Lỗi kết nối') }
  }

  // Nhắc KTV cập nhật trạng thái qua Telegram. Server khóa 30' (429); client làm mờ nút lạc quan.
  const ktvCoTele = (ktvId?: string | null) => !!ktvId && !!technicians.find(u => u.id === ktvId)?.telegram_id
  const vuaNhac = (id: string) => (nhacLuc[id] || 0) > Date.now() - 30 * 60000
  const handleRemind = async (job: Job) => {
    const ten = job.soct_users?.full_name || 'KTV'
    const khach = job.soct_khach_hang?.ten_khach_hang || 'khách hàng'
    if (!(await confirm(`Nhắc ${ten} cập nhật trạng thái phiếu ở "${khach}" qua Telegram?`, { confirmLabel: 'Gửi nhắc' }))) return
    try {
      const res = await fetch('/api/admin/cong-viec/nhac-trang-thai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: job.id }) })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { notify('error', j.error || 'Không gửi được'); if (res.status === 429) setNhacLuc(p => ({ ...p, [job.id]: Date.now() })); return }
      setNhacLuc(p => ({ ...p, [job.id]: Date.now() })); haptic([10, 40, 10])
      notify('success', `Đã nhắc ${j.ktv || ten} qua Telegram.`)
    } catch { notify('error', 'Lỗi kết nối') }
  }

  const fetchJobs = async () => {
    try {
      const res = await fetch(`/api/admin/cong-viec?date=${today}`)
      const j = await res.json()
      if (Array.isArray(j.data)) setJobs(j.data)
    } catch { /* giữ danh sách cũ nếu lỗi mạng */ } finally { setLoading(false) }
  }
  useEffect(() => { fetchJobs() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Realtime "tự lành": KTV nhận/đổi trạng thái -> tự cập nhật (+ poll 30s dự phòng khi tab hiển thị)
  useRealtimeRefetch(JOBS_TOPIC, JOBS_EVENT, () => fetchJobs(), true, 60000)

  const counts = useMemo(() => {
    let choNhan = 0, dangLam = 0, xong = 0
    for (const j of jobs) {
      const s = statusOf(j)
      if (s === 'Chờ nhận') choNhan++
      else if (s === 'Hoàn thành') xong++
      else dangLam++
    }
    return { tong: jobs.length, choNhan, dangLam, xong }
  }, [jobs])

  const filtered = useMemo(() => {
    const nq = norm(q.trim())
    if (!nq) return jobs
    return jobs.filter(j => norm(j.ma_may).includes(nq) || norm(j.soct_khach_hang?.ten_khach_hang).includes(nq))
  }, [jobs, q])

  const groups = useMemo(() => {
    if (groupBy === 'status') {
      return STATUS_ORDER
        .map(s => ({ key: s, items: filtered.filter(j => statusOf(j) === s) }))
        .filter(g => g.items.length > 0)
    }
    const byKtv = new Map<string, { key: string, items: Job[] }>()
    for (const j of filtered) {
      const name = j.ktv_id ? (j.soct_users?.full_name || 'KTV') : '⏳ Chưa ai nhận'
      if (!byKtv.has(name)) byKtv.set(name, { key: name, items: [] })
      byKtv.get(name)!.items.push(j)
    }
    // "Chưa ai nhận" lên đầu, còn lại theo tên
    return Array.from(byKtv.values()).sort((a, b) =>
      a.key.startsWith('⏳') ? -1 : b.key.startsWith('⏳') ? 1 : a.key.localeCompare(b.key, 'vi'))
  }, [filtered, groupBy])

  return (
    <div className="space-y-3">
      {/* Thẻ tổng hợp */}
      <div className="grid grid-cols-4 gap-2">
        {([['Tổng', counts.tong, 'text-slate-700'], ['Chưa nhận', counts.choNhan, 'text-slate-500'], ['Đang làm', counts.dangLam, 'text-blue-600'], ['Đã xong', counts.xong, 'text-emerald-600']] as const).map(([label, val, cls]) => (
          <div key={label} className="bg-white rounded-xl border border-slate-200 p-2 text-center">
            <div className={`text-xl font-bold ${cls}`}>{val}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">{label}</div>
          </div>
        ))}
      </div>

      {/* Tìm kiếm + đổi cách nhóm */}
      <div className="flex items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="Tìm mã máy / khách hàng" className="flex-1" />
        <button
          onClick={() => setGroupBy(g => g === 'status' ? 'ktv' : 'status')}
          className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 flex items-center gap-1.5 shrink-0"
        >
          {groupBy === 'status' ? <><Users className="w-4 h-4" /> Theo KTV</> : <><CalendarCheck className="w-4 h-4" /> Theo trạng thái</>}
        </button>
        <button onClick={fetchJobs} className="h-9 w-9 rounded-lg border border-slate-200 bg-white text-slate-500 flex items-center justify-center shrink-0" title="Làm mới">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {loading ? (
        <div className="text-center text-sm text-slate-400 py-10">Đang tải…</div>
      ) : jobs.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-400">Hôm nay chưa có việc nào.</div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-400">Không tìm thấy việc khớp.</div>
      ) : (
        groups.map(g => (
          <div key={g.key} className="space-y-2">
            <div className="flex items-center gap-2 px-0.5">
              <span className={`text-xs font-bold ${groupBy === 'status' ? 'text-slate-600' : 'text-slate-700'}`}>{g.key}</span>
              <span className="text-[11px] text-slate-400">({g.items.length})</span>
              <div className="flex-1 border-t border-slate-100" />
            </div>
            {g.items.map(j => {
              const s = statusOf(j)
              return (
                <button key={j.id} onClick={() => setDetail(j)} className="w-full text-left bg-white rounded-xl border border-slate-200 p-3 active:bg-slate-50">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-slate-800 text-sm leading-snug">{j.soct_khach_hang?.ten_khach_hang || '(Không rõ khách)'}</div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border shrink-0 ${statusBadge(s)}`}>{s}</span>
                  </div>
                  {(j.soct_khach_hang?.vi_tri_dat_may || j.soct_khach_hang?.dia_chi) && (
                    <div className="flex items-start gap-1 text-[11px] text-slate-400 mt-1">
                      <MapPin className="w-3 h-3 mt-0.5 shrink-0" /><span className="line-clamp-1">{j.soct_khach_hang.vi_tri_dat_may || j.soct_khach_hang.dia_chi}</span>
                    </div>
                  )}
                  <div className="text-xs text-slate-500 mt-1.5">
                    <span className="font-medium text-slate-600">{j.ma_may || '—'}</span>{j.soct_khach_hang?.model ? <span className="text-slate-400"> · {j.soct_khach_hang.model}</span> : ''} · {j.loai_cong_viec}
                    {j.report && <> · <span className="text-slate-400">Phiếu {j.report}</span></>}
                  </div>
                  <div className="text-[11px] mt-1">
                    {j.ktv_id
                      ? <span className="text-slate-500">KTV: <span className="font-medium text-slate-700">{j.soct_users?.full_name || '—'}</span>{j.ktv2?.full_name ? ` + ${j.ktv2.full_name}` : ''}</span>
                      : <span className="text-amber-600 font-medium">Chưa ai nhận</span>}
                  </div>
                  {(() => {
                    const chip = phieuTaoChip(j.created_at, j.ngay, j.so_lan_cuon, j.ket_qua)
                    return chip ? <div className={`mt-1 inline-block text-[10px] font-medium border rounded px-1.5 py-0.5 ${PHIEU_TAO_TONE[chip.tone]}`} title={chip.title}>{chip.label}</div> : null
                  })()}
                </button>
              )
            })}
          </div>
        ))
      )}

      {detail && (
        <JobDetailSheet
          job={detail}
          isAdmin={isAdmin}
          busyDel={busyDel}
          remindDisabled={!ktvCoTele(detail.ktv_id) || vuaNhac(detail.id)}
          remindHint={!ktvCoTele(detail.ktv_id) ? 'KTV chưa liên kết Telegram' : vuaNhac(detail.id) ? 'Vừa nhắc — thử lại sau 30 phút' : ''}
          onEdit={() => { setEditing(detail); setDetail(null) }}
          onDelete={() => handleDelete(detail)}
          onRevert={() => handleRevert(detail)}
          onComplete={() => handleComplete(detail)}
          onRemind={() => handleRemind(detail)}
          onClose={() => setDetail(null)}
        />
      )}
      {editing && (
        <JobEditSheet
          job={editing}
          customers={customers}
          technicians={technicians}
          loaiOptions={loaiOptions}
          notify={notify}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); fetchJobs() }}
        />
      )}
      {confirmNode}
    </div>
  )
}

// Chi tiết 1 việc — trượt lên từ đáy. Admin có thêm thao tác khẩn + Sửa / Xóa ở chân tấm.
function JobDetailSheet({ job, isAdmin, busyDel, remindDisabled, remindHint, onEdit, onDelete, onRevert, onComplete, onRemind, onClose }: {
  job: Job, isAdmin: boolean, busyDel: boolean, remindDisabled: boolean, remindHint: string,
  onEdit: () => void, onDelete: () => void, onRevert: () => void, onComplete: () => void, onRemind: () => void, onClose: () => void,
}) {
  const s = statusOf(job)
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white w-full max-w-md rounded-t-2xl p-4 space-y-3 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-bold text-slate-800">{job.soct_khach_hang?.ten_khach_hang || '(Không rõ khách)'}</div>
            <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-1.5">
              {fmtDate(job.ngay)}
              {(() => {
                const chip = phieuTaoChip(job.created_at, job.ngay, job.so_lan_cuon, job.ket_qua)
                return chip ? <span className={`text-[10px] font-medium border rounded px-1.5 py-0.5 ${PHIEU_TAO_TONE[chip.tone]}`} title={chip.title}>{chip.label}</span> : null
              })()}
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 p-1"><X className="w-5 h-5" /></button>
        </div>
        <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold border ${statusBadge(s)}`}>{s}</span>

        <dl className="text-sm space-y-2 pt-1">
          {(job.soct_khach_hang?.vi_tri_dat_may || job.soct_khach_hang?.dia_chi) && <Row label="Địa chỉ" value={job.soct_khach_hang?.vi_tri_dat_may || job.soct_khach_hang?.dia_chi || ''} />}
          <Row label="Mã máy" value={job.ma_may || '—'} />
          {job.soct_khach_hang?.model && <Row label="Model" value={job.soct_khach_hang.model} />}
          <Row label="Loại việc" value={job.loai_cong_viec || '—'} />
          <Row label="KTV phụ trách" value={job.ktv_id ? `${job.soct_users?.full_name || '—'}${job.ktv2?.full_name ? ' + ' + job.ktv2.full_name : ''}` : 'Chưa ai nhận'} />
          {job.report && <Row label="Số phiếu" value={job.report} />}
          {job.so_phut_xu_ly ? <Row label="TG xử lý" value={fmtThoiLuong(job.so_phut_xu_ly)} /> : null}
          {(job.km !== null && job.km !== undefined) && <Row label="Số km" value={String(job.km)} />}
          {job.ghi_chu && <Row label="Ghi chú VP" value={job.ghi_chu} />}
        </dl>

        {Array.isArray(job.soct_chi_tiet_vat_tu) && job.soct_chi_tiet_vat_tu.length > 0 && (
          <div className="pt-1">
            <div className="text-xs font-semibold text-slate-500 mb-1">Vật tư mang đi</div>
            <ul className="space-y-1">
              {job.soct_chi_tiet_vat_tu.map(v => (
                <li key={v.id} className="text-sm text-slate-700 flex justify-between gap-2">
                  <span>{v.soct_kho_hang?.ten_hang || v.ma_hang}</span>
                  <span className="text-slate-400 shrink-0">SL {v.so_luong}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {isAdmin && (
          <div className="space-y-2 pt-2 border-t border-slate-100">
            {/* Thao tác khẩn theo trạng thái — dùng chung API với PC */}
            {(s === 'Đã nhận' || s === 'Đang làm') && job.ktv_id && (
              <button onClick={onRemind} disabled={remindDisabled} title={remindHint}
                className="w-full h-11 rounded-lg border border-violet-300 bg-white text-violet-700 font-semibold text-sm flex items-center justify-center gap-1.5 active:bg-violet-50 disabled:opacity-40 disabled:cursor-not-allowed">
                <Bell className="w-4 h-4" /> {remindDisabled && remindHint ? remindHint : 'Nhắc KTV qua Telegram'}
              </button>
            )}
            {s === 'Đang làm' && (
              <button onClick={onRevert} className="w-full h-11 rounded-lg border border-amber-300 bg-white text-amber-700 font-semibold text-sm flex items-center justify-center gap-1.5 active:bg-amber-50">
                <ChevronLeft className="w-4 h-4" /> Đưa về "Đã nhận"
              </button>
            )}
            {s === 'Chưa hoàn thành' && (
              <button onClick={onComplete} className="w-full h-11 rounded-lg border border-emerald-300 bg-white text-emerald-700 font-semibold text-sm flex items-center justify-center gap-1.5 active:bg-emerald-50">
                <CheckCircle2 className="w-4 h-4" /> Chuyển sang "Hoàn thành"
              </button>
            )}
            {/* Sửa · Xóa */}
            <div className="flex gap-2">
              <button onClick={onEdit} className="flex-1 h-11 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-sm flex items-center justify-center gap-1.5 active:bg-slate-50">
                <Pencil className="w-4 h-4" /> Sửa phiếu
              </button>
              <button onClick={onDelete} disabled={busyDel} className="flex-1 h-11 rounded-lg border border-rose-300 bg-white text-rose-600 font-semibold text-sm flex items-center justify-center gap-1.5 active:bg-rose-50 disabled:opacity-50">
                <Trash2 className="w-4 h-4" /> {busyDel ? 'Đang xóa…' : 'Xóa phiếu'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string, value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="text-slate-400 w-28 shrink-0">{label}</dt>
      <dd className="text-slate-700 flex-1">{value}</dd>
    </div>
  )
}

// Sửa phiếu (admin) — tấm trượt lên từ đáy. Chỉ sửa các trường "tin nhắn/giao việc":
// khách·mã máy, loại việc, KTV, ngày, km, ghi chú. Vật tư / miễn phí / số HĐ / số lượng được
// GIỮ NGUYÊN (round-trip) vì nhánh edit ở server xóa-ghi-lại toàn bộ vật tư theo payload —
// nếu không gửi lại sẽ MẤT vật tư và reset luồng hóa đơn. Mobile không nhập vật tư.
function JobEditSheet({ job, customers, technicians, loaiOptions, notify, onClose, onSaved }: {
  job: Job, customers: SharedCustomer[], technicians: SharedUser[], loaiOptions: string[],
  notify: (t: 'success' | 'error', m: string) => void,
  onClose: () => void, onSaved: () => void,
}) {
  const [form, setForm] = useState({
    ma_may: job.ma_may || "",
    id_khach_hang: job.id_khach_hang || "",
    loai_cong_viec: job.loai_cong_viec || (loaiOptions[0] || ''),
    ktv_id: job.ktv_id || "",
    ktv2_id: job.ktv2_id || "",
    ngay: job.ngay || "",
    km: (job.km === null || job.km === undefined) ? "" : String(job.km),
    ghi_chu: job.ghi_chu || "",
  })
  const [q, setQ] = useState("")
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const normJobMobile = (f: typeof form) => {
    const kmRaw = f.km.trim()
    const kmNum = kmRaw === '' ? null : Number(kmRaw)
    return {
      ma_may: normDirtyText(f.ma_may),
      id_khach_hang: normDirtyText(f.id_khach_hang),
      loai_cong_viec: normDirtyText(f.loai_cong_viec),
      ktv_id: normDirtyText(f.ktv_id),
      ktv2_id: normDirtyText(f.ktv2_id),
      ngay: normDirtyText(f.ngay),
      km: kmNum !== null && Number.isFinite(kmNum) ? kmNum : kmRaw,
      ghi_chu: normDirtyText(f.ghi_chu),
    }
  }
  const [initialJobSnap] = useState(() => normJobMobile(form))
  const isJobDirty = !isSameDirtyValue(initialJobSnap, normJobMobile(form))

  const ktvs = technicians.filter(t => t.role === 'ktv')
  const selected = customers.find(c => c.id === form.id_khach_hang)
  const qq = q.trim().toLowerCase()
  const results = (qq
    ? customers.filter(c => `${c.ten_khach_hang || ''} ${c.ma_may || ''} ${c.dia_chi || ''} ${c.model || ''}`.toLowerCase().includes(qq))
    : customers).slice(0, 25)
  const pick = (c: SharedCustomer) => { setForm(f => ({ ...f, id_khach_hang: c.id, ma_may: c.ma_may || f.ma_may })); setOpen(false); setQ("") }

  // Tên khách hiện tại (phiếu có thể trỏ khách không còn trong danh sách nạp) — ưu tiên embed.
  const curName = selected
    ? `${selected.ten_khach_hang}${selected.ma_may ? ` — ${selected.ma_may}` : ''}`
    : (job.soct_khach_hang?.ten_khach_hang ? `${job.soct_khach_hang.ten_khach_hang}${job.ma_may ? ` — ${job.ma_may}` : ''}` : "")

  const submit = async () => {
    if (!isJobDirty) return
    if (!form.id_khach_hang) return notify('error', 'Chọn khách hàng / mã máy')
    if (!form.loai_cong_viec) return notify('error', 'Chọn loại việc')
    if (form.loai_cong_viec.trim() === 'Khác' && !form.ghi_chu.trim()) return notify('error', 'Loại việc "Khác" bắt buộc nhập Ghi chú để nêu rõ công việc.')
    setSaving(true)
    try {
      // Round-trip vật tư NGUYÊN TRẠNG để không mất dòng và không chạm luồng hóa đơn.
      const vat_tu = (Array.isArray(job.soct_chi_tiet_vat_tu) ? job.soct_chi_tiet_vat_tu : [])
        .map(v => ({ ma_hang: v.ma_hang, so_luong: v.so_luong, don_gia: v.don_gia, vat: v.vat, hoa_don: v.hoa_don }))
      const res = await fetch('/api/admin/cong-viec', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          edit: true, id: job.id,
          ngay: form.ngay || job.ngay,
          ma_may: form.ma_may || null,
          id_khach_hang: form.id_khach_hang,
          loai_cong_viec: form.loai_cong_viec,
          ktv_id: form.ktv_id || null,
          ktv2_id: form.ktv2_id || null,
          ghi_chu: form.ghi_chu || null,
          km: form.km.trim() === '' ? null : Number(form.km),
          // Giữ nguyên các trường mobile không sửa (tránh reset ngầm):
          so_luong: job.so_luong ?? 1,
          report: job.report || null,
          mien_phi: !!job.mien_phi,
          vat_tu,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { notify('error', j.error || 'Không lưu được phiếu'); return }
      haptic([10, 40, 10])
      notify('success', 'Đã lưu phiếu.')
      onSaved()
    } catch { notify('error', 'Lỗi kết nối') } finally { setSaving(false) }
  }

  const hasVatTu = Array.isArray(job.soct_chi_tiet_vat_tu) && job.soct_chi_tiet_vat_tu.length > 0

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40">
      <div className="bg-white w-full max-w-md rounded-t-2xl p-4 space-y-3 max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-bold text-slate-800">Sửa phiếu giao việc</h3>
          <button onClick={onClose} className="text-slate-400 p-1"><X className="w-5 h-5" /></button>
        </div>

        {hasVatTu && (
          <p className="text-[11px] text-amber-600 bg-amber-50 border border-amber-100 rounded px-2 py-1">
            Phiếu có <b>{job.soct_chi_tiet_vat_tu?.length} dòng vật tư</b> — bản mobile giữ nguyên, không sửa vật tư. Cần đổi vật tư → lập/sửa trên máy tính.
          </p>
        )}

        {/* Khách hàng / Mã máy */}
        <div className="space-y-1 relative">
          <label className="text-xs font-semibold text-slate-600">Khách hàng / Mã máy <span className="text-red-500">*</span></label>
          <Input
            placeholder="Gõ tên khách / mã máy / địa chỉ..."
            value={open ? q : curName}
            onFocus={() => { setOpen(true); setQ("") }}
            onBlur={() => setTimeout(() => setOpen(false), 200)}
            onChange={e => { setQ(e.target.value); setOpen(true) }}
            className="bg-white"
          />
          {open && (
            <div className="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg">
              {results.length === 0 ? (
                <div className="px-3 py-2 text-sm text-slate-400">Không tìm thấy.</div>
              ) : results.map(c => (
                <button type="button" key={c.id} onMouseDown={e => { e.preventDefault(); pick(c) }} className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50">
                  <div className="font-medium text-slate-700 truncate">{c.ten_khach_hang}</div>
                  <div className="text-[11px] text-slate-400 flex gap-2 flex-wrap">{c.ma_may && <span className="font-mono">Mã: {c.ma_may}</span>}{c.dia_chi && <span className="truncate">· {c.dia_chi}</span>}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Loại việc + Ngày */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Loại việc <span className="text-red-500">*</span></label>
            <select value={form.loai_cong_viec} onChange={e => setForm({ ...form, loai_cong_viec: e.target.value })} className="w-full h-10 px-2 rounded-md border border-slate-200 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500">
              {/* Giữ cả giá trị hiện tại nếu không còn trong danh mục */}
              {(loaiOptions.includes(form.loai_cong_viec) ? loaiOptions : [form.loai_cong_viec, ...loaiOptions]).map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Ngày</label>
            <DateField value={form.ngay} onChange={v => setForm({ ...form, ngay: v })} heightClass="h-10" className="w-full" />
          </div>
        </div>

        {/* KTV chính + kèm */}
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">KTV chính</label>
            <select value={form.ktv_id} onChange={e => setForm({ ...form, ktv_id: e.target.value, ktv2_id: e.target.value === form.ktv2_id ? "" : form.ktv2_id })} className="w-full h-10 px-2 rounded-md border border-slate-200 text-sm bg-white outline-none">
              <option value="">— Chưa giao —</option>
              {ktvs.map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">KTV kèm</label>
            <select value={form.ktv2_id} onChange={e => setForm({ ...form, ktv2_id: e.target.value })} disabled={!form.ktv_id} className="w-full h-10 px-2 rounded-md border border-slate-200 text-sm bg-white outline-none disabled:bg-slate-100">
              <option value="">— Không —</option>
              {ktvs.filter(t => t.id !== form.ktv_id).map(t => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
          </div>
        </div>

        {/* Số km */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Số km (công tác phí)</label>
          <Input type="number" inputMode="numeric" min={0} value={form.km} onChange={e => setForm({ ...form, km: e.target.value })} placeholder="Để trống nếu không tính" className="bg-white" />
        </div>

        {/* Ghi chú */}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Ghi chú {form.loai_cong_viec.trim() === 'Khác' && <span className="text-rose-600">* (bắt buộc với "Khác")</span>}</label>
          <textarea rows={2} value={form.ghi_chu} onChange={e => setForm({ ...form, ghi_chu: e.target.value })} placeholder="Ghi chú cho KTV..." className={`w-full p-2.5 rounded-md border text-sm outline-none focus:ring-2 focus:ring-blue-500 ${form.loai_cong_viec.trim() === 'Khác' && !form.ghi_chu.trim() ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'}`} />
        </div>

        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 h-11 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold text-sm active:bg-slate-50">Hủy</button>
          <Button onClick={submit} disabled={saving || !isJobDirty} className="flex-1 h-11 font-semibold">{saving ? 'Đang lưu…' : 'Lưu phiếu'}</Button>
        </div>
      </div>
    </div>
  )
}

// ── Tab Giao việc mới (không phát sinh vật tư) ──────────────────────────
function GiaoViecMobile({ customers, technicians, loaiOptions, notify }: {
  customers: SharedCustomer[], technicians: SharedUser[], loaiOptions: string[], notify: (t: 'success' | 'error', m: string) => void
}) {
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().split('T')[0]
  const emptyForm = () => ({ ma_may: "", id_khach_hang: "", loai_cong_viec: loaiOptions[0] || '', ktv_id: "", ktv2_id: "", ghi_chu: "" })
  const [form, setForm] = useState(emptyForm())
  const [leavesToday, setLeavesToday] = useState<KtvLeaveLite[]>([])

  useEffect(() => {
    let alive = true
    fetch(`/api/admin/nghi-phep?ngay=${encodeURIComponent(today)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => { if (alive) setLeavesToday(Array.isArray(j?.data) ? j.data : []) })
      .catch(() => { if (alive) setLeavesToday([]) })
    return () => { alive = false }
  }, [today])

  // Danh mục nạp xong: nếu loại việc đang chọn không còn trong danh sách -> nhảy về lựa chọn đầu.
  // Tránh <select> hiển thị option đầu nhưng state giữ giá trị cũ -> lưu sai loại việc.
  useEffect(() => {
    if (loaiOptions.length === 0) return
    if (!loaiOptions.includes(form.loai_cong_viec)) setForm(f => ({ ...f, loai_cong_viec: loaiOptions[0] }))
  }, [loaiOptions]) // eslint-disable-line react-hooks/exhaustive-deps
  const [q, setQ] = useState("")
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const ktvOptions = useMemo(() => {
    const rank = (s: string) =>
      s === 'none' ? 0 : s === 'pending' ? 1 : s === 'approved_half' ? 2 : 3
    return technicians
      .filter((t) => t.role === 'ktv' && t.is_active !== false)
      .map((t) => ({ user: t, leave: evaluateKtvLeaveOnDate(leavesToday, today, t.id) }))
      .sort((a, b) => rank(a.leave.status) - rank(b.leave.status))
  }, [technicians, leavesToday, today])
  const selected = customers.find(c => c.id === form.id_khach_hang)
  const qq = q.trim().toLowerCase()
  const results = (qq
    ? customers.filter(c => `${c.ten_khach_hang || ''} ${c.ma_may || ''} ${c.dia_chi || ''} ${c.model || ''}`.toLowerCase().includes(qq))
    : customers).slice(0, 25)

  const pick = (c: SharedCustomer) => { setForm(f => ({ ...f, id_khach_hang: c.id, ma_may: c.ma_may || f.ma_may })); setOpen(false); setQ("") }

  const submit = async () => {
    if (!form.id_khach_hang) return notify('error', 'Chọn khách hàng / mã máy')
    if (!form.loai_cong_viec) return notify('error', 'Chọn loại việc')
    if (form.loai_cong_viec.trim() === 'Khác' && !form.ghi_chu.trim()) return notify('error', 'Loại việc "Khác" bắt buộc nhập Ghi chú để nêu rõ công việc.')
    setSaving(true)
    try {
      const res = await fetch('/api/admin/cong-viec', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ngay: today, ma_may: form.ma_may || null, id_khach_hang: form.id_khach_hang,
          loai_cong_viec: form.loai_cong_viec, ktv_id: form.ktv_id || null, ktv2_id: form.ktv2_id || null,
          ghi_chu: form.ghi_chu || null, km: 0, so_luong: 1, vat_tu: [],
        }),
      })
      const j = await res.json()
      if (!res.ok) { notify('error', j.error || 'Không tạo được phiếu'); return }
      haptic([10, 40, 10])
      notify('success', form.ktv_id ? 'Đã giao việc cho KTV.' : 'Đã tạo việc (chờ nhận).')
      setForm(emptyForm())
    } catch { notify('error', 'Lỗi kết nối') } finally { setSaving(false) }
  }

  return (
    <div className="space-y-3">
    <button onClick={() => { window.location.href = '/admin/scan' }}
      className="w-full h-12 rounded-xl bg-blue-600 text-white font-semibold flex items-center justify-center gap-2 shadow-sm active:bg-blue-700">
      <QrCode className="w-5 h-5" /> Quét QR giao bảo trì hàng loạt
    </button>
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-slate-800">Giao việc mới</h2>
        <span className="text-xs text-slate-400">Ngày: <b className="text-slate-600">{fmtDate(today)}</b></span>
      </div>
      <p className="text-[11px] text-amber-600 bg-amber-50 border border-amber-100 rounded px-2 py-1">Bản mobile giao việc <b>không phát sinh vật tư</b>. Việc cần vật tư → lập phiếu trên máy tính.</p>

      {/* Khách hàng / Mã máy */}
      <div className="space-y-1 relative">
        <label className="text-xs font-semibold text-slate-600">Khách hàng / Mã máy <span className="text-red-500">*</span></label>
        <Input
          placeholder="Gõ tên khách / mã máy / địa chỉ..."
          value={open ? q : (selected ? `${selected.ten_khach_hang}${selected.ma_may ? ` — ${selected.ma_may}` : ''}` : "")}
          onFocus={() => { setOpen(true); setQ("") }}
          onBlur={() => setTimeout(() => setOpen(false), 200)}
          onChange={e => { setQ(e.target.value); setOpen(true) }}
          className="bg-white"
        />
        {open && (
          <div className="absolute z-40 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg">
            {results.length === 0 ? (
              <div className="px-3 py-2 text-sm text-slate-400">Không tìm thấy.</div>
            ) : results.map(c => (
              <button type="button" key={c.id} onMouseDown={e => { e.preventDefault(); pick(c) }} className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50">
                <div className="font-medium text-slate-700 truncate">{c.ten_khach_hang}</div>
                <div className="text-[11px] text-slate-400 flex gap-2 flex-wrap">{c.ma_may && <span className="font-mono">Mã: {c.ma_may}</span>}{c.dia_chi && <span className="truncate">· {c.dia_chi}</span>}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Loại việc */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-slate-600">Loại công việc <span className="text-red-500">*</span></label>
        <select value={form.loai_cong_viec} onChange={e => setForm({ ...form, loai_cong_viec: e.target.value })} className="w-full h-10 px-3 rounded-md border border-slate-200 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500">
          {loaiOptions.map(l => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>

      {/* KTV chính + kèm */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">KTV chính</label>
          <select value={form.ktv_id} onChange={e => setForm({ ...form, ktv_id: e.target.value, ktv2_id: e.target.value === form.ktv2_id ? "" : form.ktv2_id })} className="w-full h-10 px-2 rounded-md border border-slate-200 text-sm bg-white outline-none">
            <option value="">— Chưa giao —</option>
            {ktvOptions.map(({ user: t, leave }) => (
              <option key={t.id} value={t.id} disabled={leave.blocked}>
                {t.full_name}{leave.label ? ` (${leave.label})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">KTV kèm</label>
          <select value={form.ktv2_id} onChange={e => setForm({ ...form, ktv2_id: e.target.value })} disabled={!form.ktv_id} className="w-full h-10 px-2 rounded-md border border-slate-200 text-sm bg-white outline-none disabled:bg-slate-100">
            <option value="">— Không —</option>
            {ktvOptions.filter(({ user: t }) => t.id !== form.ktv_id).map(({ user: t, leave }) => (
              <option key={t.id} value={t.id} disabled={leave.blocked}>
                {t.full_name}{leave.label ? ` (${leave.label})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Ghi chú */}
      <div className="space-y-1">
        <label className="text-xs font-semibold text-slate-600">Ghi chú {form.loai_cong_viec.trim() === 'Khác' && <span className="text-rose-600">* (bắt buộc với "Khác")</span>}</label>
        <textarea rows={2} value={form.ghi_chu} onChange={e => setForm({ ...form, ghi_chu: e.target.value })} placeholder={form.loai_cong_viec.trim() === 'Khác' ? 'Nêu rõ công việc cụ thể...' : 'Ghi chú cho KTV...'} className={`w-full p-2.5 rounded-md border text-sm outline-none focus:ring-2 focus:ring-blue-500 ${form.loai_cong_viec.trim() === 'Khác' && !form.ghi_chu.trim() ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'}`} />
      </div>

      <Button onClick={submit} disabled={saving} className="w-full h-11 font-semibold">{saving ? 'Đang giao...' : 'Giao việc'}</Button>
    </div>
    </div>
  )
}

// ── OT (Làm thêm giờ) trong "Thêm": ghi/sửa/xóa ca OT cho KTV, xem theo tháng ──
// Nhẹ hơn desktop: KHÔNG nhập Excel (admin/PC), KHÔNG xuất .docx/CSV (làm trên PC).
// API /api/admin/ot chặn bằng quyền tab quan_ly.lam_them_gio + role admin/tech_admin.
const otYmNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
const otThangLabel = (ym: string) => { const [y, m] = ym.split('-'); return `Tháng ${m}/${y}` }
type OtForm = { id?: string; nhan_vien_id: string; ngay: string; tu_gio: string; den_gio: string; dia_diem: string; dau_viec: string; ket_qua: string; ghi_chu: string }
const otEmptyForm = (): OtForm => ({ nhan_vien_id: '', ngay: '', tu_gio: '', den_gio: '', dia_diem: '', dau_viec: '', ket_qua: 'Hoàn thành', ghi_chu: '' })

function OtMobile({ notify }: { notify: (t: 'success' | 'error', m: string) => void }) {
  const { confirm, confirmNode } = useConfirm()
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([])
  const [thang, setThang] = useState(otYmNow())
  const [nv, setNv] = useState('all')
  const [rows, setRows] = useState<OtRow[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<OtForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyDel, setBusyDel] = useState<string | null>(null)
  const otEditDirty = useDirtyState(form)

  const thangOptions = useMemo(() => {
    const list: string[] = []
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1)
    for (let i = 0; i < 14; i++) { list.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1) }
    return list
  }, [])

  useEffect(() => {
    fetch('/api/admin/users?ktv=true').then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.data) setUsers((j.data as { id: string; full_name: string }[]).filter(u => u.full_name)) }).catch(() => { /* bỏ qua */ })
  }, [])

  const load = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/ot?thang=${thang}&nv=${nv}`)
      const j = await res.json()
      if (res.ok) setRows(j.data || []); else notify('error', j.error || 'Không tải được danh sách')
    } catch { notify('error', 'Lỗi kết nối!') } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [thang, nv]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!form) return
    if (form.id && !otEditDirty.isDirty) return
    if (!form.nhan_vien_id) return notify('error', 'Chưa chọn nhân viên')
    if (!form.ngay) return notify('error', 'Chưa chọn ngày')
    setSaving(true)
    try {
      const res = await fetch('/api/admin/ot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const j = await res.json()
      if (res.ok) { haptic([10, 40, 10]); notify('success', form.id ? 'Đã lưu ca OT.' : 'Đã thêm ca OT.'); setForm(null); load() }
      else notify('error', j.error || 'Không lưu được')
    } catch { notify('error', 'Lỗi kết nối!') } finally { setSaving(false) }
  }

  const del = async (r: OtRow) => {
    if (!(await confirm(`Xóa ca OT ngày ${fmtNgayVN(r.ngay)} của ${r.soct_users?.full_name || ''}?`, { confirmLabel: 'Xóa', danger: true }))) return
    setBusyDel(r.id)
    try {
      const res = await fetch(`/api/admin/ot?id=${r.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) { notify('success', 'Đã xóa ca OT.'); load() }
      else notify('error', j.error || 'Không xóa được')
    } catch { notify('error', 'Lỗi kết nối!') } finally { setBusyDel(null) }
  }

  const openAdd = () => {
    setForm({ ...otEmptyForm(), nhan_vien_id: nv !== 'all' ? nv : '' })
    otEditDirty.setBaseline(null)
  }
  const openEdit = (r: OtRow) => {
    const initial: OtForm = {
      id: r.id, nhan_vien_id: r.nhan_vien_id, ngay: r.ngay, tu_gio: r.tu_gio || '', den_gio: r.den_gio || '',
      dia_diem: r.dia_diem || '', dau_viec: r.dau_viec || '', ket_qua: r.ket_qua || 'Hoàn thành', ghi_chu: r.ghi_chu || '',
    }
    setForm(initial)
    otEditDirty.setBaseline(initial)
  }

  const selCls = 'w-full h-10 px-2.5 rounded-md border border-slate-200 text-sm bg-white outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-slate-800 text-sm flex items-center gap-1.5"><Clock className="w-5 h-5 text-indigo-600" /> Làm thêm giờ ({rows.length})</h2>
        <div className="flex items-center gap-1.5">
          <button onClick={load} className="p-1.5 text-slate-400 hover:text-blue-600" title="Tải lại"><RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} /></button>
          <Button onClick={openAdd} className="h-9 px-3 text-sm font-semibold gap-1.5"><Plus className="w-4 h-4" /> Thêm ca</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <select value={thang} onChange={e => setThang(e.target.value)} className={selCls}>
          {thangOptions.map(t => <option key={t} value={t}>{otThangLabel(t)}</option>)}
        </select>
        <select value={nv} onChange={e => setNv(e.target.value)} className={selCls}>
          <option value="all">Tất cả KTV</option>
          {users.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </select>
      </div>

      {loading && rows.length === 0 ? (
        <p className="text-center text-sm text-slate-400 py-10">Đang tải…</p>
      ) : rows.length === 0 ? (
        <p className="text-center text-sm text-slate-400 py-10">Chưa có ca OT nào trong {otThangLabel(thang).toLowerCase()}.</p>
      ) : (
        <div className="space-y-2">
          {rows.map(r => (
            <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-800">{r.soct_users?.full_name || '—'}</div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    <span className="font-medium text-slate-600">{fmtNgayVN(r.ngay)}</span> · {thuVN(r.ngay)}
                    {khoangGio(r.tu_gio, r.den_gio) ? <> · {khoangGio(r.tu_gio, r.den_gio)}</> : null}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => openEdit(r)} className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-500 active:bg-slate-50" title="Sửa"><Pencil className="w-4 h-4" /></button>
                  <button onClick={() => del(r)} disabled={busyDel === r.id} className="h-8 w-8 inline-flex items-center justify-center rounded-md border border-rose-200 text-rose-500 active:bg-rose-50 disabled:opacity-50" title="Xóa"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
              {r.dia_diem && <div className="text-xs text-slate-500 mt-1.5 flex items-start gap-1"><MapPin className="w-3 h-3 mt-0.5 shrink-0" /><span className="line-clamp-2">{r.dia_diem}</span></div>}
              {r.dau_viec && <div className="text-xs text-slate-600 mt-1">{r.dau_viec}</div>}
              {r.ghi_chu && <div className="text-[11px] text-slate-400 mt-1">Ghi chú: {r.ghi_chu}</div>}
            </div>
          ))}
        </div>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40">
          <div className="bg-white w-full max-w-md rounded-t-2xl p-4 space-y-3 max-h-[88vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800">{form.id ? 'Sửa ca OT' : 'Thêm ca OT'}</h3>
              <button onClick={() => setForm(null)} className="text-slate-400 p-1"><X className="w-5 h-5" /></button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Nhân viên <span className="text-rose-500">*</span></label>
              <select value={form.nhan_vien_id} onChange={e => setForm({ ...form, nhan_vien_id: e.target.value })} className={selCls}>
                <option value="">— Chọn KTV —</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.full_name}</option>)}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Ngày <span className="text-rose-500">*</span></label>
              <DateField value={form.ngay} onChange={v => setForm({ ...form, ngay: v })} heightClass="h-10" className="w-full" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Từ giờ</label>
                <input type="time" step={1800} value={form.tu_gio} onChange={e => setForm({ ...form, tu_gio: e.target.value })} className={selCls} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Đến giờ</label>
                <input type="time" step={1800} value={form.den_gio} onChange={e => setForm({ ...form, den_gio: e.target.value })} className={selCls} />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Địa điểm</label>
              <Input value={form.dia_diem} onChange={e => setForm({ ...form, dia_diem: e.target.value })} placeholder="VD: VP Trung ương - 1A Hùng Vương" className="bg-white" />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Đầu việc cụ thể</label>
              <textarea rows={2} value={form.dau_viec} onChange={e => setForm({ ...form, dau_viec: e.target.value })} placeholder="Nội dung công việc" className="w-full p-2.5 rounded-md border border-slate-200 text-sm outline-none focus:ring-2 focus:ring-blue-500" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Kết quả</label>
                <Input value={form.ket_qua} onChange={e => setForm({ ...form, ket_qua: e.target.value })} placeholder="Hoàn thành" className="bg-white" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Ghi chú</label>
                <Input value={form.ghi_chu} onChange={e => setForm({ ...form, ghi_chu: e.target.value })} className="bg-white" />
              </div>
            </div>

            <Button onClick={save} disabled={saving || (Boolean(form.id) && !otEditDirty.isDirty)} className="w-full h-11 font-semibold">{saving ? 'Đang lưu…' : (form.id ? 'Lưu' : 'Thêm ca OT')}</Button>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}

// ── Tab Kho máy thuê: danh sách máy thuê có biên bản giám định (CHỈ XEM) ──────
type MInsp = {
  id: string; serial: string; model: string; khach_hang: string; dia_chi: string
  tinh_trang: string; counter: string; ktv: string; ngay: string
  khach_hien_tai: string; loai_hd_hien_tai: string; da_thue_lai: boolean
  chi_tiet: Record<string, unknown>
}
const VT_FIELDS: [string, string][] = [
  ['toner_k', 'Mực đen (K)'], ['toner_c', 'Mực xanh (C)'], ['toner_m', 'Mực hồng (M)'], ['toner_y', 'Mực vàng (Y)'],
  ['drum_k', 'Trống đen (K)'], ['drum_c', 'Trống (C)'], ['drum_m', 'Trống (M)'], ['drum_y', 'Trống (Y)'],
  ['dev_k', 'Mực từ đen (K)'], ['dev_c', 'Mực từ (C)'], ['dev_m', 'Mực từ (M)'], ['dev_y', 'Mực từ (Y)'],
  ['fuse', 'Bộ sấy'], ['belt', 'Đai (belt)'], ['roller', 'Lô / Trục'],
  ['feed0', 'Nạp giấy khay tay'], ['feed1', 'Nạp giấy khay 1'], ['feed2', 'Nạp giấy khay 2'],
  ['feed_df', 'Nạp giấy (DF)'], ['feed_du', 'Nạp giấy (DU)'],
  ['finisher', 'Finisher'], ['options', 'Tùy chọn'], ['others', 'Khác'],
]

function KhoThueMobile({ notify }: { notify: (t: 'success' | 'error', m: string) => void }) {
  const [rows, setRows] = useState<MInsp[]>([])
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<MInsp | null>(null)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/kho-may-thue'); const j = await r.json(); if (r.ok) setRows(j.data || []); else notify('error', j.error || 'Lỗi tải danh sách') }
    catch { notify('error', 'Lỗi kết nối') } finally { setLoading(false) }
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-slate-800 text-sm flex items-center gap-1.5"><Boxes className="w-5 h-5 text-blue-600" /> Kho máy thuê ({rows.length})</h2>
        <button onClick={load} className="p-1.5 text-slate-400 hover:text-blue-600"><RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} /></button>
      </div>

      {loading && rows.length === 0 ? (
        <p className="text-center text-sm text-slate-400 py-10">Đang tải…</p>
      ) : rows.length === 0 ? (
        <p className="text-center text-sm text-slate-400 py-10">Không có máy nào.</p>
      ) : (
        <div className="space-y-2.5">
          {rows.map(r => (
            <button key={r.id} onClick={() => setDetail(r)}
              className={`w-full text-left bg-white rounded-xl border p-3.5 active:bg-slate-50 ${r.da_thue_lai ? 'border-rose-200' : 'border-slate-200'}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-800">{r.serial || '—'}</span>
                <span className="text-xs text-slate-400">{r.model || '—'}</span>
              </div>
              <div className="text-sm text-slate-700 mt-1.5">{r.khach_hang || '—'}</div>
              {r.khach_hien_tai && (
                <div className={`text-xs mt-1 ${r.da_thue_lai ? 'text-rose-700 font-medium' : 'text-slate-500'}`}>
                  {r.da_thue_lai && <AlertTriangle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}Đang thuê: {r.khach_hien_tai}
                </div>
              )}
              {r.tinh_trang && <div className="text-xs text-slate-400 mt-1 line-clamp-2">{r.tinh_trang}</div>}
            </button>
          ))}
        </div>
      )}

      {detail && (() => {
        const d = detail.chi_tiet || {}
        const vt = VT_FIELDS.filter(([k]) => String(d[k] ?? '').trim())
        return (
          <div className="fixed inset-0 bg-black/40 flex items-end justify-center z-50" onClick={() => setDetail(null)}>
            <div className="bg-white rounded-t-2xl w-full max-h-[88vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between p-4 border-b border-slate-100">
                <h3 className="text-base font-semibold text-slate-800 flex items-center gap-1.5"><FileText className="w-5 h-5 text-blue-600" /> Chi tiết giám định</h3>
                <button onClick={() => setDetail(null)} className="text-slate-400 p-1"><X className="w-5 h-5" /></button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {detail.da_thue_lai && (
                  <div className="text-sm bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 text-rose-700 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                    <span>Đã cho khách khác thuê: hiện đang thuê <b>{detail.khach_hien_tai}</b>{detail.loai_hd_hien_tai ? ` (${detail.loai_hd_hien_tai})` : ''}.</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <MRow label="Serial" value={detail.serial} mono />
                  <MRow label="Model" value={detail.model} />
                  <MRow label="Khách lúc giám định" value={detail.khach_hang} />
                  <MRow label="Khách đang thuê" value={detail.khach_hien_tai} />
                  <MRow label="Counter" value={detail.counter} />
                  <MRow label="Ngày lập" value={fmtDate(detail.ngay)} />
                  <MRow label="KTV giám định" value={detail.ktv} />
                </div>
                {String(d.machine_condition ?? '').trim() && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase">Tình trạng chung</div>
                    <div className="text-sm text-slate-700 bg-slate-50 rounded-md px-3 py-2 whitespace-pre-wrap">{String(d.machine_condition ?? '')}</div>
                  </div>
                )}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-slate-400 uppercase">Chi tiết vật tư ({vt.length})</div>
                  {vt.length === 0 ? (
                    <p className="text-xs text-slate-400">Biên bản không ghi chi tiết vật tư.</p>
                  ) : (
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {vt.map(([k, label]) => (
                        <div key={k} className="flex items-center justify-between gap-2 text-sm px-3 py-1.5">
                          <span className="text-slate-500">{label}</span>
                          <span className="font-medium text-slate-800 text-right">{String(d[k])}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="p-4 border-t border-slate-100">
                <Button onClick={() => setDetail(null)} className="w-full h-11">Đóng</Button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function MRow({ label, value, mono }: { label: string; value: unknown; mono?: boolean }) {
  return (
    <div className="space-y-0.5">
      <div className="text-[10px] font-bold text-slate-400 uppercase">{label}</div>
      <div className={`text-sm text-slate-800 break-words ${mono ? 'font-mono' : ''}`}>{String(value ?? '').trim() || '—'}</div>
    </div>
  )
}
