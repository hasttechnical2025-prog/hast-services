'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClipboardList, CheckCircle2, Clock, Wallet, RefreshCw, Plus, Pencil, Trash2, MapPin, Send, Hand, Hash, FileDown, CalendarArrowDown, Boxes, ChevronLeft, AlertTriangle, Bell } from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialog'
import { fmtThoiLuong } from '@/lib/thoi-gian'
import { phieuTaoChip, buoiGio, PHIEU_TAO_TONE } from '@/lib/phieu-tao'
import { exportRowsToExcel } from '@/lib/excel'
import { JOBS_TOPIC, JOBS_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import LamTiepBanner from '@/components/LamTiepBanner'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { useAlerts } from '@/features/_shell/AlertsProvider'
import {
  StatCard, StatRow, DataTable, type Column, type ColumnFilter, Card,
  DateText, fmtMoney, fmtDate, DateRangeField, SearchInput, ClearFilters,
} from '@/ui'
import { listJobs, deleteJob } from './api'
import { JobFormModal } from './JobForm'
import { LoaiViecCell } from './LoaiViecCell'
import { ChungTuButton } from './ChungTuButton'
import { TraKhoModal } from './TraKhoModal'
import { todayVN, jobTien, LOAI_CV_FALLBACK, type Job } from './types'
import { parsePhuongTienList, phuongTienLabel, splitGhiChu, PHUONG_TIEN_CFG_KEY } from '@/lib/km-rule'

const STATUSES = ['Chờ nhận', 'Đã nhận', 'Đang làm', 'Hoàn thành', 'Chưa hoàn thành']

function statusCls(k: string): string {
  if (k === 'Hoàn thành') return 'bg-emerald-50 text-emerald-700 border-emerald-200'
  if (k === 'Đang làm') return 'bg-blue-50 text-blue-700 border-blue-200'
  if (k === 'Chưa hoàn thành') return 'bg-amber-50 text-amber-700 border-amber-200'
  if (k === 'Đã nhận') return 'bg-violet-50 text-violet-700 border-violet-200'
  return 'bg-slate-100 text-slate-700 border-slate-200'
}

export function GiaoViecModule({ notify }: { notify: (type: 'success' | 'error', msg: string) => void }) {
  const { customers, inventory, users, committed, dmOptions, refetchInventory } = useShared()
  const { user, config } = useSession()
  const { futureJobs, unfinishedPastJobs, refetch: refetchAlerts } = useAlerts()
  const ptList = useMemo(() => parsePhuongTienList(config[PHUONG_TIEN_CFG_KEY]), [config])
  const role = user?.role || ''
  const canCreate = ['admin', 'tech_admin', 'staff'].includes(role)
  const canDelete = role !== 'staff'                 // admin/tech_admin
  const canAdminTools = ['admin', 'tech_admin'].includes(role)  // Cuốn ngày
  const isAdmin = role === 'admin'                    // Xóa phiếu trùng
  const { confirm, confirmNode } = useConfirm()

  const [rawJobs, setRawJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true)
  // 3 bộ lọc SERVER (dòng 1)
  const [tuNgay, setTuNgay] = useState(todayVN())
  const [denNgay, setDenNgay] = useState(todayVN())
  const [q, setQ] = useState('')          // tìm mã máy / tên khách (toàn cục)
  const [report, setReport] = useState('') // số phiếu (toàn cục, bỏ qua ngày)
  const [vatTu, setVatTu] = useState('')   // mã/tên vật tư — lọc phiếu CÓ CHỨA (toàn cục, bỏ ngày)
  // 4 bộ lọc CLIENT (trong cột, dạng phễu)
  const [colFilters, setColFilters] = useState<Record<string, string>>({})
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Job | null>(null)
  const [busyTool, setBusyTool] = useState(false)
  const [traJobId, setTraJobId] = useState<string | null>(null)

  // Ghép tên khách / KTV / tên vật tư LÚC RENDER từ SharedDataProvider (dùng với ?compact=1).
  // Tiền (don_gia/vat/thanh_tien/hoa_don) vẫn nguyên vẹn từ API. Khi khách/kho đổi realtime,
  // bảng tự phản ánh tên mới trong <1s mà không cần refetch danh sách phiếu.
  const jobs = useMemo(() => {
    const khMap = new Map<string, any>()
    for (const c of customers) if (c?.id) khMap.set(c.id, c)
    const uMap = new Map<string, any>()
    for (const u of users) if (u?.id) uMap.set(u.id, u)
    const khoMap = new Map<string, any>()
    for (const k of inventory) if (k?.ma_hang) khoMap.set(k.ma_hang, k)

    return rawJobs.map(j => {
      const kh = j.soct_khach_hang ?? (j.id_khach_hang ? khMap.get(j.id_khach_hang) : null)
      const u1 = j.soct_users ?? (j.ktv_id ? uMap.get(j.ktv_id) : null)
      const u2 = j.ktv2 ?? (j.ktv2_id ? uMap.get(j.ktv2_id) : null)
      const vts = (j.soct_chi_tiet_vat_tu || []).map(v => {
        if (v.soct_kho_hang) return v
        const inv = v.ma_hang ? khoMap.get(v.ma_hang) : null
        return inv ? { ...v, soct_kho_hang: { ten_hang: inv.ten_hang } } : v
      })
      return {
        ...j,
        soct_khach_hang: kh ? { ten_khach_hang: kh.ten_khach_hang, dia_chi: kh.dia_chi, model: kh.model, vi_tri_dat_may: kh.vi_tri_dat_may } : null,
        soct_users: u1 ? { full_name: u1.full_name } : null,
        ktv2: u2 ? { full_name: u2.full_name } : null,
        soct_chi_tiet_vat_tu: vts,
      }
    })
  }, [rawJobs, customers, users, inventory])

  // Chống đua ghi đè: mỗi lần nạp tăng seq; chỉ response MỚI NHẤT được setRawJobs (tránh lần tải nền
  // về muộn đè kết quả tìm số phiếu/vật tư -> hết cảnh "phải tìm 2 lần").
  const jobsSeq = useRef(0)
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const my = ++jobsSeq.current
    try {
      const data = await listJobs({ tuNgay, denNgay, q, report, vatTu, compact: true })
      if (my !== jobsSeq.current) return
      setRawJobs(data)
    } catch (e: any) {
      if (my !== jobsSeq.current) return
      if (e?.message !== 'UNAUTH') notify('error', e?.message || 'Lỗi tải danh sách')
    } finally { if (my === jobsSeq.current) setLoading(false) }
  }, [tuNgay, denNgay, q, report, vatTu, notify])

  // Đổi bộ lọc server -> debounce nạp lại dữ liệu.
  useEffect(() => { const t = setTimeout(() => load(), 300); return () => clearTimeout(t) }, [load])

  // Ngày mai theo giờ VN — tính TƯƠI mỗi render (KHÔNG memo []).
  const tomorrow = new Date(Date.parse(todayVN() + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  // Dùng chung futureJobs + unfinishedPastJobs từ AlertsProvider (đã nghe JOBS_TOPIC) -> bỏ 2 call trùng.
  // LƯỚI AN TOÀN: chỉ các trạng thái cron cuốn (Chờ nhận / Đã nhận / Chưa hoàn thành; bỏ 'Đang làm').
  const overdueJobs = useMemo(
    () => (unfinishedPastJobs || []).filter((j: any) => ['Chờ nhận', 'Đã nhận', 'Chưa hoàn thành'].includes(j.ket_qua)),
    [unfinishedPastJobs],
  )

  // Poll DỰ PHÒNG 120s (giảm egress — gói Free): broadcast JOBS vẫn tức thì cho thay đổi phiếu;
  // tên khách/hàng tự cập nhật <1s qua SharedDataProvider nhờ ?compact=1 + ghép lúc render.
  useRealtimeRefetch(JOBS_TOPIC, JOBS_EVENT, () => { load(true) }, true, 120000)

  const loaiOptions = dmOptions('loai_cong_viec', LOAI_CV_FALLBACK)

  // Định nghĩa phễu lọc cột (option + test). Dùng cho CẢ việc lọc (module) và vẽ phễu (DataTable).
  const filterDefs = useMemo(() => {
    const defs: Record<string, ColumnFilter<Job>> = {
      loai: { title: 'Loại việc', options: loaiOptions.map(o => ({ value: o, label: o, test: (j: Job) => j.loai_cong_viec === o })) },
      ktv: {
        title: 'KTV', options: [
          { value: 'none', label: 'Chưa giao', test: (j: Job) => !j.ktv_id },
          ...users.filter(u => u.role === 'ktv').map(u => ({ value: u.id, label: u.full_name, test: (j: Job) => j.ktv_id === u.id })),
        ],
      },
      bao_cao: {
        title: 'HĐ', options: [
          { value: 'co', label: 'Có hóa đơn', test: (j: Job) => jobTien(j).coHD },
          { value: 'chua', label: 'Chưa hóa đơn', test: (j: Job) => { const { tong, coHD } = jobTien(j); return !coHD && tong > 0 } },
          { value: 'cotien', label: 'Có phát sinh tiền', test: (j: Job) => jobTien(j).tong > 0 },
          { value: 'mf', label: 'Miễn phí (MF)', test: (j: Job) => !!j.mien_phi && (j.soct_chi_tiet_vat_tu || []).length > 0 },
          { value: 'cophi', label: 'Có phí', test: (j: Job) => !j.mien_phi },
        ],
      },
      tt: { title: 'Trạng thái', options: STATUSES.map(s => ({ value: s, label: s, test: (j: Job) => j.ket_qua === s })) },
    }
    return defs
  }, [loaiOptions, users])

  // Áp phễu cột (client) -> danh sách đang hiển thị (dùng cho KPI + Xuất Excel + DataTable).
  const visibleRows = useMemo(() => {
    let out = jobs
    for (const [key, val] of Object.entries(colFilters)) {
      if (!val) continue
      const opt = filterDefs[key]?.options.find(o => o.value === val)
      if (opt) out = out.filter(opt.test)
    }
    return out
  }, [jobs, colFilters, filterDefs])

  const stats = useMemo(() => {
    let done = 0, doing = 0, waiting = 0, unassigned = 0, revenue = 0, revenueHD = 0
    for (const j of visibleRows) {
      if (j.ket_qua === 'Hoàn thành') done++
      else if (j.ket_qua === 'Đang làm' || j.ket_qua === 'Đã nhận') doing++
      else if (j.ket_qua === 'Chờ nhận') waiting++
      if (!j.ktv_id) unassigned++
      const { tong, coHD } = jobTien(j)
      revenue += tong
      if (coHD) revenueHD += tong
    }
    return { total: visibleRows.length, done, doing, waiting, unassigned, revenue, revenueHD }
  }, [visibleRows])

  // Bỏ lọc: về khoảng ngày HÔM NAY + xóa Tìm/Số phiếu + xóa phễu cột.
  const today = todayVN()
  const anyFilterActive = !!(q || report || vatTu || tuNgay !== today || denNgay !== today || Object.values(colFilters).some(Boolean))
  const clearAll = () => { setTuNgay(today); setDenNgay(today); setQ(''); setReport(''); setVatTu(''); setColFilters({}) }

  const isHdLockedJob = (j: Job) =>
    ['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán'].includes(j.trang_thai_hd || '') ||
    !!j.so_hoa_don ||
    !!j.minvoice_luc
  const canEditJob = (j: Job) => ['Chờ nhận', 'Đã nhận'].includes(j.ket_qua) || role === 'admin'
  // Xóa: chặn mọi phiếu đã vào luồng hóa đơn (kể cả admin — phải Thu hồi HĐ ở Kanban trước).
  // tech_admin chỉ xóa phiếu chưa động tay (Chờ nhận/Đã nhận). Enforce cả server.
  const canDeleteJob = (j: Job) => !isHdLockedJob(j) && (role === 'admin' || (canDelete && ['Chờ nhận', 'Đã nhận'].includes(j.ket_qua ?? 'Chờ nhận')))
  const openCreate = () => { setEditing(null); setFormOpen(true) }
  const openEdit = (j: Job) => {
    if (!canEditJob(j)) { notify('error', 'KTV đã bắt đầu việc — không thể sửa phiếu này.'); return }
    setEditing(j); setFormOpen(true)
  }
  const onDelete = async (j: Job) => {
    const ok = await confirm(`Xóa phiếu ${j.report || ''}${j.ma_may ? ` (máy ${j.ma_may})` : ''}?\nHành động này không thể hoàn tác.`, { confirmLabel: 'Xóa phiếu', danger: true })
    if (!ok) return
    try { await deleteJob(j.id); notify('success', 'Đã xóa phiếu.'); load(true) }
    catch (e: any) { notify('error', e?.message || 'Lỗi xóa phiếu') }
  }
  // Đưa "Đang làm" về "Đã nhận" (admin) — KTV bấm nhầm Đang làm. Xóa mốc bắt đầu.
  const revertDaNhan = async (j: Job) => {
    if (!(await confirm(`Đưa phiếu ${j.report || ''}${j.ma_may ? ` (máy ${j.ma_may})` : ''} về "Đã nhận"?\nMốc bắt đầu sẽ bị xóa, thời gian xử lý tính lại từ đầu.`, { confirmLabel: 'Về Đã nhận', danger: false }))) return
    try {
      const res = await fetch('/api/admin/cong-viec', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.id, revertDangLam: true }) })
      const jr = await res.json().catch(() => ({}))
      if (!res.ok) { notify('error', jr.error || 'Lỗi'); return }
      notify('success', 'Đã đưa phiếu về "Đã nhận".'); load(true)
    } catch { notify('error', 'Lỗi kết nối!') }
  }
  // Chuyển 'Chưa hoàn thành' -> 'Hoàn thành' (KTV hiểu lầm, VD khách từ chối nhận mực). Chỉ admin.
  const chuyenHoanThanh = async (j: Job) => {
    const coVatTu = (j.soct_chi_tiet_vat_tu || []).length > 0
    const canhBaoKho = coVatTu ? '\n\n⚠️ Kho sẽ TRỪ vật tư trên phiếu. Nếu khách trả hàng, dùng nút "Trả về kho" sau khi chuyển.' : ''
    if (!(await confirm(`Chuyển phiếu ${j.report || ''}${j.ma_may ? ` (máy ${j.ma_may})` : ''} sang "Hoàn thành"?${canhBaoKho}`, { confirmLabel: 'Chuyển Hoàn thành', danger: false }))) return
    try {
      const res = await fetch('/api/admin/cong-viec', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.id, chuyenHoanThanh: true }) })
      const jr = await res.json().catch(() => ({}))
      if (!res.ok) { notify('error', jr.error || 'Lỗi'); return }
      notify('success', 'Đã chuyển phiếu sang "Hoàn thành".'); load(true)
    } catch { notify('error', 'Lỗi kết nối!') }
  }
  // 🔔 Admin nhắc KTV cập nhật trạng thái qua Telegram (DM riêng, tế nhị). Khóa lại 30' phía server;
  // client giữ map "vừa nhắc" để làm mờ nút ngay (lạc quan). KTV chưa liên kết Telegram -> nút mờ.
  const [nhacLuc, setNhacLuc] = useState<Record<string, number>>({})
  const ktvCoTele = (ktvId?: string | null) => !!ktvId && !!users.find((u: any) => u.id === ktvId)?.telegram_id
  const vuaNhac = (id: string) => (nhacLuc[id] || 0) > Date.now() - 30 * 60000
  const nhacKtv = async (j: Job) => {
    const ten = j.soct_users?.full_name || 'KTV'
    const khach = j.soct_khach_hang?.ten_khach_hang || 'khách hàng'
    if (!(await confirm(`Nhắc ${ten} cập nhật trạng thái phiếu ở "${khach}" qua Telegram?`, { confirmLabel: 'Gửi nhắc', danger: false }))) return
    try {
      const res = await fetch('/api/admin/cong-viec/nhac-trang-thai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.id }) })
      const jr = await res.json().catch(() => ({}))
      if (!res.ok) { notify('error', jr.error || 'Không gửi được'); if (res.status === 429) setNhacLuc(p => ({ ...p, [j.id]: Date.now() })); return }
      setNhacLuc(p => ({ ...p, [j.id]: Date.now() }))
      notify('success', `Đã nhắc ${jr.ktv || ten} qua Telegram.`)
    } catch { notify('error', 'Lỗi kết nối!') }
  }

  const traJob = traJobId ? jobs.find(j => j.id === traJobId) || null : null

  // Xuất Excel — CHỈ danh sách đang lọc (visibleRows). Thêm cột "KTV kèm" ngay sau "KTV".
  const exportExcel = async () => {
    const headers = ['Ngày', 'Số phiếu', 'Khách hàng', 'Địa chỉ', 'Mã máy', 'Model', 'SL', 'Loại việc', 'Mã hàng', 'Tên hàng', 'SL hàng', 'KTV', 'KTV kèm', 'Phương tiện', 'KM', 'Trạng thái', 'Ghi chú']
    const rows = visibleRows.map(j => {
      const vt = j.soct_chi_tiet_vat_tu || []
      return [
        fmtDate(j.ngay), j.report || '', j.soct_khach_hang?.ten_khach_hang || '',
        j.soct_khach_hang?.vi_tri_dat_may || j.soct_khach_hang?.dia_chi || '', j.ma_may || '',
        j.soct_khach_hang?.model || '', j.so_luong || 1, j.loai_cong_viec,
        vt.filter(v => v.ma_hang).map(v => v.da_tra ? `${v.ma_hang} (Trả lại kho - Không xuất)` : v.ma_hang).join(', '),
        vt.map(v => v.soct_kho_hang?.ten_hang || v.ma_hang).filter(Boolean).join(', '),
        vt.filter(v => v.ma_hang).map(v => v.so_luong ?? '').join(', '),
        j.soct_users?.full_name || 'Chưa giao',
        j.ktv2?.full_name || '',
        phuongTienLabel(j.ghi_chu, ptList), j.km, j.ket_qua, splitGhiChu(j.ghi_chu, ptList).note,
      ]
    })
    try { await exportRowsToExcel('so-cong-tac', headers, rows) }
    catch { notify('error', 'Lỗi xuất Excel') }
  }

  // Cuốn ngày (admin/tech_admin) — chuyển phiếu chưa làm sang ngày làm việc kế tiếp.
  const cuonNgay = async () => {
    if (!(await confirm('Cuốn phiếu chưa hoàn thành sang hôm nay?\n(Phiếu chưa làm sẽ được đẩy ngày + tăng số lần cuốn.)', { confirmLabel: 'Cuốn ngày', danger: false }))) return
    setBusyTool(true)
    try {
      const res = await fetch('/api/cron/cuon-ngay-phieu?force=1')
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi')
      notify('success', `Đã cuốn ${j.cuon ?? 0} phiếu.`)
      load(true); refetchAlerts()
    } catch (e: any) { notify('error', e?.message || 'Lỗi cuốn ngày') }
    finally { setBusyTool(false) }
  }

  const columns: Column<Job>[] = [
    {
      key: 'ngay', header: 'Ngày', sortValue: j => j.ngay,
      render: j => {
        const chip = phieuTaoChip(j.created_at, j.ngay, j.so_lan_cuon, j.ket_qua)
        return <div className="t1 whitespace-nowrap"><DateText value={j.ngay} />{chip && <div className={`mt-0.5 block w-fit t-time leading-tight font-medium border rounded px-1 py-px ${PHIEU_TAO_TONE[chip.tone]}`} title={chip.title}>{chip.label}</div>}</div>
      },
    },
    {
      key: 'khach', header: 'Khách hàng', sortValue: j => j.soct_khach_hang?.ten_khach_hang || '',
      // Co dãn theo nội dung như /admin (không ghì bề rộng); tên dài tự wrap, cột tự nở.
      render: j => (
        <div>
          <div className="t1 font-medium text-slate-800 break-words">{j.soct_khach_hang?.ten_khach_hang || '—'}</div>
          <div className="t2 text-slate-500 flex items-start gap-1 mt-0.5"><MapPin className="w-3 h-3 shrink-0 mt-0.5" /><span className="break-words">{j.soct_khach_hang?.vi_tri_dat_may || j.soct_khach_hang?.dia_chi || ''}</span></div>
        </div>
      ),
    },
    {
      key: 'ma_may', header: 'Mã máy', sortValue: j => j.ma_may || '',
      render: j => <div>{j.soct_khach_hang?.model && <div className="t1 font-medium text-slate-800">{j.soct_khach_hang.model}</div>}<div className="t2 font-mono text-slate-500 mt-0.5">{j.ma_may || '-'}</div></div>,
    },
    { key: 'loai', header: 'Loại việc', sortValue: j => j.loai_cong_viec, filter: filterDefs.loai, tdClassName: 'whitespace-nowrap', render: j => <LoaiViecCell job={j} /> },
    {
      key: 'ktv', header: 'KTV', sortValue: j => j.soct_users?.full_name || '', filter: filterDefs.ktv,
      render: j => j.soct_users?.full_name
        ? <div><div className="t1 font-medium text-slate-800">{j.soct_users.full_name}</div>{j.ktv2?.full_name && <div className="t3 text-slate-500 mt-0.5">+ {j.ktv2.full_name} <span className="text-slate-400 italic">(kèm)</span></div>}</div>
        : <span className="text-amber-600 italic">Chưa giao</span>,
    },
    { key: 'km', header: 'KM', align: 'center', sortValue: j => Number(j.km) || 0, render: j => <span className="t2">{j.km ? `${Number(j.km).toLocaleString('vi-VN')} km` : '0 km'}</span> },
    { key: 'tg', header: 'TG xử lý', align: 'center', sortValue: j => Number(j.so_phut_xu_ly) || 0, render: j => <span className="t2 text-slate-500">{fmtThoiLuong(j.so_phut_xu_ly)}</span> },
    {
      key: 'bao_cao', header: 'Báo cáo HĐ', sortValue: j => jobTien(j).tong, filter: filterDefs.bao_cao,
      render: j => {
        const allVt = j.soct_chi_tiet_vat_tu || []
        const active = allVt.filter(v => !v.da_tra)
        const returned = allVt.length - active.length
        const { tong, coHD } = jobTien(j)
        // Badge MF chỉ khi phiếu CÓ vật tư (Giao mực/Thay vật tư); Sửa máy/Khác không hiện.
        const mfBadge = j.mien_phi && allVt.length > 0
        // Chip nhỏ (font t-time) báo trạng thái đã lên Kanban để Admin/Office thấy ngay trước khi mở sửa phiếu.
        const kanbanChip =
          j.trang_thai_hd === 'Chờ xuất HĐ'
            ? { label: 'Kanban · Chờ lên HĐ', cls: 'bg-blue-50 text-blue-700 border-blue-200' }
            : j.trang_thai_hd === 'Đang xử lý HĐ' || (!!j.minvoice_luc && !j.so_hoa_don)
              ? { label: 'Kanban · Đang lên HĐ', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
              : j.trang_thai_hd === 'Đã lên hóa đơn' || !!j.so_hoa_don
                ? { label: `Đã lên HĐ${j.so_hoa_don ? ` · ${j.so_hoa_don}` : ''}`, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
                : j.trang_thai_hd === 'Đã thanh toán'
                  ? { label: 'Đã thanh toán', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
                  : null
        return (
          <div>
            {j.report && <div className="t2 text-slate-600">Phiếu: {j.report}</div>}
            {active.length > 0 && <div className={`t2 font-medium ${coHD ? 'text-emerald-600' : 'text-amber-600'}`}>{coHD ? 'Có HĐ' : 'Chưa HĐ'}: {fmtMoney(tong)} đ</div>}
            {kanbanChip && (
              <div className="mt-0.5">
                <span className={`inline-block w-fit t-time leading-tight font-medium border rounded px-1 py-px whitespace-nowrap ${kanbanChip.cls}`} title="Phiếu đã lên Kanban — phần vật tư & đơn giá đã khóa ở Giao việc">
                  {kanbanChip.label}
                </span>
              </div>
            )}
            {returned > 0 && <div className="t3 text-indigo-600 font-medium mt-0.5">↩ Đã trả kho {returned}/{allVt.length}</div>}
            {mfBadge && <div className="mt-0.5"><span className="inline-block t3 font-semibold px-1 py-px rounded bg-emerald-100 text-emerald-700 border border-emerald-200">MF</span></div>}
          </div>
        )
      },
    },
    {
      key: 'tt', header: 'Trạng thái', sortValue: j => j.ket_qua, filter: filterDefs.tt,
      render: j => {
        const chip = j.ket_qua === 'Hoàn thành' ? buoiGio(j.hoan_thanh_luc) : null
        return (
          <div className="flex items-start gap-1.5 whitespace-nowrap">
            <div className="inline-flex flex-col items-center gap-0.5">
              <span className={`inline-block px-2.5 py-1 rounded-full t2 font-medium border ${statusCls(j.ket_qua)}`}>{j.ket_qua}</span>
              {chip && <span className={`t-time leading-tight font-medium border rounded px-1 py-px ${PHIEU_TAO_TONE[chip.tone]}`} title={`Hoàn thành ${chip.title}`}>{chip.label}</span>}
            </div>
            {j.nguon_nhan === 'giao' && <span title="Giao trực tiếp cho KTV" className="inline-flex text-indigo-500 mt-1"><Send className="w-3.5 h-3.5" /></span>}
            {j.nguon_nhan === 'tu_nhan' && <span title="KTV tự nhận trên app" className="inline-flex text-emerald-500 mt-1"><Hand className="w-3.5 h-3.5" /></span>}
          </div>
        )
      },
    },
    {
      key: 'actions', header: 'Thao tác', align: 'right', tdClassName: 'whitespace-nowrap',
      render: j => {
        const hasVt = (j.soct_chi_tiet_vat_tu || []).length > 0
        return (
          <div className="inline-flex gap-1 items-center">
            {hasVt && <ChungTuButton jobId={j.id} bbbgLuc={j.bbbg_luc} onExported={() => load(true)} notify={notify} ghiChu={j.ghi_chu} khachTen={j.soct_khach_hang?.ten_khach_hang} diaChiHD={j.soct_khach_hang?.vi_tri_dat_may || j.soct_khach_hang?.dia_chi} />}
            {(['Chờ nhận', 'Đã nhận'].includes(j.ket_qua) || role === 'admin') && (
              <button onClick={() => openEdit(j)} title={['Chờ nhận', 'Đã nhận'].includes(j.ket_qua) ? 'Sửa phiếu' : 'Sửa phiếu (admin)'} className="w-7 h-7 rounded border border-blue-200 text-blue-600 hover:bg-blue-50 flex items-center justify-center"><Pencil className="w-3.5 h-3.5" /></button>
            )}
            {role === 'admin' && ['Đã nhận', 'Đang làm'].includes(j.ket_qua) && (() => {
              const coTele = ktvCoTele(j.ktv_id); const daNhac = vuaNhac(j.id); const off = !coTele || daNhac
              return (
                <button onClick={() => !off && nhacKtv(j)} disabled={off}
                  title={!coTele ? 'KTV chưa liên kết Telegram' : daNhac ? 'Vừa nhắc — thử lại sau 30 phút' : 'Nhắc KTV cập nhật trạng thái (Telegram)'}
                  className={`w-7 h-7 rounded border flex items-center justify-center ${off ? 'border-slate-200 text-slate-300 cursor-not-allowed' : 'border-violet-200 text-violet-600 hover:bg-violet-50'}`}>
                  <Bell className="w-3.5 h-3.5" />
                </button>
              )
            })()}
            {role === 'admin' && j.ket_qua === 'Đang làm' && (
              <button onClick={() => revertDaNhan(j)} title='Đưa về "Đã nhận" (KTV bấm nhầm Đang làm)' className="w-7 h-7 rounded border border-amber-200 text-amber-600 hover:bg-amber-50 flex items-center justify-center"><ChevronLeft className="w-3.5 h-3.5" /></button>
            )}
            {role === 'admin' && j.ket_qua === 'Chưa hoàn thành' && (
              <button onClick={() => chuyenHoanThanh(j)} title='Chuyển sang "Hoàn thành" (KTV hiểu lầm — VD khách từ chối nhận hàng)' className="w-7 h-7 rounded border border-emerald-200 text-emerald-600 hover:bg-emerald-50 flex items-center justify-center"><CheckCircle2 className="w-3.5 h-3.5" /></button>
            )}
            {isAdmin && j.ket_qua === 'Hoàn thành' && hasVt && (
              <button onClick={() => setTraJobId(j.id)} title="Vật tư / Trả về kho" className="w-7 h-7 rounded border border-indigo-200 text-indigo-600 hover:bg-indigo-50 flex items-center justify-center"><Boxes className="w-3.5 h-3.5" /></button>
            )}
            {canDeleteJob(j) && <button onClick={() => onDelete(j)} title="Xóa phiếu" className="w-7 h-7 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 flex items-center justify-center"><Trash2 className="w-3.5 h-3.5" /></button>}
          </div>
        )
      },
    },
  ]

  const btnPrimary = 'h-9 px-4 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 shadow-xs disabled:opacity-50'
  const btnOutline = 'h-9 px-3 rounded-md border border-slate-300 bg-white text-slate-700 text-xs font-medium flex items-center gap-1.5 shadow-2xs hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50'
  const isGlobalSearch = !!(q.trim() || report.trim() || vatTu.trim())

  const daXemFuture = tuNgay === tomorrow && denNgay === ''
  const ganNhat = futureJobs.length ? futureJobs.reduce((m, j) => (m && m <= j.ngay ? m : j.ngay), futureJobs[0].ngay) : ''

  return (
    <div className="space-y-4">
      {/* Nhắc làm tiếp (phiếu Chưa hoàn thành đến hẹn) */}
      <LamTiepBanner showNotification={notify} onCreated={() => { load(true); refetchAlerts() }} />

      <StatRow>
        <StatCard label="Tổng việc" value={stats.total.toLocaleString('vi-VN')} sub={`trên ${jobs.length.toLocaleString('vi-VN')} tất cả`} tone="blue" icon={ClipboardList} />
        <StatCard label="Hoàn thành" value={stats.done.toLocaleString('vi-VN')} sub={stats.total ? `${Math.round(stats.done / stats.total * 100)}% khối lượng` : '—'} tone="emerald" icon={CheckCircle2} />
        <StatCard label="Đang làm / Chờ" value={(stats.doing + stats.waiting).toLocaleString('vi-VN')} sub={`${stats.unassigned.toLocaleString('vi-VN')} chưa giao`} tone="amber" icon={Clock} />
        <StatCard label="Phát sinh (trước VAT)" value={`${fmtMoney(stats.revenue)} đ`} sub={`có HĐ: ${fmtMoney(stats.revenueHD)} đ`} tone="indigo" icon={Wallet} />
      </StatRow>

      {/* LƯỚI AN TOÀN: phiếu tồn từ ngày trước chưa cuốn (phòng khi Vercel cron lỡ không chạy) */}
      {canAdminTools && overdueJobs.length > 0 && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="text-amber-800"><b>{overdueJobs.length}</b> phiếu từ ngày trước chưa được cuốn sang hôm nay (có thể cron tự động đã lỡ chạy).</span>
          <button onClick={cuonNgay} disabled={busyTool} className="ml-auto shrink-0 font-semibold text-amber-700 hover:underline disabled:opacity-50">Cuốn ngay →</button>
        </div>
      )}

      {/* Phiếu đặt trước cho ngày tới — nằm giữa thẻ KPI và danh sách */}
      {futureJobs.length > 0 && (
        <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-xs">
          <Clock className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="text-blue-800"><b>{futureJobs.length}</b> phiếu đặt trước cho ngày tới (gần nhất <b>{fmtDate(ganNhat)}</b>)</span>
          {daXemFuture
            ? <button onClick={() => { setTuNgay(today); setDenNgay(today) }} className="ml-auto shrink-0 font-semibold text-slate-500 hover:underline">← Về hôm nay</button>
            : <button onClick={() => { setTuNgay(tomorrow); setDenNgay('') }} className="ml-auto shrink-0 font-semibold text-blue-700 hover:underline">Xem →</button>}
        </div>
      )}

      <Card>
        {/* TOOLBAR */}
        <div className="p-3 border-b border-slate-100 space-y-2.5">
          {/* Dòng 1 — 3 bộ lọc SERVER */}
          <div className="flex flex-wrap items-center gap-2">
            <div className={isGlobalSearch ? 'opacity-55 transition-opacity' : ''} title={isGlobalSearch ? 'Đang tìm toàn bộ thời gian (bỏ qua khoảng ngày)' : undefined}>
              <DateRangeField from={tuNgay} to={denNgay} onFrom={setTuNgay} onTo={setDenNgay} />
            </div>
            <SearchInput value={q} onChange={setQ} placeholder="Tìm mã máy, tên khách hàng…" className="w-60" />
            <SearchInput value={report} onChange={setReport} placeholder="Số phiếu…" icon={Hash} className="w-44" />
            <SearchInput value={vatTu} onChange={setVatTu} placeholder="Mã / tên vật tư…" icon={Boxes} className="w-48" />
            {isGlobalSearch && (
              <span className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-medium whitespace-nowrap">
                Đang tìm toàn bộ thời gian
              </span>
            )}
            <ClearFilters show={anyFilterActive} onClear={clearAll} />
            <span className="t2 text-slate-400 ml-auto">{visibleRows.length}/{jobs.length} việc</span>
          </div>
          {/* Dòng 2 — nhóm nút phụ (trái) · Giao việc mới (phải, hay dùng -> dễ thao tác) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={exportExcel} className={btnOutline}><FileDown className="w-3.5 h-3.5" /> Xuất DS giao việc</button>
              {canAdminTools && <button onClick={cuonNgay} disabled={busyTool} className={btnOutline}><CalendarArrowDown className="w-3.5 h-3.5" /> Cuốn ngày</button>}
              <button onClick={() => load()} className={btnOutline}><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại</button>
            </div>
            {canCreate
              ? <button onClick={openCreate} className={btnPrimary}><Plus className="w-4 h-4" /> Giao việc mới</button>
              : <span />}
          </div>
        </div>

        <DataTable
          columns={columns} rows={visibleRows} rowKey={(j) => j.id} loading={loading} loadingText="Đang tải công việc..."
          defaultSort={{ key: 'ngay', asc: false }}
          filters={colFilters}
          onFilterChange={(k, v) => setColFilters(f => ({ ...f, [k]: v }))}
          onClearFilters={() => setColFilters({})}
          empty={(q || report || Object.values(colFilters).some(Boolean)) ? 'Không có việc khớp bộ lọc.' : 'Chưa có công việc nào.'}
        />
      </Card>

      {formOpen && (
        <JobFormModal
          editingJob={editing}
          onClose={() => setFormOpen(false)}
          onSaved={(msg) => { setFormOpen(false); notify('success', msg); load(true) }}
          notify={notify}
          customers={customers} inventory={inventory} committed={committed} users={users} loaiOptions={loaiOptions}
          canEdit={!editing || canEditJob(editing)} role={role} refetchInventory={refetchInventory}
        />
      )}
      {traJob && <TraKhoModal job={traJob} onClose={() => setTraJobId(null)} onChanged={() => load(true)} notify={notify} />}
      {confirmNode}
    </div>
  )
}
