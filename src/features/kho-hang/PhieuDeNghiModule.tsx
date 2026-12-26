"use client"

import { useState, useEffect, useMemo, useCallback, useRef } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import DateField from "@/components/DateField"
import { useConfirm } from "@/components/ConfirmDialog"
import { usePaged, ListFrame, DateRangeField, SearchInput, ClearFilters, normVi, compareVi, useDirtyState } from "@/ui"
import { normDirtyText } from "@/lib/dirty-state"
import { todayIsoVN } from "@/lib/bao-tri"
import { exportRowsToExcel } from "@/lib/excel"
import { PHIEUDENGHI_TOPIC, DATA_EVENT } from "@/lib/realtime"
import { useRealtimeRefetch } from "@/lib/useRealtime"
import {
  FileText, Plus, Printer, PenSquare, Trash2, Eye,
  RefreshCw, X, Save, ArrowUpDown, ChevronUp, ChevronDown,
  CheckCircle2, RotateCcw, Download, History
} from "lucide-react"

export type PhieuDeNghiCt = {
  id?: string
  phieu_id?: string
  loai_hang: 'xuat_ra' | 'nhap_lai'
  stt: number
  ten_hang: string
  ma_hang: string
  dvt: string
  so_luong: number | string | null
  ghi_chu: string
  tinh_ton?: boolean
}

export type PhieuDeNghi = {
  id: string
  so_phieu: string
  so_phieu_num: number
  so_phieu_sub: string
  ngay_lap: string
  ten_may: string | null
  ma_may: string | null
  serial: string | null
  kho_may: string | null
  so_px: string | null
  ma_kho: string | null
  so_report: string | null
  the_kho: string | null
  ly_do: string | null
  ky_bgd: string | null
  ky_ktt: string | null
  ky_pkt: string | null
  nguoi_lap: string | null
  tac_dong_ton?: boolean
  trang_thai?: string
  thuc_hien_luc?: string | null
  created_at?: string
  created_by?: string
  soct_phieu_de_nghi_ct?: PhieuDeNghiCt[]
}

type SortKey =
  | 'so_phieu'
  | 'ngay_lap'
  | 'ten_may'
  | 'ma_may'
  | 'serial'
  | 'kho_may'
  | 'so_px'
  | 'vat_tu'
  | 'nguoi_lap'
  | 'trang_thai'

const fmtDate = (s?: string | null) => {
  if (!s) return ''
  const p = String(s).slice(0, 10).split('-')
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ''
}

const fmtDateTimeVN = (iso?: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d)
  const get = (t: string) => parts.find(p => p.type === t)?.value || ''
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// In phiếu đề nghị A4 dọc theo biểu mẫu BM38-NC ĐT.01. Trả về false nếu trình duyệt chặn popup.
export function printPhieuDeNghiA4(phieu: PhieuDeNghi, origin: string): boolean {
  const w = window.open('', '_blank')
  if (!w) return false

  const pNgay = phieu.ngay_lap ? phieu.ngay_lap.slice(0, 10).split('-') : []
  const ngayStr = pNgay.length === 3
    ? `Siêu Thanh, ngày ${pNgay[2]} tháng ${pNgay[1]} năm ${pNgay[0]}`
    : `Siêu Thanh, ngày ..... tháng ..... năm 20....`

  const allCt = phieu.soct_phieu_de_nghi_ct || []
  const xuat = allCt.filter(c => c.loai_hang === 'xuat_ra').sort((a, b) => (a.stt || 0) - (b.stt || 0))
  const nhap = allCt.filter(c => c.loai_hang === 'nhap_lai').sort((a, b) => (a.stt || 0) - (b.stt || 0))

  // Đảm bảo tối thiểu 6 dòng theo biểu mẫu BM38
  const rowCount = Math.max(6, xuat.length, nhap.length)

  let rowsHtml = ''
  for (let i = 0; i < rowCount; i++) {
    const x = xuat[i]
    const n = nhap[i]
    const xSl = x?.so_luong != null && x.so_luong !== '' ? Number(x.so_luong).toLocaleString('vi-VN') : ''
    const nSl = n?.so_luong != null && n.so_luong !== '' ? Number(n.so_luong).toLocaleString('vi-VN') : ''

    rowsHtml += `
      <tr>
        <td class="c-stt">${i + 1}</td>
        <td class="c-ma">${x?.ma_hang ? esc(x.ma_hang) : ''}</td>
        <td class="c-ten">${x?.ten_hang ? esc(x.ten_hang) : ''}</td>
        <td class="c-sl">${esc(xSl)}</td>
        <td class="c-ma">${n?.ma_hang ? esc(n.ma_hang) : ''}</td>
        <td class="c-ten">${n?.ten_hang ? esc(n.ten_hang) : ''}</td>
        <td class="c-sl">${esc(nSl)}</td>
      </tr>
    `
  }

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>Phiếu đề nghị ${esc(phieu.so_phieu)} - BM38</title>
  <base href="${esc(origin)}/">
  <style>
    @page {
      size: A4 portrait;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      margin: 0;
      padding: 0;
      font-family: "Times New Roman", Times, serif;
      font-size: 10.5pt;
      color: #000;
      line-height: 1.25;
    }
    .page-container {
      width: 100%;
      max-width: 190mm;
      margin: 0 auto;
    }
    .banner-img {
      width: 100%;
      height: auto;
      max-height: 22mm;
      object-fit: contain;
      display: block;
      margin-bottom: 2mm;
    }
    .header-row {
      position: relative;
      text-align: center;
      margin-top: 1mm;
      margin-bottom: 2mm;
    }
    .header-left {
      width: 100%;
      text-align: center;
    }
    .title-main {
      font-size: 15pt;
      font-weight: bold;
      text-transform: uppercase;
      margin: 0;
      letter-spacing: 0.5px;
    }
    .title-sub {
      font-size: 10pt;
      font-style: italic;
      margin: 1.5mm 0 0 0;
    }
    .header-right {
      position: absolute;
      top: 0;
      right: 0;
      text-align: right;
      font-size: 9.5pt;
    }
    .bm-code {
      font-weight: bold;
      font-size: 9pt;
      color: #333;
    }
    .so-phieu-box {
      margin-top: 1mm;
      font-weight: bold;
      font-size: 11pt;
    }
    .date-row {
      text-align: right;
      font-style: italic;
      font-size: 9.5pt;
      margin-bottom: 3mm;
    }
    .meta-box {
      border: 1px solid #333;
      padding: 2.5mm 3mm;
      margin-bottom: 3mm;
      font-size: 10pt;
    }
    .meta-line5 {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 1.5mm 3mm;
      margin-bottom: 1.5mm;
    }
    .mc1 { grid-column: 1; }
    .mc2 { grid-column: 2 / 4; }
    .mc4 { grid-column: 4 / 6; }
    .meta-item {
      display: flex;
      align-items: baseline;
    }
    .meta-label {
      white-space: nowrap;
      margin-right: 1.5mm;
    }
    .meta-val {
      font-weight: bold;
      word-break: break-word;
    }
    .meta-full {
      grid-column: 1 / -1;
      display: flex;
      align-items: baseline;
    }
    .table-container {
      margin-bottom: 3.5mm;
    }
    table.data-tbl {
      width: 100%;
      border-collapse: collapse;
      font-size: 9pt;
    }
    table.data-tbl th, table.data-tbl td {
      border: 1px solid #000;
      padding: 1.2mm 1mm;
      vertical-align: middle;
    }
    table.data-tbl td {
      height: 7.2mm;
    }
    table.data-tbl th {
      text-align: center;
      font-weight: bold;
      background-color: #f5f5f5;
    }
    .th-group-xuat {
      background-color: #eef2ff !important;
    }
    .th-group-nhap {
      background-color: #ecfdf5 !important;
    }
    .c-stt { width: 5%; text-align: center; }
    .c-ma  { width: 16%; text-align: center; }
    .c-ten { width: 21.5%; }
    .c-sl  { width: 6%; text-align: center; font-weight: bold; }
    td.c-ma { text-align: left; }
    td.c-ten {
      line-height: 1.15;
      word-break: break-word;
    }
    .signs-container {
      margin-top: 4mm;
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      text-align: center;
      page-break-inside: avoid;
    }
    .sign-col {
      display: flex;
      flex-direction: column;
      height: 25mm;
      justify-content: space-between;
    }
    .sign-title {
      font-weight: bold;
      font-size: 9.5pt;
      text-transform: uppercase;
    }
    .sign-note {
      font-size: 8pt;
      font-style: italic;
      color: #555;
    }
    .sign-name {
      font-weight: bold;
      font-size: 10pt;
    }
    .foot-note {
      margin-top: 5mm;
      border-top: 1px dotted #999;
      padding-top: 1.5mm;
      font-size: 8.5pt;
      font-style: italic;
      color: #333;
    }
  </style>
</head>
<body>
  <div class="page-container">
    <img src="/letterhead.png" alt="HSTC Group Letterhead" class="banner-img" onerror="this.style.display='none'" />

    <div class="header-row">
      <div class="header-left">
        <h1 class="title-main">PHIẾU ĐỀ NGHỊ</h1>
        <div class="title-sub">(V/v: Chuyển đổi - tháo vật tư - hoàn thiện máy)</div>
      </div>
      <div class="header-right">
        <div class="bm-code">BM38-NC ĐT.01</div>
        <div class="so-phieu-box">Số: ${esc(phieu.so_phieu)}</div>
      </div>
    </div>

    <div class="date-row">${ngayStr}</div>

    <div class="meta-box">
      <div class="meta-line5">
        <div class="meta-item mc1"><span class="meta-label">Mã hàng:</span><span class="meta-val">${esc(phieu.ma_may || '')}</span></div>
        <div class="meta-item mc2"><span class="meta-label">Tên hàng:</span><span class="meta-val">${esc(phieu.ten_may || '')}</span></div>
        <div class="meta-item mc4"><span class="meta-label">Serial:</span><span class="meta-val">${esc(phieu.serial || '')}</span></div>
      </div>
      <div class="meta-line5">
        <div class="meta-item"><span class="meta-label">Kho máy:</span><span class="meta-val">${esc(phieu.kho_may || '')}</span></div>
        <div class="meta-item"><span class="meta-label">Mã kho:</span><span class="meta-val">${esc(phieu.ma_kho || '')}</span></div>
        <div class="meta-item"><span class="meta-label">Số PX:</span><span class="meta-val">${esc(phieu.so_px || '')}</span></div>
        <div class="meta-item"><span class="meta-label">Số report:</span><span class="meta-val">${esc(phieu.so_report || '')}</span></div>
        <div class="meta-item"><span class="meta-label">Thẻ kho:</span><span class="meta-val">${esc(phieu.the_kho || '')}</span></div>
      </div>
      <div class="meta-full"><span class="meta-label">Lý do &amp; Diễn giải:</span><span class="meta-val">${esc(phieu.ly_do || '')}</span></div>
    </div>

    <div class="table-container">
      <table class="data-tbl">
        <thead>
          <tr>
            <th class="c-stt" rowspan="2">TT</th>
            <th colspan="3" class="th-group-xuat">HÀNG XUẤT RA</th>
            <th colspan="3" class="th-group-nhap">HÀNG NHẬP LẠI</th>
          </tr>
          <tr>
            <th class="c-ma">Mã hàng</th>
            <th class="c-ten">Tên hàng</th>
            <th class="c-sl">SL</th>
            <th class="c-ma">Mã hàng</th>
            <th class="c-ten">Tên hàng</th>
            <th class="c-sl">SL</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>

    <div class="signs-container">
      <div class="sign-col">
        <div>
          <div class="sign-title">Ban Tổng Giám đốc</div>
          <div class="sign-note">(Ký, ghi rõ họ tên)</div>
        </div>
        <div class="sign-name">${esc(phieu.ky_bgd || 'Nguyễn Nhân')}</div>
      </div>
      <div class="sign-col">
        <div>
          <div class="sign-title">Kế toán trưởng</div>
          <div class="sign-note">(Ký, ghi rõ họ tên)</div>
        </div>
        <div class="sign-name">${esc(phieu.ky_ktt || 'Phạm Thị Phương')}</div>
      </div>
      <div class="sign-col">
        <div>
          <div class="sign-title">Phòng Kỹ thuật</div>
          <div class="sign-note">(Ký, ghi rõ họ tên)</div>
        </div>
        <div class="sign-name">${esc(phieu.ky_pkt || 'Trần Kiên')}</div>
      </div>
      <div class="sign-col">
        <div>
          <div class="sign-title">Người lập biểu</div>
          <div class="sign-note">(Ký, ghi rõ họ tên)</div>
        </div>
        <div class="sign-name">${esc(phieu.nguoi_lap || '')}</div>
      </div>
    </div>

    <div class="foot-note"><b>Ghi chú:</b> Phiếu sửa chữa, viết tay không có giá trị.</div>
  </div>

  <script>
    window.onload = function() {
      setTimeout(function() {
        window.print();
      }, 400);
    };
  </script>
</body>
</html>`

  w.document.open()
  w.document.write(html)
  w.document.close()
  return true
}

type ItemLookup = { ma_hang?: string | null; ten_hang?: string | null }

// Combobox tra GỘP kho VẬT TƯ + danh mục MÁY (nhãn [Máy]/[Vật tư]), hỗ trợ tìm không dấu
// và tự lật lên trên nếu gần đáy viewport.
function MaMayUnionCombo({ value, inventory, mayList, onChangeMa, onPick, dense, disabled }: {
  value: string
  inventory: ItemLookup[]
  mayList: ItemLookup[]
  onChangeMa: (ma: string) => void
  onPick: (ma: string, ten: string) => void
  dense?: boolean
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [kw, setKw] = useState('')
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const h = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const place = () => {
    const r = boxRef.current?.getBoundingClientRect()
    if (!r) return
    const width = Math.max(r.width, 320)
    const left = Math.min(r.left, Math.max(8, window.innerWidth - width - 8))
    const spaceBelow = window.innerHeight - r.bottom
    if (spaceBelow < 240 && r.top > spaceBelow) {
      setPos({ bottom: window.innerHeight - r.top + 2, left, width })
    } else {
      setPos({ top: r.bottom + 2, left, width })
    }
  }

  const allItems = useMemo(() => {
    const may = (Array.isArray(mayList) ? mayList : []).map((it) => {
      const ma = String(it?.ma_hang || '')
      const ten = String(it?.ten_hang || '')
      return { src: 'Máy' as const, ma, ten, search: normVi(`${ma} ${ten}`) }
    })
    const vt = (Array.isArray(inventory) ? inventory : []).map((it) => {
      const ma = String(it?.ma_hang || '')
      const ten = String(it?.ten_hang || '')
      return { src: 'Vật tư' as const, ma, ten, search: normVi(`${ma} ${ten}`) }
    })
    return [...may, ...vt] // ưu tiên MÁY trước
  }, [inventory, mayList])

  const matches = useMemo(() => {
    const s = normVi(kw || value)
    if (!s) return allItems.slice(0, 30)
    return allItems.filter(x => x.search.includes(s)).slice(0, 30)
  }, [kw, value, allItems])

  return (
    <div ref={boxRef} className="relative">
      <Input
        value={value}
        disabled={disabled}
        onChange={e => {
          const v = e.target.value.toUpperCase()
          onChangeMa(v)
          setKw(v)
          place()
          setOpen(true)
        }}
        onFocus={() => { if (!disabled) { place(); setOpen(true) } }}
        placeholder={dense ? 'Mã' : 'Mã hàng / mã máy...'}
        className={`${dense ? 'h-7' : 'h-8'} t2 font-mono font-bold uppercase bg-white disabled:bg-slate-50`}
      />
      {!disabled && open && pos && matches.length > 0 && (
        <div
          className="fixed z-[110] max-h-56 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg text-xs"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width }}
        >
          {matches.map((it, i) => (
            <button
              key={`${it.src}-${it.ma}-${i}`}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); onPick(it.ma, it.ten); setOpen(false); setKw('') }}
              className="w-full text-left px-2 py-1.5 hover:bg-slate-100 flex items-center gap-2"
            >
              <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full border ${it.src === 'Máy' ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>{it.src}</span>
              <span className="font-mono t2 font-medium text-slate-800 shrink-0">{it.ma}</span>
              <span className="text-slate-500 truncate">{it.ten}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SortTh({
  field,
  label,
  sortField,
  sortAsc,
  onSort,
  align = 'left',
  className = '',
}: {
  field: SortKey
  label: string
  sortField: SortKey
  sortAsc: boolean
  onSort: (f: SortKey) => void
  align?: 'left' | 'center'
  className?: string
}) {
  const active = sortField === field
  return (
    <th
      onClick={() => onSort(field)}
      className={`px-2.5 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 transition ${align === 'center' ? 'text-center' : 'text-left'} ${active ? 'text-blue-600 font-bold bg-blue-50/60' : ''} ${className}`}
    >
      <div className={`flex items-center gap-1 ${align === 'center' ? 'justify-center' : ''}`}>
        {label}
        {active
          ? (sortAsc ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />)
          : <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />}
      </div>
    </th>
  )
}

const makeEmptyLine = (loai_hang: 'xuat_ra' | 'nhap_lai', stt: number): PhieuDeNghiCt => ({
  loai_hang,
  stt,
  ten_hang: '',
  ma_hang: '',
  dvt: 'Cái',
  so_luong: '',
  ghi_chu: '',
  tinh_ton: false,
})

export default function PhieuDeNghiModule({
  showNotification,
  currentUserRole = '',
  currentUserName = '',
  inventory = [],
  khoMayOptions = [],
  v2Layout = true,
}: {
  showNotification: (t: 'success' | 'error', m: string) => void
  currentUserRole?: string
  currentUserName?: string
  inventory?: ItemLookup[]
  khoMayOptions?: string[]
  v2Layout?: boolean
}) {
  const isAdmin = currentUserRole === 'admin'
  const { confirm, confirmNode } = useConfirm()

  const [rows, setRows] = useState<PhieuDeNghi[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [tuNgay, setTuNgay] = useState('')
  const [denNgay, setDenNgay] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'nhap' | 'da_thuc_hien'>('all')
  const [khoFilter, setKhoFilter] = useState('')
  const [showAll, setShowAll] = useState(false)
  const [olderCount, setOlderCount] = useState(0)
  const [windowDays, setWindowDays] = useState<number | null>(90)
  const [nextSoPhieu, setNextSoPhieu] = useState('5758')

  // Danh mục MÁY (soct_hang_hoa) để union vào ô "Mã hàng (máy)". Đọc 1 lần.
  const [mayList, setMayList] = useState<ItemLookup[]>([])
  useEffect(() => {
    fetch('/api/admin/hang-hoa').then(r => r.ok ? r.json() : { data: [] }).then(j => setMayList(j.data || [])).catch(() => {})
  }, [])

  // Sorting — hỗ trợ tất cả các cột
  const [sortField, setSortField] = useState<SortKey>('so_phieu')
  const [sortAsc, setSortAsc] = useState<boolean>(false)

  // Modal thêm / sửa / xem chi tiết
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [viewOnly, setViewOnly] = useState(false)
  const [viewingRow, setViewingRow] = useState<PhieuDeNghi | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [form, setForm] = useState({
    so_phieu: '',
    ngay_lap: todayIsoVN(),
    ten_may: '',
    ma_may: '',
    serial: '',
    kho_may: '',
    so_px: '',
    ma_kho: '',
    so_report: '',
    the_kho: '',
    ly_do: '',
    ky_bgd: 'Nguyễn Nhân',
    ky_ktt: 'Phạm Thị Phương',
    ky_pkt: 'Trần Kiên',
    nguoi_lap: currentUserName || '',
    tac_dong_ton: true,
  })

  const [linesXuat, setLinesXuat] = useState<PhieuDeNghiCt[]>([])
  const [linesNhap, setLinesNhap] = useState<PhieuDeNghiCt[]>([])
  const [actingId, setActingId] = useState<string | null>(null)

  // Popover xem nhanh vật tư khi rê chuột (tự clamp trong viewport)
  const [vtHover, setVtHover] = useState<{ left: number; top?: number; bottom?: number; xuat: PhieuDeNghiCt[]; nhap: PhieuDeNghiCt[] } | null>(null)

  // Tập mã hàng có trong kho (auto bật cờ "tính tồn" cho dòng vật tư)
  const khoSet = useMemo(
    () => new Set((Array.isArray(inventory) ? inventory : []).map((i) => String(i?.ma_hang || '').trim().toUpperCase())),
    [inventory]
  )
  const inKho = useCallback((ma?: string | null) => khoSet.has(String(ma || '').trim().toUpperCase()), [khoSet])

  // Tải danh sách (CHỈ phụ thuộc khoảng ngày & showAll — lọc q tại client để không spam API)
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const p = new URLSearchParams()
      if (tuNgay) p.set('tuNgay', tuNgay)
      if (denNgay) p.set('denNgay', denNgay)
      if (showAll) p.set('all', '1')

      const qs = p.toString()
      const res = await fetch(`/api/admin/phieu-de-nghi${qs ? `?${qs}` : ''}`)
      const j = await res.json()
      if (res.ok) {
        setRows(j.data || [])
        if (j.next_so_phieu) setNextSoPhieu(j.next_so_phieu)
        setOlderCount(Number(j.olderCount) || 0)
        setWindowDays(j.windowDays ?? null)
      } else {
        showNotification('error', j.error || 'Lỗi tải danh sách phiếu đề nghị')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối khi tải phiếu đề nghị')
    } finally {
      setLoading(false)
    }
  }, [tuNgay, denNgay, showAll, showNotification])

  useEffect(() => {
    const t = setTimeout(() => { void load(false) }, 0)
    return () => clearTimeout(t)
  }, [load])

  // Realtime sync giữa nhiều tab / người dùng
  useRealtimeRefetch(PHIEUDENGHI_TOPIC, DATA_EVENT, () => { void load(true) }, true, 0, undefined, 45000)

  // Danh sách tùy chọn Kho máy cho bộ lọc
  const khoFilterOptions = useMemo(() => {
    const s = new Set<string>(khoMayOptions)
    for (const r of rows) {
      if (r.kho_may && r.kho_may.trim()) s.add(r.kho_may.trim())
    }
    return Array.from(s).sort(compareVi)
  }, [khoMayOptions, rows])

  // Lọc client-side không dấu (normVi) — quét cả mã/tên vật tư trong chi tiết
  const filteredRows = useMemo(() => {
    const kw = normVi(q)
    return rows.filter(r => {
      if (statusFilter === 'nhap' && r.trang_thai === 'da_thuc_hien') return false
      if (statusFilter === 'da_thuc_hien' && r.trang_thai !== 'da_thuc_hien') return false
      if (khoFilter && (r.kho_may || '').trim() !== khoFilter) return false
      if (kw) {
        const ctText = (r.soct_phieu_de_nghi_ct || [])
          .map(c => `${c.ma_hang || ''} ${c.ten_hang || ''}`)
          .join(' ')
        const hay = normVi([
          r.so_phieu, r.ten_may, r.ma_may, r.serial, r.kho_may,
          r.ma_kho, r.so_px, r.so_report, r.the_kho, r.ly_do, r.nguoi_lap, ctText,
        ].filter(Boolean).join(' '))
        if (!hay.includes(kw)) return false
      }
      return true
    })
  }, [rows, q, statusFilter, khoFilter])

  // Sắp xếp tự nhiên trên tất cả các cột
  const sortedRows = useMemo(() => {
    const list = [...filteredRows]
    const countCt = (r: PhieuDeNghi) => {
      const ct = r.soct_phieu_de_nghi_ct || []
      const x = ct.filter(c => c.loai_hang === 'xuat_ra').length
      const n = ct.filter(c => c.loai_hang === 'nhap_lai').length
      return { total: x + n, x }
    }

    list.sort((a, b) => {
      let cmp = 0
      switch (sortField) {
        case 'so_phieu':
          cmp = a.so_phieu_num !== b.so_phieu_num
            ? a.so_phieu_num - b.so_phieu_num
            : compareVi(a.so_phieu_sub || '', b.so_phieu_sub || '')
          break
        case 'ngay_lap':
          cmp = String(a.ngay_lap || '').localeCompare(String(b.ngay_lap || ''))
          break
        case 'ten_may':
          cmp = compareVi(a.ten_may || '', b.ten_may || '')
          break
        case 'ma_may':
          cmp = compareVi(a.ma_may || '', b.ma_may || '')
          break
        case 'serial':
          cmp = compareVi(a.serial || '', b.serial || '')
          break
        case 'kho_may':
          cmp = compareVi(`${a.kho_may || ''} ${a.ma_kho || ''}`, `${b.kho_may || ''} ${b.ma_kho || ''}`)
          break
        case 'so_px':
          cmp = compareVi(a.so_px || '', b.so_px || '')
          break
        case 'vat_tu': {
          const ca = countCt(a)
          const cb = countCt(b)
          cmp = ca.total !== cb.total ? ca.total - cb.total : ca.x - cb.x
          break
        }
        case 'nguoi_lap':
          cmp = compareVi(a.nguoi_lap || '', b.nguoi_lap || '')
          break
        case 'trang_thai':
          cmp = (a.trang_thai === 'da_thuc_hien' ? 1 : 0) - (b.trang_thai === 'da_thuc_hien' ? 1 : 0)
          break
      }

      if (cmp === 0) {
        cmp = a.so_phieu_num !== b.so_phieu_num
          ? a.so_phieu_num - b.so_phieu_num
          : compareVi(a.so_phieu_sub || '', b.so_phieu_sub || '')
      }
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filteredRows, sortField, sortAsc])

  const paged = usePaged(sortedRows)

  const handleSort = (f: SortKey) => {
    if (sortField === f) {
      setSortAsc(!sortAsc)
    } else {
      setSortField(f)
      setSortAsc(f === 'so_phieu' || f === 'ngay_lap' ? false : true)
    }
  }

  const buildPdnSnap = (
    f: typeof form,
    xList: PhieuDeNghiCt[],
    nList: PhieuDeNghiCt[],
  ) => {
    const normLines = (list: PhieuDeNghiCt[]) =>
      list
        .filter((r) => normDirtyText(r.ma_hang) || normDirtyText(r.ten_hang) || normDirtyText(r.ghi_chu))
        .map((r) => ({
          ten_hang: normDirtyText(r.ten_hang),
          ma_hang: normDirtyText(r.ma_hang).toUpperCase(),
          dvt: normDirtyText(r.dvt),
          so_luong: r.so_luong === '' || r.so_luong == null ? '' : String(r.so_luong).trim(),
          ghi_chu: normDirtyText(r.ghi_chu),
          tinh_ton: Boolean(r.tinh_ton),
        }))
    return {
      so_phieu: normDirtyText(f.so_phieu),
      ngay_lap: normDirtyText(f.ngay_lap),
      ten_may: normDirtyText(f.ten_may),
      ma_may: normDirtyText(f.ma_may).toUpperCase(),
      serial: normDirtyText(f.serial),
      kho_may: normDirtyText(f.kho_may),
      so_px: normDirtyText(f.so_px),
      ma_kho: normDirtyText(f.ma_kho),
      so_report: normDirtyText(f.so_report),
      the_kho: normDirtyText(f.the_kho),
      ly_do: normDirtyText(f.ly_do),
      ky_bgd: normDirtyText(f.ky_bgd),
      ky_ktt: normDirtyText(f.ky_ktt),
      ky_pkt: normDirtyText(f.ky_pkt),
      nguoi_lap: normDirtyText(f.nguoi_lap),
      tac_dong_ton: Boolean(f.tac_dong_ton),
      xuat_ra: normLines(xList),
      nhap_lai: normLines(nList),
    }
  }

  const editDraftSnap = useMemo(
    () => buildPdnSnap(form, linesXuat, linesNhap),
    [form, linesXuat, linesNhap],
  )
  const editDirty = useDirtyState(editDraftSnap)

  const openCreateModal = () => {
    setEditingId(null)
    setViewOnly(false)
    setViewingRow(null)
    const initForm = {
      so_phieu: nextSoPhieu,
      ngay_lap: todayIsoVN(),
      ten_may: '',
      ma_may: '',
      serial: '',
      kho_may: '',
      so_px: '',
      ma_kho: '',
      so_report: '',
      the_kho: '',
      ly_do: '',
      ky_bgd: 'Nguyễn Nhân',
      ky_ktt: 'Phạm Thị Phương',
      ky_pkt: 'Trần Kiên',
      nguoi_lap: currentUserName || 'Admin',
      tac_dong_ton: true,
    }
    const initXuat = [makeEmptyLine('xuat_ra', 1), makeEmptyLine('xuat_ra', 2)]
    const initNhap = [makeEmptyLine('nhap_lai', 1), makeEmptyLine('nhap_lai', 2)]
    setForm(initForm)
    setLinesXuat(initXuat)
    setLinesNhap(initNhap)
    editDirty.setBaseline(buildPdnSnap(initForm, initXuat, initNhap))
    setModalOpen(true)
  }

  const requestCloseModal = async () => {
    if (submitting) return
    if (!viewOnly && editDirty.isDirty) {
      const ok = await confirm(
        'Phiếu đề nghị đang có thay đổi chưa lưu.\n\nBạn chắc chắn muốn đóng và bỏ các nội dung vừa nhập?',
        { confirmLabel: 'Đóng bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    setModalOpen(false)
  }

  const openDetailModal = async (phieu: PhieuDeNghi, readOnly: boolean) => {
    setEditingId(readOnly ? null : phieu.id)
    setViewOnly(readOnly)
    setViewingRow(phieu)
    const initialForm = {
      so_phieu: phieu.so_phieu || '',
      ngay_lap: phieu.ngay_lap ? phieu.ngay_lap.slice(0, 10) : todayIsoVN(),
      ten_may: phieu.ten_may || '',
      ma_may: phieu.ma_may || '',
      serial: phieu.serial || '',
      kho_may: phieu.kho_may || '',
      so_px: phieu.so_px || '',
      ma_kho: phieu.ma_kho || '',
      so_report: phieu.so_report || '',
      the_kho: phieu.the_kho || '',
      ly_do: phieu.ly_do || '',
      ky_bgd: phieu.ky_bgd || 'Nguyễn Nhân',
      ky_ktt: phieu.ky_ktt || 'Phạm Thị Phương',
      ky_pkt: phieu.ky_pkt || 'Trần Kiên',
      nguoi_lap: phieu.nguoi_lap || currentUserName || '',
      tac_dong_ton: phieu.tac_dong_ton !== false,
    }
    setForm(initialForm)

    const buildLines = (ct: PhieuDeNghiCt[]) => {
      const xList = ct.filter(c => c.loai_hang === 'xuat_ra').sort((a, b) => (a.stt || 0) - (b.stt || 0)).map(c => ({ ...c }))
      const nList = ct.filter(c => c.loai_hang === 'nhap_lai').sort((a, b) => (a.stt || 0) - (b.stt || 0)).map(c => ({ ...c }))
      if (!readOnly) {
        while (xList.length < 2) xList.push(makeEmptyLine('xuat_ra', xList.length + 1))
        while (nList.length < 2) nList.push(makeEmptyLine('nhap_lai', nList.length + 1))
      }
      return { xList, nList }
    }

    // Hiển thị nhanh dữ liệu có sẵn trước khi đồng bộ bản mới nhất từ server
    const first = buildLines(phieu.soct_phieu_de_nghi_ct || [])
    setLinesXuat(first.xList)
    setLinesNhap(first.nList)
    editDirty.setBaseline(readOnly ? null : buildPdnSnap(initialForm, first.xList, first.nList))
    setModalOpen(true)

    try {
      const res = await fetch(`/api/admin/phieu-de-nghi?id=${phieu.id}`)
      const j = await res.json()
      if (res.ok && j.data) {
        setViewingRow(j.data)
        const fresh = buildLines(j.data.soct_phieu_de_nghi_ct || [])
        if (readOnly) {
          setLinesXuat(fresh.xList)
          setLinesNhap(fresh.nList)
        } else {
          editDirty.syncFromServer(buildPdnSnap(initialForm, fresh.xList, fresh.nList), () => {
            setLinesXuat(fresh.xList)
            setLinesNhap(fresh.nList)
          })
        }
      }
    } catch {
      // Giữ dữ liệu đã có trên bảng
    }
  }

  const addLine = (type: 'xuat_ra' | 'nhap_lai') => {
    const setter = type === 'xuat_ra' ? setLinesXuat : setLinesNhap
    setter(prev => [...prev, makeEmptyLine(type, prev.length + 1)])
  }

  const removeLine = (type: 'xuat_ra' | 'nhap_lai', idx: number) => {
    const setter = type === 'xuat_ra' ? setLinesXuat : setLinesNhap
    setter(prev => prev.filter((_, i) => i !== idx).map((r, i) => ({ ...r, stt: i + 1 })))
  }

  const patchLine = (type: 'xuat_ra' | 'nhap_lai', idx: number, patch: Partial<PhieuDeNghiCt>) => {
    const setter = type === 'xuat_ra' ? setLinesXuat : setLinesNhap
    setter(prev => {
      const next = [...prev]
      if (!next[idx]) return prev
      next[idx] = { ...next[idx], ...patch }
      return next
    })
  }

  const mirrorRow0 = (list: PhieuDeNghiCt[], oldMa: string, ma: string, ten?: string) => {
    if (!list.length) return list
    const r0 = list[0]
    const following = !r0.ma_hang || r0.ma_hang === oldMa
    if (!following) return list
    const next = [...list]
    next[0] = {
      ...r0,
      ma_hang: ma,
      ten_hang: ten != null ? ten : r0.ten_hang,
      so_luong: (r0.so_luong === '' || r0.so_luong == null) ? (ma ? 1 : r0.so_luong) : r0.so_luong,
      tinh_ton: inKho(ma),
    }
    return next
  }

  const setMachineMa = (raw: string, ten?: string) => {
    const ma = (raw || '').toUpperCase()
    const oldMa = form.ma_may || ''
    setForm(prev => ({ ...prev, ma_may: ma, ...(ten != null ? { ten_may: ten } : {}) }))
    setLinesXuat(prev => mirrorRow0(prev, oldMa, ma, ten))
    setLinesNhap(prev => mirrorRow0(prev, oldMa, ma, ten))
  }

  const setMachineTen = (ten: string) => {
    const curMa = form.ma_may || ''
    const mirrorTen = (list: PhieuDeNghiCt[]) => {
      if (!list.length) return list
      const r0 = list[0]
      if (r0.ma_hang && r0.ma_hang !== curMa) return list
      const next = [...list]
      next[0] = { ...r0, ten_hang: ten }
      return next
    }
    setForm(prev => ({ ...prev, ten_may: ten }))
    setLinesXuat(prev => mirrorTen(prev))
    setLinesNhap(prev => mirrorTen(prev))
  }

  const handleSave = async () => {
    if (editingId && !editDirty.isDirty) return
    if (!form.so_phieu.trim()) {
      showNotification('error', 'Vui lòng nhập số phiếu đề nghị')
      return
    }
    // Validate số lượng nguyên dương trước khi gửi
    for (const [label, list] of [['Hàng xuất ra', linesXuat], ['Hàng nhập lại', linesNhap]] as const) {
      for (let i = 0; i < list.length; i++) {
        const r = list[i]
        if (!r.ma_hang?.trim() && !r.ten_hang?.trim()) continue
        if (r.so_luong !== '' && r.so_luong != null) {
          const n = Number(r.so_luong)
          if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
            showNotification('error', `${label} dòng ${i + 1}: Số lượng phải là số nguyên dương`)
            return
          }
        }
      }
    }

    setSubmitting(true)
    try {
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        ...form,
        xuat_ra: linesXuat,
        nhap_lai: linesNhap,
      }

      const res = await fetch('/api/admin/phieu-de-nghi', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const j = await res.json()
      if (res.ok) {
        showNotification('success', editingId ? `Đã cập nhật phiếu số ${form.so_phieu}` : `Đã tạo phiếu đề nghị số ${form.so_phieu}`)
        setModalOpen(false)
        load()
      } else {
        showNotification('error', j.error || 'Lỗi lưu phiếu đề nghị')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối khi lưu phiếu')
    } finally {
      setSubmitting(false)
    }
  }

  // Xóa phiếu — thống nhất dùng useConfirm(), cảnh báo rõ hoàn tồn nếu đã thực hiện
  const handleDelete = async (row: PhieuDeNghi) => {
    const isExec = row.trang_thai === 'da_thuc_hien'
    const msg = isExec
      ? `Xóa phiếu đề nghị số ${row.so_phieu} (ĐÃ THỰC HIỆN)?\n\nHệ thống sẽ tự HOÀN TỒN KHO của phiếu này trước khi xóa vĩnh viễn. Thao tác không thể khôi phục.`
      : `Xác nhận xóa phiếu đề nghị số ${row.so_phieu}?\n\nToàn bộ thông tin phiếu và các dòng vật tư liên quan sẽ bị xóa vĩnh viễn.`
    if (!(await confirm(msg, { confirmLabel: 'Xóa phiếu', danger: true }))) return

    setActingId(row.id)
    try {
      const res = await fetch(`/api/admin/phieu-de-nghi?id=${row.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (res.ok) {
        showNotification('success', `Đã xóa phiếu đề nghị số ${row.so_phieu}${isExec ? ' (đã hoàn tồn kho)' : ''}`)
        load()
      } else {
        showNotification('error', j.error || 'Lỗi xóa phiếu')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối khi xóa phiếu')
    } finally {
      setActingId(null)
    }
  }

  const doExecute = async (row: PhieuDeNghi, autoCreate = false) => {
    if (!autoCreate) {
      const ct = row.soct_phieu_de_nghi_ct || []
      if (row.tac_dong_ton !== false) {
        const aff = ct.filter(c => c.tinh_ton && c.ma_hang)
        if (aff.length === 0) {
          if (!(await confirm(`Xác nhận THỰC HIỆN phiếu ${row.so_phieu}?\n\nKhông có dòng nào tick cột "Tồn" → tồn kho KHÔNG đổi, chỉ chuyển trạng thái "Đã thực hiện".`, { confirmLabel: 'Thực hiện', danger: false }))) return
        } else {
          const dsTxt = aff.map(c => `  ${c.loai_hang === 'xuat_ra' ? '−' : '+'}${c.so_luong ?? 0} ${c.ma_hang}`).join('\n')
          if (!(await confirm(`Xác nhận THỰC HIỆN phiếu ${row.so_phieu}?\n\nTỒN KHO sẽ thay đổi:\n${dsTxt}\n\n(− giảm khi xuất · + tăng khi nhập). Có thể Hoàn tác lại sau.`, { confirmLabel: 'Thực hiện', danger: false }))) return
        }
      } else {
        if (!(await confirm(`Xác nhận THỰC HIỆN phiếu ${row.so_phieu}?\n\nPhiếu KHÔNG tác động tồn kho — chỉ chuyển trạng thái "Đã thực hiện".`, { confirmLabel: 'Thực hiện', danger: false }))) return
      }
    }
    setActingId(row.id)
    try {
      const res = await fetch('/api/admin/phieu-de-nghi', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, action: 'execute', auto_create: autoCreate }),
      })
      const j = await res.json()
      if (res.ok) {
        showNotification('success', `Đã thực hiện phiếu số ${row.so_phieu}${row.tac_dong_ton !== false ? ' — đã cập nhật tồn kho' : ''}`)
        load()
        return
      }
      if (res.status === 409 && j.error === 'missing_kho' && Array.isArray(j.missing)) {
        const list = (j.missing as { ma_hang: string; ten_hang?: string }[]).map((m) => `• ${m.ma_hang}${m.ten_hang ? ' — ' + m.ten_hang : ''}`).join('\n')
        if (await confirm(`Các mã sau CHƯA có trong kho:\n\n${list}\n\nTạo nhanh (tồn = 0) rồi thực hiện phiếu?`, { confirmLabel: 'Tạo & thực hiện', danger: false })) {
          await doExecute(row, true)
        }
        return
      }
      showNotification('error', j.error || 'Lỗi thực hiện phiếu')
    } catch {
      showNotification('error', 'Lỗi kết nối khi thực hiện phiếu')
    } finally {
      setActingId(null)
    }
  }

  const doUndo = async (row: PhieuDeNghi) => {
    if (!(await confirm(`Hoàn tác thực hiện phiếu số ${row.so_phieu}? Tồn kho sẽ được trả về như trước.`, { confirmLabel: 'Hoàn tác', danger: false }))) return
    setActingId(row.id)
    try {
      const res = await fetch('/api/admin/phieu-de-nghi', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, action: 'undo' }),
      })
      const j = await res.json()
      if (res.ok) {
        showNotification('success', `Đã hoàn tác phiếu số ${row.so_phieu}`)
        load()
      } else {
        showNotification('error', j.error || 'Lỗi hoàn tác')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối khi hoàn tác')
    } finally {
      setActingId(null)
    }
  }

  const handlePrint = async (row: PhieuDeNghi) => {
    let target = row
    try {
      const res = await fetch(`/api/admin/phieu-de-nghi?id=${row.id}`)
      const j = await res.json()
      if (res.ok && j.data) target = j.data
    } catch {
      // Dùng dữ liệu có sẵn trên bảng
    }
    const ok = printPhieuDeNghiA4(target, window.location.origin)
    if (!ok) {
      showNotification('error', 'Trình duyệt đang chặn cửa sổ bật lên (popup). Vui lòng cho phép để in phiếu.')
    }
  }

  const handleExportExcel = async () => {
    if (sortedRows.length === 0) return
    const fmtCtList = (ct: PhieuDeNghiCt[], loai: 'xuat_ra' | 'nhap_lai') =>
      ct
        .filter(c => c.loai_hang === loai)
        .sort((a, b) => (a.stt || 0) - (b.stt || 0))
        .map(c => `${c.ma_hang ? `[${c.ma_hang}] ` : ''}${c.ten_hang || ''}${c.so_luong != null ? ` (×${c.so_luong})` : ''}`.trim())
        .join('; ')

    const headers = [
      'Số phiếu', 'Ngày lập', 'Mã máy', 'Tên hàng / Model', 'Serial',
      'Kho máy', 'Mã kho', 'Số PX', 'Số report', 'Thẻ kho',
      'Hàng xuất ra', 'Hàng nhập lại', 'Lý do', 'Người lập', 'Trạng thái', 'Tác động tồn',
    ]
    const excelRows = sortedRows.map(r => {
      const ct = r.soct_phieu_de_nghi_ct || []
      return [
        r.so_phieu,
        fmtDate(r.ngay_lap),
        r.ma_may || '',
        r.ten_may || '',
        r.serial || '',
        r.kho_may || '',
        r.ma_kho || '',
        r.so_px || '',
        r.so_report || '',
        r.the_kho || '',
        fmtCtList(ct, 'xuat_ra'),
        fmtCtList(ct, 'nhap_lai'),
        r.ly_do || '',
        r.nguoi_lap || '',
        r.trang_thai === 'da_thuc_hien' ? 'Đã thực hiện' : 'Nháp',
        r.tac_dong_ton === false ? 'Không' : 'Có',
      ]
    })
    await exportRowsToExcel('phieu-de-nghi-bm38', headers, excelRows)
  }

  const hasFilters = !!(q || tuNgay || denNgay || statusFilter !== 'all' || khoFilter)

  return (
    <div className="space-y-4">
      {!v2Layout && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                Phiếu đề nghị (BM38-NC ĐT.01)
                <span className="text-[11px] px-2.5 py-0.5 rounded-full font-medium bg-slate-100 text-slate-600 border border-slate-200">
                  {sortedRows.length} phiếu
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                Biểu mẫu đề nghị chuyển đổi - tháo vật tư - hoàn thiện máy giữa kho và phòng kỹ thuật. Khổ A4 dọc.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button onClick={openCreateModal} className="h-9 px-4 text-xs font-semibold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="w-4 h-4" /> Tạo phiếu mới
            </Button>
            <Button variant="outline" onClick={() => load()} disabled={loading} title="Tải lại danh sách" className="h-9 px-3 gap-1.5 text-xs font-medium">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-600' : 'text-slate-600'}`} /> Tải lại
            </Button>
          </div>
        </div>
      )}

      <ListFrame
        paged={paged}
        unit="phiếu"
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Tìm số phiếu, máy, serial, PX, vật tư..."
              className="w-full sm:w-64"
            />

            <DateRangeField from={tuNgay} to={denNgay} onFrom={setTuNgay} onTo={setDenNgay} width="w-32" />

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as 'all' | 'nhap' | 'da_thuc_hien')}
              aria-label="Lọc trạng thái"
              className="h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              <option value="all">Trạng thái: Tất cả</option>
              <option value="nhap">Nháp</option>
              <option value="da_thuc_hien">Đã thực hiện</option>
            </select>

            {khoFilterOptions.length > 0 && (
              <select
                value={khoFilter}
                onChange={e => setKhoFilter(e.target.value)}
                aria-label="Lọc kho máy"
                className="h-9 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200"
              >
                <option value="">Kho máy: Tất cả</option>
                {khoFilterOptions.map(k => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            )}

            <ClearFilters
              show={hasFilters}
              onClear={() => {
                setTuNgay('')
                setDenNgay('')
                setQ('')
                setStatusFilter('all')
                setKhoFilter('')
              }}
            />

            {v2Layout && (
              <div className="ml-auto flex items-center gap-2 flex-wrap">
                {olderCount > 0 && !showAll && !tuNgay && !denNgay && (
                  <Button
                    variant="outline"
                    onClick={() => setShowAll(true)}
                    title={`Đang hiển thị phiếu ${windowDays || 90} ngày gần nhất + mọi phiếu Nháp. Bấm để tải thêm ${olderCount} phiếu cũ hơn.`}
                    className="h-9 px-2.5 gap-1.5 text-xs font-medium text-slate-600"
                  >
                    <History className="w-3.5 h-3.5" /> +{olderCount} cũ hơn
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={handleExportExcel}
                  disabled={sortedRows.length === 0}
                  title="Xuất danh sách đang hiển thị ra Excel"
                  className="h-9 px-3 gap-1.5 text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" /> Xuất Excel
                </Button>
                <Button onClick={openCreateModal} className="h-9 px-3.5 text-xs font-semibold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white">
                  <Plus className="w-4 h-4" /> Tạo phiếu mới
                </Button>
                <Button variant="outline" onClick={() => load()} disabled={loading} title="Tải lại danh sách" aria-label="Tải lại danh sách" className="h-9 w-9 p-0">
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-600' : 'text-slate-600'}`} />
                </Button>
              </div>
            )}
          </div>
        }
      >
        <table className="w-full text-xs text-slate-600">
          <thead className="bg-slate-50 text-slate-500 t2 font-semibold uppercase border-b border-slate-200 select-none">
            <tr>
              <SortTh field="so_phieu" label="Số phiếu" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} className="px-3" />
              <SortTh field="ngay_lap" label="Ngày lập" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" className="px-3" />
              <SortTh field="ten_may" label="Tên hàng / Model" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} className="px-3" />
              <SortTh field="ma_may" label="Mã máy" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="serial" label="Serial" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="kho_may" label="Kho máy / Mã kho" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="so_px" label="Số PX" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="vat_tu" label="Vật tư (Xuất / Nhập)" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
              <SortTh field="nguoi_lap" label="Người lập" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
              <SortTh field="trang_thai" label="Trạng thái" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
              <th className="px-3 py-2.5 text-center whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && sortedRows.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-sm text-slate-400">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
                  Đang tải danh sách phiếu đề nghị...
                </td>
              </tr>
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                  Không tìm thấy phiếu đề nghị nào phù hợp.
                  {olderCount > 0 && !showAll && !tuNgay && !denNgay && (
                    <button
                      type="button"
                      onClick={() => setShowAll(true)}
                      className="ml-2 text-blue-600 hover:underline font-medium"
                    >
                      Tải thêm {olderCount} phiếu cũ hơn
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              paged.pageItems.map(row => {
                const ct = row.soct_phieu_de_nghi_ct || []
                const xuatList = ct.filter(c => c.loai_hang === 'xuat_ra').sort((a, b) => (a.stt || 0) - (b.stt || 0))
                const nhapList = ct.filter(c => c.loai_hang === 'nhap_lai').sort((a, b) => (a.stt || 0) - (b.stt || 0))
                const countXuat = xuatList.length
                const countNhap = nhapList.length
                const isExec = row.trang_thai === 'da_thuc_hien'
                const busy = actingId === row.id

                return (
                  <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 font-mono text-[11px] font-medium text-blue-700">
                        {row.so_phieu}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap text-slate-700">
                      {fmtDate(row.ngay_lap)}
                    </td>
                    <td className="px-3 py-2.5 font-normal text-slate-800">
                      {row.ten_may || <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono t2 font-medium text-slate-800 whitespace-nowrap">
                      {row.ma_may || <span className="font-sans font-normal text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono t2 font-medium text-slate-800 whitespace-nowrap">
                      {row.serial || <span className="font-sans font-normal text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 text-slate-600">
                      {row.kho_may || row.ma_kho ? `${row.kho_may || ''}${row.ma_kho ? ` (${row.ma_kho})` : ''}`.trim() : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 font-mono t2 font-medium text-slate-800 whitespace-nowrap">
                      {row.so_px || <span className="font-sans font-normal text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <span
                        className="inline-flex items-center gap-1.5 t2 cursor-default"
                        onMouseEnter={(countXuat > 0 || countNhap > 0) ? (e) => {
                          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
                          const popW = 288
                          const left = Math.min(Math.max(r.left + r.width / 2, popW / 2 + 8), window.innerWidth - popW / 2 - 8)
                          const spaceBelow = window.innerHeight - r.bottom
                          if (spaceBelow < 220 && r.top > spaceBelow) {
                            setVtHover({ left, bottom: window.innerHeight - r.top + 6, xuat: xuatList, nhap: nhapList })
                          } else {
                            setVtHover({ left, top: r.bottom + 6, xuat: xuatList, nhap: nhapList })
                          }
                        } : undefined}
                        onMouseLeave={() => setVtHover(null)}
                      >
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200">
                          Xuất: {countXuat}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Nhập: {countNhap}
                        </span>
                      </span>
                    </td>
                    <td className="px-2.5 py-2.5 text-slate-600">
                      {row.nguoi_lap || <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      {isExec ? (
                        <span
                          className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium"
                          title={row.thuc_hien_luc ? `Thực hiện: ${fmtDateTimeVN(row.thuc_hien_luc)}` : ''}
                        >
                          Đã thực hiện
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-medium">
                          Nháp
                        </span>
                      )}
                      {row.tac_dong_ton === false && (
                        <span className="block t3 text-slate-400 mt-0.5">không tác động tồn</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => handlePrint(row)}
                          title="In phiếu A4 (BM38)"
                          aria-label={`In phiếu ${row.so_phieu}`}
                          className="w-7 h-7 inline-flex items-center justify-center rounded border border-blue-200 bg-blue-50/50 text-blue-600 hover:bg-blue-100 transition"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>

                        {isExec ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openDetailModal(row, true)}
                              title="Xem chi tiết phiếu"
                              aria-label={`Xem chi tiết phiếu ${row.so_phieu}`}
                              className="w-7 h-7 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 transition"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => doUndo(row)}
                                disabled={busy}
                                title="Hoàn tác thực hiện (trả tồn kho)"
                                aria-label={`Hoàn tác phiếu ${row.so_phieu}`}
                                className="w-7 h-7 inline-flex items-center justify-center rounded border border-orange-200 bg-orange-50/50 text-orange-600 hover:bg-orange-100 transition disabled:opacity-40"
                              >
                                <RotateCcw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => doExecute(row)}
                                disabled={busy}
                                title="Xác nhận thực hiện (áp tồn kho)"
                                aria-label={`Xác nhận thực hiện phiếu ${row.so_phieu}`}
                                className="w-7 h-7 inline-flex items-center justify-center rounded border border-emerald-200 bg-emerald-50/50 text-emerald-600 hover:bg-emerald-100 transition disabled:opacity-40"
                              >
                                <CheckCircle2 className={`w-3.5 h-3.5 ${busy ? 'animate-pulse' : ''}`} />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openDetailModal(row, false)}
                              title="Chỉnh sửa phiếu"
                              aria-label={`Chỉnh sửa phiếu ${row.so_phieu}`}
                              className="w-7 h-7 inline-flex items-center justify-center rounded border border-amber-200 bg-amber-50/50 text-amber-600 hover:bg-amber-100 transition"
                            >
                              <PenSquare className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}

                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleDelete(row)}
                            disabled={busy}
                            title="Xóa phiếu"
                            aria-label={`Xóa phiếu ${row.so_phieu}`}
                            className="w-7 h-7 inline-flex items-center justify-center rounded border border-rose-200 bg-rose-50/50 text-rose-600 hover:bg-rose-100 transition disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </ListFrame>

      {/* Popover xem nhanh vật tư (fixed + clamp trong viewport) */}
      {vtHover && (
        <div
          className="fixed z-[80] w-72 -translate-x-1/2 bg-white border border-slate-200 rounded-lg shadow-xl p-2.5 pointer-events-none"
          style={{ left: vtHover.left, top: vtHover.top, bottom: vtHover.bottom }}
        >
          <div>
            <div className="font-semibold text-indigo-700 mb-1 t2 uppercase">Hàng xuất ra ({vtHover.xuat.length})</div>
            {vtHover.xuat.length === 0 ? (
              <div className="text-slate-400 text-xs">— không có —</div>
            ) : (
              <ul className="space-y-0.5">
                {vtHover.xuat.map((c, i) => (
                  <li key={i} className="flex items-center gap-1.5 text-xs">
                    <span className="font-mono t2 font-bold text-slate-700 shrink-0">{c.ma_hang || '—'}</span>
                    <span className="text-slate-600 truncate">{c.ten_hang}</span>
                    <span className="ml-auto font-semibold text-slate-800 shrink-0">×{c.so_luong ?? ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="border-t border-slate-100 mt-2 pt-2">
            <div className="font-semibold text-emerald-700 mb-1 t2 uppercase">Hàng nhập lại ({vtHover.nhap.length})</div>
            {vtHover.nhap.length === 0 ? (
              <div className="text-slate-400 text-xs">— không có —</div>
            ) : (
              <ul className="space-y-0.5">
                {vtHover.nhap.map((c, i) => (
                  <li key={i} className="flex items-center gap-1.5 text-xs">
                    <span className="font-mono t2 font-bold text-slate-700 shrink-0">{c.ma_hang || '—'}</span>
                    <span className="text-slate-600 truncate">{c.ten_hang}</span>
                    <span className="ml-auto font-semibold text-slate-800 shrink-0">×{c.so_luong ?? ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Modal Thêm / Sửa / Xem Chi Tiết (KHÔNG đóng khi bấm nền tối) */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 z-[90] flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-6xl my-6 flex flex-col max-h-[90vh] overflow-hidden border border-slate-200">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-semibold text-slate-800">
                  {viewOnly
                    ? `Chi tiết phiếu đề nghị số ${form.so_phieu} (Đã thực hiện)`
                    : editingId
                      ? `Sửa phiếu đề nghị số ${form.so_phieu}`
                      : 'Tạo phiếu đề nghị mới (BM38-NC ĐT.01)'}
                </h3>
                {viewOnly && viewingRow?.thuc_hien_luc && (
                  <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                    Thực hiện: {fmtDateTimeVN(viewingRow.thuc_hien_luc)}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={requestCloseModal}
                disabled={submitting}
                aria-label="Đóng"
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              <div className="bg-slate-50/80 p-3.5 rounded-lg border border-slate-200 space-y-3">
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">
                      Số phiếu <span className="text-rose-500">*</span>
                    </label>
                    <Input
                      value={form.so_phieu}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, so_phieu: e.target.value.toUpperCase().slice(0, 10) })}
                      placeholder="VD: 5758A"
                      maxLength={10}
                      className="h-8 w-full font-mono t2 font-bold text-blue-700 bg-white uppercase disabled:bg-slate-50"
                    />
                    {!viewOnly && <span className="t3 text-slate-400 mt-0.5 block">Tự IN HOA (VD: 5758A)</span>}
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">
                      Ngày lập phiếu <span className="text-rose-500">*</span>
                    </label>
                    {viewOnly ? (
                      <Input value={fmtDate(form.ngay_lap)} disabled className="h-8 bg-slate-50" />
                    ) : (
                      <DateField
                        value={form.ngay_lap}
                        onChange={v => setForm({ ...form, ngay_lap: v })}
                        heightClass="h-8"
                        className="w-full"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Mã hàng (máy)</label>
                    <MaMayUnionCombo
                      value={form.ma_may}
                      inventory={inventory}
                      mayList={mayList}
                      disabled={viewOnly}
                      onChangeMa={(v) => setMachineMa(v)}
                      onPick={(ma, ten) => setMachineMa(ma, ten)}
                    />
                  </div>

                  <div className="col-span-3">
                    <label className="block text-slate-600 font-semibold mb-1">Tên hàng (máy)</label>
                    <Input
                      value={form.ten_may}
                      disabled={viewOnly}
                      onChange={e => setMachineTen(e.target.value)}
                      placeholder="VD: bizhub 308e..."
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Serial</label>
                    <Input
                      value={form.serial}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, serial: e.target.value.toUpperCase() })}
                      placeholder="Serial..."
                      className="h-8 font-mono t2 font-bold bg-white uppercase disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Kho máy</label>
                    <select
                      value={form.kho_may}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, kho_may: e.target.value })}
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
                    >
                      <option value="">— Chọn kho —</option>
                      {form.kho_may && !khoMayOptions.includes(form.kho_may) && (
                        <option value={form.kho_may}>{form.kho_may}</option>
                      )}
                      {khoMayOptions.map(k => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Số PX</label>
                    <Input
                      value={form.so_px}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, so_px: e.target.value })}
                      placeholder="Số PX..."
                      className="h-8 font-mono bg-white disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Mã kho</label>
                    <Input
                      value={form.ma_kho}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, ma_kho: e.target.value })}
                      placeholder="Mã kho..."
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Số report</label>
                    <Input
                      value={form.so_report}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, so_report: e.target.value })}
                      placeholder="Report..."
                      className="h-8 font-mono bg-white disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">Thẻ kho</label>
                    <Input
                      value={form.the_kho}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, the_kho: e.target.value })}
                      placeholder="Thẻ kho..."
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-slate-600 font-semibold mb-1">Lý do &amp; Diễn giải</label>
                  <Input
                    value={form.ly_do}
                    disabled={viewOnly}
                    onChange={e => setForm({ ...form, ly_do: e.target.value })}
                    placeholder="Lý do chuyển đổi / tháo vật tư / hoàn thiện máy..."
                    className="h-8 bg-white disabled:bg-slate-50"
                  />
                </div>
              </div>

              {/* Công tắc tác động tồn kho */}
              <label className={`flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 select-none ${viewOnly || !isAdmin ? 'cursor-default' : 'cursor-pointer'}`}>
                <input
                  type="checkbox"
                  checked={form.tac_dong_ton}
                  disabled={viewOnly || !isAdmin}
                  onChange={e => setForm({ ...form, tac_dong_ton: e.target.checked })}
                  className="w-4 h-4 accent-amber-600 disabled:opacity-50"
                />
                <span className="text-xs text-amber-900 font-semibold">Phiếu này tác động tồn kho</span>
                <span className="t2 text-amber-700/80">
                  — bật cột <b>Tồn</b> ở 2 bảng (mã có trong kho tự bật). Tắt nếu chỉ là giấy tờ. Tồn chỉ trừ/cộng khi Admin bấm <b>Xác nhận thực hiện</b>.
                </span>
              </label>

              {/* Bảng đối ứng 2 vế */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* VẾ TRÁI: HÀNG XUẤT RA */}
                <div className="border border-indigo-200 rounded-lg p-3 bg-indigo-50/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-indigo-900 uppercase text-xs flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-indigo-600"></span>
                      1. Hàng xuất ra ({linesXuat.length} dòng)
                    </span>
                    {!viewOnly && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => addLine('xuat_ra')}
                        className="h-7 t2 px-2 text-indigo-700 border-indigo-200 hover:bg-indigo-100/50"
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" /> Thêm dòng xuất
                      </Button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="grid grid-cols-12 gap-1.5 px-0.5 t3 font-semibold uppercase text-indigo-700/70">
                      <div className="col-span-1 text-center">TT</div>
                      <div className="col-span-3">Mã hàng</div>
                      <div className="col-span-4">Tên hàng</div>
                      <div className="col-span-2 text-center">SL</div>
                      <div className="col-span-1 text-center" title="Tính vào tồn kho">Tồn</div>
                      <div className="col-span-1"></div>
                    </div>
                    {linesXuat.length === 0 ? (
                      <div className="text-center py-3 text-slate-400 italic">— Không có dòng xuất ra —</div>
                    ) : linesXuat.map((ln, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <div className="col-span-1 text-center t2 font-semibold text-indigo-700">{idx + 1}</div>
                        <div className="col-span-3">
                          <MaMayUnionCombo
                            value={ln.ma_hang}
                            inventory={inventory}
                            mayList={mayList}
                            dense
                            disabled={viewOnly}
                            onChangeMa={(v) => patchLine('xuat_ra', idx, {
                              ma_hang: v,
                              tinh_ton: inKho(v),
                              ...(v && (ln.so_luong === '' || ln.so_luong == null) ? { so_luong: 1 } : {}),
                            })}
                            onPick={(ma, ten) => patchLine('xuat_ra', idx, {
                              ma_hang: ma,
                              ten_hang: ten,
                              tinh_ton: inKho(ma),
                              ...(ln.so_luong === '' || ln.so_luong == null ? { so_luong: 1 } : {}),
                            })}
                          />
                        </div>
                        <div className="col-span-4">
                          <Input
                            value={ln.ten_hang}
                            disabled={viewOnly}
                            onChange={e => patchLine('xuat_ra', idx, { ten_hang: e.target.value })}
                            placeholder="Tên hàng / vật tư..."
                            className="h-7 text-xs disabled:bg-slate-50"
                          />
                        </div>
                        <div className="col-span-2">
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            disabled={viewOnly}
                            value={ln.so_luong ?? ''}
                            onChange={e => patchLine('xuat_ra', idx, { so_luong: e.target.value })}
                            placeholder="SL"
                            className="h-7 text-xs text-center font-bold text-indigo-700 px-1 disabled:bg-slate-50"
                          />
                        </div>
                        <div className="col-span-1 flex justify-center">
                          <input
                            type="checkbox"
                            checked={!!ln.tinh_ton}
                            disabled={viewOnly || !form.tac_dong_ton || !isAdmin}
                            onChange={e => patchLine('xuat_ra', idx, { tinh_ton: e.target.checked })}
                            title={form.tac_dong_ton ? 'Trừ tồn kho khi thực hiện' : 'Phiếu không tác động tồn kho'}
                            className="w-3.5 h-3.5 accent-indigo-600 disabled:opacity-40"
                          />
                        </div>
                        <div className="col-span-1 flex justify-center">
                          {!viewOnly && (
                            <button
                              type="button"
                              onClick={() => removeLine('xuat_ra', idx)}
                              className="text-slate-300 hover:text-rose-600 shrink-0"
                              title="Xóa dòng này"
                              aria-label={`Xóa dòng xuất ${idx + 1}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* VẾ PHẢI: HÀNG NHẬP LẠI */}
                <div className="border border-emerald-200 rounded-lg p-3 bg-emerald-50/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-900 uppercase text-xs flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-600"></span>
                      2. Hàng nhập lại ({linesNhap.length} dòng)
                    </span>
                    {!viewOnly && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => addLine('nhap_lai')}
                        className="h-7 t2 px-2 text-emerald-700 border-emerald-200 hover:bg-emerald-100/50"
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" /> Thêm dòng nhập
                      </Button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="grid grid-cols-12 gap-1.5 px-0.5 t3 font-semibold uppercase text-emerald-700/70">
                      <div className="col-span-1 text-center">TT</div>
                      <div className="col-span-3">Mã hàng</div>
                      <div className="col-span-4">Tên hàng</div>
                      <div className="col-span-2 text-center">SL</div>
                      <div className="col-span-1 text-center" title="Tính vào tồn kho">Tồn</div>
                      <div className="col-span-1"></div>
                    </div>
                    {linesNhap.length === 0 ? (
                      <div className="text-center py-3 text-slate-400 italic">— Không có dòng nhập lại —</div>
                    ) : linesNhap.map((ln, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                        <div className="col-span-1 text-center t2 font-semibold text-emerald-700">{idx + 1}</div>
                        <div className="col-span-3">
                          <MaMayUnionCombo
                            value={ln.ma_hang}
                            inventory={inventory}
                            mayList={mayList}
                            dense
                            disabled={viewOnly}
                            onChangeMa={(v) => patchLine('nhap_lai', idx, {
                              ma_hang: v,
                              tinh_ton: inKho(v),
                              ...(v && (ln.so_luong === '' || ln.so_luong == null) ? { so_luong: 1 } : {}),
                            })}
                            onPick={(ma, ten) => patchLine('nhap_lai', idx, {
                              ma_hang: ma,
                              ten_hang: ten,
                              tinh_ton: inKho(ma),
                              ...(ln.so_luong === '' || ln.so_luong == null ? { so_luong: 1 } : {}),
                            })}
                          />
                        </div>
                        <div className="col-span-4">
                          <Input
                            value={ln.ten_hang}
                            disabled={viewOnly}
                            onChange={e => patchLine('nhap_lai', idx, { ten_hang: e.target.value })}
                            placeholder="Tên hàng / vật tư..."
                            className="h-7 text-xs disabled:bg-slate-50"
                          />
                        </div>
                        <div className="col-span-2">
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            disabled={viewOnly}
                            value={ln.so_luong ?? ''}
                            onChange={e => patchLine('nhap_lai', idx, { so_luong: e.target.value })}
                            placeholder="SL"
                            className="h-7 text-xs text-center font-bold text-emerald-700 px-1 disabled:bg-slate-50"
                          />
                        </div>
                        <div className="col-span-1 flex justify-center">
                          <input
                            type="checkbox"
                            checked={!!ln.tinh_ton}
                            disabled={viewOnly || !form.tac_dong_ton || !isAdmin}
                            onChange={e => patchLine('nhap_lai', idx, { tinh_ton: e.target.checked })}
                            title={form.tac_dong_ton ? 'Cộng tồn kho khi thực hiện' : 'Phiếu không tác động tồn kho'}
                            className="w-3.5 h-3.5 accent-emerald-600 disabled:opacity-40"
                          />
                        </div>
                        <div className="col-span-1 flex justify-center">
                          {!viewOnly && (
                            <button
                              type="button"
                              onClick={() => removeLine('nhap_lai', idx)}
                              className="text-slate-300 hover:text-rose-600 shrink-0"
                              title="Xóa dòng này"
                              aria-label={`Xóa dòng nhập ${idx + 1}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Khối Người ký tên 4 bên */}
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2">
                <span className="font-bold text-slate-700 uppercase text-xs">
                  Chữ ký 4 bên in trên phiếu (tùy biến)
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-slate-500 font-medium mb-1 t2">Ban Tổng Giám đốc</label>
                    <Input
                      value={form.ky_bgd}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, ky_bgd: e.target.value })}
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 font-medium mb-1 t2">Kế toán trưởng</label>
                    <Input
                      value={form.ky_ktt}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, ky_ktt: e.target.value })}
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 font-medium mb-1 t2">Phòng Kỹ thuật</label>
                    <Input
                      value={form.ky_pkt}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, ky_pkt: e.target.value })}
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 font-medium mb-1 t2">Người lập biểu</label>
                    <Input
                      value={form.nguoi_lap}
                      disabled={viewOnly}
                      onChange={e => setForm({ ...form, nguoi_lap: e.target.value })}
                      className="h-8 bg-white disabled:bg-slate-50"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
              {viewOnly && viewingRow && (
                <Button
                  variant="outline"
                  onClick={() => handlePrint(viewingRow)}
                  className="h-9 px-4 text-xs gap-1.5 text-blue-600 border-blue-200 hover:bg-blue-50"
                >
                  <Printer className="w-4 h-4" /> In phiếu A4
                </Button>
              )}
              <Button
                variant="outline"
                onClick={requestCloseModal}
                disabled={submitting}
                className="h-9 px-4 text-xs"
              >
                {viewOnly ? 'Đóng' : 'Hủy'}
              </Button>
              {!viewOnly && (
                <Button
                  onClick={handleSave}
                  disabled={submitting || (Boolean(editingId) && !editDirty.isDirty)}
                  className="h-9 px-4 text-xs font-semibold gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Save className="w-4 h-4" />
                  {submitting ? 'Đang lưu…' : (editingId ? 'Lưu cập nhật' : 'Tạo phiếu')}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmNode}
    </div>
  )
}
