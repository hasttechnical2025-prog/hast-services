'use client'
import { useState, useEffect, useMemo, useCallback, type ReactNode } from 'react'
import { useToast, SearchInput, ClearFilters, usePaged, Pagination } from '@/ui'
import { isSameDirtyValue } from '@/lib/dirty-state'
import { useConfirm } from '@/components/ConfirmDialog'
import DateField from '@/components/DateField'
import { useShared } from '@/features/_shell/SharedDataProvider'
import {
  onAirFromFob,
  isExpired,
  vnTodayISO,
  buildKhoBH,
  parseBhDateISO,
  parseSpreadsheetPaste,
  isCaseDangMuon,
  type KhoBHCatalogItem,
  type KhoBHRow,
  type KhoBHOrphan,
} from '@/lib/bao-hanh'
import {
  Plus, Upload, FileDown, Download, FileText, ClipboardList, Pencil, Trash2,
  Search, ShieldCheck, AlertTriangle, X, ArrowLeftRight, Loader2,
} from 'lucide-react'

type Tab = 'so' | 'plinvoice' | 'dmhang'
type NotifyFn = (type: 'success' | 'error', msg: string) => void
type ConfirmFn = (message: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>

type SharedUser = { role?: string; active?: boolean; is_active?: boolean; full_name?: string }
type SharedCustomer = { id?: string | number; ten_khach_hang?: string; dia_chi?: string; vi_tri_dat_may?: string }

interface BhCase {
  id?: number | string
  ngay?: string | null
  ktv?: string | null
  serial?: string | null
  item_no?: string | null
  model?: string | null
  fob_date?: string | null
  invoice_no?: string | null
  do_no?: string | null
  on_air?: string | null
  product_code?: string | null
  ten_claim?: string | null
  don_vi?: string | null
  defect_date?: string | null
  contents?: string | null
  possible_cause?: string | null
  tinh_trang_vi?: string | null
  nguyen_nhan_vi?: string | null
  co_claim?: boolean | null
  co_ban_giao?: boolean | null
  claim_sent?: boolean | null
  fbvn_claim_no?: string | null
  goods_received?: boolean | null
  goods_received_date?: string | null
  ma_tra_ve?: string | null
  back_to_customer?: boolean | null
  so_form_a?: string | null
  so_bb?: string | null
  customer?: string | null
  dia_chi?: string | null
  nguoi_lien_he?: string | null
  dien_thoai?: string | null
  counter?: string | null
  huong_giai_quyet?: string | null
  ngay_hen_tra?: string | null
  ghi_chu?: string | null
  lap_tra?: boolean | null
  lap_tra_ma?: string | null
  lap_tra_sl?: number | null
  lap_tra_luc?: string | null
}

interface PlInvoiceRow {
  id: number
  do_no?: string | null
  item_no?: string | null
  serial: string
  model?: string | null
  fob_date?: string | null
  invoice_no?: string | null
}

interface DmHangRaw extends KhoBHCatalogItem {
  id: number
}

type DmHangRow = KhoBHRow<DmHangRaw>

interface ImportIssue {
  line: number
  reason: string
}

interface ImportPreviewItem {
  _dup?: boolean
  [key: string]: unknown
}

const fmtVN = (iso: unknown): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

// Tải CSV (BOM UTF-8) cho Excel đọc tiếng Việt đúng.
function downloadCSV(name: string, rows: string[][]) {
  const body = rows.map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n')
  const blob = new Blob(['\uFEFF' + body], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

// Tải file Word qua fetch để bắt lỗi JSON thành toast (không chuyển trang lỗi) và biết khi nào tải xong.
async function downloadDocFile(url: string, fallbackName: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(url)
    if (!res.ok) {
      let msg = `Lỗi xuất file (${res.status})`
      try {
        const j = (await res.json()) as { error?: string }
        if (j?.error) msg = j.error
      } catch { /* giữ msg mặc định */ }
      return { ok: false, error: msg }
    }
    const cd = res.headers.get('Content-Disposition') || ''
    const m = /filename="?([^";]+)"?/i.exec(cd)
    const fname = m?.[1] || fallbackName
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objUrl
    a.download = fname
    a.click()
    URL.revokeObjectURL(objUrl)
    return { ok: true }
  } catch {
    return { ok: false, error: 'Lỗi kết nối khi tải file Word' }
  }
}

const lbl = 'block text-xs font-medium text-slate-500 mb-1'
const inp = 'w-full h-9 px-2.5 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none bg-white'

export function FbvnModule() {
  const [tab, setTab] = useState<Tab>('so')
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()
  const { users, customers } = useShared()

  const ktvOptions = useMemo(() => {
    const listUsers = (users || []) as SharedUser[]
    return listUsers
      .filter(u => u.role === 'ktv' && u.active !== false && u.is_active !== false)
      .map(u => u.full_name || '')
      .filter(Boolean)
  }, [users])

  const customerList = useMemo(() => (customers || []) as SharedCustomer[], [customers])

  const [list, setList] = useState<BhCase[]>([])
  const [plinvoice, setPlinvoice] = useState<PlInvoiceRow[]>([])
  const [dmRaw, setDmRaw] = useState<DmHangRaw[]>([])
  const [loading, setLoading] = useState(true)

  // Tồn kho BH tính NGAY TẠI CLIENT từ dmRaw + list (không đọc bảng fbvn lần 2, tự đồng bộ khi 1 trong 2 bảng reload).
  const { data: dmhang, orphan: dmOrphan } = useMemo(() => buildKhoBH(dmRaw, list), [dmRaw, list])

  const fetchJson = useCallback(async <T,>(url: string): Promise<T[]> => {
    const res = await fetch(url)
    const j = (await res.json()) as { data?: T[]; error?: string }
    if (!res.ok) throw new Error(j.error || `Lỗi tải dữ liệu (${res.status})`)
    return j.data || []
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([
      fetchJson<BhCase>('/api/admin/bao-hanh/fbvn'),
      fetchJson<PlInvoiceRow>('/api/admin/bao-hanh/plinvoice'),
      fetchJson<DmHangRaw>('/api/admin/bao-hanh/dmhang'),
    ])
      .then(([a, b, c]) => {
        if (!active) return
        setList(a)
        setPlinvoice(b)
        setDmRaw(c)
      })
      .catch((e: unknown) => {
        if (!active) return
        notify('error', e instanceof Error ? e.message : 'Lỗi tải dữ liệu')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [fetchJson, notify])

  const reloadCases = useCallback(async () => {
    try {
      setList(await fetchJson<BhCase>('/api/admin/bao-hanh/fbvn'))
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tải Sổ bảo hành')
    }
  }, [fetchJson, notify])

  const reloadPl = useCallback(async () => {
    try {
      setPlinvoice(await fetchJson<PlInvoiceRow>('/api/admin/bao-hanh/plinvoice'))
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tải PL-Invoice')
    }
  }, [fetchJson, notify])

  const reloadDm = useCallback(async () => {
    try {
      setDmRaw(await fetchJson<DmHangRaw>('/api/admin/bao-hanh/dmhang'))
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tải Kho hàng BH')
    }
  }, [fetchJson, notify])

  const TABS: { k: Tab; label: string; count?: number }[] = [
    { k: 'so', label: 'Sổ bảo hành', count: list.length },
    { k: 'plinvoice', label: 'PL-Invoice', count: plinvoice.length },
    { k: 'dmhang', label: 'Kho hàng BH', count: dmhang.length },
  ]

  return (
    <div className="space-y-3">
      {/* Thanh tab con STICKY kiểu UNDERLINE trên NỀN XÁM (chuẩn chung v2). */}
      <div className="sticky top-0 z-20 -mx-2 px-2 pt-1 bg-slate-200/95 backdrop-blur">
        <div className="bg-slate-200 -mx-2 px-2 flex gap-1 border-b border-slate-200 overflow-x-auto">
          {TABS.map(t => (
            <button
              key={t.k}
              onClick={() => setTab(t.k)}
              className={`px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 transition inline-flex items-center gap-1.5 ${
                tab === t.k ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>{t.label}</span>
              {!loading && typeof t.count === 'number' && (
                <span className={`text-[11px] px-1.5 py-0.5 rounded-full ${tab === t.k ? 'bg-blue-100 text-blue-700' : 'bg-slate-300/70 text-slate-600'}`}>
                  {t.count.toLocaleString('vi-VN')}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {tab === 'so' && (
        <SoTab
          list={list}
          loading={loading}
          plinvoice={plinvoice}
          dmhang={dmhang}
          ktvOptions={ktvOptions}
          customers={customerList}
          notify={notify}
          confirm={confirm}
          reload={reloadCases}
        />
      )}
      {tab === 'plinvoice' && (
        <PlInvoiceTab rows={plinvoice} notify={notify} confirm={confirm} reload={reloadPl} />
      )}
      {tab === 'dmhang' && (
        <DmHangTab rows={dmhang} orphan={dmOrphan} notify={notify} confirm={confirm} reload={reloadDm} />
      )}
      {toastNode}
      {confirmNode}
    </div>
  )
}

// ─────────────────────────────── SỔ BẢO HÀNH ───────────────────────────────
const BH_STEPS: { key: 'claim_sent' | 'goods_received' | 'back_to_customer'; label: string; short: string }[] = [
  { key: 'claim_sent', label: 'Gửi hãng', short: 'G' },
  { key: 'goods_received', label: 'Hàng về', short: 'V' },
  { key: 'back_to_customer', label: 'Trả khách', short: 'T' },
]

const progRank = (r: BhCase) => (r.claim_sent ? 4 : 0) + (r.goods_received ? 2 : 0) + (r.back_to_customer ? 1 : 0)

function StepDot({ on, short }: { on: boolean; short: string }) {
  return (
    <span
      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold leading-none border shrink-0"
      style={on ? { borderColor: '#0F6E56', background: '#0F6E56', color: '#fff' } : { borderColor: '#D3D1C7', color: '#9a988f' }}
    >
      {short}
    </span>
  )
}

function StepChips({ r }: { r: BhCase }) {
  return (
    <div className="flex items-center gap-1">
      {BH_STEPS.map(s => {
        const on = !!r[s.key]
        return (
          <span
            key={s.key}
            title={`${s.label}: ${on ? 'đã xong' : 'chưa'}`}
            className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold leading-none border"
            style={on ? { borderColor: '#0F6E56', background: '#0F6E56', color: '#fff' } : { borderColor: '#D3D1C7', color: '#9a988f' }}
          >
            {s.short}
          </span>
        )
      })}
    </div>
  )
}

type SortKey = 'id' | 'so_form_a' | 'ngay' | 'serial' | 'model' | 'product_code' | 'on_air' | '_prog' | 'fbvn_claim_no' | 'customer'

interface SoTabProps {
  list: BhCase[]
  loading: boolean
  plinvoice: PlInvoiceRow[]
  dmhang: DmHangRow[]
  ktvOptions: string[]
  customers: SharedCustomer[]
  notify: NotifyFn
  confirm: ConfirmFn
  reload: () => Promise<void>
}

function SoTab({ list, loading, plinvoice, dmhang, ktvOptions, customers, notify, confirm, reload }: SoTabProps) {
  const [q, setQ] = useState('')
  const [fYear, setFYear] = useState('')
  const [fKtv, setFKtv] = useState('')
  const [fSent, setFSent] = useState('')   // '' | 'yes' | 'no'
  const [fGoods, setFGoods] = useState('') // '' | 'yes' | 'no'
  const [fCust, setFCust] = useState('')   // '' | 'yes' | 'no'
  const [fMuon, setFMuon] = useState(false)
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'id', dir: -1 })
  const [editing, setEditing] = useState<BhCase | null>(null)
  const [openingId, setOpeningId] = useState<string | number | null>(null)
  const [exportingKey, setExportingKey] = useState<string | null>(null)
  const [lapTra, setLapTra] = useState<BhCase | null>(null)

  const years = useMemo(
    () => Array.from(new Set(list.map(r => String(r.ngay || '').slice(0, 4)).filter(Boolean))).sort().reverse(),
    [list],
  )

  const dmNameMap = useMemo(() => {
    const m: Record<string, string> = {}
    for (const d of dmhang) {
      const k = String(d.ma_hang || '').trim().toUpperCase()
      if (k && d.ten_hang) m[k] = d.ten_hang
    }
    return m
  }, [dmhang])

  const vtName = useCallback(
    (r: BhCase) => dmNameMap[String(r.product_code || '').trim().toUpperCase()] || r.ten_claim || '',
    [dmNameMap],
  )

  const khoTon = useMemo(() => {
    const m: Record<string, number> = {}
    for (const d of dmhang) {
      const k = String(d.ma_hang || '').trim().toUpperCase()
      if (k) m[k] = Number(d.ton || 0)
    }
    return m
  }, [dmhang])

  const isDangMuon = useCallback((r: BhCase) => isCaseDangMuon(r, khoTon), [khoTon])

  // Thống kê nhanh theo toàn bộ Sổ (để lọc 1 bấm).
  const stats = useMemo(() => {
    let chuaGui = 0, choHang = 0, chuaTra = 0, dangMuon = 0
    for (const r of list) {
      if (r.co_claim && !r.claim_sent) chuaGui++
      if (r.claim_sent && !r.goods_received) choHang++
      if (!r.back_to_customer) chuaTra++
      if (isDangMuon(r)) dangMuon++
    }
    return { total: list.length, chuaGui, choHang, chuaTra, dangMuon }
  }, [list, isDangMuon])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const rows = list.filter(r => {
      if (fYear && String(r.ngay || '').slice(0, 4) !== fYear) return false
      if (fKtv && r.ktv !== fKtv) return false
      if (fSent && (fSent === 'yes') !== !!r.claim_sent) return false
      if (fGoods && (fGoods === 'yes') !== !!r.goods_received) return false
      if (fCust && (fCust === 'yes') !== !!r.back_to_customer) return false
      if (fMuon && !isDangMuon(r)) return false
      if (needle) {
        const hay = `${r.serial || ''} ${r.product_code || ''} ${r.ma_tra_ve || ''} ${vtName(r)} ${r.ten_claim || ''} ${r.model || ''} ${r.customer || ''} ${r.so_form_a || ''} ${r.so_bb || ''} ${r.fbvn_claim_no || ''}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
    const { k, dir } = sort
    return [...rows].sort((a, b) => {
      const va = k === '_prog' ? progRank(a) : (a[k] ?? '')
      const vb = k === '_prog' ? progRank(b) : (b[k] ?? '')
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir
    })
  }, [list, q, fYear, fKtv, fSent, fGoods, fCust, fMuon, sort, isDangMuon, vtName])

  const paged = usePaged(filtered, 'fbvn-so')

  const toggleSort = (k: SortKey) => setSort(s => s.k === k ? { k, dir: (s.dir * -1) as 1 | -1 } : { k, dir: 1 })
  const th = (k: SortKey, label: string, cls = '') => (
    <th onClick={() => toggleSort(k)} className={`px-2.5 py-2 font-medium cursor-pointer select-none hover:text-blue-600 whitespace-nowrap ${cls}`}>
      {label}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  )

  const clearFilters = () => {
    setQ(''); setFYear(''); setFKtv(''); setFSent(''); setFGoods(''); setFCust(''); setFMuon(false)
  }

  const del = async (r: BhCase) => {
    if (!r.id) return
    if (!(await confirm(`Xóa ca bảo hành (serial ${r.serial || '-'})?`, { confirmLabel: 'Xóa', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/bao-hanh/fbvn?id=${r.id}`, { method: 'DELETE' })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã xóa'); reload() }
      else notify('error', j.error || 'Lỗi xóa')
    } catch { notify('error', 'Lỗi kết nối khi xóa') }
  }

  // Nạp FULL dòng theo id trước khi mở form Sửa; nếu lỗi tuyệt đối KHÔNG fallback sang dòng rút gọn (tránh ghi đè NULL).
  const openEdit = async (r: BhCase) => {
    if (!r.id || openingId != null) return
    setOpeningId(r.id)
    try {
      const res = await fetch(`/api/admin/bao-hanh/fbvn?id=${r.id}`)
      const j = (await res.json()) as { data?: BhCase; error?: string }
      if (!res.ok || !j.data) {
        notify('error', j.error || 'Không tải được chi tiết ca bảo hành')
        return
      }
      setEditing(j.data)
    } catch {
      notify('error', 'Lỗi kết nối khi tải chi tiết ca')
    } finally {
      setOpeningId(null)
    }
  }

  const exportRowDoc = async (kind: 'form-a' | 'bb', r: BhCase) => {
    if (!r.id) return
    const key = `${kind}:${r.id}`
    if (exportingKey) return
    setExportingKey(key)
    try {
      const res = await downloadDocFile(`/api/admin/bao-hanh/${kind}?id=${r.id}`, `${kind}-${r.id}.docx`)
      if (!res.ok) {
        notify('error', res.error || 'Lỗi xuất file Word')
        return
      }
      // Nếu ca chưa có số Form A / BB thì reload ngay để bảng hiện số HST-... vừa cấp.
      if ((kind === 'form-a' && !r.so_form_a) || (kind === 'bb' && !r.so_bb)) {
        await reload()
      }
    } finally {
      setExportingKey(null)
    }
  }

  const undoLapTra = async (r: BhCase) => {
    if (!r.id) return
    if (!(await confirm('Hủy lắp trả — mở lại trạng thái "đang mượn"?', { confirmLabel: 'Hủy lắp trả', danger: true }))) return
    try {
      const res = await fetch('/api/admin/bao-hanh/lap-tra', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: r.id, undo: true }),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã hủy lắp trả.'); reload() }
      else notify('error', j.error || 'Lỗi hủy lắp trả')
    } catch { notify('error', 'Lỗi kết nối') }
  }

  const exportCSV = () => {
    const head = ['Số Form A', 'Số BB', 'Ngày', 'Serial', 'Model', 'Mã VT', 'Mã trả về', 'Tên hàng', 'On-air', 'Gửi hãng', 'Hàng về', 'Trả khách', 'FBVN No.', 'Khách']
    const yn = (v: unknown) => (v ? 'x' : '')
    const rows = filtered.map(r => [
      r.so_form_a || '', r.so_bb || '', fmtVN(r.ngay), r.serial || '', r.model || '',
      r.product_code || '', r.ma_tra_ve || '', vtName(r), fmtVN(r.on_air),
      yn(r.claim_sent), yn(r.goods_received), yn(r.back_to_customer), r.fbvn_claim_no || '', r.customer || '',
    ])
    downloadCSV('so-bao-hanh-fbvn.csv', [head, ...rows])
  }

  const hasFilters = !!(q || fYear || fKtv || fSent || fGoods || fCust || fMuon)

  return (
    <div>
      {/* Thanh KPI đếm nhanh + bấm lọc 1 chạm */}
      <div className="flex flex-wrap gap-2 mb-2 px-1">
        <button
          onClick={clearFilters}
          className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1.5 transition ${
            !hasFilters ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span>Tổng ca</span>
          <span className="font-bold">{stats.total.toLocaleString('vi-VN')}</span>
        </button>
        <button
          onClick={() => { clearFilters(); setFSent('no') }}
          className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1.5 transition ${
            fSent === 'no' && !fGoods && !fCust && !fMuon ? 'bg-slate-800 border-slate-800 text-white font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span>Chưa gửi hãng</span>
          <span className="font-bold">{stats.chuaGui.toLocaleString('vi-VN')}</span>
        </button>
        <button
          onClick={() => { clearFilters(); setFSent('yes'); setFGoods('no') }}
          className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1.5 transition ${
            fSent === 'yes' && fGoods === 'no' && !fCust && !fMuon ? 'bg-amber-50 border-amber-300 text-amber-800 font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span>Chờ hàng về</span>
          <span className="font-bold">{stats.choHang.toLocaleString('vi-VN')}</span>
        </button>
        <button
          onClick={() => { clearFilters(); setFCust('no') }}
          className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1.5 transition ${
            fCust === 'no' && !fSent && !fGoods && !fMuon ? 'bg-orange-50 border-orange-300 text-orange-800 font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span>Chưa trả khách</span>
          <span className="font-bold">{stats.chuaTra.toLocaleString('vi-VN')}</span>
        </button>
        <button
          onClick={() => { clearFilters(); setFMuon(true) }}
          className={`px-2.5 py-1 rounded-md border text-xs inline-flex items-center gap-1.5 transition ${
            fMuon ? 'bg-rose-50 border-rose-300 text-rose-700 font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <span>Đang mượn</span>
          <span className={`font-bold ${stats.dangMuon > 0 && !fMuon ? 'text-rose-600' : ''}`}>{stats.dangMuon.toLocaleString('vi-VN')}</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-2 items-center mb-2 px-1">
        <div className="relative flex-1 min-w-[180px] max-w-xs">
          <SearchInput value={q} onChange={setQ} placeholder="Tìm serial, mã VT, khách, số…" />
        </div>
        <select value={fYear} onChange={e => setFYear(e.target.value)} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
          <option value="">Mọi năm</option>
          {years.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <select value={fKtv} onChange={e => setFKtv(e.target.value)} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
          <option value="">Mọi KTV</option>
          {ktvOptions.map(k => <option key={k} value={k}>{k}</option>)}
        </select>
        <select value={fSent} onChange={e => setFSent(e.target.value)} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
          <option value="">Gửi hãng: tất cả</option>
          <option value="yes">Đã gửi</option>
          <option value="no">Chưa gửi</option>
        </select>
        <select value={fGoods} onChange={e => setFGoods(e.target.value)} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
          <option value="">Hàng về: tất cả</option>
          <option value="yes">Đã về</option>
          <option value="no">Chưa về</option>
        </select>
        <select value={fCust} onChange={e => setFCust(e.target.value)} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
          <option value="">Trả khách: tất cả</option>
          <option value="yes">Đã trả</option>
          <option value="no">Chưa trả</option>
        </select>
        <label className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-sm text-slate-700 inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input type="checkbox" checked={fMuon} onChange={e => setFMuon(e.target.checked)} className="accent-rose-600" />
          <span>Đang mượn</span>
        </label>
        <ClearFilters show={hasFilters} onClear={clearFilters} />
        <div className="flex-1" />
        <button onClick={() => setEditing({})} className="h-9 px-3 rounded-md bg-blue-600 text-white text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-blue-700">
          <Plus className="w-4 h-4" />Thêm ca
        </button>
        <button onClick={exportCSV} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50">
          <Download className="w-4 h-4" />CSV
        </button>
      </div>

      <Pagination
        top
        page={paged.page}
        pageCount={paged.pageCount}
        total={paged.total}
        perPage={paged.perPage}
        onPage={paged.setPage}
        onPerPage={paged.setPerPage}
        unit="ca"
      />

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200">
              {th('so_form_a', 'Số')}
              {th('ngay', 'Ngày')}
              {th('serial', 'Serial')}
              {th('model', 'Model')}
              {th('product_code', 'Vật tư')}
              {th('on_air', 'On-air')}
              {th('_prog', 'Trạng thái')}
              {th('fbvn_claim_no', 'FBVN No.')}
              {th('customer', 'Khách')}
              <th className="px-2.5 py-2 font-medium">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={10} className="text-center py-8 text-slate-400">Đang tải…</td></tr>
            ) : paged.pageItems.length === 0 ? (
              <tr><td colSpan={10} className="text-center py-8 text-slate-400">Chưa có ca nào.</td></tr>
            ) : (
              paged.pageItems.map(r => {
                const allDone = !!r.claim_sent && !!r.goods_received && !!r.back_to_customer
                const none = !r.claim_sent && !r.goods_received && !r.back_to_customer
                const borderColor = allDone ? '#639922' : none ? '#888780' : '#EF9F27'
                const td = `px-2.5 py-1.5 ${allDone ? 'text-slate-400 line-through' : 'text-slate-700'}`
                const busyFormA = exportingKey === `form-a:${r.id}`
                const busyBb = exportingKey === `bb:${r.id}`
                const busyOpen = openingId === r.id
                return (
                  <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50" style={{ borderLeft: `3px solid ${borderColor}` }}>
                    <td className={`${td} whitespace-nowrap`}>
                      {(r.so_form_a || r.so_bb) ? (
                        <div className="flex flex-col items-start gap-0.5">
                          {r.so_form_a && (
                            <span title="Số Form A (claim hãng)" className="inline-block font-mono text-[11px] font-medium leading-tight px-2 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700">
                              {r.so_form_a}
                            </span>
                          )}
                          {r.so_bb && (
                            <span title="Số BB bàn giao khách" className="inline-block font-mono text-[11px] font-medium leading-tight px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700">
                              {r.so_bb}
                            </span>
                          )}
                        </div>
                      ) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className={td}>{fmtVN(r.ngay)}</td>
                    <td className={`${td} font-mono`}>{r.serial || ''}</td>
                    <td className={td}>{r.model || ''}</td>
                    <td className={td}>
                      <div className="leading-snug">
                        <div>
                          <span className="font-mono">{r.product_code || ''}</span>
                          {vtName(r) && <span className="text-slate-400"> · {vtName(r)}</span>}
                        </div>
                        {r.ma_tra_ve && String(r.ma_tra_ve).trim() && String(r.ma_tra_ve).trim().toUpperCase() !== String(r.product_code || '').trim().toUpperCase() && (
                          <div className="flex items-center gap-1 mt-0.5 text-emerald-700" title={`Hãng trả mã ${r.ma_tra_ve}${r.goods_received_date ? ` ngày ${fmtVN(r.goods_received_date)}` : ''}`}>
                            <span className="text-[11px] leading-none" aria-hidden="true">▸</span>
                            <span className="font-mono font-medium">{r.ma_tra_ve}</span>
                            <span className="text-[11px] font-medium leading-tight px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">mã mới</span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className={td}>{fmtVN(r.on_air)}</td>
                    <td className="px-2.5 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <StepChips r={r} />
                        {isDangMuon(r) && (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">đang mượn</span>
                        )}
                        {r.lap_tra && (
                          <span
                            title={`Lắp vật tư ${r.lap_tra_ma || ''} ×${r.lap_tra_sl || 1}${r.lap_tra_luc ? ' · ' + fmtVN(r.lap_tra_luc) : ''}`}
                            className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                          >
                            đã lắp trả
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={`${td} font-mono whitespace-nowrap`}>{r.fbvn_claim_no || ''}</td>
                    <td className={td}>{r.customer || ''}</td>
                    <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-500">
                      {isDangMuon(r) && (
                        <button title="Lắp trả — hoàn vật tư mượn về kho, lắp vật tư hãng trả vào máy" onClick={() => setLapTra(r)} className="hover:text-emerald-600 mr-2">
                          <ArrowLeftRight className="w-4 h-4 inline" />
                        </button>
                      )}
                      {r.lap_tra && (
                        <button title="Hủy lắp trả (mở lại đang mượn)" onClick={() => undoLapTra(r)} className="hover:text-amber-600 mr-2">
                          <ArrowLeftRight className="w-4 h-4 inline opacity-40" />
                        </button>
                      )}
                      {r.co_claim && (
                        <button
                          disabled={!!exportingKey}
                          title="Xuất Form (A)"
                          onClick={() => exportRowDoc('form-a', r)}
                          className="hover:text-blue-600 mr-2 disabled:opacity-40"
                        >
                          {busyFormA ? <Loader2 className="w-4 h-4 inline animate-spin" /> : <FileText className="w-4 h-4 inline" />}
                        </button>
                      )}
                      {r.co_ban_giao && (
                        <button
                          disabled={!!exportingKey}
                          title="Xuất BB Bàn giao"
                          onClick={() => exportRowDoc('bb', r)}
                          className="hover:text-blue-600 mr-2 disabled:opacity-40"
                        >
                          {busyBb ? <Loader2 className="w-4 h-4 inline animate-spin" /> : <ClipboardList className="w-4 h-4 inline" />}
                        </button>
                      )}
                      <button disabled={busyOpen} title="Sửa" onClick={() => openEdit(r)} className="hover:text-blue-600 mr-2 disabled:opacity-40">
                        {busyOpen ? <Loader2 className="w-4 h-4 inline animate-spin" /> : <Pencil className="w-4 h-4 inline" />}
                      </button>
                      <button title="Xóa" onClick={() => del(r)} className="hover:text-rose-600">
                        <Trash2 className="w-4 h-4 inline" />
                      </button>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={paged.page}
        pageCount={paged.pageCount}
        total={paged.total}
        perPage={paged.perPage}
        onPage={paged.setPage}
        unit="ca"
      />

      {editing && (
        <FbvnForm
          initial={editing}
          list={list}
          plinvoice={plinvoice}
          dmhang={dmhang}
          ktvOptions={ktvOptions}
          customers={customers}
          notify={notify}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload() }}
        />
      )}
      {lapTra && (
        <LapTraDialog
          row={lapTra}
          dmhang={dmhang}
          vtName={vtName}
          notify={notify}
          onClose={() => setLapTra(null)}
          onDone={() => { setLapTra(null); reload() }}
        />
      )}
    </div>
  )
}

// ─────────────────────────────── FORM 1 CA ───────────────────────────────
const lblR = (t: string) => <label className={lbl}>{t} <span className="text-rose-500">*</span></label>

function FormChk({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700 py-0.5 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

interface FbvnFormProps {
  initial: BhCase
  list: BhCase[]
  plinvoice: PlInvoiceRow[]
  dmhang: DmHangRow[]
  ktvOptions: string[]
  customers: SharedCustomer[]
  notify: NotifyFn
  onClose: () => void
  onSaved: () => void
}

function FbvnForm({ initial, list, plinvoice, dmhang, ktvOptions, customers, notify, onClose, onSaved }: FbvnFormProps) {
  const [f, setF] = useState<BhCase>(() => ({
    co_claim: true,
    co_ban_giao: true,
    don_vi: 'piece',
    ngay: vnTodayISO(),
    huong_giai_quyet: 'Trả hàng bảo hành',
    ...initial,
  }))
  const [saving, setSaving] = useState(false)
  const [initialCaseSnap] = useState<BhCase>(() => ({ ...f }))
  const isEditingCase = Boolean(f.id)
  const isCaseDirty = !isEditingCase || !isSameDirtyValue(initialCaseSnap, f)

  const set = <K extends keyof BhCase>(k: K, v: BhCase[K]) => setF(p => ({ ...p, [k]: v }))

  const serialTrim = String(f.serial || '').trim()
  const serialUpper = serialTrim.toUpperCase()

  // Serial LÀ khóa tra cứu (không phân biệt hoa/thường): đổi serial → tự điền (hoặc XÓA) máy/FOB từ PL-Invoice.
  const onSerialChange = (serial: string) => {
    const key = serial.trim().toUpperCase()
    const hit = key ? plinvoice.find(p => String(p.serial || '').trim().toUpperCase() === key) : undefined
    setF(p => ({
      ...p,
      serial,
      item_no: hit?.item_no || '',
      model: hit?.model || '',
      fob_date: hit?.fob_date || '',
      invoice_no: hit?.invoice_no || '',
      do_no: hit?.do_no || '',
    }))
  }

  const serialNotFound = !!serialUpper && !plinvoice.some(p => String(p.serial || '').trim().toUpperCase() === serialUpper)
  const dupCases = useMemo(
    () => serialUpper ? list.filter(r => String(r.serial || '').trim().toUpperCase() === serialUpper && r.id !== f.id) : [],
    [list, serialUpper, f.id],
  )

  // Gợi ý datalist lọc động theo chuỗi gõ (không cắt cứng 500 dòng đầu làm mất dòng mới/cũ).
  const serialSuggestions = useMemo(() => {
    if (!serialUpper) return plinvoice.slice(0, 60)
    return plinvoice.filter(p => String(p.serial || '').toUpperCase().includes(serialUpper) || String(p.model || '').toUpperCase().includes(serialUpper)).slice(0, 60)
  }, [plinvoice, serialUpper])

  const customerQuery = String(f.customer || '').trim().toLowerCase()
  const customerSuggestions = useMemo(() => {
    if (!customerQuery) return customers.slice(0, 60)
    return customers.filter(c => String(c.ten_khach_hang || '').toLowerCase().includes(customerQuery)).slice(0, 60)
  }, [customers, customerQuery])

  const lookupMa = (ma: string) => {
    const key = ma.trim().toUpperCase()
    const hit = dmhang.find(d => String(d.ma_hang || '').trim().toUpperCase() === key)
    if (hit?.ten_hang) setF(p => ({ ...p, ten_claim: hit.ten_hang || p.ten_claim }))
  }

  const layKhach = (ten: string) => {
    const hit = customers.find(c => c.ten_khach_hang === ten)
    if (hit) setF(p => ({ ...p, customer: hit.ten_khach_hang, dia_chi: hit.dia_chi || hit.vi_tri_dat_may || p.dia_chi }))
  }

  const onAir = useMemo(() => onAirFromFob(f.fob_date), [f.fob_date])
  const claimRef = f.ngay || vnTodayISO()
  const oaExpired = !!onAir && isExpired(onAir, claimRef)
  const expired = !!f.co_claim && oaExpired

  const miss = useMemo(() => {
    const m: string[] = []
    const s = (v: unknown) => String(v ?? '').trim()
    if (!f.co_claim && !f.co_ban_giao) { m.push('bật ít nhất 1 mặt'); return m }
    if (!serialTrim) m.push('Serial')
    else if (!f.fob_date) m.push('Serial hợp lệ trong PL-Invoice')
    if (!s(f.ten_claim)) m.push('Tên hàng')
    if (f.co_claim) {
      if (!s(f.product_code)) m.push('Mã vật tư')
      if (!s(f.don_vi)) m.push('ĐVT')
      if (!f.defect_date) m.push('Ngày hỏng')
      if (!s(f.contents)) m.push('Contents (EN)')
      if (!s(f.possible_cause)) m.push('Possible Cause (EN)')
      if (!f.ngay) m.push('Ngày lập')
      if (!s(f.ktv)) m.push('KTV')
    }
    if (f.co_ban_giao) {
      if (!s(f.customer)) m.push('Khách hàng')
      if (!s(f.dia_chi)) m.push('Địa chỉ')
      if (!s(f.counter)) m.push('Counter')
      if (!s(f.huong_giai_quyet)) m.push('Hướng giải quyết')
      if (!s(f.tinh_trang_vi)) m.push('Tình trạng (VN)')
      if (!s(f.nguyen_nhan_vi)) m.push('Nguyên nhân (VN)')
    }
    return m
  }, [f, serialTrim])

  const canSave = miss.length === 0 && !expired

  const persist = async (): Promise<number | string | null> => {
    const method = f.id ? 'PUT' : 'POST'
    const res = await fetch('/api/admin/bao-hanh/fbvn', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(f),
    })
    const j = (await res.json()) as { id?: number | string; error?: string }
    if (!res.ok) { notify('error', j.error || 'Lỗi lưu'); return null }
    return f.id || j.id || null
  }

  const blockReason = () => expired
    ? `Ngày lập claim (${fmtVN(claimRef)}) đã quá hạn bảo hành (On-air ${fmtVN(onAir)}) — sửa ngày lập hoặc bỏ tick "Claim hãng".`
    : `Thiếu: ${miss.join(', ')}`

  const save = async () => {
    if (isEditingCase && !isCaseDirty) return
    if (!canSave) { notify('error', blockReason()); return }
    setSaving(true)
    try {
      const id = await persist()
      if (id) { notify('success', 'Đã lưu'); onSaved() }
    } catch { notify('error', 'Lỗi lưu') } finally { setSaving(false) }
  }

  const exportDoc = async (kind: 'form-a' | 'bb') => {
    if (!canSave) { notify('error', blockReason()); return }
    setSaving(true)
    try {
      const id = await persist()
      if (!id) return
      const dlRes = await downloadDocFile(`/api/admin/bao-hanh/${kind}?id=${id}`, `${kind}-${id}.docx`)
      if (!dlRes.ok) {
        notify('error', dlRes.error || 'Đã lưu nhưng lỗi xuất file Word')
        onSaved()
        return
      }
      notify('success', 'Đã lưu và tải file Word')
      onSaved()
    } catch { notify('error', 'Lỗi kết nối') } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div className="bg-slate-50 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-xl" onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 bg-white rounded-t-xl shrink-0">
          <div className="font-semibold text-slate-800">{f.id ? 'Sửa ca bảo hành' : 'Thêm ca bảo hành'}{f.so_form_a ? ` · ${f.so_form_a}` : ''}</div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="flex gap-4 items-center">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
              <input type="checkbox" checked={!!f.co_claim} onChange={e => set('co_claim', e.target.checked)} /> ① Claim hãng (Form A)
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer">
              <input type="checkbox" checked={!!f.co_ban_giao} onChange={e => set('co_ban_giao', e.target.checked)} /> ② Bàn giao khách (BB)
            </label>
          </div>

          {(f.co_claim || f.co_ban_giao) && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="text-sm font-semibold text-slate-700">Máy &amp; hàng hóa (dùng chung 2 form)</div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className={lbl}>Serial <span className="text-rose-500">*</span></label>
                  <input list="pl-serials" className={inp} value={f.serial || ''} onChange={e => onSerialChange(e.target.value)} placeholder="Tra PL-Invoice" />
                  <datalist id="pl-serials">
                    {serialSuggestions.map(p => <option key={p.id} value={p.serial}>{p.model || ''}</option>)}
                  </datalist>
                </div>
                <div><label className={lbl}>Mã máy</label><input readOnly tabIndex={-1} title="Tự điền từ PL-Invoice theo Serial" className={`${inp} bg-slate-100 text-slate-500 cursor-not-allowed`} value={f.item_no || ''} /></div>
                <div className="md:col-span-2"><label className={lbl}>Model</label><input readOnly tabIndex={-1} className={`${inp} bg-slate-100 text-slate-500 cursor-not-allowed`} value={f.model || ''} /></div>
                <div><label className={lbl}>Invoice No</label><input readOnly tabIndex={-1} className={`${inp} bg-slate-100 text-slate-500 cursor-not-allowed`} value={f.invoice_no || ''} /></div>
                <div><label className={lbl}>DO / PL</label><input readOnly tabIndex={-1} className={`${inp} bg-slate-100 text-slate-500 cursor-not-allowed`} value={f.do_no || ''} /></div>
                <div><label className={lbl}>FOB Date</label><input readOnly tabIndex={-1} className={`${inp} bg-slate-100 text-slate-500 cursor-not-allowed`} value={fmtVN(f.fob_date)} /></div>
                <div className="flex items-end pb-1">
                  {onAir
                    ? <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap ${oaExpired ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>{oaExpired ? <AlertTriangle className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}On-air {fmtVN(onAir)}</span>
                    : <span className="text-xs text-slate-400">On-air tự tính khi có FOB</span>}
                </div>
              </div>
              {serialNotFound && (
                <div className="flex items-start gap-2 text-sm rounded-md px-3 py-2 bg-amber-50 border border-amber-300 text-amber-800">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>Serial <b>{serialTrim}</b> chưa có trong PL-Invoice — chưa tự điền được máy/FOB. Hãy thêm vào tab <b>PL-Invoice</b> trước (hoặc kiểm tra lại serial).</span>
                </div>
              )}
              {dupCases.length > 0 && (
                <div className="flex items-start gap-2 text-sm rounded-md px-3 py-2 bg-rose-50 border border-rose-300 text-rose-700">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>Serial <b>{serialTrim}</b> đã có <b>{dupCases.length}</b> ca bảo hành: {dupCases.slice(0, 5).map(r => `${r.so_form_a || '(chưa số)'}${r.ngay ? ' · ' + fmtVN(r.ngay) : ''}`).join(' ; ')}{dupCases.length > 5 ? '…' : ''}. Kiểm tra kẻo trùng.</span>
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  {f.co_claim ? lblR('Mã vật tư') : <label className={lbl}>Mã vật tư</label>}
                  <input list="dm-ma" className={`${inp} font-mono uppercase`} value={f.product_code || ''} onChange={e => { const v = e.target.value.toUpperCase(); set('product_code', v); lookupMa(v) }} />
                  <datalist id="dm-ma">{dmhang.map(d => <option key={d.id} value={d.ma_hang}>{d.ten_hang || ''}</option>)}</datalist>
                </div>
                <div className="md:col-span-2">{lblR('Tên hàng (Name of Goods / Hàng hóa)')}<input className={inp} value={f.ten_claim || ''} onChange={e => set('ten_claim', e.target.value)} /></div>
                <div>{f.co_claim ? lblR('ĐVT') : <label className={lbl}>ĐVT</label>}<input className={inp} value={f.don_vi || ''} onChange={e => set('don_vi', e.target.value)} placeholder="piece" /></div>
              </div>
            </div>
          )}

          {f.co_claim && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="text-sm font-semibold text-blue-700">① Claim hãng → Form (A) <span className="font-normal text-slate-400">· nhập tiếng Anh</span></div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>{lblR('Ngày lập')}<DateField value={f.ngay || ''} onChange={v => set('ngay', v)} heightClass="h-9" className="w-full" /></div>
                <div>
                  {lblR('KTV (CE)')}
                  <select value={f.ktv || ''} onChange={e => set('ktv', e.target.value)} className={inp}>
                    <option value="">—</option>
                    {ktvOptions.map(k => <option key={k} value={k}>{k}</option>)}
                  </select>
                </div>
                <div>{lblR('Defect date (Ngày hỏng)')}<DateField value={f.defect_date || ''} onChange={v => set('defect_date', v)} heightClass="h-9" className="w-full" /></div>
                <div className="md:col-span-4">{lblR('Contents of Quality Problem')}<input className={inp} value={f.contents || ''} onChange={e => set('contents', e.target.value)} placeholder="vd: Machine cannot boot" /></div>
                <div className="md:col-span-4">{lblR('Possible Cause')}<input className={inp} value={f.possible_cause || ''} onChange={e => set('possible_cause', e.target.value)} placeholder="vd: LVPS fault" /></div>
              </div>
              <div className="pt-1">
                <div className={lbl}>Tiến trình</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="bg-white border border-slate-200 rounded-md p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <StepDot on={!!f.claim_sent} short="G" />
                      <FormChk checked={!!f.claim_sent} onChange={v => set('claim_sent', v)} label="Đã gửi hãng" />
                    </div>
                    <div className={`text-[11px] mb-1 ${f.claim_sent ? 'text-slate-500' : 'text-slate-300'}`}>Số claim FBVN</div>
                    <input disabled={!f.claim_sent} className="h-8 px-2 rounded-md border border-slate-200 text-sm w-full font-mono disabled:opacity-50 disabled:bg-slate-50 disabled:cursor-not-allowed" value={f.fbvn_claim_no || ''} onChange={e => set('fbvn_claim_no', e.target.value.toUpperCase())} placeholder="hãng cấp sau…" />
                  </div>
                  <div className="bg-white border border-slate-200 rounded-md p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <StepDot on={!!f.goods_received} short="V" />
                      <FormChk checked={!!f.goods_received} onChange={v => set('goods_received', v)} label="Hàng về" />
                    </div>
                    <div className="space-y-2">
                      <div>
                        <div className={`text-[11px] mb-1 ${f.goods_received ? 'text-slate-500' : 'text-slate-300'}`}>Ngày về</div>
                        <DateField value={f.goods_received_date || ''} onChange={v => set('goods_received_date', v)} heightClass="h-8" className="w-full" disabled={!f.goods_received} />
                      </div>
                      <div>
                        <div className={`text-[11px] mb-1 ${f.goods_received ? 'text-slate-500' : 'text-slate-300'}`} title="Chỉ nhập khi hãng trả về mã KHÁC mã đã gửi (mã mới / mã thay thế). Để trống = trả đúng mã gửi.">Mã trả về</div>
                        <input list="dm-ma" disabled={!f.goods_received} className="h-8 px-2 rounded-md border border-slate-200 text-sm w-full font-mono uppercase disabled:opacity-50 disabled:bg-slate-50 disabled:cursor-not-allowed" value={f.ma_tra_ve || ''} onChange={e => set('ma_tra_ve', e.target.value.toUpperCase())} placeholder="nếu khác mã gửi…" />
                      </div>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-md p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <StepDot on={!!f.back_to_customer} short="T" />
                      <FormChk checked={!!f.back_to_customer} onChange={v => set('back_to_customer', v)} label="Đã trả khách" />
                    </div>
                    <div className="text-[11px] text-slate-400 leading-relaxed">Ngày trả + ký nhận ghi trên <b>BB Bàn giao</b> (khối ② bên dưới).</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {f.co_ban_giao && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
              <div className="text-sm font-semibold text-blue-700">② Bàn giao khách → BB Bàn giao <span className="font-normal text-slate-400">· nhập tiếng Việt</span>{f.so_bb ? ` · ${f.so_bb}` : ''}</div>
              <div className="text-xs text-slate-400 -mt-1">Hàng hóa trên BB lấy từ “Tên hàng” ở khối trên{f.ten_claim ? `: ${f.ten_claim}` : ''}.</div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="md:col-span-2">
                  {lblR('Khách hàng')}
                  <input list="kh-list" className={inp} value={f.customer || ''} onChange={e => { set('customer', e.target.value); layKhach(e.target.value) }} />
                  <datalist id="kh-list">
                    {customerSuggestions.map((c, idx) => <option key={c.id ?? idx} value={c.ten_khach_hang || ''} />)}
                  </datalist>
                </div>
                <div className="md:col-span-2">{lblR('Địa chỉ')}<input className={inp} value={f.dia_chi || ''} onChange={e => set('dia_chi', e.target.value)} /></div>
                <div className="md:col-span-2">{lblR('Tình trạng')}<input className={inp} value={f.tinh_trang_vi || ''} onChange={e => set('tinh_trang_vi', e.target.value)} placeholder="vd: Máy không khởi động" /></div>
                <div className="md:col-span-2">{lblR('Nguyên nhân')}<input className={inp} value={f.nguyen_nhan_vi || ''} onChange={e => set('nguyen_nhan_vi', e.target.value)} placeholder="vd: Lỗi bộ nguồn" /></div>
                <div>{lblR('Counter (số đếm)')}<input className={inp} value={f.counter || ''} onChange={e => set('counter', e.target.value)} /></div>
                <div>{lblR('Hướng giải quyết')}<input className={inp} value={f.huong_giai_quyet || ''} onChange={e => set('huong_giai_quyet', e.target.value)} /></div>
                <div><label className={lbl}>Người liên hệ <span className="text-slate-300">(viết tay)</span></label><input className={inp} value={f.nguoi_lien_he || ''} onChange={e => set('nguoi_lien_he', e.target.value)} /></div>
                <div><label className={lbl}>Điện thoại <span className="text-slate-300">(viết tay)</span></label><input className={inp} value={f.dien_thoai || ''} onChange={e => set('dien_thoai', e.target.value)} /></div>
                <div><label className={lbl}>Ngày hẹn trả <span className="text-slate-300">(viết tay)</span></label><DateField value={f.ngay_hen_tra || ''} onChange={v => set('ngay_hen_tra', v)} heightClass="h-9" className="w-full" /></div>
                <div className="md:col-span-3"><label className={lbl}>Ghi chú</label><input className={inp} value={f.ghi_chu || ''} onChange={e => set('ghi_chu', e.target.value)} /></div>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 bg-white rounded-b-xl shrink-0">
          {!canSave && (
            <div className="px-5 pt-2 text-xs text-rose-600 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{expired ? blockReason() : (miss.length ? `Thiếu: ${miss.join(', ')}` : '')}</span>
            </div>
          )}
          <div className="flex gap-2 px-5 py-3 flex-wrap">
            <button disabled={saving || !canSave || !isCaseDirty} onClick={save} className="h-9 px-4 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">{saving ? 'Đang lưu…' : 'Lưu'}</button>
            {f.co_claim && <button disabled={saving || !canSave} onClick={() => exportDoc('form-a')} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"><FileText className="w-4 h-4" />Xuất Form (A)</button>}
            {f.co_ban_giao && <button disabled={saving || !canSave} onClick={() => exportDoc('bb')} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"><ClipboardList className="w-4 h-4" />Xuất BB Bàn giao</button>}
            <button onClick={onClose} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-600 hover:bg-slate-50 ml-auto">Đóng</button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────── PL-INVOICE ───────────────────────────────
interface PlInvoiceTabProps {
  rows: PlInvoiceRow[]
  notify: NotifyFn
  confirm: ConfirmFn
  reload: () => Promise<void>
}

function PlInvoiceTab({ rows, notify, confirm, reload }: PlInvoiceTabProps) {
  const [q, setQ] = useState('')
  const [fBh, setFBh] = useState<'all' | 'valid' | 'expired'>('all')

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase()
    return rows.filter(r => {
      if (fBh !== 'all') {
        const oa = onAirFromFob(r.fob_date)
        const ex = oa ? isExpired(oa) : false
        if (fBh === 'expired' && !ex) return false
        if (fBh === 'valid' && (!oa || ex)) return false
      }
      if (!n) return true
      return `${r.serial || ''} ${r.model || ''} ${r.invoice_no || ''} ${r.do_no || ''} ${r.item_no || ''}`.toLowerCase().includes(n)
    })
  }, [rows, q, fBh])

  const tpl = () => downloadCSV('mau-pl-invoice.csv', [
    ['DO No.', 'Item No. (mã máy)', 'Serial', 'Model', 'Date of Invoice (FOB)', 'Invoice No'],
    ['60004721', 'TM100216', '250020', 'Apeos 7580 (D-B610)', '24/09/2026', '1C26TAS-1172'],
  ])

  const parseRows = (text: string) => {
    const lines = parseSpreadsheetPaste(text)
    const start = lines.length && /serial/i.test(lines[0].join(' ')) ? 1 : 0
    const have = new Set(rows.map(r => String(r.serial || '').trim().toUpperCase()))
    const seen = new Set<string>()
    const items: ImportPreviewItem[] = []
    const issues: ImportIssue[] = []
    lines.slice(start).forEach((c, i) => {
      const ln = i + start + 1
      const rawFob = (c[4] || '').trim()
      const it = {
        do_no: c[0] || '',
        item_no: c[1] || '',
        serial: (c[2] || '').trim(),
        model: c[3] || '',
        fob_date: rawFob,
        invoice_no: c[5] || '',
      }
      if (!it.serial) { issues.push({ line: ln, reason: 'thiếu Serial' }); return }
      if (rawFob && !parseBhDateISO(rawFob)) { issues.push({ line: ln, reason: `ngày FOB không hợp lệ: "${rawFob}"` }); return }
      const key = it.serial.toUpperCase()
      const dup = have.has(key) || seen.has(key)
      seen.add(key)
      items.push({ ...it, fob_date: rawFob ? (parseBhDateISO(rawFob) || rawFob) : '', _dup: dup })
    })
    return { items, issues }
  }

  const onCommit = async (items: ImportPreviewItem[]): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/plinvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = (await res.json()) as { count?: number; inserted?: number; updated?: number; error?: string }
      if (res.ok) {
        notify('success', `Đã xử lý ${j.count ?? items.length} dòng (thêm ${j.inserted ?? 0}, cập nhật ${j.updated ?? 0})`)
        await reload()
        return true
      }
      notify('error', j.error || 'Lỗi nhập PL-Invoice')
      return false
    } catch {
      notify('error', 'Lỗi kết nối khi nhập PL-Invoice')
      return false
    }
  }

  const onAdd = async (row: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/plinvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      })
      const j = (await res.json()) as { updated?: number; error?: string }
      if (res.ok) {
        notify('success', (j.updated ?? 0) > 0 ? 'Đã cập nhật dòng cùng serial' : 'Đã thêm 1 dòng')
        await reload()
        return true
      }
      notify('error', j.error || 'Lỗi lưu')
      return false
    } catch {
      notify('error', 'Lỗi kết nối')
      return false
    }
  }

  const onEdit = async (row: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/plinvoice', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) {
        notify('success', 'Đã cập nhật dòng PL-Invoice')
        await reload()
        return true
      }
      notify('error', j.error || 'Lỗi cập nhật')
      return false
    } catch {
      notify('error', 'Lỗi kết nối')
      return false
    }
  }

  const del = async (r: PlInvoiceRow) => {
    if (!(await confirm(`Xóa dòng PL-Invoice serial ${r.serial}?`, { confirmLabel: 'Xóa', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/bao-hanh/plinvoice?id=${r.id}`, { method: 'DELETE' })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã xóa'); await reload() }
      else notify('error', j.error || 'Lỗi xóa')
    } catch { notify('error', 'Lỗi kết nối khi xóa') }
  }

  const onAirCell = (r: PlInvoiceRow | ImportPreviewItem) => {
    const oa = onAirFromFob(String(r.fob_date || ''))
    if (!oa) return <span className="text-slate-300">—</span>
    const ex = isExpired(oa)
    return (
      <span className={ex ? 'text-rose-600 font-medium' : 'text-slate-600'}>
        {fmtVN(oa)}
        {ex && <span className="ml-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">Hết BH</span>}
      </span>
    )
  }

  const columns: RefColumn<PlInvoiceRow>[] = [
    { key: 'do_no', label: 'DO No.' },
    { key: 'item_no', label: 'Mã máy' },
    { key: 'serial', label: 'Serial', mono: true },
    { key: 'model', label: 'Model' },
    { key: 'fob_date', label: 'FOB', fmt: fmtVN },
    { key: 'on_air', label: 'On-air', render: onAirCell },
    { key: 'invoice_no', label: 'Invoice No' },
  ]

  const addFields: RefField[] = [
    { key: 'serial', label: 'Serial', req: true },
    { key: 'model', label: 'Model' },
    { key: 'item_no', label: 'Mã máy' },
    { key: 'do_no', label: 'DO No.' },
    { key: 'invoice_no', label: 'Invoice No' },
    { key: 'fob_date', label: 'FOB (ngày HĐ)', type: 'date' },
  ]

  return (
    <RefTable<PlInvoiceRow>
      title="PL-Invoice (dữ liệu giao hàng FUJIFILM)"
      storageKey="fbvn-pl"
      q={q}
      setQ={setQ}
      extraFilters={
        <>
          <select value={fBh} onChange={e => setFBh(e.target.value as 'all' | 'valid' | 'expired')} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
            <option value="all">Hạn BH: tất cả</option>
            <option value="valid">Còn hạn BH</option>
            <option value="expired">Hết BH</option>
          </select>
          <ClearFilters show={!!(q || fBh !== 'all')} onClear={() => { setQ(''); setFBh('all') }} />
        </>
      }
      onTpl={tpl}
      parseRows={parseRows}
      onCommit={onCommit}
      dupHint="trùng serial (sẽ cập nhật)"
      unit="dòng"
      onAdd={onAdd}
      onEdit={onEdit}
      addFields={addFields}
      columns={columns}
      rows={filtered}
      onDel={del}
      actionLabel="Thao tác"
    />
  )
}

// ─────────────────────────────── DM HÀNG ───────────────────────────────
function TonCell({ r }: { r: DmHangRow }) {
  const t = Number(r.ton || 0)
  const ct = r.chi_tiet || []
  const tip = r.nhom_other.length > 0
    ? `Nhóm tương đương — tổng tồn ${r.ton_nhom || 0} (${ct.map(x => `${x.ma}: ${x.ton > 0 ? '+' : ''}${x.ton}`).join(' · ') || 'chưa phát sinh'})`
    : ''
  const cls = t > 0 ? 'bg-emerald-100 text-emerald-700' : t < 0 ? 'bg-rose-100 text-rose-700' : 'text-slate-400'
  return (
    <span title={tip} className="inline-flex items-center gap-1">
      <span className={`inline-block min-w-[26px] text-center px-1.5 py-0.5 rounded-full font-semibold ${cls}`}>{t}</span>
      {t < 0 && <span className="text-[10px] text-rose-600">đang mượn</span>}
    </span>
  )
}

interface LapTraDialogProps {
  row: BhCase
  dmhang: DmHangRow[]
  vtName: (r: BhCase) => string
  notify: NotifyFn
  onClose: () => void
  onDone: () => void
}

function LapTraDialog({ row, dmhang, vtName, notify, onClose, onDone }: LapTraDialogProps) {
  const defMa = String(row.ma_tra_ve || row.product_code || '').trim().toUpperCase()
  const [ma, setMa] = useState(defMa)
  const [sl, setSl] = useState('1')
  const [saving, setSaving] = useState(false)
  const maMuon = String(row.product_code || '').trim().toUpperCase()

  const tonMap = useMemo(() => {
    const m: Record<string, number> = {}
    for (const d of dmhang) m[String(d.ma_hang || '').trim().toUpperCase()] = Number(d.ton || 0)
    return m
  }, [dmhang])

  const tonLap = tonMap[ma.trim().toUpperCase()]

  const save = async () => {
    const n = parseInt(sl, 10) || 0
    if (!ma.trim()) { notify('error', 'Chọn mã vật tư lắp vào máy'); return }
    if (n <= 0) { notify('error', 'Số lượng phải > 0'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/admin/bao-hanh/lap-tra', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, ma: ma.trim().toUpperCase(), sl: n }),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã lắp trả.'); onDone() }
      else notify('error', j.error || 'Lỗi')
    } catch { notify('error', 'Lỗi kết nối!') } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[80]">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <h3 className="text-base font-semibold text-slate-800">Lắp trả — serial {row.serial || '—'}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5 leading-relaxed">
            Gỡ vật tư dự phòng <b className="font-mono">{maMuon}</b> khỏi máy khách → <b>hoàn về kho</b>; lắp vật tư hãng trả vào máy → <b>trừ kho</b>. Cả mã mượn lẫn mã lắp sẽ về 0.
          </div>
          <div>
            <label className={lbl}>Vật tư mượn (hoàn về kho)</label>
            <div className="h-9 px-2.5 rounded-md border border-slate-200 bg-slate-50 text-sm font-mono flex items-center text-slate-600">
              {maMuon || '—'}
              {vtName(row) ? <span className="ml-2 text-slate-400 font-sans text-xs">· {vtName(row)}</span> : null}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className={lbl}>Vật tư LẮP vào máy (trừ kho) <span className="text-rose-500">*</span></label>
              <input list="dm-ma-laptra" className={`${inp} font-mono uppercase`} value={ma} onChange={e => setMa(e.target.value.toUpperCase())} placeholder="mã hãng trả về…" />
              <datalist id="dm-ma-laptra">{dmhang.map(d => <option key={d.id} value={d.ma_hang}>{d.ten_hang || ''}</option>)}</datalist>
              {ma.trim() && (
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Tồn hiện tại: <b className={Number(tonLap || 0) > 0 ? 'text-emerald-600' : 'text-slate-500'}>{tonLap ?? '—'}</b>
                </div>
              )}
            </div>
            <div>
              <label className={lbl}>Số lượng</label>
              <input type="number" min={1} className={inp} value={sl} onChange={e => setSl(e.target.value)} />
            </div>
          </div>
        </div>
        <div className="bg-slate-50 px-5 py-3 flex justify-end gap-2 border-t border-slate-100">
          <button onClick={onClose} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-600 hover:bg-slate-50">Hủy</button>
          <button onClick={save} disabled={saving} className="h-9 px-4 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1.5">
            <ArrowLeftRight className="w-4 h-4" />{saving ? 'Đang lưu…' : 'Lắp trả'}
          </button>
        </div>
      </div>
    </div>
  )
}

interface DmHangTabProps {
  rows: DmHangRow[]
  orphan: KhoBHOrphan[]
  notify: NotifyFn
  confirm: ConfirmFn
  reload: () => Promise<void>
}

function DmHangTab({ rows, orphan, notify, confirm, reload }: DmHangTabProps) {
  const [q, setQ] = useState('')
  const [fStock, setFStock] = useState<'all' | 'pos' | 'neg' | 'inactive'>('all')

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase()
    return rows.filter(r => {
      if (fStock === 'pos' && Number(r.ton || 0) <= 0) return false
      if (fStock === 'neg' && Number(r.ton || 0) >= 0) return false
      if (fStock === 'inactive' && !r.ngung_su_dung) return false
      if (!n) return true
      return `${r.ma_hang || ''} ${r.ten_hang || ''} ${r.model || ''} ${r.nhom_other.join(' ')}`.toLowerCase().includes(n)
    })
  }, [rows, q, fStock])

  const tpl = () => downloadCSV('mau-kho-bao-hanh.csv', [
    ['Mã hàng', 'Tên hàng', 'Model', 'Mã tương đương', 'Ghi chú'],
    ['930K06510', 'CIS', 'Apeos 4570/5570', '', ''],
  ])

  const parseRows = (text: string) => {
    const lines = parseSpreadsheetPaste(text)
    const start = lines.length && /mã hàng|ma_hang|ma hang/i.test(lines[0].join(' ')) ? 1 : 0
    const have = new Set(rows.map(r => String(r.ma_hang || '').trim().toUpperCase()))
    const seen = new Set<string>()
    const items: ImportPreviewItem[] = []
    const issues: ImportIssue[] = []
    lines.slice(start).forEach((c, i) => {
      const ln = i + start + 1
      const ma = (c[0] || '').trim().toUpperCase()
      const it = {
        ma_hang: ma,
        ten_hang: c[1] || '',
        model: c[2] || '',
        ma_thay_the: (c[3] || '').trim().toUpperCase(),
        ghi_chu: c[4] || '',
      }
      if (!ma) { issues.push({ line: ln, reason: 'thiếu Mã hàng' }); return }
      const dup = have.has(ma) || seen.has(ma)
      seen.add(ma)
      items.push({ ...it, _dup: dup })
    })
    return { items, issues }
  }

  const onCommit = async (items: ImportPreviewItem[]): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/dmhang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = (await res.json()) as { count?: number; error?: string }
      if (res.ok) { notify('success', `Đã nhập ${j.count ?? items.length} mã`); await reload(); return true }
      notify('error', j.error || 'Lỗi nhập danh mục')
      return false
    } catch { notify('error', 'Lỗi kết nối'); return false }
  }

  const onAdd = async (row: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/dmhang', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã lưu mã'); await reload(); return true }
      notify('error', j.error || 'Lỗi lưu mã')
      return false
    } catch { notify('error', 'Lỗi kết nối'); return false }
  }

  const onEdit = async (row: Record<string, unknown>): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/bao-hanh/dmhang', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(row),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã cập nhật mã'); await reload(); return true }
      notify('error', j.error || 'Lỗi cập nhật mã')
      return false
    } catch { notify('error', 'Lỗi kết nối'); return false }
  }

  const del = async (r: DmHangRow) => {
    if (Number(r.ton || 0) !== 0) {
      notify('error', `Không xóa được: mã này còn tồn = ${r.ton} (còn hàng/đang mượn trong kho).`)
      return
    }
    if (!(await confirm(`Xóa mã ${r.ma_hang} khỏi kho bảo hành?`, { confirmLabel: 'Xóa', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/bao-hanh/dmhang?id=${r.id}`, { method: 'DELETE' })
      const j = (await res.json()) as { error?: string }
      if (res.ok) { notify('success', 'Đã xóa mã'); await reload() }
      else notify('error', j.error || 'Lỗi xóa mã')
    } catch { notify('error', 'Lỗi kết nối khi xóa') }
  }

  const fields: RefField[] = [
    { key: 'ma_hang', label: 'Mã hàng', req: true, upper: true, w: 'w-36 shrink-0' },
    { key: 'ten_hang', label: 'Tên hàng', w: 'flex-1 min-w-[160px]' },
    { key: 'model', label: 'Model', w: 'w-32 shrink-0' },
    { key: 'ma_thay_the', label: 'Mã tương đương', upper: true, w: 'w-36 shrink-0', placeholder: 'nhiều mã, cách dấu phẩy' },
    { key: 'ngung_su_dung', label: 'Ngưng dùng', type: 'checkbox' },
    { key: 'ghi_chu', label: 'Ghi chú', w: 'w-32 shrink-0' },
  ]

  const maCell = (r: DmHangRow | ImportPreviewItem) => (
    <span>
      <span className="font-mono">{String(r.ma_hang || '')}</span>
      {Boolean(r.ngung_su_dung) && <span className="ml-1.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">ngưng dùng</span>}
    </span>
  )

  const eqCell = (r: DmHangRow | ImportPreviewItem) => {
    const others = Array.isArray((r as DmHangRow).nhom_other) ? (r as DmHangRow).nhom_other : []
    if (others.length > 0) {
      return <span className="text-blue-600 font-mono" title={`Mã tương đương: ${others.join(', ')}`}>≡ {others.join(', ')}</span>
    }
    const raw = String(r.ma_thay_the || '').trim()
    return raw ? <span className="text-blue-600 font-mono">{raw}</span> : <span className="text-slate-300">—</span>
  }

  const columns: RefColumn<DmHangRow>[] = [
    { key: 'ma_hang', label: 'Mã hàng', render: maCell },
    { key: 'ten_hang', label: 'Tên hàng' },
    { key: 'model', label: 'Model' },
    { key: 'ton_nhom', label: 'Tồn kho', render: r => ('ton' in r ? <TonCell r={r as DmHangRow} /> : <span className="text-slate-300">—</span>) },
    { key: 'ma_thay_the', label: 'Mã tương đương', render: eqCell },
  ]

  return (
    <div>
      {orphan.length > 0 && (
        <div className="mx-1 mb-2 bg-amber-50 border border-amber-200 rounded-lg p-3">
          <div className="text-xs font-semibold text-amber-800 mb-1.5">⚠ {orphan.length} mã hãng trả về nhưng chưa khai trong danh mục</div>
          <div className="flex flex-wrap gap-2">
            {orphan.map(o => (
              <button
                key={o.ma_hang}
                onClick={() => onAdd({ ma_hang: o.ma_hang })}
                title="Thêm vào danh mục rồi bấm ✎ để bổ sung Tên/Model"
                className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md bg-white border border-amber-300 text-xs text-amber-800 hover:bg-amber-100"
              >
                <span className="font-mono">{o.ma_hang}</span>
                <span className="px-1 rounded-full bg-amber-100 text-amber-700 font-semibold">tồn {o.ton_nhom}</span>
                <Plus className="w-3 h-3" /> Thêm vào DM
              </button>
            ))}
          </div>
        </div>
      )}
      <RefTable<DmHangRow>
        title="Kho hàng bảo hành (tồn tính từ Sổ bảo hành)"
        storageKey="fbvn-dm"
        q={q}
        setQ={setQ}
        extraFilters={
          <>
            <select value={fStock} onChange={e => setFStock(e.target.value as 'all' | 'pos' | 'neg' | 'inactive')} className="h-9 px-2 rounded-md border border-slate-200 text-sm bg-white">
              <option value="all">Trạng thái: tất cả</option>
              <option value="pos">Còn tồn (&gt;0)</option>
              <option value="neg">Đang mượn (&lt;0)</option>
              <option value="inactive">Ngưng dùng</option>
            </select>
            <ClearFilters show={!!(q || fStock !== 'all')} onClear={() => { setQ(''); setFStock('all') }} />
          </>
        }
        onTpl={tpl}
        parseRows={parseRows}
        onCommit={onCommit}
        dupHint="mã trùng (sẽ cập nhật)"
        unit="mã"
        onAdd={onAdd}
        onEdit={onEdit}
        addFields={fields}
        columns={columns}
        rows={filtered}
        onDel={del}
        actionLabel="Thao tác"
      />
    </div>
  )
}

// ─────────────────────────────── BẢNG TRA CỨU DÙNG CHUNG ───────────────────────────────
interface RefField {
  key: string
  label: string
  req?: boolean
  upper?: boolean
  type?: 'date' | 'checkbox'
  w?: string
  placeholder?: string
}

interface RefColumn<T extends { id: number | string }> {
  key: string
  label: string
  mono?: boolean
  fmt?: (v: unknown) => string
  render?: (r: T | ImportPreviewItem) => ReactNode
}

interface RefTableProps<T extends { id: number | string }> {
  title: string
  storageKey: string
  q: string
  setQ: (v: string) => void
  extraFilters?: ReactNode
  onTpl: () => void
  parseRows: (text: string) => { items: ImportPreviewItem[]; issues: ImportIssue[] }
  onCommit: (items: ImportPreviewItem[]) => Promise<boolean>
  dupHint: string
  unit: string
  columns: RefColumn<T>[]
  rows: T[]
  onDel: (r: T) => void
  addFields: RefField[]
  onAdd: (row: Record<string, unknown>) => Promise<boolean>
  onEdit?: (row: Record<string, unknown>) => Promise<boolean>
  actionLabel?: string
}

function RefTable<T extends { id: number | string }>({
  title, storageKey, q, setQ, extraFilters, onTpl, parseRows, onCommit, dupHint,
  unit, columns, rows, onDel, addFields, onAdd, onEdit, actionLabel = '',
}: RefTableProps<T>) {
  const [paste, setPaste] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const [preview, setPreview] = useState<{ items: ImportPreviewItem[]; issues: ImportIssue[] } | null>(null)
  const [committing, setCommitting] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [addRow, setAddRow] = useState<Record<string, unknown>>({})
  const [editBaseline, setEditBaseline] = useState<Record<string, unknown> | null>(null)
  const [editingId, setEditingId] = useState<number | string | null>(null)
  const [adding, setAdding] = useState(false)

  const paged = usePaged(rows, storageKey)

  const pickFieldSnap = (row: Record<string, unknown>) => {
    const out: Record<string, unknown> = {}
    for (const fl of addFields) {
      out[fl.key] = fl.type === 'checkbox' ? Boolean(row[fl.key]) : String(row[fl.key] ?? '').trim()
    }
    return out
  }

  const openEdit = (r: T) => {
    const copy = { ...(r as unknown as Record<string, unknown>) }
    setAddRow(copy)
    setEditBaseline(pickFieldSnap(copy))
    setEditingId(r.id)
    setShowAdd(true)
    setShowPaste(false)
    setPreview(null)
  }

  const resetImport = () => { setPaste(''); setShowPaste(false); setPreview(null) }
  const dupCount = preview ? preview.items.filter(x => x._dup).length : 0
  const addReqOk = addFields.filter(fl => fl.req).every(fl => String(addRow[fl.key] ?? '').trim() !== '')
  const isRowEditDirty = editingId == null || !editBaseline || !isSameDirtyValue(editBaseline, pickFieldSnap(addRow))

  const handleSaveRow = async () => {
    if (editingId != null && !isRowEditDirty) return
    setAdding(true)
    try {
      const ok = editingId != null && onEdit ? await onEdit(addRow) : await onAdd(addRow)
      if (ok) {
        setAddRow({})
        setEditBaseline(null)
        setEditingId(null)
        setShowAdd(false)
      }
    } finally {
      setAdding(false)
    }
  }

  const handleCommitImport = async () => {
    if (!preview) return
    setCommitting(true)
    try {
      const ok = await onCommit(preview.items)
      if (ok) resetImport()
    } finally {
      setCommitting(false)
    }
  }

  const cellContent = (col: RefColumn<T>, row: T | ImportPreviewItem): ReactNode => {
    if (col.render) return col.render(row)
    const raw = (row as unknown as Record<string, unknown>)[col.key]
    const text = col.fmt ? col.fmt(raw) : String(raw ?? '')
    return col.mono ? <span className="font-mono">{text}</span> : text
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2 items-center mb-2 px-1">
        <div className="text-sm font-semibold text-slate-700 mr-2">{title}</div>
        <div className="max-w-xs flex-1 min-w-[160px]"><SearchInput value={q} onChange={setQ} placeholder="Tìm…" /></div>
        {extraFilters}
        <div className="flex-1" />
        <button
          onClick={() => { setShowAdd(s => !s); setEditingId(null); setAddRow({}); setShowPaste(false); setPreview(null) }}
          className="h-9 px-3 rounded-md bg-blue-600 text-white text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" />Thêm
        </button>
        <button onClick={onTpl} className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50">
          <FileDown className="w-4 h-4" />Tải mẫu
        </button>
        <button
          onClick={() => { setShowPaste(s => !s); setShowAdd(false); setPreview(null) }}
          className="h-9 px-3 rounded-md border border-slate-300 text-sm font-medium text-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50"
        >
          <Upload className="w-4 h-4" />Nhập Excel
        </button>
      </div>

      {showAdd && (
        <div className="bg-white border border-slate-200 rounded-lg p-3 mb-2 mx-1">
          <div className="text-xs text-slate-500 mb-2">{editingId != null ? 'Sửa dòng.' : 'Thêm nhanh 1 dòng (không cần Excel).'}</div>
          <div className="flex flex-wrap items-end gap-3">
            {addFields.map(fl => (
              <div key={fl.key} className={fl.type === 'checkbox' ? 'flex items-center pb-1.5 shrink-0' : (fl.w || 'flex-1 min-w-[140px]')}>
                {fl.type === 'checkbox' ? (
                  <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(addRow[fl.key])}
                      onChange={e => setAddRow(p => ({ ...p, [fl.key]: e.target.checked }))}
                    />
                    {fl.label}
                  </label>
                ) : (
                  <>
                    <label className={lbl}>{fl.label}{fl.req && <span className="text-rose-500"> *</span>}</label>
                    {fl.type === 'date' ? (
                      <DateField value={String(addRow[fl.key] || '')} onChange={v => setAddRow(p => ({ ...p, [fl.key]: v }))} heightClass="h-9" className="w-full" />
                    ) : (
                      <input
                        className={`${inp} ${fl.upper ? 'uppercase font-mono' : ''}`}
                        value={String(addRow[fl.key] ?? '')}
                        onChange={e => setAddRow(p => ({ ...p, [fl.key]: fl.upper ? e.target.value.toUpperCase() : e.target.value }))}
                        placeholder={fl.placeholder || ''}
                      />
                    )}
                  </>
                )}
              </div>
            ))}
            <div className="flex gap-2 shrink-0">
              <button disabled={adding || !addReqOk || !isRowEditDirty} onClick={handleSaveRow} className="h-9 px-3 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50">
                {adding ? 'Đang lưu…' : 'Lưu'}
              </button>
              <button onClick={() => { setShowAdd(false); setAddRow({}); setEditBaseline(null); setEditingId(null) }} className="h-9 px-3 rounded-md border border-slate-300 text-sm text-slate-600">
                Hủy
              </button>
            </div>
          </div>
        </div>
      )}

      {showPaste && (
        <div className="bg-white border border-slate-200 rounded-lg p-3 mb-2 mx-1">
          {!preview ? (
            <>
              <div className="text-xs text-slate-500 mb-1">Dán dữ liệu từ Excel (gồm hoặc không gồm dòng tiêu đề). Cột theo đúng thứ tự file mẫu.</div>
              <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={5} className="w-full border border-slate-200 rounded-md p-2 text-sm font-mono" placeholder="Dán vào đây…" />
              <div className="flex gap-2 mt-2">
                <button disabled={!paste.trim()} onClick={() => setPreview(parseRows(paste))} className="h-8 px-3 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50">
                  <Search className="w-3.5 h-3.5 inline mr-1" />Xem trước
                </button>
                <button onClick={resetImport} className="h-8 px-3 rounded-md border border-slate-300 text-sm text-slate-600">Hủy</button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3 text-sm mb-2">
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />{preview.items.length} dòng hợp lệ</span>
                {preview.issues.length > 0 && <span className="inline-flex items-center gap-1 text-rose-600 font-medium"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" />{preview.issues.length} dòng lỗi (bỏ qua)</span>}
                {dupCount > 0 && <span className="inline-flex items-center gap-1 text-amber-600 font-medium"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" />{dupCount} {dupHint}</span>}
              </div>
              {preview.issues.length > 0 && (
                <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-md p-2 mb-2 max-h-24 overflow-y-auto">
                  {preview.issues.slice(0, 30).map((is, i) => <div key={i}>Dòng {is.line}: {is.reason}</div>)}
                  {preview.issues.length > 30 && <div>… và {preview.issues.length - 30} dòng nữa</div>}
                </div>
              )}
              <div className="border border-slate-200 rounded-md overflow-auto max-h-64 mb-2">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr className="text-left text-slate-500">
                      {columns.map(c => <th key={c.key} className="px-2 py-1.5 font-medium whitespace-nowrap">{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.slice(0, 100).map((it, i) => (
                      <tr key={i} className={`border-t border-slate-100 ${it._dup ? 'bg-amber-50' : ''}`}>
                        {columns.map((c, ci) => (
                          <td key={c.key} className="px-2 py-1 text-slate-700 whitespace-nowrap">
                            {cellContent(c, it)}
                            {ci === 0 && it._dup ? <span className="ml-1 text-amber-600 text-[10px]">cập nhật</span> : null}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.items.length > 100 && <div className="text-xs text-slate-400 px-2 py-1">… xem trước 100/{preview.items.length} dòng</div>}
              </div>
              <div className="flex gap-2">
                <button
                  disabled={committing || preview.items.length === 0}
                  onClick={handleCommitImport}
                  className="h-8 px-3 rounded-md bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {committing ? 'Đang nhập…' : `Nhập ${preview.items.length} ${unit}`}
                </button>
                <button disabled={committing} onClick={() => setPreview(null)} className="h-8 px-3 rounded-md border border-slate-300 text-sm text-slate-600">← Sửa lại</button>
                <button disabled={committing} onClick={resetImport} className="h-8 px-3 rounded-md border border-slate-300 text-sm text-slate-600">Hủy</button>
              </div>
            </>
          )}
        </div>
      )}

      <Pagination
        top
        page={paged.page}
        pageCount={paged.pageCount}
        total={paged.total}
        perPage={paged.perPage}
        onPage={paged.setPage}
        onPerPage={paged.setPerPage}
        unit={unit}
      />

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto mx-1">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200">
              {columns.map(c => <th key={c.key} className="px-2.5 py-2 font-medium">{c.label}</th>)}
              <th className="px-2.5 py-2 font-medium text-right">{actionLabel}</th>
            </tr>
          </thead>
          <tbody>
            {paged.pageItems.length === 0 ? (
              <tr><td colSpan={columns.length + 1} className="text-center py-8 text-slate-400">Chưa có dữ liệu.</td></tr>
            ) : (
              paged.pageItems.map(r => (
                <tr key={r.id} className="border-b border-slate-100 hover:bg-slate-50">
                  {columns.map(c => <td key={c.key} className="px-2.5 py-1.5 text-slate-700">{cellContent(c, r)}</td>)}
                  <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                    {onEdit && (
                      <button title="Sửa" onClick={() => openEdit(r)} className="text-slate-400 hover:text-blue-600 mr-2">
                        <Pencil className="w-4 h-4 inline" />
                      </button>
                    )}
                    <button title="Xóa" onClick={() => onDel(r)} className="text-slate-400 hover:text-rose-600">
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={paged.page}
        pageCount={paged.pageCount}
        total={paged.total}
        perPage={paged.perPage}
        onPage={paged.setPage}
        unit={unit}
      />
    </div>
  )
}
