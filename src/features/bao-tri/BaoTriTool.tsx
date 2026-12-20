'use client'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Search, RefreshCw, Download, Trash2, ChevronUp, ChevronDown,
  FileText, AlertTriangle, PauseCircle, Plus, Printer, ClipboardCheck, Clock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import MonthField from '@/components/MonthField'
import SoTheoDoiPrintButton, { printSoTheoDoiBatch } from '@/components/SoTheoDoiPrint'
import DateField from '@/components/DateField'
import { useConfirm } from '@/components/ConfirmDialog'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { BAOTRI_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { exportRowsToExcel } from '@/lib/excel'
import { hdbtStatus } from '@/lib/hd-status'
import {
  LOAI_HD_BAO_TRI, canBaoTriThang, congThang, currentYmVN, dangTamDung,
  doiChieuKy, doiChieuNam, fmtThang, fmtThangShort, moTaLichBaoTri,
  monthsInRange, nghiBaoTri, thangDaToi,
  CELL_DA_LAM, CELL_THIEU, CELL_CHUA_TOI, CELL_NGUNG, CELL_CHUA_CO,
} from '@/lib/bao-tri'
import {
  usePaged, ListFrame, useColView, TableLoading, SearchInput,
  StatRow, StatCard, fmtDate, normVi, type ColDef,
} from '@/ui'
import {
  getContractName, unwrapKhach,
  type BaoTriRecord, type ClusterOption, type CustomerRef, type HdbtContract, type HdbtMayItem,
} from './types'
import { HdbtDoiChieuModal, HdbtEditModal } from './HdbtModals'

// Cố ý tách theo TAB hoặc dấu gạch ngang '-' vì mã máy là dãy số liền mạch (vd 35971-125000).
function parseBaoTriInput(text: string): { ma_may: string; counter: string }[] {
  const out: { ma_may: string; counter: string }[] = []
  for (const line of String(text || '').split(/[\n\r]+/)) {
    const segs = line.split(/\t|\s*-\s*/).map(s => s.trim()).filter(Boolean)
    if (segs.length === 0) continue
    if (segs.length >= 2) {
      const ma = segs[0].split(/[\s,;]+/).filter(Boolean)[0]
      if (ma) out.push({ ma_may: ma, counter: segs.slice(1).join('').replace(/\D/g, '') })
    } else {
      for (const ma of segs[0].split(/[\s,;]+/).filter(Boolean)) out.push({ ma_may: ma, counter: '' })
    }
  }
  return out
}

const BAOTRI_COLS: ColDef[] = [
  { key: 'ma_may', label: 'Mã máy', locked: true },
  { key: 'khach', label: 'Khách hàng' },
  { key: 'model', label: 'Model' },
  { key: 'counter', label: 'Counter' },
  { key: 'xoa', label: 'Xóa', locked: true },
]

interface PreviewItem {
  ma_may: string
  cust: CustomerRef | null
  excluded: boolean
  counter: string
  prev: number | null
}

interface TraResState {
  ma_may: string
  eligible: boolean
  ineligibleText?: string
  loaiHd?: string | null
  modeKey: string
  label: string
  months: string[]
  doneYms: Set<string>
  counters: Map<string, number>
  prevCounterBeforeStart: { ym: string; counter: number } | null
  mayRule: {
    loai_hd?: string | null
    thang_bao_tri?: string | null
    bat_dau_tu_thang?: string | null
    tam_dung_tu_thang?: string | null
    tam_dung_den_thang?: string | null
    tam_hoan_cum_tu_thang?: string | null
    tam_hoan_cum_den_thang?: string | null
  }
  ngayBatDau?: string
  ngayKetThuc?: string
  soHddv?: string | null
}

function SortIcon({ active, asc }: { active: boolean; asc: boolean }) {
  if (!active) return null
  return asc ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-blue-600" />
}

export function BaoTriTool({
  customers,
  showNotification,
  canSub,
  role,
}: {
  customers: CustomerRef[]
  showNotification: (type: 'success' | 'error', msg: string) => void
  canSub?: (g: string) => boolean
  role?: string
}) {
  const isAdmin = role === 'admin'
  const canS = canSub || (() => true)
  const col = useColView('bao_tri', BAOTRI_COLS)
  const { confirm, confirmNode } = useConfirm()
  const searchParams = useSearchParams()

  // DUY NHẤT 1 ô chọn Tháng bảo trì cho toàn màn Bảo trì (chọn 1 lần, mọi tab tháng nhảy đồng bộ).
  const [thangNam, setThangNam] = useState(() => currentYmVN())
  const [mainTab, setMainTab] = useState<'tra_cuu' | 'ds'>('tra_cuu')
  const [subTab, setSubTab] = useState<'da_bao_tri' | 'chua_bao_tri' | 'doi_chieu'>('da_bao_tri')
  const active = canS(subTab) ? subTab : ((['da_bao_tri', 'chua_bao_tri', 'doi_chieu'] as const).find(canS) ?? subTab)

  // Dữ liệu sổ cứng tháng đang chọn & counter 12 tháng trước tháng đang chọn (không bao giờ bị mù T1-T3!)
  const [records, setRecords] = useState<BaoTriRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [prevCounters, setPrevCounters] = useState<Map<string, number>>(new Map())

  // Danh sách Hợp đồng Bảo trì (soct_hdbt + soct_hdbt_may) + danh sách Khách cụm (cho modal Admin)
  const [contracts, setContracts] = useState<HdbtContract[]>([])
  const [contractsLoading, setContractsLoading] = useState(true)
  const [clusters, setClusters] = useState<ClusterOption[]>([])

  // Nhập liệu sổ cứng
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<PreviewItem[] | null>(null)
  const [saving, setSaving] = useState(false)

  // Tra cứu 1 máy
  const [traMa, setTraMa] = useState('')
  const [traMode, setTraMode] = useState('auto') // 'auto' | 'hd:<id>' | 'nam:<YYYY>'
  const [traRes, setTraRes] = useState<TraResState | null>(null)
  const [traLoading, setTraLoading] = useState(false)

  // Modal Hợp đồng & Đối chiếu (hỗ trợ gộp toàn bộ HĐBT + MF cùng khách cụm)
  const [dcModalContracts, setDcModalContracts] = useState<HdbtContract[] | null>(null)
  const [editModal, setEditModal] = useState<{ mode: 'create' | 'edit' | 'renew'; hd?: HdbtContract | null } | null>(null)
  const [pickerContracts, setPickerContracts] = useState<{ tenKhach: string; contracts: HdbtContract[] } | null>(null)

  // Bộ lọc từng tab con
  const [daSearch, setDaSearch] = useState('')
  const [daSortField, setDaSortField] = useState<'ma_may' | 'khach' | 'model' | 'counter'>('ma_may')
  const [daSortAsc, setDaSortAsc] = useState(true)
  const [chiXemLoi, setChiXemLoi] = useState(false)

  const [chuaSearch, setChuaSearch] = useState('')
  const [chuaSortField, setChuaSortField] = useState<'ma_may' | 'khach' | 'model' | 'lich' | 'loai_hd'>('ma_may')
  const [chuaSortAsc, setChuaSortAsc] = useState(true)
  const [showPausedInChua, setShowPausedInChua] = useState(false)
  const [showUnassignedOnly, setShowUnassignedOnly] = useState(false)

  const [hdSearch, setHdSearch] = useState('')
  const [hdStatusFilter, setHdStatusFilter] = useState<'hieu_luc' | 'sap_het_han' | 'tam_hoan' | 'ket_thuc' | 'all'>('hieu_luc')
  const [hdLoaiFilter, setHdLoaiFilter] = useState<'all' | 'HĐBT' | 'MF'>('all')
  const [hdSortField, setHdSortField] = useState<'khach' | 'loai' | 'so_hddv' | 'ky' | 'so_may' | 'trang_thai'>('khach')
  const [hdSortAsc, setHdSortAsc] = useState(true)

  // Chế độ "Đối chiếu tổng hợp năm" (giữ trọn sức mạnh bảng đối chiếu toàn bộ máy theo năm dương lịch)
  const [yearViewOpen, setYearViewOpen] = useState(false)
  const [dcNam, setDcNam] = useState(() => currentYmVN().slice(0, 4))
  const [dcRecords, setDcRecords] = useState<BaoTriRecord[]>([])
  const [dcLoading, setDcLoading] = useState(false)
  const [dcQ, setDcQ] = useState('')
  const [dcSortField, setDcSortField] = useState<string>('khach')
  const [dcSortAsc, setDcSortAsc] = useState(true)
  const [batchDlg, setBatchDlg] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchHdTu, setBatchHdTu] = useState('')
  const [batchHdDen, setBatchHdDen] = useState('')

  const customerByMaMay = useMemo(
    () => new Map(customers.filter(c => c.ma_may).map(c => [String(c.ma_may).toLowerCase(), c])),
    [customers]
  )

  const loadSeq = useRef(0)
  const fetchRecords = useCallback(async (thang: string, quiet = false) => {
    if (!quiet) setLoading(true)
    const seq = ++loadSeq.current
    try {
      const tuPrev = congThang(thang, -12)
      const denPrev = congThang(thang, -1)
      const [resCur, resPrev] = await Promise.all([
        fetch(`/api/admin/bao-tri?thang_nam=${thang}`),
        fetch(`/api/admin/bao-tri?tu_thang=${tuPrev}&den_thang=${denPrev}`),
      ])
      const [jCur, jPrev] = await Promise.all([resCur.json(), resPrev.json()])
      if (seq !== loadSeq.current) return
      setRecords(jCur.data || [])

      const last = new Map<string, number>()
      const lastYm = new Map<string, string>()
      for (const r of (jPrev.data || []) as BaoTriRecord[]) {
        if (r.counter == null) continue
        const k = String(r.ma_may || '').toLowerCase()
        const t = String(r.thang_nam || '').slice(0, 7)
        if (!lastYm.has(k) || t > (lastYm.get(k) as string)) {
          lastYm.set(k, t)
          last.set(k, Number(r.counter))
        }
      }
      setPrevCounters(last)
    } catch {
      if (seq === loadSeq.current) showNotification('error', 'Không tải được dữ liệu bảo trì')
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [showNotification])

  const fetchContracts = useCallback(async (quiet = false) => {
    if (!quiet) setContractsLoading(true)
    try {
      const res = await fetch('/api/admin/hdbt')
      const j = await res.json()
      if (res.ok) setContracts(j.data || [])
    } catch {
      /* giữ dữ liệu hiện có */
    } finally {
      setContractsLoading(false)
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => { void fetchRecords(thangNam, false) }, 0)
    return () => clearTimeout(t)
  }, [thangNam, fetchRecords])

  useEffect(() => {
    const t = setTimeout(() => { void fetchContracts(false) }, 0)
    return () => clearTimeout(t)
  }, [fetchContracts])

  // Nạp danh mục Khách cụm khi Admin mở màn (phục vụ modal Tạo / Sửa HĐ)
  useEffect(() => {
    if (!isAdmin) return
    let ok = true
    fetch('/api/admin/khach-cum')
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (ok && j?.data) setClusters(j.data) })
      .catch(() => {})
    return () => { ok = false }
  }, [isAdmin])

  // Mở thẳng Hợp đồng khi đi từ Form Điểm máy (?hdbt=<id>)
  const openedParamRef = useRef<string | null>(null)
  useEffect(() => {
    const hdbtId = searchParams.get('hdbt')
    if (!hdbtId || openedParamRef.current === hdbtId || contracts.length === 0) return
    const found = contracts.find(c => c.id === hdbtId)
    if (!found) return
    openedParamRef.current = hdbtId
    const t = setTimeout(() => {
      setMainTab('ds')
      setSubTab('doi_chieu')
      if (isAdmin) setEditModal({ mode: 'edit', hd: found })
      else {
        const gKey = `${(found.ma_khach_cum || getContractName(found)).trim().toLowerCase()}|${found.ngay_bat_dau}|${found.ngay_ket_thuc}|${found.trang_thai}`
        const siblings = contracts.filter(
          c => `${(c.ma_khach_cum || getContractName(c)).trim().toLowerCase()}|${c.ngay_bat_dau}|${c.ngay_ket_thuc}|${c.trang_thai}` === gKey
        )
        setDcModalContracts(siblings.length ? siblings : [found])
      }
    }, 0)
    return () => clearTimeout(t)
  }, [searchParams, contracts, isAdmin])

  useRealtimeRefetch(BAOTRI_TOPIC, DATA_EVENT, () => {
    void fetchRecords(thangNam, true)
    void fetchContracts(true)
  })

  // ===== TRA CỨU 1 MÁY (HỖ TRỢ KỲ HĐ VẮT NĂM & NỐI COUNTER QUA T12->T1) =====
  const contractsOfTraMa = useMemo(() => {
    const ma = traMa.trim().toLowerCase()
    if (!ma) return [] as { hd: HdbtContract; item: HdbtMayItem }[]
    const out: { hd: HdbtContract; item: HdbtMayItem }[] = []
    for (const hd of contracts) {
      const hit = (hd.soct_hdbt_may || []).find(m => String(m.ma_may || '').toLowerCase() === ma)
      if (hit) out.push({ hd, item: hit })
    }
    return out.sort((a, b) => b.hd.ngay_ket_thuc.localeCompare(a.hd.ngay_ket_thuc))
  }, [traMa, contracts])

  const tracuu = async (overrideMode?: string) => {
    const ma = traMa.trim()
    if (!ma) return showNotification('error', 'Nhập mã máy để tra cứu')
    const mode = overrideMode ?? traMode
    const cust = customerByMaMay.get(ma.toLowerCase())
    const rawLoaiHd = String(cust?.loai_hd || '').trim()
    const activeHd = contractsOfTraMa.find(x => x.hd.trang_thai === 'hieu_luc') || null
    const explicitHd = mode.startsWith('hd:')
      ? contractsOfTraMa.find(x => x.hd.id === mode.slice(3)) || null
      : null
    const isEligible = !!explicitHd || !!activeHd || LOAI_HD_BAO_TRI.includes(rawLoaiHd)

    // Máy KHÔNG có HĐBT/MF -> chỉ báo rõ tình trạng hợp đồng, KHÔNG tải & KHÔNG vẽ lưới 12 tháng gây hiểu nhầm.
    if (!isEligible) {
      let ineligibleText: string
      if (!cust) {
        ineligibleText = `Mã máy ${ma} - không tìm thấy trong danh mục Khách hàng (không có HĐBT hoặc MF)`
      } else {
        const khTen = cust.ten_khach_hang || 'Không rõ khách hàng'
        const loaiNorm = normVi(rawLoaiHd)
        if (loaiNorm.includes('thue') || loaiNorm.includes('cpc')) {
          ineligibleText = `Mã máy ${ma} - ${khTen} - là ${rawLoaiHd}`
        } else if (rawLoaiHd) {
          ineligibleText = `Mã máy ${ma} - ${khTen} - không có HĐBT hoặc MF (${rawLoaiHd})`
        } else {
          ineligibleText = `Mã máy ${ma} - ${khTen} - không có HĐBT hoặc MF`
        }
      }
      setTraRes({
        ma_may: ma,
        eligible: false,
        ineligibleText,
        loaiHd: rawLoaiHd || null,
        modeKey: mode,
        label: '',
        months: [],
        doneYms: new Set(),
        counters: new Map(),
        prevCounterBeforeStart: null,
        mayRule: { loai_hd: rawLoaiHd || null },
      })
      return
    }

    setTraLoading(true)
    try {
      let chosenHd: { hd: HdbtContract; item: HdbtMayItem } | null = null
      let months: string[] = []
      let label = ''
      let modeKey = mode

      if (mode.startsWith('nam:')) {
        const y = mode.slice(4)
        months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`)
        label = `Năm dương lịch ${y}`
        chosenHd = activeHd || contractsOfTraMa[0] || null
      } else {
        if (mode.startsWith('hd:')) {
          chosenHd = explicitHd
        } else {
          chosenHd = activeHd || contractsOfTraMa[0] || null
        }
        if (chosenHd) {
          months = monthsInRange(chosenHd.hd.ngay_bat_dau, chosenHd.hd.ngay_ket_thuc)
          label = `Kỳ HĐ ${fmtDate(chosenHd.hd.ngay_bat_dau)} → ${fmtDate(chosenHd.hd.ngay_ket_thuc)}`
          modeKey = `hd:${chosenHd.hd.id}`
        } else {
          const y = currentYmVN().slice(0, 4)
          months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`)
          label = `Năm dương lịch ${y}`
          modeKey = `nam:${y}`
        }
      }

      const tuFetch = months.length ? congThang(months[0], -3) : `${currentYmVN().slice(0, 4)}-01`
      const denFetch = months.length ? months[months.length - 1] : `${currentYmVN().slice(0, 4)}-12`
      const res = await fetch(`/api/admin/bao-tri?ma_may=${encodeURIComponent(ma)}&tu_thang=${tuFetch}&den_thang=${denFetch}`)
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi tra cứu')

      const monthSet = new Set(months)
      const doneYms = new Set<string>()
      const counters = new Map<string, number>()
      let prevCounterBeforeStart: { ym: string; counter: number } | null = null

      for (const r of (j.data || []) as BaoTriRecord[]) {
        const ym = String(r.thang_nam || '').slice(0, 7)
        if (monthSet.has(ym)) {
          doneYms.add(ym)
          if (r.counter != null) counters.set(ym, Number(r.counter))
        } else if (months.length && ym < months[0] && r.counter != null) {
          if (!prevCounterBeforeStart || ym > prevCounterBeforeStart.ym) {
            prevCounterBeforeStart = { ym, counter: Number(r.counter) }
          }
        }
      }

      const mayRule = chosenHd
        ? {
            loai_hd: chosenHd.hd.loai_hd,
            thang_bao_tri: chosenHd.item.thang_bao_tri,
            bat_dau_tu_thang: chosenHd.item.bat_dau_tu_thang,
            tam_dung_tu_thang: chosenHd.item.tam_dung_tu_thang,
            tam_dung_den_thang: chosenHd.item.tam_dung_den_thang,
            tam_hoan_cum_tu_thang: chosenHd.hd.tam_hoan_tu_thang,
            tam_hoan_cum_den_thang: chosenHd.hd.tam_hoan_den_thang,
          }
        : {
            loai_hd: cust?.loai_hd,
            thang_bao_tri: cust?.thang_bao_tri,
            bat_dau_tu_thang: cust?.bat_dau_tu_thang,
            tam_dung_tu_thang: cust?.tam_dung_tu_thang,
            tam_dung_den_thang: cust?.tam_dung_den_thang,
            tam_hoan_cum_tu_thang: cust?.tam_hoan_cum_tu_thang,
            tam_hoan_cum_den_thang: cust?.tam_hoan_cum_den_thang,
          }

      setTraRes({
        ma_may: ma,
        eligible: true,
        loaiHd: chosenHd?.hd.loai_hd || cust?.loai_hd || null,
        modeKey,
        label,
        months,
        doneYms,
        counters,
        prevCounterBeforeStart,
        mayRule,
        ngayBatDau: chosenHd?.hd.ngay_bat_dau,
        ngayKetThuc: chosenHd?.hd.ngay_ket_thuc,
        soHddv: chosenHd?.hd.so_hddv,
      })
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    } finally {
      setTraLoading(false)
    }
  }

  // ===== NHẬP LIỆU SỔ CỨNG & COUNTER =====
  const daBaoTriSet = useMemo(() => new Set(records.map(r => String(r.ma_may).toLowerCase())), [records])
  const kept = preview ? preview.filter(p => !p.excluded) : []
  const unknownKept = kept.filter(p => !p.cust).length
  const dupKept = kept.filter(p => daBaoTriSet.has(p.ma_may.toLowerCase())).length

  const handleAnalyze = () => {
    const seen = new Set<string>()
    const list: PreviewItem[] = []
    for (const it of parseBaoTriInput(text)) {
      const key = it.ma_may.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      list.push({
        ma_may: it.ma_may,
        cust: customerByMaMay.get(key) || null,
        excluded: false,
        counter: it.counter,
        prev: prevCounters.get(key) ?? null,
      })
    }
    if (list.length === 0) return showNotification('error', 'Nhập ít nhất một mã máy')
    setPreview(list)
  }

  const handleSave = async () => {
    if (!preview) return
    const items = preview.filter(p => !p.excluded).map(p => ({ ma_may: p.ma_may, counter: p.counter || null }))
    if (items.length === 0) return showNotification('error', 'Không còn mã nào để lưu')
    setSaving(true)
    try {
      const res = await fetch('/api/admin/bao-tri', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thang_nam: thangNam, items }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu')
      showNotification('success', `Đã đánh dấu ${j.count} máy bảo trì tháng ${fmtThang(thangNam)}.`)
      setText('')
      setPreview(null)
      await fetchRecords(thangNam, true)
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    } finally {
      setSaving(false)
    }
  }

  // ===== TAB CHÁU 1: ĐÃ BẢO TRÌ =====
  const recordErrors = useMemo(() => {
    const countMa = new Map<string, number>()
    for (const r of records) {
      const k = String(r.ma_may).toLowerCase()
      countMa.set(k, (countMa.get(k) || 0) + 1)
    }
    const map = new Map<string, string[]>()
    const trungMa = new Set<string>()
    let nKhongKhop = 0
    let nCounter = 0
    for (const r of records) {
      const k = String(r.ma_may).toLowerCase()
      const errs: string[] = []
      if (!customerByMaMay.get(k)) errs.push('khong_khop')
      if ((countMa.get(k) || 0) > 1) { errs.push('trung'); trungMa.add(k) }
      const prev = prevCounters.get(k)
      if (prev != null && r.counter != null && Number(r.counter) < prev) errs.push('counter')
      if (errs.length) {
        map.set(r.id, errs)
        if (errs.includes('khong_khop')) nKhongKhop++
        if (errs.includes('counter')) nCounter++
      }
    }
    return { map, nKhongKhop, nTrung: trungMa.size, nCounter, total: map.size }
  }, [records, customerByMaMay, prevCounters])

  const sortedRecords = useMemo(() => {
    const tokens = normVi(daSearch.trim()).split(/\s+/).filter(Boolean)
    const base = tokens.length
      ? records.filter(r => {
          const kh = customerByMaMay.get(String(r.ma_may).toLowerCase())
          const hay = normVi(`${r.ma_may} ${kh?.ten_khach_hang || ''} ${kh?.soct_khach_cum?.ten_khach_hang || ''} ${kh?.model || ''} ${kh?.dia_chi || ''}`)
          return tokens.every(t => hay.includes(t))
        })
      : records
    const list = [...base]
    list.sort((a, b) => {
      const khA = customerByMaMay.get(String(a.ma_may).toLowerCase())
      const khB = customerByMaMay.get(String(b.ma_may).toLowerCase())
      let cmp = 0
      if (daSortField === 'ma_may') cmp = String(a.ma_may).localeCompare(String(b.ma_may), 'vi', { numeric: true })
      else if (daSortField === 'khach') cmp = String(khA?.ten_khach_hang || '').localeCompare(String(khB?.ten_khach_hang || ''), 'vi')
      else if (daSortField === 'model') cmp = String(khA?.model || '').localeCompare(String(khB?.model || ''), 'vi')
      else if (daSortField === 'counter') cmp = (Number(a.counter) || 0) - (Number(b.counter) || 0)
      if (cmp === 0) cmp = String(a.ma_may).localeCompare(String(b.ma_may), 'vi', { numeric: true })
      return daSortAsc ? cmp : -cmp
    })
    return list
  }, [records, daSearch, daSortField, daSortAsc, customerByMaMay])

  const displayRecords = useMemo(
    () => (chiXemLoi && recordErrors.total > 0 ? sortedRecords.filter(r => recordErrors.map.has(r.id)) : sortedRecords),
    [chiXemLoi, sortedRecords, recordErrors]
  )
  const pagedDa = usePaged(displayRecords)

  const handleDeleteRecord = async (r: BaoTriRecord) => {
    const kh = customerByMaMay.get(String(r.ma_may).toLowerCase())
    const ok = await confirm(
      `Xóa bản ghi bảo trì máy ${r.ma_may}${kh?.ten_khach_hang ? ` (${kh.ten_khach_hang})` : ''} tháng ${fmtThang(thangNam)}${r.counter != null ? ` · counter ${Number(r.counter).toLocaleString('vi-VN')}` : ''}?`,
      { confirmLabel: 'Xóa', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/admin/bao-tri?id=${encodeURIComponent(r.id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json()).error || 'Xóa không thành công')
      showNotification('success', `Đã xóa bảo trì máy ${r.ma_may}.`)
      await fetchRecords(thangNam, true)
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    }
  }

  const xoaTatCaThang = async () => {
    if (!isAdmin) return
    const ok = await confirm(
      `Xóa TOÀN BỘ ${records.length} bản ghi bảo trì tháng ${fmtThang(thangNam)}?\nHành động này không thể hoàn tác.`,
      { confirmLabel: 'Xóa tất cả', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/admin/bao-tri?all=1&thang_nam=${thangNam}`, { method: 'DELETE' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Xóa không thành công')
      showNotification('success', `Đã xóa toàn bộ bảo trì tháng ${fmtThang(thangNam)}.`)
      await fetchRecords(thangNam, true)
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối!')
    }
  }

  const xuatDaBaoTriExcel = async () => {
    const headers = ['Mã máy', 'Khách hàng', 'Model', 'Counter', 'Ngày ghi nhận']
    const rows = displayRecords.map(r => {
      const kh = customerByMaMay.get(String(r.ma_may).toLowerCase())
      return [r.ma_may, kh?.ten_khach_hang || '', kh?.model || '', r.counter ?? '', r.ngay ? fmtDate(r.ngay) : '']
    })
    await exportRowsToExcel(`bao-tri-${thangNam}`, headers, rows)
  }

  // ===== TAB CHÁU 2: CHƯA BẢO TRÌ (ĐỌC TRỰC TIẾP TỪ HỢP ĐỒNG HIỆU LỰC) =====
  interface ChuaRow {
    key: string
    ma_may: string
    ten_khach: string
    ten_cum: string
    model: string
    lich: string
    loai_hd: string
    so_hddv: string
    ky: string
    pausedReason: string | null
    pauseBadge: string | null
    hd: HdbtContract | null
  }

  const { chuaList, pausedList, unassignedMays } = useMemo(() => {
    const chua: ChuaRow[] = []
    const paused: ChuaRow[] = []
    const seenChua = new Set<string>()
    const seenPaused = new Set<string>()
    const coveredInMonth = new Set<string>()

    for (const hd of contracts) {
      if (hd.trang_thai !== 'hieu_luc') continue
      const ms = monthsInRange(hd.ngay_bat_dau, hd.ngay_ket_thuc)
      if (!ms.includes(thangNam)) continue
      const tenCum = getContractName(hd)
      const ky = `${fmtThangShort(ms[0])}–${fmtThangShort(ms[ms.length - 1])}`

      for (const m of hd.soct_hdbt_may || []) {
        const maKey = String(m.ma_may || '').toLowerCase()
        if (!maKey) continue
        coveredInMonth.add(maKey)
        const kh = unwrapKhach(m) || customerByMaMay.get(maKey)
        const rule = {
          ma_may: m.ma_may,
          loai_hd: hd.loai_hd,
          thang_bao_tri: m.thang_bao_tri,
          bat_dau_tu_thang: m.bat_dau_tu_thang,
          tam_dung_tu_thang: m.tam_dung_tu_thang,
          tam_dung_den_thang: m.tam_dung_den_thang,
          tam_hoan_cum_tu_thang: hd.tam_hoan_tu_thang,
          tam_hoan_cum_den_thang: hd.tam_hoan_den_thang,
        }

        const isPaused = nghiBaoTri(rule, thangNam)
        if (isPaused) {
          if (!seenPaused.has(maKey)) {
            seenPaused.add(maKey)
            const pauseCum = dangTamDung(hd.tam_hoan_tu_thang, thangNam, hd.tam_hoan_den_thang)
            const pauseLe = dangTamDung(m.tam_dung_tu_thang, thangNam, m.tam_dung_den_thang)
            const badge = pauseCum
              ? `Hoãn HĐ ${fmtThang(hd.tam_hoan_tu_thang)}${hd.tam_hoan_den_thang ? `→${fmtThang(hd.tam_hoan_den_thang)}` : ''}`
              : pauseLe
                ? `Dừng lẻ ${fmtThang(m.tam_dung_tu_thang)}${m.tam_dung_den_thang ? `→${fmtThang(m.tam_dung_den_thang)}` : ''}`
                : 'Tạm dừng'
            paused.push({
              key: `p-${hd.id}-${m.id}`,
              ma_may: m.ma_may,
              ten_khach: kh?.ten_khach_hang || tenCum,
              ten_cum: tenCum,
              model: kh?.model || '',
              lich: moTaLichBaoTri(m.thang_bao_tri),
              loai_hd: hd.loai_hd,
              so_hddv: hd.so_hddv || '',
              ky,
              pausedReason: m.ghi_chu_bao_tri || hd.ghi_chu || null,
              pauseBadge: badge,
              hd,
            })
          }
          continue
        }

        if (canBaoTriThang(rule, thangNam) && !daBaoTriSet.has(maKey) && !seenChua.has(maKey)) {
          seenChua.add(maKey)
          chua.push({
            key: `c-${hd.id}-${m.id}`,
            ma_may: m.ma_may,
            ten_khach: kh?.ten_khach_hang || tenCum,
            ten_cum: tenCum,
            model: kh?.model || '',
            lich: moTaLichBaoTri(m.thang_bao_tri),
            loai_hd: hd.loai_hd,
            so_hddv: hd.so_hddv || '',
            ky,
            pausedReason: null,
            pauseBadge: null,
            hd,
          })
        }
      }
    }

    // Cảnh báo máy có loai_hd ∈ {HĐBT, MF} ở danh mục Khách hàng nhưng CHƯA nằm trong HĐ hiệu lực nào của tháng này
    const unassigned: ChuaRow[] = []
    if (!contractsLoading) {
      for (const c of customers) {
        if (!c.ma_may || !LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim())) continue
        const maKey = String(c.ma_may).toLowerCase()
        if (coveredInMonth.has(maKey)) continue
        unassigned.push({
          key: `u-${c.id}`,
          ma_may: String(c.ma_may),
          ten_khach: c.ten_khach_hang || '—',
          ten_cum: c.soct_khach_cum?.ten_khach_hang || '',
          model: c.model || '',
          lich: moTaLichBaoTri(c.thang_bao_tri),
          loai_hd: String(c.loai_hd || ''),
          so_hddv: '',
          ky: 'Chưa có HĐ kỳ này',
          pausedReason: null,
          pauseBadge: 'Chưa gán HĐ',
          hd: null,
        })
      }
    }

    return { chuaList: chua, pausedList: paused, unassignedMays: unassigned }
  }, [contracts, contractsLoading, thangNam, daBaoTriSet, customerByMaMay, customers])

  const filteredChua = useMemo(() => {
    const base = showUnassignedOnly ? unassignedMays : showPausedInChua ? [...chuaList, ...pausedList] : chuaList
    const tokens = normVi(chuaSearch.trim()).split(/\s+/).filter(Boolean)
    const list = tokens.length
      ? base.filter(r => {
          const hay = normVi(`${r.ma_may} ${r.ten_khach} ${r.ten_cum} ${r.model} ${r.so_hddv} ${r.pausedReason || ''}`)
          return tokens.every(t => hay.includes(t))
        })
      : [...base]
    list.sort((a, b) => {
      let cmp = 0
      if (chuaSortField === 'ma_may') cmp = a.ma_may.localeCompare(b.ma_may, 'vi', { numeric: true })
      else if (chuaSortField === 'khach') cmp = a.ten_khach.localeCompare(b.ten_khach, 'vi')
      else if (chuaSortField === 'model') cmp = a.model.localeCompare(b.model, 'vi')
      else if (chuaSortField === 'lich') cmp = a.lich.localeCompare(b.lich, 'vi')
      else if (chuaSortField === 'loai_hd') cmp = a.loai_hd.localeCompare(b.loai_hd, 'vi')
      if (cmp === 0) cmp = a.ma_may.localeCompare(b.ma_may, 'vi', { numeric: true })
      return chuaSortAsc ? cmp : -cmp
    })
    return list
  }, [chuaList, pausedList, unassignedMays, showPausedInChua, showUnassignedOnly, chuaSearch, chuaSortField, chuaSortAsc])
  const pagedChua = usePaged(filteredChua)

  const xuatChuaBaoTriExcel = async () => {
    const headers = ['Mã máy', 'Khách hàng', 'Khách cụm', 'Model', 'Lịch bảo trì', 'Loại HĐ', 'Số HĐDV', 'Kỳ HĐ', 'Trạng thái / Lý do']
    const rows = filteredChua.map(r => [
      r.ma_may, r.ten_khach, r.ten_cum, r.model, r.lich, r.loai_hd, r.so_hddv, r.ky,
      [r.pauseBadge, r.pausedReason].filter(Boolean).join(' · '),
    ])
    await exportRowsToExcel(`chua-bao-tri-${thangNam}`, headers, rows)
  }

  // ===== TAB CHÁU 3: HỢP ĐỒNG & ĐỐI CHIẾU =====
  const contractStats = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const lim30 = new Date(today)
    lim30.setDate(lim30.getDate() + 30)

    let hieuLuc = 0
    let hieuLucMay = 0
    let sapHet = 0
    let coTamHoan = 0
    let choSo = 0

    for (const hd of contracts) {
      if (hd.trang_thai !== 'hieu_luc') continue
      hieuLuc++
      const mays = hd.soct_hdbt_may || []
      hieuLucMay += mays.length
      if (!hd.so_hddv && hd.loai_hd === 'HĐBT') choSo++
      if (hd.ngay_ket_thuc && new Date(hd.ngay_ket_thuc) <= lim30) sapHet++
      const pausedCluster = !!hd.tam_hoan_tu_thang
      const pausedAnyMay = mays.some(m => !!m.tam_dung_tu_thang)
      if (pausedCluster || pausedAnyMay) coTamHoan++
    }
    return { hieuLuc, hieuLucMay, sapHet, coTamHoan, choSo }
  }, [contracts])

  interface HdbtPeriodSummary {
    key: string
    ngayBatDau: string
    ngayKetThuc: string
    monthsCount: number
    loaiList: string[]
  }

  interface HdbtGroup {
    key: string
    contracts: HdbtContract[]
    primary: HdbtContract
    hdbtContracts: HdbtContract[]
    mfContracts: HdbtContract[]
    hdbtContract: HdbtContract | null
    mfContract: HdbtContract | null
    tenKhach: string
    maKhachCum: string | null
    loaiLabel: string
    soHddv: string
    periods: HdbtPeriodSummary[]
    minNgayBatDau: string
    minNgayKetThuc: string
    maxNgayKetThuc: string
    trangThai: 'hieu_luc' | 'ket_thuc'
    hdbtCount: number
    mfCount: number
    totalMays: number
    stoppedCount: number
    tamHoanTu: string | null
    tamHoanDen: string | null
  }

  const buildGroups = useCallback((list: HdbtContract[]): HdbtGroup[] => {
    const map = new Map<string, HdbtContract[]>()
    for (const hd of list) {
      // Gom hoàn toàn theo Khách cụm (tách riêng Đang hiệu lực vs Đã kết thúc)
      const k = `${(hd.ma_khach_cum || getContractName(hd)).trim().toLowerCase()}|${hd.trang_thai}`
      if (!map.has(k)) map.set(k, [])
      map.get(k)!.push(hd)
    }
    const groups: HdbtGroup[] = []
    for (const [key, items] of map.entries()) {
      const sorted = [...items].sort((a, b) => {
        if (a.loai_hd !== b.loai_hd) return a.loai_hd === 'HĐBT' ? -1 : 1
        return a.ngay_bat_dau.localeCompare(b.ngay_bat_dau) || a.ngay_ket_thuc.localeCompare(b.ngay_ket_thuc)
      })
      const primary = sorted[0]
      const hdbtContracts = sorted.filter(c => c.loai_hd === 'HĐBT')
      const mfContracts = sorted.filter(c => c.loai_hd === 'MF')
      const hdbtContract = hdbtContracts[0] || null
      const mfContract = mfContracts[0] || null
      const hdbtCount = hdbtContracts.reduce((s, c) => s + (c.soct_hdbt_may?.length || 0), 0)
      const mfCount = mfContracts.reduce((s, c) => s + (c.soct_hdbt_may?.length || 0), 0)
      const totalMays = hdbtCount + mfCount
      const stoppedCount = sorted.reduce((s, c) => s + (c.soct_hdbt_may || []).filter(m => !!m.tam_dung_tu_thang).length, 0)
      const loaiLabel = hdbtContract && mfContract ? 'HĐBT + MF' : primary.loai_hd
      const soHddv = Array.from(new Set(sorted.map(c => c.so_hddv).filter(Boolean))).join(', ')
      const pausedHd = sorted.find(c => !!c.tam_hoan_tu_thang) || null

      const periodMap = new Map<string, HdbtPeriodSummary>()
      for (const c of sorted) {
        const pk = `${c.ngay_bat_dau}|${c.ngay_ket_thuc}`
        const existing = periodMap.get(pk)
        if (existing) {
          if (!existing.loaiList.includes(c.loai_hd)) existing.loaiList.push(c.loai_hd)
        } else {
          periodMap.set(pk, {
            key: pk,
            ngayBatDau: c.ngay_bat_dau,
            ngayKetThuc: c.ngay_ket_thuc,
            monthsCount: monthsInRange(c.ngay_bat_dau, c.ngay_ket_thuc).length,
            loaiList: [c.loai_hd],
          })
        }
      }
      const periods = Array.from(periodMap.values()).sort(
        (a, b) => a.ngayBatDau.localeCompare(b.ngayBatDau) || a.ngayKetThuc.localeCompare(b.ngayKetThuc)
      )
      const minNgayBatDau = sorted.map(c => c.ngay_bat_dau).sort()[0] || primary.ngay_bat_dau
      const endDates = sorted.map(c => c.ngay_ket_thuc).sort()
      const minNgayKetThuc = endDates[0] || primary.ngay_ket_thuc
      const maxNgayKetThuc = endDates[endDates.length - 1] || primary.ngay_ket_thuc

      groups.push({
        key,
        contracts: sorted,
        primary,
        hdbtContracts,
        mfContracts,
        hdbtContract,
        mfContract,
        tenKhach: getContractName(primary),
        maKhachCum: primary.ma_khach_cum || null,
        loaiLabel,
        soHddv,
        periods,
        minNgayBatDau,
        minNgayKetThuc,
        maxNgayKetThuc,
        trangThai: primary.trang_thai,
        hdbtCount,
        mfCount,
        totalMays,
        stoppedCount,
        tamHoanTu: pausedHd?.tam_hoan_tu_thang || null,
        tamHoanDen: pausedHd?.tam_hoan_den_thang || null,
      })
    }
    return groups
  }, [])

  const activeGroupCount = useMemo(
    () => buildGroups(contracts.filter(c => c.trang_thai === 'hieu_luc')).length,
    [contracts, buildGroups]
  )

  const filteredGroups = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const lim30 = new Date(today)
    lim30.setDate(lim30.getDate() + 30)
    const tokens = normVi(hdSearch.trim()).split(/\s+/).filter(Boolean)

    // Lọc theo loại HĐ trước (nếu chọn Chỉ HĐBT / Chỉ MF thì chỉ gom các HĐ thuộc loại đó)
    const byType = hdLoaiFilter === 'all' ? contracts : contracts.filter(hd => hd.loai_hd === hdLoaiFilter)
    const groups = buildGroups(byType).filter(g => {
      if (hdStatusFilter === 'hieu_luc' && g.trangThai !== 'hieu_luc') return false
      if (hdStatusFilter === 'ket_thuc' && g.trangThai !== 'ket_thuc') return false
      if (hdStatusFilter === 'sap_het_han') {
        if (g.trangThai !== 'hieu_luc') return false
        if (!g.minNgayKetThuc || new Date(g.minNgayKetThuc) > lim30) return false
      }
      if (hdStatusFilter === 'tam_hoan') {
        const hasPause = !!g.tamHoanTu || g.stoppedCount > 0
        if (!hasPause) return false
      }
      if (tokens.length) {
        const mayText = g.contracts.flatMap(c => (c.soct_hdbt_may || []).map(m => m.ma_may)).join(' ')
        const gcText = g.contracts.map(c => c.ghi_chu || '').join(' ')
        const hay = normVi(`${g.tenKhach} ${g.maKhachCum || ''} ${g.soHddv} ${g.loaiLabel} ${mayText} ${gcText}`)
        if (!tokens.every(t => hay.includes(t))) return false
      }
      return true
    })

    groups.sort((a, b) => {
      let cmp = 0
      if (hdSortField === 'khach') cmp = a.tenKhach.localeCompare(b.tenKhach, 'vi', { numeric: true })
      else if (hdSortField === 'loai') cmp = a.loaiLabel.localeCompare(b.loaiLabel, 'vi')
      else if (hdSortField === 'so_hddv') cmp = (a.soHddv || 'zzz').localeCompare(b.soHddv || 'zzz', 'vi', { numeric: true })
      else if (hdSortField === 'ky') cmp = a.minNgayKetThuc.localeCompare(b.minNgayKetThuc) || a.minNgayBatDau.localeCompare(b.minNgayBatDau)
      else if (hdSortField === 'so_may') cmp = a.totalMays - b.totalMays
      else if (hdSortField === 'trang_thai') cmp = a.trangThai.localeCompare(b.trangThai) || a.minNgayKetThuc.localeCompare(b.minNgayKetThuc)
      if (cmp === 0) cmp = a.tenKhach.localeCompare(b.tenKhach, 'vi', { numeric: true })
      return hdSortAsc ? cmp : -cmp
    })
    return groups
  }, [contracts, buildGroups, hdSearch, hdStatusFilter, hdLoaiFilter, hdSortField, hdSortAsc])
  const pagedHd = usePaged(filteredGroups, 'baotri-hd')

  const handleHdSort = (f: typeof hdSortField) => {
    if (hdSortField === f) setHdSortAsc(v => !v)
    else { setHdSortField(f); setHdSortAsc(true) }
  }

  const exportHopDongExcel = async () => {
    const headers = ['Khách cụm', 'Mã cụm', 'Loại HĐ', 'Số HĐDV', 'Kỳ hợp đồng', 'Tổng máy', 'Máy HĐBT', 'Máy MF', 'Máy tạm dừng', 'Tạm hoãn cả HĐ', 'Trạng thái']
    const rows = filteredGroups.map(g => {
      const hoan = g.tamHoanTu
        ? `${fmtThang(g.tamHoanTu)}${g.tamHoanDen ? `→${fmtThang(g.tamHoanDen)}` : '→∞'}`
        : ''
      const kyStr = g.periods.map(p => `${fmtDate(p.ngayBatDau)} → ${fmtDate(p.ngayKetThuc)}`).join('; ')
      return [
        g.tenKhach,
        g.maKhachCum || '',
        g.loaiLabel,
        g.soHddv,
        kyStr,
        g.totalMays,
        g.hdbtCount,
        g.mfCount,
        g.stoppedCount,
        hoan,
        g.trangThai === 'ket_thuc' ? 'Đã kết thúc' : 'Đang hiệu lực',
      ]
    })
    await exportRowsToExcel(`hop-dong-bao-tri-${thangNam}`, headers, rows)
  }

  // ===== ĐỐI CHIẾU TỔNG HỢP NĂM (CHẾ ĐỘ PHỤ TRONG HỢP ĐỒNG & ĐỐI CHIẾU) =====
  useEffect(() => {
    if (!yearViewOpen || !/^\d{4}$/.test(dcNam)) return
    let ok = true
    const t = setTimeout(() => {
      setDcLoading(true)
      fetch(`/api/admin/bao-tri?nam=${dcNam}`)
        .then(r => r.json())
        .then(j => { if (ok) setDcRecords(j.data || []) })
        .catch(() => { if (ok) showNotification('error', 'Lỗi tải dữ liệu năm') })
        .finally(() => { if (ok) setDcLoading(false) })
    }, 0)
    return () => { ok = false; clearTimeout(t) }
  }, [yearViewOpen, dcNam, showNotification])

  const doneByMayNam = useMemo(() => {
    const m = new Map<string, Set<number>>()
    for (const r of dcRecords) {
      const k = String(r.ma_may || '').toLowerCase()
      if (!k) continue
      if (!m.has(k)) m.set(k, new Set())
      m.get(k)!.add(parseInt(String(r.thang_nam).split('-')[1], 10))
    }
    return m
  }, [dcRecords])

  const dcDenThang = thangDaToi(parseInt(dcNam, 10))
  const dcFiltered = useMemo(() => {
    const tokens = normVi(dcQ.trim()).split(/\s+/).filter(Boolean)
    const base = customers
      .filter(c => c.ma_may && LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim()))
      .filter(c => {
        if (!tokens.length) return true
        const hay = normVi(`${c.ten_khach_hang || ''} ${c.soct_khach_cum?.ten_khach_hang || ''} ${c.ma_may || ''} ${c.model || ''}`)
        return tokens.every(t => hay.includes(t))
      })
      .map(c => ({
        c,
        ...doiChieuNam(c, parseInt(dcNam, 10), doneByMayNam.get(String(c.ma_may).toLowerCase()) || new Set<number>(), dcDenThang),
      }))

    base.sort((a, b) => {
      let cmp = 0
      if (dcSortField === 'ma_may') cmp = String(a.c.ma_may || '').localeCompare(String(b.c.ma_may || ''), 'vi', { numeric: true })
      else if (dcSortField === 'khach') cmp = String(a.c.ten_khach_hang || '').localeCompare(String(b.c.ten_khach_hang || ''), 'vi')
      else if (dcSortField === 'model') cmp = String(a.c.model || '').localeCompare(String(b.c.model || ''), 'vi')
      else if (dcSortField === 'het_han') cmp = String(a.c.ngay_het_han_hdbt || '9999').localeCompare(String(b.c.ngay_het_han_hdbt || '9999'))
      else if (dcSortField === 'theo_hd') cmp = a.theo_hd - b.theo_hd
      else if (dcSortField === 'da_lam') cmp = a.da_lam - b.da_lam
      else if (dcSortField === 'thieu') cmp = a.thieu - b.thieu
      else if (dcSortField === 'con_lai') cmp = a.con_lai - b.con_lai
      if (cmp === 0) cmp = String(a.c.ma_may || '').localeCompare(String(b.c.ma_may || ''), 'vi', { numeric: true })
      return dcSortAsc ? cmp : -cmp
    })
    return base
  }, [customers, dcQ, dcNam, doneByMayNam, dcDenThang, dcSortField, dcSortAsc])
  const dcPaged = usePaged(dcFiltered)

  const exportDoiChieuNamExcel = async () => {
    const headers = [
      'Mã máy', 'Khách hàng', 'Model', 'Loại HĐ', 'Hết hạn', 'Lịch bảo trì',
      ...Array.from({ length: 12 }, (_, i) => `T${i + 1}`),
      'Theo HĐ', 'Đã làm', 'Thiếu', 'Còn lại', 'Tạm dừng / Hoãn', 'Ghi chú',
    ]
    const rows = dcFiltered.map(r => {
      const pTxt = [
        r.c.tam_dung_tu_thang ? `Lẻ ${fmtThang(r.c.tam_dung_tu_thang)}${r.c.tam_dung_den_thang ? `→${fmtThang(r.c.tam_dung_den_thang)}` : ''}` : '',
        r.c.tam_hoan_cum_tu_thang ? `Cụm ${fmtThang(r.c.tam_hoan_cum_tu_thang)}${r.c.tam_hoan_cum_den_thang ? `→${fmtThang(r.c.tam_hoan_cum_den_thang)}` : ''}` : '',
      ].filter(Boolean).join(' · ')
      return [
        r.c.ma_may, r.c.ten_khach_hang, r.c.model || '', r.c.loai_hd || '',
        r.c.ngay_het_han_hdbt ? fmtDate(r.c.ngay_het_han_hdbt) : '', moTaLichBaoTri(r.c.thang_bao_tri),
        ...r.cells, r.theo_hd, r.da_lam, r.thieu, r.con_lai, pTxt, r.c.ghi_chu_bao_tri || '',
      ]
    })
    await exportRowsToExcel(`doi-chieu-bao-tri-${dcNam}`, headers, rows)
  }

  const inHangLoatNam = async () => {
    const mays = dcFiltered.map(r => r.c)
    if (!mays.length) return
    setBatchBusy(true)
    try {
      const override = batchHdTu || batchHdDen ? { hdTu: batchHdTu, hdDen: batchHdDen } : undefined
      const res = await printSoTheoDoiBatch(mays, window.location.origin, override)
      if (!res.ok) showNotification('error', res.err || 'Không in được')
      else {
        setBatchDlg(false)
        showNotification('success', `Đã dựng ${res.n} sổ để in (mỗi máy 2 trang).`)
      }
    } finally {
      setBatchBusy(false)
    }
  }

  const handleDaSort = (f: typeof daSortField) => {
    if (daSortField === f) setDaSortAsc(p => !p)
    else { setDaSortField(f); setDaSortAsc(true) }
  }
  const handleChuaSort = (f: typeof chuaSortField) => {
    if (chuaSortField === f) setChuaSortAsc(p => !p)
    else { setChuaSortField(f); setChuaSortAsc(true) }
  }
  const handleDcSort = (f: string) => {
    if (dcSortField === f) setDcSortAsc(p => !p)
    else { setDcSortField(f); setDcSortAsc(true) }
  }

  return (
    <div className="space-y-4">
      {/* THANH TAB CHÍNH + DUY NHẤT 1 Ô CHỌN THÁNG BẢO TRÌ DÙNG CHUNG TOÀN MÀN */}
      <div className="sticky top-0 z-30 bg-slate-200 -mx-2 px-2 pt-1 flex items-center justify-between gap-2 border-b border-slate-200 flex-wrap">
        <div className="flex gap-1">
          <button
            onClick={() => setMainTab('tra_cuu')}
            className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
              mainTab === 'tra_cuu' ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Tra cứu &amp; Nhập liệu
          </button>
          <button
            onClick={() => setMainTab('ds')}
            className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
              mainTab === 'ds' ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Danh sách
          </button>
        </div>

        <div className="flex items-center gap-2 pb-1.5" title="Chọn 1 lần duy nhất — Nhập liệu, Đã bảo trì và Chưa bảo trì nhảy đồng bộ">
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide hidden sm:inline">Tháng bảo trì</span>
          <MonthField value={thangNam} onChange={v => { if (v) { setThangNam(v); setPreview(null) } }} className="h-8 px-2.5 text-xs w-36 bg-white" />
        </div>
      </div>

      {/* ==================== TAB 1: TRA CỨU & NHẬP LIỆU ==================== */}
      {mainTab === 'tra_cuu' && (
        <>
          <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-4 shadow-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-800">Tra cứu lịch sử bảo trì theo mã máy</h3>
              <span className="text-[11px] text-slate-400">Hỗ trợ xem theo Kỳ HĐ vắt ngang 2 năm hoặc Năm dương lịch</span>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Mã máy</label>
                <div className="relative w-40">
                  <Input
                    value={traMa}
                    onChange={e => { setTraMa(e.target.value); setTraMode('auto') }}
                    placeholder="VD: 35816"
                    className="bg-white pr-7 h-9 text-xs font-mono"
                  />
                  {traMa && (
                    <button type="button" onClick={() => { setTraMa(''); setTraRes(null) }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-semibold">✕</button>
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Kỳ xem</label>
                <select
                  value={traMode}
                  onChange={e => { setTraMode(e.target.value); if (traMa.trim()) void tracuu(e.target.value) }}
                  className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 min-w-[220px]"
                >
                  <option value="auto">Tự động (Kỳ HĐ hiện tại)</option>
                  {contractsOfTraMa.map(({ hd }) => (
                    <option key={hd.id} value={`hd:${hd.id}`}>
                      Kỳ HĐ: {fmtDate(hd.ngay_bat_dau)} → {fmtDate(hd.ngay_ket_thuc)} {hd.so_hddv ? `(${hd.so_hddv})` : ''}
                    </option>
                  ))}
                  {[0, -1, -2].map(off => {
                    const y = String(Number(currentYmVN().slice(0, 4)) + off)
                    return <option key={y} value={`nam:${y}`}>Năm dương lịch {y} (T1 → T12)</option>
                  })}
                </select>
              </div>
              <Button onClick={() => tracuu()} disabled={traLoading} className="h-9 px-3 text-xs font-semibold gap-1.5">
                {traLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Tra cứu
              </Button>
            </div>

            {traRes && (() => {
              const cust = customerByMaMay.get(traRes.ma_may.toLowerCase())
              if (!traRes.eligible) {
                const isThueCpc = normVi(traRes.loaiHd || '').includes('thue') || normVi(traRes.loaiHd || '').includes('cpc')
                return (
                  <div className="pt-2 border-t border-slate-100">
                    <div className={`rounded-lg border px-3.5 py-2.5 text-sm flex items-center gap-2.5 flex-wrap ${
                      isThueCpc
                        ? 'bg-sky-50 border-sky-200 text-sky-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}>
                      <AlertTriangle className={`w-4 h-4 shrink-0 ${isThueCpc ? 'text-sky-600' : 'text-amber-600'}`} />
                      <span className="font-medium">{traRes.ineligibleText}</span>
                      {cust?.model && (
                        <span className="text-xs px-2 py-0.5 rounded bg-white/80 border border-slate-200 text-slate-600">{cust.model}</span>
                      )}
                    </div>
                  </div>
                )
              }
              const dc = doiChieuKy(traRes.mayRule, traRes.months, traRes.doneYms, currentYmVN())
              const msWithCounter = traRes.months.filter(ym => traRes.counters.has(ym))
              return (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-sm text-slate-600 flex items-center gap-2 flex-wrap">
                      <span>
                        Máy <b className="font-mono text-slate-800">{traRes.ma_may}</b>
                        {cust ? <> — <b>{cust.ten_khach_hang}</b>{cust.model && <span className="text-slate-500"> · {cust.model}</span>}</> : ' — (chưa có trong Khách hàng)'}
                      </span>
                      {traRes.loaiHd && (
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${
                          traRes.loaiHd === 'MF'
                            ? 'bg-violet-50 text-violet-700 border-violet-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>{traRes.loaiHd}</span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">{traRes.label}</span>
                      {traRes.soHddv && <span className="font-mono text-xs text-slate-500">HĐ {traRes.soHddv}</span>}
                      <span className="text-xs font-semibold text-emerald-700">Đã làm {dc.da_lam}/{dc.theo_hd} theo HĐ</span>
                      {dc.thieu > 0 && <span className="text-xs font-semibold text-amber-700">· Thiếu {dc.thieu}</span>}
                    </div>
                    {cust && LOAI_HD_BAO_TRI.includes(String(cust.loai_hd || '').trim()) && (
                      <SoTheoDoiPrintButton
                        may={{
                          ...cust,
                          ngay_bat_dau: traRes.ngayBatDau || cust.ngay_ky_hddv,
                          ngay_het_han_hdbt: traRes.ngayKetThuc || cust.ngay_het_han_hdbt,
                        }}
                        showNotification={showNotification}
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5">
                    {traRes.months.map((ym, idx) => {
                      const cell = dc.cells[idx]
                      return (
                        <div
                          key={ym}
                          className={`rounded-md border text-center py-2 ${
                            cell === CELL_DA_LAM ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : cell === CELL_THIEU ? 'bg-amber-50 border-amber-200 text-amber-700'
                                : cell === CELL_NGUNG ? 'bg-slate-100 border-slate-200 text-slate-500'
                                  : cell === CELL_CHUA_CO ? 'bg-slate-50 border-slate-200 text-slate-400'
                                    : 'bg-white border-slate-200 text-slate-400'
                          }`}
                        >
                          <div className="text-[10.5px] font-semibold font-mono">{fmtThangShort(ym)}</div>
                          <div className="text-sm font-bold">{cell || '·'}</div>
                        </div>
                      )
                    })}
                  </div>

                  {msWithCounter.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden max-w-md">
                      <table className="w-full text-left text-xs text-slate-600">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2 font-medium">Tháng</th>
                            <th className="px-3 py-2 font-medium text-right">Counter</th>
                            <th className="px-3 py-2 font-medium text-right">Chênh lệch</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {msWithCounter.map((ym, idx) => {
                            const cur = traRes.counters.get(ym)!
                            const prev = idx > 0
                              ? traRes.counters.get(msWithCounter[idx - 1])!
                              : traRes.prevCounterBeforeStart?.counter ?? null
                            const d = prev != null ? cur - prev : null
                            return (
                              <tr key={ym}>
                                <td className="px-3 py-1.5 font-mono font-medium">{fmtThang(ym)}</td>
                                <td className="px-3 py-1.5 text-right font-mono">{cur.toLocaleString('vi-VN')}</td>
                                <td className={`px-3 py-1.5 text-right font-mono ${d == null ? 'text-slate-300' : d < 0 ? 'text-red-600 font-semibold' : 'text-emerald-700'}`}>
                                  {d == null ? '—' : `${d >= 0 ? '+' : ''}${d.toLocaleString('vi-VN')}`}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )
            })()}
          </div>

          <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-800">Nhập liệu sổ cứng bảo trì — Tháng {fmtThang(thangNam)}</h3>
              <span className="text-xs text-slate-400">
                Nhập nhanh <span className="font-mono text-slate-600">35971-125000</span> hoặc dán 2 cột từ Excel (counter để trống cũng được)
              </span>
            </div>
            <textarea
              rows={4}
              className="w-full p-3 rounded-lg border border-slate-200 text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
              placeholder="VD:&#10;35971-125000&#10;36068 36084"
              value={text}
              onChange={e => { setText(e.target.value); setPreview(null) }}
            />

            {!preview ? (
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-slate-400">Đối chiếu counter chạy lùi tự động kiểm tra sang cả 12 tháng trước (không bỏ sót đầu năm).</span>
                <Button onClick={handleAnalyze} variant="outline" className="h-9 text-xs">
                  Phân tích ({parseBaoTriInput(text).length} mã)
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-3 flex-wrap text-xs">
                  <span className="text-emerald-700 font-semibold">{kept.length} mã sẽ lưu</span>
                  {unknownKept > 0 && <span className="text-red-600 font-semibold">⚠ {unknownKept} mã lạ (không khớp khách hàng)</span>}
                  {dupKept > 0 && <span className="text-amber-600 font-semibold">⚠ {dupKept} mã đã bảo trì tháng này (trùng)</span>}
                  {preview.length - kept.length > 0 && <span className="text-slate-400">· {preview.length - kept.length} mã đã bỏ</span>}
                </div>
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-64 overflow-y-auto bg-white">
                  <table className="w-full text-left text-xs text-slate-600">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-medium text-center w-12">Bỏ</th>
                        <th className="px-3 py-2 font-medium">Mã máy</th>
                        <th className="px-3 py-2 font-medium">Khách hàng</th>
                        <th className="px-3 py-2 font-medium">Loại HĐ</th>
                        <th className="px-3 py-2 font-medium">Counter</th>
                        <th className="px-3 py-2 font-medium">So với lần trước</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.map((p, i) => {
                        const daBt = daBaoTriSet.has(p.ma_may.toLowerCase())
                        const cNum = p.counter ? parseInt(p.counter, 10) : null
                        const delta = cNum != null && p.prev != null ? cNum - p.prev : null
                        const lui = delta != null && delta < 0
                        const nhay = delta != null && delta > 1000000
                        return (
                          <tr key={i} className={p.excluded ? 'opacity-40 line-through' : !p.cust ? 'bg-red-50' : daBt ? 'bg-amber-50' : ''}>
                            <td className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={p.excluded}
                                onChange={() => setPreview(prev => prev ? prev.map((x, idx) => (idx === i ? { ...x, excluded: !x.excluded } : x)) : prev)}
                                className="w-4 h-4 accent-red-500"
                              />
                            </td>
                            <td className="px-3 py-2 font-mono font-medium">
                              {p.ma_may}
                              {daBt && <span className="ml-1.5 text-amber-600 font-normal">(đã bảo trì)</span>}
                            </td>
                            <td className="px-3 py-2">{p.cust ? p.cust.ten_khach_hang : <span className="text-red-600 font-medium">Không khớp khách hàng</span>}</td>
                            <td className="px-3 py-2">{p.cust?.loai_hd || <span className="text-slate-300">—</span>}</td>
                            <td className="px-3 py-2">
                              <Input
                                value={p.counter ? Number(p.counter).toLocaleString('vi-VN') : ''}
                                onChange={e => setPreview(prev => prev ? prev.map((x, idx) => (idx === i ? { ...x, counter: e.target.value.replace(/\D/g, '') } : x)) : prev)}
                                placeholder="—"
                                className="h-7 w-28 bg-white font-mono text-xs text-right"
                              />
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {cNum == null ? <span className="text-slate-300">—</span>
                                : p.prev == null ? <span className="text-slate-400">lần đầu có số</span>
                                  : <span className={lui ? 'text-red-600 font-semibold' : nhay ? 'text-amber-600 font-semibold' : 'text-emerald-700'}>
                                      {delta! >= 0 ? '+' : ''}{delta!.toLocaleString('vi-VN')}
                                      {lui && ' ⚠ lùi số'}{nhay && ' ⚠ nhảy bất thường'}
                                    </span>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex gap-2">
                  <Button onClick={handleSave} disabled={saving || kept.length === 0} className="bg-emerald-600 hover:bg-emerald-700 text-xs h-9">
                    {saving ? 'Đang lưu…' : `Xác nhận lưu ${kept.length} mã`}
                  </Button>
                  <Button variant="outline" onClick={() => setPreview(null)} className="text-xs h-9">Sửa lại</Button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== TAB 2: DANH SÁCH (3 TAB CHÁU) ==================== */}
      {mainTab === 'ds' && (
        <div>
          <div className="flex gap-1 border-b border-slate-200 mb-4 overflow-x-auto sticky top-10 z-20 bg-slate-200 pt-1">
            {canS('da_bao_tri') && (
              <button
                onClick={() => setSubTab('da_bao_tri')}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
                  active === 'da_bao_tri' ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Đã bảo trì {fmtThang(thangNam)} ({records.length})
              </button>
            )}
            {canS('chua_bao_tri') && (
              <button
                onClick={() => setSubTab('chua_bao_tri')}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
                  active === 'chua_bao_tri' ? 'border-amber-500 text-amber-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Chưa bảo trì {fmtThang(thangNam)} ({chuaList.length})
              </button>
            )}
            {canS('doi_chieu') && (
              <button
                onClick={() => setSubTab('doi_chieu')}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
                  active === 'doi_chieu' ? 'border-emerald-600 text-emerald-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Hợp đồng &amp; Đối chiếu ({activeGroupCount})
              </button>
            )}
          </div>

          {/* ---- CHÁU 1: ĐÃ BẢO TRÌ ---- */}
          {active === 'da_bao_tri' && (
            <ListFrame
              paged={displayRecords.length > 0 ? pagedDa : undefined}
              unit="máy"
              toolbar={
                <div className="space-y-2 w-full">
                  <div className="flex items-center gap-2 flex-wrap">
                    <SearchInput value={daSearch} onChange={setDaSearch} placeholder="Tìm mã máy / tên khách / cụm / model…" className="w-full sm:w-72" />
                    <div className="ml-auto flex items-center gap-2 flex-wrap">
                      <Button variant="outline" onClick={xuatDaBaoTriExcel} disabled={displayRecords.length === 0} className="h-9 px-3 gap-1.5 text-xs">
                        <Download className="w-4 h-4" /> Xuất Excel ({displayRecords.length})
                      </Button>
                      {isAdmin && (
                        <Button variant="outline" onClick={xoaTatCaThang} disabled={records.length === 0} title="Chỉ Admin — xóa toàn bộ bảo trì tháng đang chọn" className="h-9 px-3 gap-1.5 text-xs border-red-300 text-red-600 hover:bg-red-50">
                          <Trash2 className="w-4 h-4" /> Xóa toàn bộ tháng
                        </Button>
                      )}
                    </div>
                  </div>
                  {recordErrors.total > 0 && (
                    <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      <span className="font-semibold text-red-700">⚠ {recordErrors.total} dòng cần kiểm tra:</span>
                      {recordErrors.nKhongKhop > 0 && <span className="text-red-600">{recordErrors.nKhongKhop} không khớp khách</span>}
                      {recordErrors.nTrung > 0 && <span className="text-amber-600">{recordErrors.nTrung} mã trùng</span>}
                      {recordErrors.nCounter > 0 && <span className="text-red-600">{recordErrors.nCounter} counter thấp hơn kỳ trước</span>}
                      <button
                        onClick={() => setChiXemLoi(v => !v)}
                        className={`ml-auto px-2.5 py-1 rounded-md text-xs font-medium border transition ${
                          chiXemLoi ? 'bg-red-600 text-white border-red-600' : 'bg-white text-red-700 border-red-300 hover:bg-red-100'
                        }`}
                      >
                        {chiXemLoi ? 'Xem tất cả' : 'Chỉ xem dòng lỗi'}
                      </button>
                    </div>
                  )}
                </div>
              }
            >
              <table className="w-full text-left text-sm text-slate-600">
                <thead className="bg-slate-50 text-slate-500 text-xs font-medium uppercase border-b border-slate-200 select-none">
                  <tr>
                    {col.show('ma_may') && (
                      <th onClick={() => handleDaSort('ma_may')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${daSortField === 'ma_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Mã máy <SortIcon active={daSortField === 'ma_may'} asc={daSortAsc} /></div>
                      </th>
                    )}
                    {col.show('khach') && (
                      <th onClick={() => handleDaSort('khach')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${daSortField === 'khach' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Khách hàng <SortIcon active={daSortField === 'khach'} asc={daSortAsc} /></div>
                      </th>
                    )}
                    {col.show('model') && (
                      <th onClick={() => handleDaSort('model')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${daSortField === 'model' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Model <SortIcon active={daSortField === 'model'} asc={daSortAsc} /></div>
                      </th>
                    )}
                    {col.show('counter') && (
                      <th onClick={() => handleDaSort('counter')} className={`px-4 py-3 text-right cursor-pointer hover:bg-slate-100 ${daSortField === 'counter' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center justify-end gap-1">Counter <SortIcon active={daSortField === 'counter'} asc={daSortAsc} /></div>
                      </th>
                    )}
                    {col.show('xoa') && <th className="px-4 py-3 text-center w-20">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && records.length === 0 ? (
                    <TableLoading colSpan={5} label="Đang tải danh sách…" />
                  ) : records.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">Chưa có máy nào được nhập sổ bảo trì tháng {fmtThang(thangNam)}.</td></tr>
                  ) : displayRecords.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">{chiXemLoi ? 'Không còn dòng lỗi.' : `Không tìm thấy máy khớp "${daSearch}".`}</td></tr>
                  ) : pagedDa.pageItems.map(r => {
                    const kh = customerByMaMay.get(String(r.ma_may).toLowerCase())
                    const errs = recordErrors.map.get(r.id) || []
                    const hasErr = errs.length > 0
                    const prev = prevCounters.get(String(r.ma_may).toLowerCase())
                    return (
                      <tr key={r.id} className={hasErr ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-slate-50'}>
                        {col.show('ma_may') && (
                          <td className="px-4 py-3 font-mono font-normal text-slate-700">
                            {r.ma_may}
                            {errs.includes('trung') && <span className="ml-1.5 font-sans text-xs text-amber-600">· trùng</span>}
                          </td>
                        )}
                        {col.show('khach') && (
                          <td className="px-4 py-3">
                            {kh ? (
                              <div>
                                <div className="font-normal text-slate-800">{kh.ten_khach_hang}</div>
                                {kh.soct_khach_cum?.ten_khach_hang && <div className="text-xs text-slate-400">Cụm: {kh.soct_khach_cum.ten_khach_hang}</div>}
                              </div>
                            ) : <span className="text-red-600 font-normal">Không khớp khách hàng</span>}
                          </td>
                        )}
                        {col.show('model') && <td className="px-4 py-3 text-slate-500">{kh?.model || '—'}</td>}
                        {col.show('counter') && (
                          <td
                            className={`px-4 py-3 text-right font-mono ${errs.includes('counter') ? 'text-red-600 font-medium' : 'text-slate-600'}`}
                            title={errs.includes('counter') ? `Thấp hơn kỳ trước (${prev != null ? prev.toLocaleString('vi-VN') : '—'})` : undefined}
                          >
                            {r.counter != null ? Number(r.counter).toLocaleString('vi-VN') : <span className="text-slate-300">—</span>}
                            {errs.includes('counter') && <span className="ml-1">↓</span>}
                          </td>
                        )}
                        {col.show('xoa') && (
                          <td className="px-4 py-3 text-center">
                            <button onClick={() => handleDeleteRecord(r)} className="text-red-500 hover:text-red-700 p-1.5 bg-red-50 hover:bg-red-100 rounded-md transition" title="Xóa bản ghi">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </ListFrame>
          )}

          {/* ---- CHÁU 2: CHƯA BẢO TRÌ ---- */}
          {active === 'chua_bao_tri' && (
            <div className="space-y-3">
              {unassignedMays.length > 0 && (
                <div className="rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs text-amber-800">
                  <span>
                    ⚠ Có <b>{unassignedMays.length} máy</b> mang Loại HĐ = HĐBT/MF ở danh mục Khách hàng nhưng <b>chưa nằm trong Hợp đồng hiệu lực nào</b> của tháng {fmtThang(thangNam)} (có thể chưa tái ký).
                  </span>
                  <button
                    onClick={() => setShowUnassignedOnly(v => !v)}
                    className={`px-2.5 py-1 rounded-md font-semibold border transition ${
                      showUnassignedOnly ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-800 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    {showUnassignedOnly ? 'Quay lại DS chưa bảo trì' : `Xem ${unassignedMays.length} máy này`}
                  </button>
                </div>
              )}

              <ListFrame
                paged={filteredChua.length > 0 ? pagedChua : undefined}
                unit="máy"
                toolbar={
                  <div className="flex items-center gap-3 flex-wrap w-full">
                    <SearchInput value={chuaSearch} onChange={setChuaSearch} placeholder="Tìm mã máy / khách / cụm / số HĐ…" className="w-full sm:w-72" />
                    {!showUnassignedOnly && pausedList.length > 0 && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={showPausedInChua}
                          onChange={e => setShowPausedInChua(e.target.checked)}
                          className="w-4 h-4 accent-amber-600"
                        />
                        Hiện cả máy tạm dừng tháng này ({pausedList.length})
                      </label>
                    )}
                    <Button variant="outline" onClick={xuatChuaBaoTriExcel} disabled={filteredChua.length === 0} className="h-9 px-3 gap-1.5 text-xs ml-auto">
                      <Download className="w-4 h-4" /> Xuất Excel ({filteredChua.length})
                    </Button>
                  </div>
                }
              >
                <table className="w-full text-left text-sm text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase border-b border-slate-200 select-none">
                    <tr>
                      <th onClick={() => handleChuaSort('ma_may')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${chuaSortField === 'ma_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Mã máy <SortIcon active={chuaSortField === 'ma_may'} asc={chuaSortAsc} /></div>
                      </th>
                      <th onClick={() => handleChuaSort('khach')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${chuaSortField === 'khach' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Khách hàng / Cụm <SortIcon active={chuaSortField === 'khach'} asc={chuaSortAsc} /></div>
                      </th>
                      <th onClick={() => handleChuaSort('model')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${chuaSortField === 'model' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Model <SortIcon active={chuaSortField === 'model'} asc={chuaSortAsc} /></div>
                      </th>
                      <th onClick={() => handleChuaSort('lich')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${chuaSortField === 'lich' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Lịch bảo trì <SortIcon active={chuaSortField === 'lich'} asc={chuaSortAsc} /></div>
                      </th>
                      <th className="px-4 py-3">Hợp đồng / Trạng thái</th>
                      <th onClick={() => handleChuaSort('loai_hd')} className={`px-4 py-3 cursor-pointer hover:bg-slate-100 ${chuaSortField === 'loai_hd' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Loại <SortIcon active={chuaSortField === 'loai_hd'} asc={chuaSortAsc} /></div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredChua.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                        {chuaSearch.trim() ? 'Không khớp tìm kiếm.' : `Tất cả máy đến hạn tháng ${fmtThang(thangNam)} đã được bảo trì!`}
                      </td></tr>
                    ) : pagedChua.pageItems.map(r => (
                      <tr key={r.key} className={`hover:bg-slate-50 ${r.pauseBadge ? 'bg-slate-50/60' : ''}`}>
                        <td className="px-4 py-3 font-mono font-normal text-slate-700 whitespace-nowrap">{r.ma_may}</td>
                        <td className="px-4 py-3">
                          <div className="font-normal text-slate-800">{r.ten_khach}</div>
                          {r.ten_cum && r.ten_cum !== r.ten_khach && <div className="text-xs text-slate-400">Cụm: {r.ten_cum}</div>}
                        </td>
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{r.model || '—'}</td>
                        <td className="px-4 py-3 text-slate-500 whitespace-nowrap text-xs">{r.lich}</td>
                        <td className="px-4 py-3 text-xs">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {r.so_hddv && <span className="font-mono font-normal text-slate-700">{r.so_hddv}</span>}
                            <span className="text-slate-400">{r.ky}</span>
                            {r.pauseBadge && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-normal bg-amber-50 text-amber-700 border border-amber-200">{r.pauseBadge}</span>
                            )}
                          </div>
                          {r.pausedReason && <div className="text-[11px] text-slate-500 mt-0.5">{r.pausedReason}</div>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-normal border ${r.loai_hd === 'MF' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>
                            {r.loai_hd}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ListFrame>
            </div>
          )}

          {/* ---- CHÁU 3: HỢP ĐỒNG & ĐỐI CHIẾU ---- */}
          {active === 'doi_chieu' && !yearViewOpen && (
            <div className="space-y-3">
              <StatRow>
                <StatCard
                  label="Khách đang hiệu lực"
                  value={activeGroupCount}
                  sub={`${contractStats.hieuLucMay} máy (${contractStats.hieuLuc} HĐ)`}
                  icon={ClipboardCheck}
                  tone="blue"
                  active={hdStatusFilter === 'hieu_luc'}
                  onClick={() => setHdStatusFilter('hieu_luc')}
                />
                <StatCard
                  label="Sắp / đã hết hạn"
                  value={contractStats.sapHet}
                  sub="trong 30 ngày"
                  icon={Clock}
                  tone={contractStats.sapHet > 0 ? 'amber' : 'emerald'}
                  active={hdStatusFilter === 'sap_het_han'}
                  onClick={() => setHdStatusFilter(s => (s === 'sap_het_han' ? 'hieu_luc' : 'sap_het_han'))}
                />
                <StatCard
                  label="Có tạm hoãn / dừng"
                  value={contractStats.coTamHoan}
                  sub="cụm hoặc máy lẻ"
                  icon={PauseCircle}
                  tone={contractStats.coTamHoan > 0 ? 'slate' : 'slate'}
                  active={hdStatusFilter === 'tam_hoan'}
                  onClick={() => setHdStatusFilter(s => (s === 'tam_hoan' ? 'hieu_luc' : 'tam_hoan'))}
                />
                <StatCard
                  label="Chờ số HĐDV"
                  value={contractStats.choSo}
                  sub="bảo trì gối đầu"
                  icon={AlertTriangle}
                  tone={contractStats.choSo > 0 ? 'indigo' : 'slate'}
                />
              </StatRow>

              <ListFrame
                paged={filteredGroups.length > 0 ? pagedHd : undefined}
                unit="khách cụm"
                toolbar={
                  <div className="flex items-center gap-2 flex-wrap w-full">
                    <SearchInput value={hdSearch} onChange={setHdSearch} placeholder="Tìm khách cụm / số HĐ / mã máy…" className="w-full sm:w-64" />
                    <select
                      value={hdStatusFilter}
                      onChange={e => setHdStatusFilter(e.target.value as typeof hdStatusFilter)}
                      className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700"
                    >
                      <option value="hieu_luc">Đang hiệu lực</option>
                      <option value="sap_het_han">Sắp / đã hết hạn (≤30 ngày)</option>
                      <option value="tam_hoan">Có tạm dừng / hoãn</option>
                      <option value="ket_thuc">Đã kết thúc (lịch sử)</option>
                      <option value="all">Tất cả kỳ HĐ</option>
                    </select>
                    <select
                      value={hdLoaiFilter}
                      onChange={e => setHdLoaiFilter(e.target.value as typeof hdLoaiFilter)}
                      className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700"
                    >
                      <option value="all">HĐBT + MF</option>
                      <option value="HĐBT">Chỉ HĐBT</option>
                      <option value="MF">Chỉ MF</option>
                    </select>
                    <div className="ml-auto flex items-center gap-2 flex-wrap">
                      <Button variant="outline" onClick={() => setYearViewOpen(true)} className="h-9 px-3 gap-1.5 text-xs">
                        <FileText className="w-4 h-4" /> Đối chiếu tổng hợp năm
                      </Button>
                      <Button variant="outline" onClick={exportHopDongExcel} disabled={filteredGroups.length === 0} className="h-9 px-3 gap-1.5 text-xs">
                        <Download className="w-4 h-4" /> Xuất Excel
                      </Button>
                      {isAdmin && (
                        <Button onClick={() => setEditModal({ mode: 'create', hd: null })} className="h-9 px-3 gap-1.5 text-xs">
                          <Plus className="w-4 h-4" /> Tạo HĐ mới
                        </Button>
                      )}
                    </div>
                  </div>
                }
              >
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 font-medium uppercase border-b border-slate-200 select-none">
                    <tr>
                      <th onClick={() => handleHdSort('khach')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 ${hdSortField === 'khach' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Khách cụm <SortIcon active={hdSortField === 'khach'} asc={hdSortAsc} /></div>
                      </th>
                      <th onClick={() => handleHdSort('loai')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap ${hdSortField === 'loai' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Loại <SortIcon active={hdSortField === 'loai'} asc={hdSortAsc} /></div>
                      </th>
                      <th onClick={() => handleHdSort('so_hddv')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap ${hdSortField === 'so_hddv' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Số HĐDV <SortIcon active={hdSortField === 'so_hddv'} asc={hdSortAsc} /></div>
                      </th>
                      <th onClick={() => handleHdSort('ky')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap ${hdSortField === 'ky' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Kỳ hợp đồng <SortIcon active={hdSortField === 'ky'} asc={hdSortAsc} /></div>
                      </th>
                      <th onClick={() => handleHdSort('so_may')} className={`px-3 py-2.5 text-center cursor-pointer hover:bg-slate-100 whitespace-nowrap ${hdSortField === 'so_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="inline-flex items-center gap-1">Số máy <SortIcon active={hdSortField === 'so_may'} asc={hdSortAsc} /></div>
                      </th>
                      <th onClick={() => handleHdSort('trang_thai')} className={`px-3 py-2.5 cursor-pointer hover:bg-slate-100 whitespace-nowrap ${hdSortField === 'trang_thai' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                        <div className="flex items-center gap-1">Trạng thái <SortIcon active={hdSortField === 'trang_thai'} asc={hdSortAsc} /></div>
                      </th>
                      <th className="px-3 py-2.5 text-center whitespace-nowrap">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {contractsLoading && contracts.length === 0 ? (
                      <TableLoading colSpan={7} label="Đang tải danh sách hợp đồng…" />
                    ) : filteredGroups.length === 0 ? (
                      <tr><td colSpan={7} className="py-8 text-center text-slate-400">Không có hợp đồng nào khớp bộ lọc.</td></tr>
                    ) : pagedHd.pageItems.map(g => {
                      const st = hdbtStatus(g.minNgayKetThuc)
                      const isSimplePair = g.contracts.length === 2 && g.hdbtContracts.length === 1 && g.mfContracts.length === 1
                      return (
                        <tr key={g.key} onClick={() => setDcModalContracts(g.contracts)} className="cursor-pointer hover:bg-blue-50/35">
                          <td className="px-3 py-2.5">
                            <div className="font-normal text-slate-800">{g.tenKhach}</div>
                            {g.maKhachCum && <div className="text-[11px] text-slate-400 font-mono">Cụm {g.maKhachCum}</div>}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1 flex-wrap">
                              {g.hdbtContract && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-normal border bg-blue-50 text-blue-700 border-blue-200">HĐBT</span>
                              )}
                              {g.mfContract && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-normal border bg-violet-50 text-violet-700 border-violet-200">MF</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono font-normal whitespace-nowrap text-slate-700">
                            {g.soHddv || <span className="font-sans italic text-slate-400">{g.hdbtContract ? 'Chờ số HĐ' : 'Miễn phí'}</span>}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-normal whitespace-nowrap">
                            {g.periods.length === 1 ? (
                              <>
                                <div className="text-slate-700">{fmtDate(g.periods[0].ngayBatDau)} → {fmtDate(g.periods[0].ngayKetThuc)}</div>
                                <div className="text-[11px] text-slate-400 font-sans">{g.periods[0].monthsCount} tháng</div>
                              </>
                            ) : (
                              <div className="space-y-0.5">
                                {g.periods.slice(0, 3).map(p => (
                                  <div key={p.key} className="text-slate-700">
                                    {fmtDate(p.ngayBatDau)} → {fmtDate(p.ngayKetThuc)}
                                    {g.hdbtContract && g.mfContract && (
                                      <span className="ml-1.5 font-sans text-[10px] text-slate-400">({p.loaiList.join('+')})</span>
                                    )}
                                  </div>
                                ))}
                                {g.periods.length > 3 && (
                                  <div className="text-[11px] text-slate-400 font-sans">+{g.periods.length - 3} kỳ khác</div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <div>
                              <span className="font-normal text-slate-800">{g.totalMays}</span>
                              {g.stoppedCount > 0 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-normal" title={`${g.stoppedCount} máy có tạm dừng lẻ`}>
                                  {g.stoppedCount} dừng
                                </span>
                              )}
                            </div>
                            {g.hdbtCount > 0 && g.mfCount > 0 ? (
                              <div className="text-[10.5px] text-slate-400">{g.hdbtCount} HĐBT · {g.mfCount} MF</div>
                            ) : g.contracts.length > 1 ? (
                              <div className="text-[10.5px] text-slate-400">{g.contracts.length} kỳ {g.primary.loai_hd}</div>
                            ) : null}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {g.trangThai === 'ket_thuc' ? (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-normal bg-slate-100 text-slate-500 border border-slate-200">Đã kết thúc</span>
                              ) : st ? (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-normal border ${st.cls}`}
                                  title={g.periods.length > 1 ? `Hết hạn sớm nhất: ${st.label}` : `Hết hạn ${st.label}`}
                                >
                                  {st.note}
                                </span>
                              ) : null}
                              {g.tamHoanTu && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-normal bg-amber-50 text-amber-700 border border-amber-200">
                                  Hoãn {fmtThang(g.tamHoanTu)}{g.tamHoanDen ? `→${fmtThang(g.tamHoanDen)}` : ''}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap" onClick={e => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDcModalContracts(g.contracts)}
                                title="Đối chiếu & In sổ"
                                aria-label="Đối chiếu & In sổ"
                                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-blue-50 text-blue-600 hover:bg-blue-100 border border-blue-200 transition"
                              >
                                <ClipboardCheck className="w-4 h-4" />
                              </button>
                              {isAdmin && (
                                g.contracts.length === 1 ? (
                                  <>
                                    <Button size="sm" variant="outline" onClick={() => setEditModal({ mode: 'edit', hd: g.primary })} className="h-7 px-2.5 text-[11px] font-normal">
                                      Sửa HĐ
                                    </Button>
                                    {g.trangThai === 'hieu_luc' && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setEditModal({ mode: 'renew', hd: g.primary })}
                                        className="h-7 px-2.5 text-[11px] font-normal border-amber-300 text-amber-700 hover:bg-amber-50"
                                        title="Nhân bản danh sách máy sang kỳ HĐ tiếp theo"
                                      >
                                        Tái ký
                                      </Button>
                                    )}
                                  </>
                                ) : isSimplePair ? (
                                  <>
                                    <Button size="sm" variant="outline" onClick={() => setEditModal({ mode: 'edit', hd: g.hdbtContract })} className="h-7 px-2 text-[11px] font-normal">
                                      Sửa HĐBT
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => setEditModal({ mode: 'edit', hd: g.mfContract })} className="h-7 px-2 text-[11px] font-normal border-violet-200 text-violet-700 hover:bg-violet-50">
                                      Sửa MF
                                    </Button>
                                    {g.trangThai === 'hieu_luc' && g.hdbtContract && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setEditModal({ mode: 'renew', hd: g.hdbtContract })}
                                        className="h-7 px-2 text-[11px] font-normal border-amber-300 text-amber-700 hover:bg-amber-50"
                                        title="Tái ký hợp đồng HĐBT sang kỳ tiếp theo"
                                      >
                                        Tái ký
                                      </Button>
                                    )}
                                  </>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setPickerContracts({ tenKhach: g.tenKhach, contracts: g.contracts })}
                                    className="h-7 px-2.5 text-[11px] font-normal"
                                  >
                                    Sửa HĐ ({g.contracts.length})
                                  </Button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </ListFrame>
            </div>
          )}

          {/* ---- CHẾ ĐỘ PHỤ: ĐỐI CHIẾU TỔNG HỢP NĂM DƯƠNG LỊCH ---- */}
          {active === 'doi_chieu' && yearViewOpen && (
            <ListFrame
              paged={!dcLoading && dcFiltered.length > 0 ? dcPaged : undefined}
              unit="máy"
              toolbar={
                <div className="flex flex-wrap items-end gap-3 w-full">
                  <Button variant="outline" onClick={() => setYearViewOpen(false)} className="h-9 px-3 text-xs">
                    ← Quay lại Danh sách Hợp đồng
                  </Button>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Năm</label>
                    <Input value={dcNam} onChange={e => setDcNam(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} className="bg-white w-24 h-9 text-xs" />
                  </div>
                  <div className="flex-1 min-w-[200px]">
                    <SearchInput value={dcQ} onChange={setDcQ} placeholder="Tìm tên khách / cụm / mã máy / model…" className="w-full" />
                  </div>
                  <Button variant="outline" onClick={exportDoiChieuNamExcel} disabled={dcLoading || dcFiltered.length === 0} className="h-9 px-3 gap-1.5 text-xs">
                    <Download className="w-4 h-4" /> Xuất Excel năm {dcNam}
                  </Button>
                  <Button variant="outline" onClick={() => { setBatchHdTu(''); setBatchHdDen(''); setBatchDlg(true) }} disabled={dcLoading || batchBusy || dcFiltered.length === 0} className="h-9 px-3 gap-1.5 text-xs">
                    <Printer className="w-4 h-4" /> In sổ ({dcFiltered.length})
                  </Button>
                </div>
              }
            >
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-semibold uppercase border-b border-slate-200">
                  <tr>
                    <th onClick={() => handleDcSort('ma_may')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100">Mã máy</th>
                    <th onClick={() => handleDcSort('khach')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100">Khách hàng</th>
                    <th onClick={() => handleDcSort('model')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100">Model</th>
                    <th onClick={() => handleDcSort('het_han')} className="px-3 py-2.5 cursor-pointer hover:bg-slate-100">Hết hạn</th>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (<th key={m} className="px-1 py-2.5 text-center w-7">T{m}</th>))}
                    <th onClick={() => handleDcSort('theo_hd')} className="px-2 py-2.5 text-center cursor-pointer">HĐ</th>
                    <th onClick={() => handleDcSort('da_lam')} className="px-2 py-2.5 text-center cursor-pointer">Làm</th>
                    <th onClick={() => handleDcSort('thieu')} className="px-2 py-2.5 text-center cursor-pointer">Thiếu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dcLoading ? (
                    <TableLoading colSpan={19} label={`Đang tải dữ liệu năm ${dcNam}…`} />
                  ) : dcFiltered.length === 0 ? (
                    <tr><td colSpan={19} className="py-8 text-center text-slate-400">Không có máy HĐBT/MF nào khớp.</td></tr>
                  ) : dcPaged.pageItems.map(r => {
                    const st = hdbtStatus(r.c.ngay_het_han_hdbt || null)
                    return (
                      <tr key={r.c.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono font-normal text-slate-700 whitespace-nowrap">{r.c.ma_may}</td>
                        <td className="px-3 py-2 font-normal text-slate-800">{r.c.ten_khach_hang}</td>
                        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{r.c.model || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {st ? <span className={`px-2 py-0.5 rounded-full text-[11px] font-normal border ${st.cls}`}>{st.label}</span> : '—'}
                        </td>
                        {r.cells.map((cell, i) => (
                          <td key={i} className={`px-1 py-2 text-center font-medium ${cell === CELL_DA_LAM ? 'text-emerald-600' : cell === CELL_THIEU ? 'text-amber-600' : cell === CELL_CHUA_TOI ? 'text-slate-300' : 'text-slate-400'}`}>{cell}</td>
                        ))}
                        <td className="px-2 py-2 text-center">{r.theo_hd}</td>
                        <td className="px-2 py-2 text-center font-normal text-emerald-700">{r.da_lam}</td>
                        <td className={`px-2 py-2 text-center font-normal ${r.thieu > 0 ? 'text-amber-700' : 'text-slate-300'}`}>{r.thieu}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </ListFrame>
          )}
        </div>
      )}

      {/* MODALS */}
      {dcModalContracts && dcModalContracts.length > 0 && (
        <HdbtDoiChieuModal
          contracts={dcModalContracts}
          onClose={() => setDcModalContracts(null)}
          showNotification={showNotification}
        />
      )}

      {pickerContracts && isAdmin && (
        <div className="fixed inset-0 bg-slate-900/50 z-[78] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800">Chọn hợp đồng cần sửa — {pickerContracts.tenKhach}</h3>
              <button onClick={() => setPickerContracts(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {pickerContracts.contracts.map(hd => (
                <div key={hd.id} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] border ${hd.loai_hd === 'MF' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>
                        {hd.loai_hd}
                      </span>
                      <span className="font-mono text-slate-700">{fmtDate(hd.ngay_bat_dau)} → {fmtDate(hd.ngay_ket_thuc)}</span>
                      <span className="text-slate-400">({hd.soct_hdbt_may?.length || 0} máy)</span>
                    </div>
                    {hd.so_hddv && <div className="font-mono text-[11px] text-slate-400 mt-0.5">HĐ {hd.so_hddv}</div>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => { setPickerContracts(null); setEditModal({ mode: 'edit', hd }) }}
                      className="h-7 px-2.5 text-[11px] font-normal"
                    >
                      Sửa HĐ
                    </Button>
                    {hd.trang_thai === 'hieu_luc' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setPickerContracts(null); setEditModal({ mode: 'renew', hd }) }}
                        className="h-7 px-2.5 text-[11px] font-normal border-amber-300 text-amber-700 hover:bg-amber-50"
                      >
                        Tái ký
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end pt-1">
              <Button variant="outline" onClick={() => setPickerContracts(null)} className="h-8 px-4 text-xs">Đóng</Button>
            </div>
          </div>
        </div>
      )}

      {editModal && isAdmin && (
        <HdbtEditModal
          mode={editModal.mode}
          initial={editModal.hd}
          customers={customers}
          clusters={clusters}
          onClose={() => setEditModal(null)}
          onSaved={() => { void fetchContracts(true) }}
          showNotification={showNotification}
          confirm={confirm}
        />
      )}

      {batchDlg && (
        <div className="fixed inset-0 bg-slate-900/50 z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800">In hàng loạt sổ theo dõi máy</h3>
              <button onClick={() => !batchBusy && setBatchDlg(false)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <p className="text-xs text-slate-500">Sẽ dựng <b>{dcFiltered.length}</b> sổ (mỗi máy 2 trang A4 ngang).</p>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Thời hạn hợp đồng — áp cho CẢ loạt (tùy chọn)</label>
              <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                <DateField value={batchHdTu} onChange={setBatchHdTu} heightClass="h-9" className="w-full min-w-0" placeholder="Từ ngày" />
                <span className="text-xs text-slate-400 font-medium shrink-0">đến</span>
                <DateField value={batchHdDen} onChange={setBatchHdDen} heightClass="h-9" className="w-full min-w-0" placeholder="Đến ngày" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setBatchDlg(false)} disabled={batchBusy} className="h-9">Hủy</Button>
              <Button onClick={inHangLoatNam} disabled={batchBusy} className="h-9 gap-1.5">
                <Printer className="w-4 h-4" /> {batchBusy ? 'Đang dựng…' : `In sổ (${dcFiltered.length})`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {confirmNode}
    </div>
  )
}
