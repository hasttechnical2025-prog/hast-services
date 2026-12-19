'use client'
import { useState, useEffect, useCallback } from 'react'
import {
  Users,
  ClipboardList,
  Wallet,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Save,
  Scissors,
  Send,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import BaoGiaEditor, { type BaoGiaRow } from '@/components/BaoGiaEditor'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { CONGNO_TOPIC, JOBS_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { StatCard, StatRow, BoxLoading, SearchInput, fmtDate, fmtMoney, fmtMoneyDec } from '@/ui'
import { INVOICE_MAX_DECIMALS, calcInvoiceTotals, lineMath } from '@/lib/invoice-math'

type CongNoVatTu = {
  id: string
  da_tra: boolean
  ma_hang: string | null
  so_luong: number
  don_gia: number
  vat: number
  don_vi_tinh?: string | null
  ten_hang_hd?: string | null
  ten_hd?: string
  soct_kho_hang?: { ten_hang: string } | null
}

type CongNoTicket = {
  id: string
  ngay: string
  report: string | null
  loai_cong_viec: string | null
  trang_thai_hd: string
  id_khach_hang: string
  soct_khach_hang?: {
    ten_khach_hang: string | null
    dia_chi: string | null
    model: string | null
    ma_khach_cum: string | null
    soct_khach_cum?: {
      ma_khach_hang: string
      ten_khach_hang: string | null
      dia_chi: string | null
    } | null
  } | null
  soct_chi_tiet_vat_tu?: CongNoVatTu[]
}

type CustGroup = {
  id: string
  ten: string
  dia_chi: string
  isCum: boolean
  tickets: CongNoTicket[]
}

type DisplayLine = {
  id: string
  ticketId: string
  ngay: string
  soPhieu: string
  model: string
  maHang: string
  ten: string
  dvt: string
  sl: number
  gia: number
  vat: number
}

const byReport = (a: CongNoTicket, b: CongNoTicket) =>
  String(a.report || '').localeCompare(String(b.report || ''), undefined, { numeric: true })

// Công nợ = nơi CHỌN PHIẾU, ĐỐI CHIẾU, TÁCH DÒNG, XUẤT BẢNG KÊ, LẬP BÁO GIÁ (popup riêng)
// và ĐẨY NGUYÊN BẢN SẠCH SẼ SANG KANBAN (mọi việc chốt giá/chia ngược VAT/áp-lưu mẫu ở 1 nơi duy nhất: Kanban Cột 1).
export function CongNoTool({ showNotification }: { showNotification: (type: 'success' | 'error', msg: string) => void }) {
  const [list, setList] = useState<CongNoTicket[]>([])
  const [loading, setLoading] = useState(true)
  const [selCustId, setSelCustId] = useState<string | null>(null)
  const [selPhieuIds, setSelPhieuIds] = useState<string[]>([])
  const [khSearch, setKhSearch] = useState('')
  const [working, setWorking] = useState(false)
  const [exportingXlsx, setExportingXlsx] = useState(false)

  // Modal tách dòng (tách 1 phần SL sang phiếu con -N ở lại Công nợ)
  const [splitOpen, setSplitOpen] = useState(false)
  const [splitQty, setSplitQty] = useState<Record<string, number>>({})

  // Popup lập Báo giá (.docx) tách biệt hoàn toàn với luồng đẩy Kanban
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [quoteKhTen, setQuoteKhTen] = useState('')
  const [quoteKhDiaChi, setQuoteKhDiaChi] = useState('')
  const [quoteRows, setQuoteRows] = useState<BaoGiaRow[]>([])
  const [quoteTpl, setQuoteTpl] = useState<Record<string, { ten?: string; gia?: number; dvt?: string }>>({})
  const [suggestingQuote, setSuggestingQuote] = useState(false)
  const [savingQuotePrices, setSavingQuotePrices] = useState(false)

  const fetchList = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true)
    try {
      const res = await fetch('/api/admin/cong-no')
      const j = await res.json()
      if (res.ok) setList(j.data || [])
      else showNotification('error', j.error || 'Lỗi tải công nợ')
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setLoading(false)
    }
  }, [showNotification])

  useEffect(() => {
    let active = true
    fetch('/api/admin/cong-no')
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (!active) return
        if (ok) setList(j.data || [])
        else showNotification('error', j.error || 'Lỗi tải công nợ')
      })
      .catch(() => {
        if (active) showNotification('error', 'Lỗi kết nối!')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [showNotification])

  useRealtimeRefetch([CONGNO_TOPIC, JOBS_TOPIC], DATA_EVENT, () => fetchList(false))

  const custs: CustGroup[] = Array.from(
    list
      .reduce((m: Map<string, CustGroup>, t) => {
        const kh = t.soct_khach_hang
        const cum = kh?.soct_khach_cum
        const k = cum && kh?.ma_khach_cum ? `cum:${kh.ma_khach_cum}` : `may:${t.id_khach_hang}`
        if (!m.has(k)) {
          m.set(k, {
            id: k,
            ten: cum ? cum.ten_khach_hang || '—' : kh?.ten_khach_hang || '—',
            dia_chi: cum ? cum.dia_chi || '' : kh?.dia_chi || '',
            isCum: !!cum,
            tickets: [],
          })
        }
        m.get(k)!.tickets.push(t)
        return m
      }, new Map<string, CustGroup>())
      .values()
  ).map(c => ({ ...c, tickets: [...c.tickets].sort(byReport) }))

  const selCust = custs.find(c => c.id === selCustId) || null
  const selTickets = selCust ? selCust.tickets : []
  const chosenTickets = selTickets.filter(t => selPhieuIds.includes(t.id))

  // Danh sách dòng vật tư THẬT theo từng phiếu (không gộp sai mã khác giá, hiện đủ ĐVT & giá thập phân)
  const displayLines: DisplayLine[] = chosenTickets
    .flatMap(t =>
      (t.soct_chi_tiet_vat_tu || [])
        .filter(v => !v.da_tra)
        .map(v => ({
          id: v.id,
          ticketId: t.id,
          ngay: t.ngay || '',
          soPhieu: t.report || '',
          model: t.soct_khach_hang?.model || '',
          maHang: v.ma_hang || '',
          ten: v.ten_hd || v.soct_kho_hang?.ten_hang || v.ma_hang || '',
          dvt: String(v.don_vi_tinh || '').trim() || 'Cái',
          sl: Number(v.so_luong) || 0,
          gia: Number(v.don_gia) || 0,
          vat: Number(v.vat) || 0,
        }))
    )
    .sort((a, b) =>
      a.ngay !== b.ngay
        ? a.ngay.localeCompare(b.ngay)
        : a.soPhieu.localeCompare(b.soPhieu, undefined, { numeric: true })
    )

  const totals = calcInvoiceTotals(
    displayLines.map(l => ({ so_luong: l.sl, don_gia: l.gia, vat: l.vat }))
  )
  const zeroPriceLines = displayLines.filter(l => l.gia <= 0).length

  const toggleSel = (c: CustGroup) => {
    if (selCustId === c.id) {
      setSelCustId(null)
      setSelPhieuIds([])
    } else {
      setSelCustId(c.id)
      setSelPhieuIds(c.tickets.map(t => t.id))
    }
  }

  const togglePhieu = (id: string) =>
    setSelPhieuIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))

  // Xuất Excel bảng kê công nợ chi tiết theo từng dòng/ngày/số phiếu/model
  const exportBangKe = async () => {
    if (displayLines.length === 0) {
      return showNotification('error', 'Không có dòng vật tư để xuất (chọn phiếu ở trên).')
    }
    setExportingXlsx(true)
    try {
      const mod = await import('exceljs')
      const ExcelJS = mod.default ?? mod
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('Bảng kê lẻ')
      ws.addRow([
        'TT',
        'Ngày',
        'Tên hàng',
        'Mã hàng',
        'Số phiếu',
        'Model',
        'Số lượng',
        'Đơn giá',
        'Thành tiền trước thuế',
        'Thuế VAT',
        'Thành tiền (đã VAT)',
        'Ghi chú',
      ])
      const toDate = (s: string) => {
        const [y, m, d] = String(s).split('-').map(Number)
        return y && m && d ? new Date(Date.UTC(y, m - 1, d)) : null
      }
      let tongSau = 0
      displayLines.forEach((l, i) => {
        const m = lineMath(l.sl, l.gia, l.vat)
        tongSau += m.tong
        ws.addRow([
          i + 1,
          toDate(l.ngay),
          l.ten,
          l.maHang,
          l.soPhieu,
          l.model,
          l.sl,
          l.gia,
          m.thanhTien,
          m.tienThue,
          m.tong,
          '',
        ])
      })
      const totalIdx = ws.rowCount + 1
      ws.addRow(['Tổng cộng:', '', '', '', '', '', '', '', '', '', tongSau, ''])
      ws.mergeCells(totalIdx, 1, totalIdx, 10)
      ws.getRow(totalIdx).font = { bold: true }
      ws.getCell(totalIdx, 1).alignment = { horizontal: 'right' }
      ws.getRow(1).font = { bold: true }
      ws.views = [{ state: 'frozen', ySplit: 1 }]
      ws.getColumn(8).numFmt = '#,##0.#####'
      ;[9, 10, 11].forEach(c => {
        ws.getColumn(c).numFmt = '#,##0'
      })
      ws.getColumn(2).numFmt = 'dd/mm/yyyy'
      ;[5, 12, 34, 14, 10, 16, 8, 16, 18, 12, 18, 16].forEach((w, idx) => {
        ws.getColumn(idx + 1).width = w
      })
      const buf = await wb.xlsx.writeBuffer()
      const url = URL.createObjectURL(
        new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      )
      const a = document.createElement('a')
      const ascii =
        (selCust?.ten || 'khach')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'D')
          .replace(/[^A-Za-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'khach'
      a.href = url
      a.download = `Bang-ke-cong-no_${ascii}_${new Date().toISOString().slice(0, 10)}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      showNotification('success', `Đã xuất bảng kê công nợ (${displayLines.length} dòng).`)
    } catch {
      showNotification('error', 'Lỗi xuất Excel')
    } finally {
      setExportingXlsx(false)
    }
  }

  // Đẩy NGUYÊN BẢN sạch sẽ sang Kanban Cột 1 (KHÔNG gửi line_edits ghi đè đơn giá / ĐVT).
  // Server tự chụp vat_tu_goc để có thể hoàn tác / khôi phục khi Thu hồi.
  const pushKanban = async () => {
    const ids = chosenTickets.map(t => t.id)
    if (ids.length === 0) return showNotification('error', 'Chưa chọn phiếu nào để đẩy.')
    setWorking(true)
    try {
      const res = await fetch('/api/admin/cong-no', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, trang_thai_hd: 'Chờ xuất HĐ' }),
      })
      if (res.ok) {
        showNotification('success', `Đã đẩy ${ids.length} phiếu sang Kanban (Cột 1 · Chờ lên hóa đơn).`)
        setSelCustId(null)
        setSelPhieuIds([])
        fetchList()
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Lỗi đẩy Kanban')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setWorking(false)
    }
  }

  // Đánh dấu "Đã báo giá" (gọi từ trong popup Báo giá)
  const markQuoted = async () => {
    const ids = chosenTickets.map(t => t.id)
    if (ids.length === 0) return showNotification('error', 'Không có phiếu nào đang chọn.')
    setWorking(true)
    try {
      const res = await fetch('/api/admin/cong-no', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, trang_thai_hd: 'Đã báo giá' }),
      })
      if (res.ok) {
        showNotification('success', `Đã đánh dấu ${ids.length} phiếu → Đã báo giá.`)
        setQuoteOpen(false)
        fetchList()
      } else {
        const j = await res.json().catch(() => ({}))
        showNotification('error', j.error || 'Lỗi cập nhật trạng thái')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setWorking(false)
    }
  }

  // Mở popup lập Báo giá (.docx) — gộp theo (mã hàng + đơn giá), giữ lineIds để tùy chọn "Lưu giá vào phiếu"
  const openQuoteModal = () => {
    if (!selCust || chosenTickets.length === 0) {
      return showNotification('error', 'Chọn ít nhất 1 phiếu để lập báo giá.')
    }
    const grouped = new Map<string, BaoGiaRow & { _reports: Set<string> }>()
    for (const l of displayLines) {
      const roundedPrice = Math.round(l.gia)
      const k = l.maHang ? `${l.maHang}_${roundedPrice}` : `ten:${l.ten}_${roundedPrice}`
      const existing = grouped.get(k)
      if (!existing) {
        grouped.set(k, {
          ten: l.ten,
          dvt: l.dvt,
          sl: l.sl,
          gia: roundedPrice,
          vat: l.vat,
          gc: '',
          soPhieu: l.soPhieu,
          srcIds: [l.ticketId],
          lineIds: [l.id],
          maHang: l.maHang,
          _reports: new Set(l.soPhieu ? [l.soPhieu] : []),
        })
      } else {
        existing.sl += l.sl
        if (existing.srcIds && !existing.srcIds.includes(l.ticketId)) existing.srcIds.push(l.ticketId)
        if (existing.lineIds) existing.lineIds.push(l.id)
        if (l.soPhieu) existing._reports.add(l.soPhieu)
        if (existing.soPhieu !== l.soPhieu) existing.soPhieu = 'nhiều'
      }
    }
    const built: BaoGiaRow[] = [...grouped.values()].map(({ _reports, ...rest }) => ({
      ...rest,
      soPhieuList: [..._reports].join(', '),
    }))
    setQuoteKhTen(selCust.ten)
    setQuoteKhDiaChi(selCust.dia_chi)
    setQuoteRows(built)
    setQuoteTpl({})
    setQuoteOpen(true)
    // Tải sẵn mẫu đã lưu của khách này (nếu có) để bật nút "Áp mẫu khách" trong popup
    fetch(`/api/admin/ten-hang-rieng?scope_key=${encodeURIComponent(selCust.id)}`)
      .then(r => r.json())
      .then(j => {
        const m: Record<string, { ten?: string; gia?: number; dvt?: string }> = {}
        for (const r of (j.data || []) as { ma_hang: string; ten_hang?: string | null; don_gia?: number | null; don_vi_tinh?: string | null }[]) {
          m[r.ma_hang] = {
            ten: r.ten_hang ?? undefined,
            gia: r.don_gia == null ? undefined : Math.round(Number(r.don_gia)),
            dvt: r.don_vi_tinh ?? undefined,
          }
        }
        setQuoteTpl(m)
      })
      .catch(() => setQuoteTpl({}))
  }

  const hasQuoteTpl = Object.keys(quoteTpl).length > 0

  const applyQuoteTemplate = () => {
    if (!hasQuoteTpl) return
    let matched = 0
    setQuoteRows(prev =>
      prev.map(r => {
        const t = r.maHang ? quoteTpl[r.maHang] : undefined
        if (!t) return r
        matched++
        return {
          ...r,
          ten: t.ten ?? r.ten,
          gia: t.gia != null ? t.gia : r.gia,
          dvt: t.dvt ?? r.dvt,
        }
      })
    )
    showNotification('success', matched > 0 ? `Đã áp mẫu khách cho ${matched} dòng.` : 'Không có mã hàng nào khớp mẫu đã lưu.')
  }

  const suggestQuotePrices = async () => {
    const targetCodes = [...new Set(quoteRows.filter(r => r.maHang && (Number(r.gia) || 0) <= 0).map(r => r.maHang as string))]
    if (targetCodes.length === 0) {
      return showNotification('success', 'Các dòng có mã hàng đều đã có đơn giá.')
    }
    setSuggestingQuote(true)
    try {
      const res = await fetch(`/api/admin/bao-gia?ma_hang=${encodeURIComponent(targetCodes.join(','))}`)
      const j = await res.json()
      if (!res.ok) {
        showNotification('error', j.error || 'Lỗi tra giá gần nhất')
        return
      }
      const priceMap = (j.data || {}) as Record<string, { don_gia: number; vat: number }>
      let filled = 0
      setQuoteRows(prev =>
        prev.map(r => {
          if (!r.maHang || (Number(r.gia) || 0) > 0) return r
          const s = priceMap[r.maHang]
          if (!s || !(Number(s.don_gia) > 0)) return r
          filled++
          return { ...r, gia: Math.round(Number(s.don_gia)), vat: Number(s.vat) || r.vat }
        })
      )
      showNotification(
        filled > 0 ? 'success' : 'error',
        filled > 0 ? `Đã gợi ý giá bán gần nhất cho ${filled} dòng.` : 'Chưa tìm thấy lịch sử giá bán cho các mã đang 0đ.'
      )
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSuggestingQuote(false)
    }
  }

  // Lưu tùy chọn đơn giá / VAT / ĐVT đã nhập trong popup Báo giá xuống các phiếu Công nợ (không đổi trạng thái)
  const saveQuotePricesToTickets = async () => {
    const ids = chosenTickets.map(t => t.id)
    const line_edits = quoteRows
      .filter(r => Array.isArray(r.lineIds) && r.lineIds.length > 0 && (Number(r.gia) || 0) > 0)
      .flatMap(r =>
        (r.lineIds || []).map(lid => ({
          line_id: lid,
          don_gia: Number(r.gia) || 0,
          vat: Number(r.vat) || 0,
          don_vi_tinh: (r.dvt || '').trim() || 'Cái',
        }))
      )
    if (ids.length === 0 || line_edits.length === 0) {
      return showNotification('error', 'Chưa có dòng nào có đơn giá (> 0) để lưu vào phiếu.')
    }
    setSavingQuotePrices(true)
    try {
      const res = await fetch('/api/admin/cong-no', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'luu_gia', ids, line_edits }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) {
        showNotification('success', `Đã lưu đơn giá cho ${j.saved ?? line_edits.length} dòng vào phiếu Công nợ.`)
        await fetchList(false)
      } else {
        showNotification('error', j.error || 'Lỗi lưu giá vào phiếu')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSavingQuotePrices(false)
    }
  }

  // Tách dòng lên HĐ (chỉ các phiếu đang chọn có >=2 dòng hoặc có dòng SL >= 2)
  const splitTickets = chosenTickets
    .map(t => ({
      t,
      lines: (t.soct_chi_tiet_vat_tu || []).filter(v => !v.da_tra),
    }))
    .filter(x => x.lines.length >= 1 && (x.lines.length >= 2 || x.lines.some(l => (Number(l.so_luong) || 0) >= 2)))
    .sort((a, b) => byReport(a.t, b.t))

  const openSplit = () => {
    const init: Record<string, number> = {}
    for (const { lines } of splitTickets) {
      for (const l of lines) init[l.id] = Number(l.so_luong) || 0
    }
    setSplitQty(init)
    setSplitOpen(true)
  }

  const doSplit = async () => {
    const jobs = splitTickets
      .map(({ t, lines }) => {
        const linesReq = lines.map(l => ({
          line_id: l.id,
          keep_qty: Math.max(0, Math.min(Number(l.so_luong) || 0, splitQty[l.id] ?? (Number(l.so_luong) || 0))),
        }))
        const totalAll = lines.reduce((s, l) => s + (Number(l.so_luong) || 0), 0)
        const keptAll = linesReq.reduce((s, x) => s + x.keep_qty, 0)
        return { id: t.id, report: t.report, lines: linesReq, moved: totalAll - keptAll, kept: keptAll }
      })
      .filter(j => j.moved > 0 && j.kept > 0)
    if (jobs.length === 0) {
      return showNotification('error', 'Chưa có phiếu nào cần tách (giảm SL lên HĐ ở dòng muốn để lại, và giữ ≥1 để lên HĐ).')
    }
    setWorking(true)
    try {
      let ok = 0
      for (const j of jobs) {
        const res = await fetch('/api/admin/cong-viec/tach-hoa-don', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id_goc: j.id, lines: j.lines }),
        })
        if (res.ok) ok++
        else {
          const e = await res.json().catch(() => ({}))
          showNotification('error', `Phiếu ${j.report}: ${e.error || 'lỗi tách'}`)
        }
      }
      if (ok > 0) showNotification('success', `Đã tách ${ok} phiếu. Phần còn lại nằm ở Công nợ (số phiếu -N).`)
      setSplitOpen(false)
      setSelCustId(null)
      setSelPhieuIds([])
      fetchList()
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setWorking(false)
    }
  }

  const tongTien = list.reduce(
    (s, t) =>
      s +
      (t.soct_chi_tiet_vat_tu || [])
        .filter(v => !v.da_tra)
        .reduce((a, v) => a + (Number(v.don_gia) || 0) * (Number(v.so_luong) || 0), 0),
    0
  )

  return (
    <div className="space-y-6">
      <StatRow>
        <StatCard label="Khách có công nợ" value={custs.length.toLocaleString('vi-VN')} sub="chưa lên hóa đơn" icon={Users} tone="blue" />
        <StatCard label="Phiếu chưa HĐ" value={list.length.toLocaleString('vi-VN')} sub="có số phiếu" icon={ClipboardList} tone="amber" />
        <StatCard label="Tổng tiền (chưa VAT)" value={`${fmtMoney(tongTien)} đ`} sub="giá gốc vật tư" icon={Wallet} tone="indigo" />
      </StatRow>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm font-semibold text-slate-600">Chọn khách hàng (chọn 1 khách)</label>
          <span className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-semibold">
            {selCust ? 1 : 0} chọn · {selTickets.length} phiếu
          </span>
          <SearchInput value={khSearch} onChange={setKhSearch} placeholder="Tìm tên khách..." className="w-full sm:w-64 ml-auto" />
        </div>
        <div className="bg-white border border-slate-200 rounded-lg max-h-[420px] overflow-y-auto divide-y divide-slate-100">
          {custs.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-4">Không có công nợ.</p>
          ) : (
            custs
              .filter(c => !khSearch || c.ten.toLowerCase().includes(khSearch.trim().toLowerCase()))
              .map(c => (
                <label key={c.id} className="flex items-start gap-3 px-3 py-2.5 hover:bg-slate-50 cursor-pointer text-sm">
                  <input
                    type="radio"
                    name="congno-diemmay"
                    checked={selCustId === c.id}
                    onChange={() => {}}
                    onClick={() => toggleSel(c)}
                    className="w-4 h-4 accent-blue-600 mt-0.5 shrink-0"
                  />
                  <div className="w-56 sm:w-72 shrink-0">
                    <span className="t1 font-medium text-slate-700 leading-snug">{c.ten}</span>
                    {c.isCum && (
                      <span className="ml-1.5 px-1.5 py-[1px] t3 font-semibold bg-violet-50 text-violet-700 border border-violet-200 rounded whitespace-nowrap">
                        cụm · {new Set(c.tickets.map(t => t.id_khach_hang)).size} máy
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 t2 text-slate-400 leading-relaxed">
                    <span className="font-semibold text-slate-500">{c.tickets.length} phiếu</span>
                    <span className="text-slate-300"> · </span>
                    {c.tickets.map((t, idx) => (
                      <span key={t.id} className="whitespace-nowrap">
                        {idx > 0 && <span className="text-slate-300">, </span>}
                        <span className={t.trang_thai_hd === 'Đã báo giá' ? 'text-blue-600 font-semibold' : ''}>
                          {t.report}
                        </span>
                        {t.trang_thai_hd === 'Đã báo giá' && (
                          <span className="ml-1 px-1 py-[1px] text-[9px] font-bold bg-blue-50 text-blue-700 border border-blue-200 rounded relative -top-0.5">
                            Đã BG
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </label>
              ))
          )}
        </div>
      </div>

      {loading && list.length === 0 ? (
        <BoxLoading label="Đang tải công nợ..." className="py-6" />
      ) : !selCust ? (
        <p className="text-sm text-slate-400 text-center py-6">
          Chọn một khách hàng ở trên để đối chiếu phiếu, lập báo giá hoặc đẩy sang Kanban.
        </p>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Header khách hàng + thanh chọn phiếu đẩy Kanban */}
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-800">{selCust.ten}</div>
                {selCust.dia_chi && <div className="text-xs text-slate-500 mt-0.5">{selCust.dia_chi}</div>}
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  onClick={openSplit}
                  disabled={working || splitTickets.length === 0}
                  className="h-9 text-xs gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 disabled:opacity-45"
                  title={
                    splitTickets.length > 0
                      ? 'Tách 1 phần SL / dòng sang phiếu con (-N) ở lại Công nợ'
                      : 'Chỉ tách được khi có phiếu từ 2 dòng hàng hoặc SL ≥ 2 (muốn bỏ cả phiếu, bỏ tick ở thanh Chọn phiếu)'
                  }
                >
                  <Scissors className="w-3.5 h-3.5" /> Tách vật tư
                </Button>
                <Button
                  variant="outline"
                  onClick={exportBangKe}
                  disabled={exportingXlsx || displayLines.length === 0}
                  className="h-9 text-xs gap-1.5"
                  title="Xuất Excel bảng kê công nợ chi tiết theo từng ngày/số phiếu/model"
                >
                  <FileSpreadsheet className={`w-3.5 h-3.5 ${exportingXlsx ? 'animate-pulse' : ''}`} />
                  Xuất bảng kê công nợ
                </Button>
                <Button
                  variant="outline"
                  onClick={openQuoteModal}
                  disabled={chosenTickets.length === 0}
                  className="h-9 text-xs gap-1.5 border-blue-300 bg-blue-50/50 text-blue-700 hover:bg-blue-50 font-semibold"
                  title="Mở bảng nhập đơn giá, gợi ý giá, % cạnh tranh và xuất báo giá (.docx)"
                >
                  <FileText className="w-3.5 h-3.5" /> Lập báo giá (.docx)
                </Button>
              </div>
            </div>

            {selTickets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70">
                <span className="text-xs font-semibold text-slate-500 mr-1">
                  Chọn phiếu ({chosenTickets.length}/{selTickets.length}):
                </span>
                {selTickets.map(t => {
                  const on = selPhieuIds.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      onClick={() => togglePhieu(t.id)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono rounded-full border transition ${
                        on
                          ? 'bg-blue-50 text-blue-700 border-blue-300'
                          : 'bg-white text-slate-400 border-slate-200 line-through'
                      }`}
                      title={on ? 'Đang chọn — bấm để bỏ' : 'Đã bỏ — bấm để chọn lại'}
                    >
                      <span
                        className={`w-3 h-3 rounded-sm border flex items-center justify-center ${
                          on ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'
                        }`}
                      >
                        {on ? '✓' : ''}
                      </span>
                      {t.report || t.id.slice(0, 6)}
                    </button>
                  )
                })}
                <div className="ml-auto flex gap-1.5">
                  <button
                    onClick={() => setSelPhieuIds(selTickets.map(t => t.id))}
                    className="t2 text-blue-600 hover:underline px-1"
                  >
                    Chọn tất
                  </button>
                  <button
                    onClick={() => setSelPhieuIds([])}
                    className="t2 text-slate-400 hover:underline px-1"
                  >
                    Bỏ tất
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bảng đối chiếu chỉ đọc theo từng dòng thật (không gộp sai mã, giữ nguyên giá gốc) */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 min-w-[740px]">
              <thead className="bg-slate-50 text-slate-500 font-semibold uppercase tracking-wide border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5 text-center w-10">TT</th>
                  <th className="px-2.5 py-2.5 w-24">Ngày</th>
                  <th className="px-2.5 py-2.5 w-24">Số phiếu</th>
                  <th className="px-3 py-2.5">Tên hàng hóa</th>
                  <th className="px-2.5 py-2.5 text-center w-16">ĐVT</th>
                  <th className="px-2.5 py-2.5 text-center w-14">SL</th>
                  <th className="px-3 py-2.5 text-right w-32">Đơn giá</th>
                  <th className="px-2.5 py-2.5 text-center w-14">VAT</th>
                  <th className="px-3 py-2.5 text-right w-32">Thành tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {displayLines.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-slate-400 italic">
                      Chưa chọn phiếu nào (hoặc phiếu đã chọn không có vật tư). Tick phiếu ở trên.
                    </td>
                  </tr>
                ) : (
                  displayLines.map((l, idx) => {
                    const m = lineMath(l.sl, l.gia, l.vat)
                    const isZero = l.gia <= 0
                    return (
                      <tr key={l.id} className={isZero ? 'bg-amber-50/35 hover:bg-amber-50/60' : 'hover:bg-slate-50/60'}>
                        <td className="px-3 py-2 text-center text-slate-400">{idx + 1}</td>
                        <td className="px-2.5 py-2 font-mono text-slate-500 whitespace-nowrap">{fmtDate(l.ngay)}</td>
                        <td className="px-2.5 py-2 font-mono text-slate-600 whitespace-nowrap">{l.soPhieu || '—'}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-800">{l.ten}</div>
                          {l.maHang && <div className="t3 text-slate-400 font-mono">Mã: {l.maHang}</div>}
                        </td>
                        <td className="px-2.5 py-2 text-center text-slate-500">{l.dvt}</td>
                        <td className="px-2.5 py-2 text-center font-semibold">{l.sl}</td>
                        <td className={`px-3 py-2 text-right font-mono ${isZero ? 'text-amber-700 font-semibold' : ''}`}>
                          {isZero ? '0 (chưa có giá)' : fmtMoneyDec(l.gia, INVOICE_MAX_DECIMALS)}
                        </td>
                        <td className="px-2.5 py-2 text-center font-mono">{l.vat}%</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-800">
                          {fmtMoney(m.thanhTien)}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Footer tổng tiền + nút đẩy Kanban */}
          <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
                <span>
                  Cộng trước VAT: <b className="font-mono text-slate-800">{fmtMoney(totals.truocVat)} đ</b>
                </span>
                <span>
                  Thuế VAT: <b className="font-mono text-slate-800">{fmtMoney(totals.tienVat)} đ</b>
                </span>
                <span>
                  Tổng cộng: <b className="font-mono text-blue-700 text-sm">{fmtMoney(totals.tong)} đ</b>
                </span>
              </div>
              <p className="t3 text-slate-400">
                Mọi thao tác sửa giá, chia ngược VAT, đổi tên/ĐVT, áp mẫu khách thực hiện tập trung tại <b>Kanban Cột 1</b> sau khi đẩy.
                {zeroPriceLines > 0 && (
                  <span className="text-amber-700 ml-1 font-medium">
                    ({zeroPriceLines} dòng đang giá 0đ — bạn có thể nhập giá sau khi đẩy sang Kanban.)
                  </span>
                )}
              </p>
            </div>
            <Button
              onClick={pushKanban}
              disabled={working || chosenTickets.length === 0}
              className="h-9 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold gap-1.5 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              {working ? 'Đang đẩy…' : `Đẩy sang Kế toán (Kanban) (${chosenTickets.length} phiếu)`}
            </Button>
          </div>
        </div>
      )}

      {/* POPUP LẬP BÁO GIÁ (.docx) TÁCH BIỆT HOÀN TOÀN VỚI LUỒNG ĐẨY KANBAN */}
      {quoteOpen && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-3 sm:p-4">
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-800 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-blue-600" /> Lập báo giá (.docx)
                </h3>
                <p className="t3 text-slate-500 mt-0.5">
                  Nhập đơn giá, áp mẫu khách hoặc gợi ý giá gần nhất rồi xuất báo giá (.docx) — chỉ ghi giá vào phiếu khi bạn bấm <b>Lưu giá vào phiếu</b>.
                </p>
              </div>
              <button
                onClick={() => setQuoteOpen(false)}
                aria-label="Đóng"
                className="text-slate-400 hover:text-slate-600 text-lg leading-none px-1"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <BaoGiaEditor
                rows={quoteRows}
                onRowsChange={setQuoteRows}
                showSoPhieu
                phieuChips={false}
                khachHang={quoteKhTen}
                onKhachHangChange={setQuoteKhTen}
                diaChi={quoteKhDiaChi}
                onDiaChiChange={setQuoteKhDiaChi}
                showNotification={showNotification}
                canExport={quoteRows.length > 0}
                allowAddRow
                emptyText="Chưa có dòng báo giá nào."
                rightToolbarExtra={
                  <>
                    <Button
                      variant="outline"
                      onClick={applyQuoteTemplate}
                      disabled={!hasQuoteTpl}
                      title={hasQuoteTpl ? 'Điền tên / ĐVT / đơn giá đã lưu của khách này' : 'Khách này chưa có mẫu đã lưu'}
                      className="h-9 text-xs gap-1.5 border-amber-300 text-amber-700 hover:bg-amber-50 disabled:opacity-45"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Áp mẫu khách
                    </Button>
                    <Button
                      variant="outline"
                      onClick={suggestQuotePrices}
                      disabled={suggestingQuote}
                      title="Tự điền đơn giá bán gần nhất (từ lịch sử phiếu) cho các dòng đang 0đ"
                      className="h-9 text-xs gap-1.5"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${suggestingQuote ? 'animate-pulse' : ''}`} />
                      {suggestingQuote ? 'Đang tra…' : 'Gợi ý giá gần nhất'}
                    </Button>
                  </>
                }
                footerExtra={
                  <>
                    <Button variant="outline" onClick={() => setQuoteOpen(false)} className="h-9 text-xs">
                      Đóng
                    </Button>
                    <Button
                      variant="outline"
                      onClick={saveQuotePricesToTickets}
                      disabled={savingQuotePrices || working}
                      className="h-9 text-xs gap-1.5 border-blue-300 text-blue-700 hover:bg-blue-50"
                      title="Lưu đơn giá / VAT / ĐVT đã nhập vào phiếu Công nợ (để dùng cho Bảng kê & đẩy Kanban sau)"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingQuotePrices ? 'Đang lưu…' : 'Lưu giá vào phiếu'}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={markQuoted}
                      disabled={working || savingQuotePrices}
                      className="h-9 text-xs gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                      title="Đánh dấu các phiếu đang chọn là Đã báo giá"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Đánh dấu Đã báo giá
                    </Button>
                  </>
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* MODAL TÁCH HÓA ĐƠN */}
      {splitOpen && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="p-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-1.5">✂ Tách vật tư lên hóa đơn</h3>
              <button onClick={() => setSplitOpen(false)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>
            <div className="p-4 overflow-y-auto space-y-4">
              <p className="text-xs text-slate-500 bg-blue-50 border border-blue-100 rounded px-3 py-2">
                Nhập <b>SL lên HĐ</b> cho từng dòng (mặc định = đủ SL → lên hết). Phần <b>dư</b> (SL − lên HĐ) sẽ <b>tách sang phiếu con</b> (số phiếu <b>-N</b>), ở lại Công nợ để lên HĐ kỳ sau. Đặt <b>0</b> = tách cả dòng.
              </p>
              {splitTickets.map(({ t, lines }) => {
                const totalAll = lines.reduce((s, l) => s + (Number(l.so_luong) || 0), 0)
                const keptAll = lines.reduce(
                  (s, l) => s + Math.max(0, Math.min(Number(l.so_luong) || 0, splitQty[l.id] ?? (Number(l.so_luong) || 0))),
                  0
                )
                const movedAll = totalAll - keptAll
                return (
                  <div key={t.id} className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                      <span className="t1 font-semibold text-slate-700">Phiếu {t.report}</span>
                      <span className="t2 text-slate-500">
                        Lên HĐ: SL {keptAll} ·{' '}
                        {movedAll > 0 ? <span className="text-amber-700 font-semibold">tách SL {movedAll}</span> : 'không tách'}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-50">
                      {lines.map(l => {
                        const ten = l.ten_hang_hd || l.soct_kho_hang?.ten_hang || l.ma_hang || '—'
                        const total = Number(l.so_luong) || 0
                        const keep = Math.max(0, Math.min(total, splitQty[l.id] ?? total))
                        const move = total - keep
                        return (
                          <div key={l.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                            <span className="flex-1 min-w-0 truncate text-slate-700" title={ten}>
                              {ten}
                            </span>
                            <span className="text-xs text-slate-400 shrink-0">SL {total}</span>
                            <label className="flex items-center gap-1 shrink-0">
                              <span className="t2 text-slate-500">lên HĐ</span>
                              <input
                                type="number"
                                min={0}
                                max={total}
                                value={keep}
                                onChange={e => {
                                  const n = Math.max(0, Math.min(total, Math.floor(Number(e.target.value) || 0)))
                                  setSplitQty(prev => ({ ...prev, [l.id]: n }))
                                }}
                                className="w-16 h-8 px-2 rounded border border-slate-200 text-sm text-right bg-white"
                              />
                            </label>
                            <span className={`t2 shrink-0 w-20 text-right ${move > 0 ? 'text-amber-700 font-semibold' : 'text-slate-300'}`}>
                              {move > 0 ? `tách ${move}` : '—'}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSplitOpen(false)} disabled={working} className="h-9">
                Hủy
              </Button>
              <Button onClick={doSplit} disabled={working} className="h-9 bg-amber-600 hover:bg-amber-700">
                {working ? 'Đang tách...' : 'Xác nhận tách'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
