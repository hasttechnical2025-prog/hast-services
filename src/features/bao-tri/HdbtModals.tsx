'use client'
import { useEffect, useMemo, useState } from 'react'
import { Download, Printer, Plus, Trash2, X, PauseCircle, CalendarClock, RefreshCw, ChevronUp, ChevronDown, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import MonthField from '@/components/MonthField'
import { ClusterCombobox } from '@/components/ClusterCombobox'
import { printSoTheoDoiBatch, SoTheoDoiBatchDialog, type MayInfo, type SoTheoDoiBatchOverride } from '@/components/SoTheoDoiPrint'
import { exportRowsToExcel } from '@/lib/excel'
import {
  CELL_CHUA_CO, CELL_CHUA_TOI, CELL_DA_LAM, CELL_NGUNG, CELL_THIEU,
  coBaoTriThang, currentYmVN, doiChieuKy, fmtThang, fmtThangShort,
  formatThangBaoTri, moTaLichBaoTri, monthsInRange, nextContractPeriod,
  parseThangBaoTri, periodFromSignDate, addDaysIso, todayIsoVN,
} from '@/lib/bao-tri'
import { isSameDirtyValue, normDirtyText } from '@/lib/dirty-state'
import { fmtDate, normVi, SearchInput } from '@/ui'
import {
  getContractName, unwrapKhach,
  type BaoTriRecord, type ClusterOption, type CustomerRef, type HdbtContract,
} from './types'

type Notify = (type: 'success' | 'error', msg: string) => void

function ModalSortIcon({ active, asc }: { active: boolean; asc: boolean }) {
  if (!active) return null
  return asc ? <ChevronUp className="w-3 h-3 text-blue-600 inline" /> : <ChevronDown className="w-3 h-3 text-blue-600 inline" />
}

// ==================== MODAL 1: ĐỐI CHIẾU KỲ VẮT NĂM & IN SỔ (GỘP TOÀN BỘ HĐBT + MF CÙNG KHÁCH CỤM) ====================
export function HdbtDoiChieuModal({
  contracts,
  onClose,
  showNotification,
}: {
  contracts: HdbtContract[]
  onClose: () => void
  showNotification: Notify
}) {
  const primary = contracts.find(c => c.loai_hd === 'HĐBT') || contracts[0]
  const uniquePeriods = useMemo(() => {
    const map = new Map<string, { ngayBatDau: string; ngayKetThuc: string; months: string[] }>()
    for (const c of contracts) {
      const k = `${c.ngay_bat_dau}|${c.ngay_ket_thuc}`
      if (!map.has(k)) {
        map.set(k, {
          ngayBatDau: c.ngay_bat_dau,
          ngayKetThuc: c.ngay_ket_thuc,
          months: monthsInRange(c.ngay_bat_dau, c.ngay_ket_thuc),
        })
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => a.ngayBatDau.localeCompare(b.ngayBatDau) || a.ngayKetThuc.localeCompare(b.ngayKetThuc)
    )
  }, [contracts])
  const hasMultiplePeriods = uniquePeriods.length > 1

  const months = useMemo(() => {
    const set = new Set<string>()
    for (const p of uniquePeriods) {
      for (const m of p.months) set.add(m)
    }
    return Array.from(set).sort()
  }, [uniquePeriods])
  const [records, setRecords] = useState<BaoTriRecord[]>([])
  const [loading, setLoading] = useState(() => months.length > 0)
  const [printing, setPrinting] = useState(false)
  const [printDlgOpen, setPrintDlgOpen] = useState(false)
  const [loaiFilter, setLoaiFilter] = useState<'all' | 'HĐBT' | 'MF'>('all')
  const [sortField, setSortField] = useState<'ma_may' | 'loai_hd' | 'ky' | 'model' | 'lich' | 'theo_hd' | 'da_lam' | 'thieu'>('ma_may')
  const [sortAsc, setSortAsc] = useState(true)

  const handleSort = (f: typeof sortField) => {
    if (sortField === f) setSortAsc(v => !v)
    else { setSortField(f); setSortAsc(true) }
  }

  useEffect(() => {
    if (months.length === 0) return
    let active = true
    const tu = months[0]
    const den = months[months.length - 1]
    fetch(`/api/admin/bao-tri?tu_thang=${tu}&den_thang=${den}`)
      .then(r => r.json())
      .then(j => {
        if (active) setRecords(j.data || [])
      })
      .catch(() => {
        if (active) showNotification('error', 'Không tải được dữ liệu bảo trì của kỳ này')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [months, showNotification])

  // Map ma_may (lower) -> thang_nam -> record (để hiển thị ✓ + tooltip ngày & counter)
  const recMap = useMemo(() => {
    const m = new Map<string, Map<string, BaoTriRecord>>()
    for (const r of records) {
      const k = String(r.ma_may || '').toLowerCase()
      if (!k) continue
      if (!m.has(k)) m.set(k, new Map())
      m.get(k)!.set(String(r.thang_nam).slice(0, 7), r)
    }
    return m
  }, [records])

  const nowYm = currentYmVN()
  const tenKhach = primary ? getContractName(primary) : ''
  const cumObj = primary
    ? (Array.isArray(primary.soct_khach_cum) ? primary.soct_khach_cum[0] : primary.soct_khach_cum)
    : null

  const allRows = useMemo(() => {
    const list = contracts.flatMap(hd => {
      const ownMonths = monthsInRange(hd.ngay_bat_dau, hd.ngay_ket_thuc)
      const kyShort = ownMonths.length
        ? `${fmtThangShort(ownMonths[0])}–${fmtThangShort(ownMonths[ownMonths.length - 1])}`
        : `${fmtDate(hd.ngay_bat_dau)} → ${fmtDate(hd.ngay_ket_thuc)}`
      return (hd.soct_hdbt_may || []).map(it => {
        const kh = unwrapKhach(it)
        const byYm = recMap.get(String(it.ma_may || '').toLowerCase()) || new Map<string, BaoTriRecord>()
        const dc = doiChieuKy(
          {
            ma_may: it.ma_may,
            loai_hd: hd.loai_hd,
            thang_bao_tri: it.thang_bao_tri,
            bat_dau_tu_thang: it.bat_dau_tu_thang,
            tam_dung_tu_thang: it.tam_dung_tu_thang,
            tam_dung_den_thang: it.tam_dung_den_thang,
            tam_hoan_cum_tu_thang: hd.tam_hoan_tu_thang,
            tam_hoan_cum_den_thang: hd.tam_hoan_den_thang,
          },
          ownMonths,
          new Set(byYm.keys()),
          nowYm
        )
        const cellByYm = new Map<string, string>()
        ownMonths.forEach((ym, i) => cellByYm.set(ym, dc.cells[i] ?? ''))
        return { hd, it, kh, byYm, kyShort, cellByYm, ...dc }
      })
    })
    return list
  }, [contracts, recMap, nowYm])

  const hdbtCount = useMemo(() => allRows.filter(r => r.hd.loai_hd === 'HĐBT').length, [allRows])
  const mfCount = useMemo(() => allRows.filter(r => r.hd.loai_hd === 'MF').length, [allRows])
  const hasBothTypes = hdbtCount > 0 && mfCount > 0

  const rows = useMemo(() => {
    const filtered = loaiFilter === 'all' ? allRows : allRows.filter(r => r.hd.loai_hd === loaiFilter)
    return [...filtered].sort((a, b) => {
      let cmp = 0
      if (sortField === 'ma_may') cmp = String(a.it.ma_may).localeCompare(String(b.it.ma_may), 'vi', { numeric: true })
      else if (sortField === 'loai_hd') cmp = a.hd.loai_hd.localeCompare(b.hd.loai_hd, 'vi')
      else if (sortField === 'ky') cmp = a.hd.ngay_bat_dau.localeCompare(b.hd.ngay_bat_dau) || a.hd.ngay_ket_thuc.localeCompare(b.hd.ngay_ket_thuc)
      else if (sortField === 'model') cmp = String(a.kh?.model || '').localeCompare(String(b.kh?.model || ''), 'vi', { numeric: true })
      else if (sortField === 'lich') cmp = moTaLichBaoTri(a.it.thang_bao_tri).localeCompare(moTaLichBaoTri(b.it.thang_bao_tri), 'vi')
      else if (sortField === 'theo_hd') cmp = a.theo_hd - b.theo_hd
      else if (sortField === 'da_lam') cmp = a.da_lam - b.da_lam
      else if (sortField === 'thieu') cmp = a.thieu - b.thieu
      if (cmp === 0) cmp = String(a.it.ma_may).localeCompare(String(b.it.ma_may), 'vi', { numeric: true })
      return sortAsc ? cmp : -cmp
    })
  }, [allRows, loaiFilter, sortField, sortAsc])

  const totals = useMemo(
    () =>
      rows.reduce(
        (s, r) => ({
          theo_hd: s.theo_hd + r.theo_hd,
          da_lam: s.da_lam + r.da_lam,
          thieu: s.thieu + r.thieu,
          con_lai: s.con_lai + r.con_lai,
        }),
        { theo_hd: 0, da_lam: 0, thieu: 0, con_lai: 0 }
      ),
    [rows]
  )

  if (!primary) return null

  const soHddvList = Array.from(new Set(contracts.map(c => c.so_hddv).filter(Boolean))) as string[]
  const pausedHdList = contracts.filter(c => !!c.tam_hoan_tu_thang)

  const exportExcel = async () => {
    const headers = [
      'Mã máy',
      'Loại HĐ',
      'Kỳ HĐ',
      'Khách hàng / Điểm máy',
      'Model',
      'Lịch bảo trì',
      ...months.map(m => fmtThangShort(m)),
      'Theo HĐ',
      'Đã làm',
      'Thiếu',
      'Còn lại',
      'Số tháng hiệu lực',
      'Lý do tạm dừng / Ghi chú',
    ]
    const dataRows = rows.map(r => {
      const notes: string[] = []
      if (r.it.bat_dau_tu_thang) notes.push(`Lắp từ ${fmtThang(r.it.bat_dau_tu_thang)}`)
      if (r.it.tam_dung_tu_thang) {
        notes.push(
          `Dừng lẻ từ ${fmtThang(r.it.tam_dung_tu_thang)}${r.it.tam_dung_den_thang ? `→${fmtThang(r.it.tam_dung_den_thang)}` : ''}`
        )
      }
      if (r.hd.tam_hoan_tu_thang) {
        notes.push(
          `Hoãn cả HĐ từ ${fmtThang(r.hd.tam_hoan_tu_thang)}${r.hd.tam_hoan_den_thang ? `→${fmtThang(r.hd.tam_hoan_den_thang)}` : ''}`
        )
      }
      if (r.it.ghi_chu_bao_tri) notes.push(r.it.ghi_chu_bao_tri)
      return [
        r.it.ma_may,
        r.hd.loai_hd,
        `${fmtDate(r.hd.ngay_bat_dau)} → ${fmtDate(r.hd.ngay_ket_thuc)}`,
        r.kh?.ten_khach_hang || tenKhach,
        r.kh?.model || '',
        moTaLichBaoTri(r.it.thang_bao_tri),
        ...months.map(ym => (r.cellByYm.has(ym) ? r.cellByYm.get(ym) ?? '' : '')),
        r.theo_hd,
        r.da_lam,
        r.thieu,
        r.con_lai,
        r.thang_hieu_luc,
        notes.join(' · '),
      ]
    })
    const safeHd = (soHddvList[0] || primary.ma_khach_cum || primary.id.slice(0, 8)).replace(/[^A-Za-z0-9_-]+/g, '_')
    await exportRowsToExcel(`doi-chieu-${safeHd}-${months[0] || ''}`, headers, dataRows)
  }

  const batchMays: MayInfo[] = rows.map(r => ({
    ma_may: r.it.ma_may,
    model: r.kh?.model || '',
    loai_hd: r.hd.loai_hd,
    serial: r.kh?.serial || '',
    ngay_bat_dau: r.hd.ngay_bat_dau,
    ngay_het_han_hdbt: r.hd.ngay_ket_thuc,
    ten_khach_hang: r.kh?.ten_khach_hang || tenKhach,
    dia_chi: r.kh?.dia_chi || cumObj?.dia_chi || '',
    vi_tri_dat_may: r.kh?.vi_tri_dat_may || '',
    soct_khach_cum: cumObj ? { ten_khach_hang: cumObj.ten_khach_hang, dia_chi: cumObj.dia_chi } : null,
  }))

  const inSoLoat = async (override: SoTheoDoiBatchOverride) => {
    if (!batchMays.length) return
    setPrinting(true)
    try {
      const res = await printSoTheoDoiBatch(batchMays, window.location.origin, override)
      if (!res.ok) showNotification('error', res.err || 'Không in được sổ')
      else {
        setPrintDlgOpen(false)
        const periodNote =
          override.periodMode === 'blank'
            ? '(để trống thời hạn HĐ)'
            : override.periodMode === 'custom' && (override.hdTu || override.hdDen)
              ? `kỳ ${fmtDate(override.hdTu || '')} → ${fmtDate(override.hdDen || '')}`
              : hasMultiplePeriods
                ? `theo đúng kỳ HĐ từng máy (${uniquePeriods.length} kỳ)`
                : `kỳ ${fmtDate(primary.ngay_bat_dau)} → ${fmtDate(primary.ngay_ket_thuc)}`
        const htNote = override.hinhThuc && override.hinhThuc !== 'auto' ? ` · ${override.hinhThuc}` : ''
        showNotification('success', `Đã dựng ${res.n} sổ ${periodNote}${htNote}.`)
      }
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[75] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-2 sm:p-3">
      <div className="bg-white rounded-xl shadow-2xl w-[96vw] max-w-[1440px] max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-semibold text-slate-800">{tenKhach}</h3>
              {hdbtCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium border bg-blue-50 text-blue-700 border-blue-200">
                  HĐBT ({hdbtCount})
                </span>
              )}
              {mfCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium border bg-violet-50 text-violet-700 border-violet-200">
                  MF ({mfCount})
                </span>
              )}
              {soHddvList.length > 0 && (
                <span className="font-mono t2 text-slate-500">HĐ {soHddvList.join(', ')}</span>
              )}
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {hasMultiplePeriods ? (
                <>
                  {uniquePeriods.length} kỳ hợp đồng:{' '}
                  <span className="font-mono text-slate-700">
                    {uniquePeriods.map(p => `${fmtDate(p.ngayBatDau)} → ${fmtDate(p.ngayKetThuc)}`).join(' · ')}
                  </span>
                </>
              ) : (
                <>
                  Kỳ hợp đồng: <span className="font-mono text-slate-700">{fmtDate(primary.ngay_bat_dau)} → {fmtDate(primary.ngay_ket_thuc)}</span> ({months.length} tháng)
                </>
              )}
              {pausedHdList.map(c => (
                <span key={c.id} className="ml-2 text-amber-700">
                  · Tạm hoãn {c.loai_hd}: {fmtThang(c.tam_hoan_tu_thang)}{c.tam_hoan_den_thang ? ` → ${fmtThang(c.tam_hoan_den_thang)}` : ' → hết kỳ'}
                </span>
              ))}
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 p-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-4 overflow-y-auto space-y-3 flex-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500">
              <span><b className="text-emerald-700">✓</b> Đã bảo trì (rê chuột xem counter)</span>
              <span><b className="text-amber-600">x</b> Thiếu (quá hạn)</span>
              <span><b className="text-slate-400">·</b> Chưa tới tháng</span>
              <span><b className="text-slate-500">–</b> Chưa lắp (giữa kỳ)</span>
              <span><b className="text-slate-600">N</b> Tạm dừng / Hoãn</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {hasBothTypes && (
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  {([
                    ['all', `Tất cả (${allRows.length})`],
                    ['HĐBT', `HĐBT (${hdbtCount})`],
                    ['MF', `MF (${mfCount})`],
                  ] as const).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setLoaiFilter(k)}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition ${
                        loaiFilter === k ? 'bg-white text-blue-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}
              <Button variant="outline" onClick={exportExcel} disabled={loading || rows.length === 0} className="h-8 px-3 text-xs gap-1.5">
                <Download className="w-3.5 h-3.5" /> Xuất Excel kỳ này
              </Button>
              <Button onClick={() => setPrintDlgOpen(true)} disabled={loading || printing || rows.length === 0} className="h-8 px-3 text-xs gap-1.5">
                <Printer className="w-3.5 h-3.5" /> {printing ? 'Đang dựng…' : `In sổ loạt (${rows.length})`}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-slate-200 bg-slate-100 text-slate-700">Theo HĐ: {totals.theo_hd} lượt</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-700">Đã làm: {totals.da_lam} lượt</span>
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${totals.thieu > 0 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>Thiếu: {totals.thieu} lượt</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-slate-200 bg-slate-100 text-slate-500">Còn lại: {totals.con_lai} lượt</span>
          </div>

          <div className="border border-slate-200 rounded-lg overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-medium uppercase border-b border-slate-200 select-none">
                <tr>
                  <th onClick={() => handleSort('ma_may')} className={`px-2.5 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'ma_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Mã máy <ModalSortIcon active={sortField === 'ma_may'} asc={sortAsc} />
                  </th>
                  <th onClick={() => handleSort('loai_hd')} className={`px-2 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'loai_hd' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Loại <ModalSortIcon active={sortField === 'loai_hd'} asc={sortAsc} />
                  </th>
                  {hasMultiplePeriods && (
                    <th onClick={() => handleSort('ky')} className={`px-2 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'ky' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                      Kỳ HĐ <ModalSortIcon active={sortField === 'ky'} asc={sortAsc} />
                    </th>
                  )}
                  <th onClick={() => handleSort('model')} className={`px-2.5 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'model' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Model <ModalSortIcon active={sortField === 'model'} asc={sortAsc} />
                  </th>
                  <th onClick={() => handleSort('lich')} className={`px-2 py-2.5 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'lich' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Lịch <ModalSortIcon active={sortField === 'lich'} asc={sortAsc} />
                  </th>
                  {months.map(m => (
                    <th key={m} className="px-1 py-2.5 text-center whitespace-nowrap font-mono">{fmtThangShort(m)}</th>
                  ))}
                  <th onClick={() => handleSort('theo_hd')} className={`px-1.5 py-2.5 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'theo_hd' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    HĐ <ModalSortIcon active={sortField === 'theo_hd'} asc={sortAsc} />
                  </th>
                  <th onClick={() => handleSort('da_lam')} className={`px-1.5 py-2.5 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'da_lam' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Làm <ModalSortIcon active={sortField === 'da_lam'} asc={sortAsc} />
                  </th>
                  <th onClick={() => handleSort('thieu')} className={`px-1.5 py-2.5 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortField === 'thieu' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                    Thiếu <ModalSortIcon active={sortField === 'thieu'} asc={sortAsc} />
                  </th>
                  <th className="px-2.5 py-2.5 whitespace-nowrap">Lý do tạm dừng / Ghi chú</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={months.length + (hasMultiplePeriods ? 9 : 8)} className="py-8 text-center text-slate-400">Đang tải dữ liệu bảo trì…</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={months.length + (hasMultiplePeriods ? 9 : 8)} className="py-8 text-center text-slate-400">Chưa có máy nào trong kỳ hợp đồng này.</td></tr>
                ) : rows.map(r => (
                  <tr key={`${r.hd.id}-${r.it.id}`} className="hover:bg-slate-50">
                    <td className="px-2.5 py-2 font-mono font-normal text-slate-800 whitespace-nowrap">{r.it.ma_may}</td>
                    <td className="px-2 py-2 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${r.hd.loai_hd === 'MF' ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-blue-50 text-blue-700 border-blue-200'}`}>
                        {r.hd.loai_hd}
                      </span>
                    </td>
                    {hasMultiplePeriods && (
                      <td
                        className="px-2 py-2 font-mono t2 text-slate-500 whitespace-nowrap"
                        title={`${fmtDate(r.hd.ngay_bat_dau)} → ${fmtDate(r.hd.ngay_ket_thuc)}`}
                      >
                        {r.kyShort}
                      </td>
                    )}
                    <td className="px-2.5 py-2 whitespace-nowrap text-slate-500">{r.kh?.model || '—'}</td>
                    <td className="px-2 py-2 whitespace-nowrap text-slate-500">{moTaLichBaoTri(r.it.thang_bao_tri)}</td>
                    {months.map(ym => {
                      const inOwnPeriod = r.cellByYm.has(ym)
                      const cell = inOwnPeriod ? (r.cellByYm.get(ym) ?? '') : ''
                      const rec = r.byYm.get(ym)
                      const tip = !inOwnPeriod
                        ? `Ngoài kỳ HĐ của máy này (${fmtDate(r.hd.ngay_bat_dau)} → ${fmtDate(r.hd.ngay_ket_thuc)})`
                        : rec
                          ? `Bảo trì ${fmtDate(rec.ngay)}${rec.counter != null ? ` · Counter: ${Number(rec.counter).toLocaleString('vi-VN')}` : ''}`
                          : cell === CELL_NGUNG ? 'Tạm dừng / Hoãn' : cell === CELL_CHUA_CO ? 'Chưa lắp máy' : undefined
                      return (
                        <td
                          key={ym}
                          title={tip}
                          className={`px-1 py-2 text-center font-medium ${
                            !inOwnPeriod ? 'text-slate-200 bg-slate-50/50'
                              : cell === CELL_DA_LAM ? 'text-emerald-600'
                                : cell === CELL_THIEU ? 'text-amber-600'
                                  : cell === CELL_CHUA_TOI ? 'text-slate-300'
                                    : cell === CELL_NGUNG ? 'text-slate-500 bg-slate-100/70'
                                      : 'text-slate-400'
                          }`}
                        >
                          {inOwnPeriod ? cell : '·'}
                        </td>
                      )
                    })}
                    <td className="px-1.5 py-2 text-center font-normal">{r.theo_hd}</td>
                    <td className="px-1.5 py-2 text-center font-normal text-emerald-700">{r.da_lam}</td>
                    <td className={`px-1.5 py-2 text-center font-normal ${r.thieu > 0 ? 'text-amber-700' : 'text-slate-300'}`}>{r.thieu}</td>
                    <td className="px-2.5 py-2 text-slate-500 min-w-[200px] max-w-[300px]">
                      <div className="flex flex-wrap items-center gap-1">
                        {r.it.bat_dau_tu_thang && (
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-medium whitespace-nowrap">Lắp {fmtThang(r.it.bat_dau_tu_thang)}</span>
                        )}
                        {r.it.tam_dung_tu_thang && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-medium whitespace-nowrap">
                            Dừng {fmtThang(r.it.tam_dung_tu_thang)}{r.it.tam_dung_den_thang ? `→${fmtThang(r.it.tam_dung_den_thang)}` : ''}
                          </span>
                        )}
                        {r.it.ghi_chu_bao_tri && <span className="break-words" title={r.it.ghi_chu_bao_tri}>{r.it.ghi_chu_bao_tri}</span>}
                        {!r.it.bat_dau_tu_thang && !r.it.tam_dung_tu_thang && !r.it.ghi_chu_bao_tri && <span className="text-slate-300">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-between items-center text-xs text-slate-500 shrink-0">
          <span>Số tháng hiệu lực từng máy tự đồng bộ sang màn <b>Tài chính › Phí bảo trì</b>.</span>
          <Button variant="outline" onClick={onClose} className="h-8 px-4 text-xs">Đóng</Button>
        </div>
      </div>

      <SoTheoDoiBatchDialog
        open={printDlgOpen}
        title={`Xác nhận thông tin In sổ loạt (${batchMays.length} máy)`}
        subtitle={
          hasMultiplePeriods
            ? `${tenKhach} · ${uniquePeriods.length} kỳ HĐ khác nhau`
            : `${tenKhach} · Kỳ HĐ hiện lưu: ${fmtDate(primary.ngay_bat_dau)} → ${fmtDate(primary.ngay_ket_thuc)}`
        }
        mays={batchMays}
        defaultPeriod={{ tu: primary.ngay_bat_dau, den: primary.ngay_ket_thuc }}
        busy={printing}
        onClose={() => setPrintDlgOpen(false)}
        onConfirm={inSoLoat}
      />
    </div>
  )
}

// ==================== MODAL 2: TẠO / SỬA / TÁI KÝ HỢP ĐỒNG (CHỈ ADMIN) ====================
interface DraftMay {
  id_khach_hang: string
  ma_may: string
  ten_khach_hang: string
  model: string
  thang_bao_tri: string
  bat_dau_tu_thang: string
  tam_dung_tu_thang: string
  tam_dung_den_thang: string
  ghi_chu_bao_tri: string
  don_gia_bt?: number | null
  so_thang_bt?: number | null
}

export interface HdbtCreatePrefill {
  loai_hd?: 'HĐBT' | 'MF'
  ma_khach_cum?: string | null
  khachId?: string | null
}

export function HdbtEditModal({
  mode,
  initial,
  prefill,
  customers,
  clusters,
  onClose,
  onSaved,
  showNotification,
  confirm,
}: {
  mode: 'create' | 'edit' | 'renew'
  initial?: HdbtContract | null
  prefill?: HdbtCreatePrefill | null
  customers: CustomerRef[]
  clusters: ClusterOption[]
  onClose: () => void
  onSaved: () => void
  showNotification: Notify
  confirm: (msg: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<boolean>
}) {
  const defaultPeriod = useMemo(() => {
    if (mode === 'renew' && initial) {
      return nextContractPeriod(initial.ngay_bat_dau, initial.ngay_ket_thuc)
    }
    if (mode === 'edit' && initial) {
      return { ngay_bat_dau: initial.ngay_bat_dau, ngay_ket_thuc: initial.ngay_ket_thuc }
    }
    const y = Number(todayIsoVN().slice(0, 4))
    return { ngay_bat_dau: `${y}-01-01`, ngay_ket_thuc: `${y}-12-31` }
  }, [mode, initial])

  const prefillCust = mode === 'create' && prefill?.khachId
    ? customers.find(c => c.id === prefill.khachId)
    : undefined

  const [maCum, setMaCum] = useState(
    initial?.ma_khach_cum || (mode === 'create' ? (prefill?.ma_khach_cum || prefillCust?.ma_khach_cum || '') : '')
  )
  const [loaiHd, setLoaiHd] = useState<'HĐBT' | 'MF'>(
    initial?.loai_hd || (mode === 'create' && prefill?.loai_hd === 'MF' ? 'MF' : 'HĐBT')
  )
  const [soHddv, setSoHddv] = useState(mode === 'edit' ? (initial?.so_hddv || '') : '')
  const [ngayKy, setNgayKy] = useState(mode === 'edit' ? (initial?.ngay_ky_hddv || '') : '')
  const [ngayBatDau, setNgayBatDau] = useState(defaultPeriod.ngay_bat_dau)
  const [ngayKetThuc, setNgayKetThuc] = useState(defaultPeriod.ngay_ket_thuc)
  const [tamHoanTu, setTamHoanTu] = useState(mode === 'edit' ? (initial?.tam_hoan_tu_thang || '') : '')
  const [tamHoanDen, setTamHoanDen] = useState(mode === 'edit' ? (initial?.tam_hoan_den_thang || '') : '')
  const [ghiChu, setGhiChu] = useState(mode === 'edit' ? (initial?.ghi_chu || '') : '')
  const [trangThai, setTrangThai] = useState<'hieu_luc' | 'ket_thuc'>(mode === 'edit' ? (initial?.trang_thai || 'hieu_luc') : 'hieu_luc')
  const [dongKyTruoc, setDongKyTruoc] = useState(true)
  // Tái ký: chọn cách tính kỳ mới — nối tiếp kỳ cũ (+1 năm liền mạch) hay theo ngày ký mới (kỳ 1 năm từ ngày ký).
  const [kyMode, setKyMode] = useState<'noi_tiep' | 'theo_ngay_ky'>('noi_tiep')

  const [items, setItems] = useState<DraftMay[]>(() => {
    if (mode === 'create' && prefillCust) {
      return [
        {
          id_khach_hang: prefillCust.id,
          ma_may: String(prefillCust.ma_may || ''),
          ten_khach_hang: prefillCust.ten_khach_hang || '',
          model: prefillCust.model || '',
          thang_bao_tri: prefillCust.thang_bao_tri || '',
          bat_dau_tu_thang: '',
          tam_dung_tu_thang: '',
          tam_dung_den_thang: '',
          ghi_chu_bao_tri: '',
        },
      ]
    }
    if (!initial?.soct_hdbt_may?.length) return []
    return initial.soct_hdbt_may
      // Khi Tái ký: tự bỏ qua máy đã tạm dừng vô hạn (máy hỏng/bỏ hẳn ở kỳ cũ)
      .filter(m => mode !== 'renew' || !(m.tam_dung_tu_thang && !m.tam_dung_den_thang))
      .map(m => {
        const kh = unwrapKhach(m)
        return {
          id_khach_hang: m.id_khach_hang,
          ma_may: m.ma_may,
          ten_khach_hang: kh?.ten_khach_hang || '',
          model: kh?.model || '',
          thang_bao_tri: m.thang_bao_tri || '',
          bat_dau_tu_thang: mode === 'renew' ? '' : (m.bat_dau_tu_thang || ''),
          tam_dung_tu_thang: mode === 'renew' ? '' : (m.tam_dung_tu_thang || ''),
          tam_dung_den_thang: mode === 'renew' ? '' : (m.tam_dung_den_thang || ''),
          ghi_chu_bao_tri: mode === 'renew' ? '' : (m.ghi_chu_bao_tri || ''),
          don_gia_bt: m.don_gia_bt ?? null,
          so_thang_bt: mode === 'renew' ? null : (m.so_thang_bt ?? null),
        }
      })
  })

  const skippedCount = useMemo(() => {
    if (mode !== 'renew' || !initial?.soct_hdbt_may) return 0
    return initial.soct_hdbt_may.filter(m => m.tam_dung_tu_thang && !m.tam_dung_den_thang).length
  }, [mode, initial])

  const [addSearch, setAddSearch] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [editLichIdx, setEditLichIdx] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  const currentEditSnap = useMemo(
    () => ({
      maCum: normDirtyText(maCum),
      loaiHd,
      soHddv: normDirtyText(soHddv),
      ngayKy: normDirtyText(ngayKy),
      ngayBatDau: normDirtyText(ngayBatDau),
      ngayKetThuc: normDirtyText(ngayKetThuc),
      tamHoanTu: normDirtyText(tamHoanTu),
      tamHoanDen: normDirtyText(tamHoanDen),
      ghiChu: normDirtyText(ghiChu),
      trangThai,
      items: items.map((m) => ({
        id_khach_hang: m.id_khach_hang,
        ma_may: normDirtyText(m.ma_may),
        thang_bao_tri: normDirtyText(m.thang_bao_tri),
        bat_dau_tu_thang: normDirtyText(m.bat_dau_tu_thang),
        tam_dung_tu_thang: normDirtyText(m.tam_dung_tu_thang),
        tam_dung_den_thang: normDirtyText(m.tam_dung_den_thang),
        ghi_chu_bao_tri: normDirtyText(m.ghi_chu_bao_tri),
        don_gia_bt: m.don_gia_bt ?? null,
        so_thang_bt: m.so_thang_bt ?? null,
      })),
    }),
    [maCum, loaiHd, soHddv, ngayKy, ngayBatDau, ngayKetThuc, tamHoanTu, tamHoanDen, ghiChu, trangThai, items],
  )
  const [initialEditSnap] = useState(() => currentEditSnap)
  const hasUnsavedChanges = !isSameDirtyValue(initialEditSnap, currentEditSnap)
  const isEditDirty = mode !== 'edit' || hasUnsavedChanges

  const requestClose = async () => {
    if (saving) return
    if (hasUnsavedChanges) {
      const ok = await confirm(
        'Hợp đồng đang có thay đổi chưa lưu.\n\nBạn chắc chắn muốn đóng và bỏ các chỉnh sửa vừa nhập?',
        { confirmLabel: 'Đóng bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    onClose()
  }

  // Chuyển cách tính kỳ tái ký; tự điền lại Từ ngày / Đến hết ngày theo lựa chọn.
  const applyKyMode = (m: 'noi_tiep' | 'theo_ngay_ky') => {
    setKyMode(m)
    if (mode !== 'renew' || !initial) return
    if (m === 'noi_tiep') {
      const p = nextContractPeriod(initial.ngay_bat_dau, initial.ngay_ket_thuc)
      setNgayBatDau(p.ngay_bat_dau)
      setNgayKetThuc(p.ngay_ket_thuc)
    } else {
      // Theo ngày ký: chưa nhập thì gợi ý = ngày liền sau kỳ cũ (liền mạch), vẫn sửa được.
      const base = /^\d{4}-\d{2}-\d{2}$/.test(ngayKy) ? ngayKy : addDaysIso(initial.ngay_ket_thuc, 1)
      if (base !== ngayKy) setNgayKy(base)
      const p = periodFromSignDate(base)
      setNgayBatDau(p.ngay_bat_dau)
      setNgayKetThuc(p.ngay_ket_thuc)
    }
  }

  // Tái ký "theo ngày ký mới": đổi Ngày ký -> kỳ mới tự tính lại (1 năm kể từ ngày ký).
  useEffect(() => {
    if (mode !== 'renew' || kyMode !== 'theo_ngay_ky') return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ngayKy)) return
    const p = periodFromSignDate(ngayKy)
    setNgayBatDau(p.ngay_bat_dau)
    setNgayKetThuc(p.ngay_ket_thuc)
  }, [mode, kyMode, ngayKy])

  // Khi chọn cụm lúc Tạo mới -> tự nạp toàn bộ máy của cụm đó vào danh sách
  const handleSelectCluster = (newMaCum: string) => {
    setMaCum(newMaCum)
    if (mode === 'create' && newMaCum) {
      const maysOfCum = customers.filter(c => c.ma_khach_cum === newMaCum && c.ma_may)
      setItems(
        maysOfCum.map(c => ({
          id_khach_hang: c.id,
          ma_may: String(c.ma_may),
          ten_khach_hang: c.ten_khach_hang || '',
          model: c.model || '',
          thang_bao_tri: c.thang_bao_tri || '',
          bat_dau_tu_thang: '',
          tam_dung_tu_thang: '',
          tam_dung_den_thang: '',
          ghi_chu_bao_tri: '',
        }))
      )
    }
  }

  const pickedIds = useMemo(() => new Set(items.map(i => i.id_khach_hang)), [items])
  const candidateMays = useMemo(() => {
    const tokens = normVi(addSearch.trim()).split(/\s+/).filter(Boolean)
    return customers
      .filter(c => c.ma_may && !pickedIds.has(c.id))
      .filter(c => {
        if (!tokens.length) return maCum ? c.ma_khach_cum === maCum : false
        const hay = normVi(`${c.ma_may} ${c.ten_khach_hang || ''} ${c.model || ''} ${c.ma_khach_cum || ''}`)
        return tokens.every(t => hay.includes(t))
      })
      .slice(0, 40)
  }, [customers, pickedIds, addSearch, maCum])

  const addMay = (c: CustomerRef) => {
    if (pickedIds.has(c.id)) return
    // Bắt buộc máy CÙNG cụm với HĐ (chuẩn hóa thông tin hóa đơn; chặn cứng). Máy chưa có cụm cũng chặn.
    if (!maCum) {
      showNotification('error', 'Hãy chọn Khách cụm cho hợp đồng (ở trên) trước khi thêm máy.')
      return
    }
    const cumMay = String(c.ma_khach_cum || '')
    if (cumMay !== maCum) {
      const tenCumHd = clusters.find(x => x.ma_khach_hang === maCum)?.ten_khach_hang || `cụm ${maCum}`
      const tenCumMay = cumMay ? (clusters.find(x => x.ma_khach_hang === cumMay)?.ten_khach_hang || `cụm ${cumMay}`) : null
      showNotification(
        'error',
        `Máy ${c.ma_may} ${tenCumMay ? `thuộc cụm khác (${tenCumMay})` : 'chưa thuộc cụm nào'}. ` +
          `Hãy gán máy vào cụm "${tenCumHd}" (Quản lý › Khách cụm) trước khi thêm vào hợp đồng.`
      )
      return
    }
    setItems(prev => [
      ...prev,
      {
        id_khach_hang: c.id,
        ma_may: String(c.ma_may || ''),
        ten_khach_hang: c.ten_khach_hang || '',
        model: c.model || '',
        thang_bao_tri: c.thang_bao_tri || '',
        bat_dau_tu_thang: '',
        tam_dung_tu_thang: '',
        tam_dung_den_thang: '',
        ghi_chu_bao_tri: '',
      },
    ])
  }

  const updateItem = (idx: number, patch: Partial<DraftMay>) => {
    setItems(prev => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
  }
  const removeItem = (idx: number) => {
    setItems(prev => prev.filter((_, i) => i !== idx))
    if (editLichIdx === idx) setEditLichIdx(null)
  }

  const handleSave = async () => {
    if (!maCum) {
      showNotification('error', 'Hợp đồng bắt buộc phải gắn Khách cụm (để chuẩn hóa thông tin hóa đơn). Hãy chọn Khách cụm ở trên.')
      return
    }
    if (!ngayBatDau || !ngayKetThuc) {
      showNotification('error', 'Chọn đủ Từ ngày và Đến ngày của kỳ hợp đồng')
      return
    }
    if (ngayKetThuc < ngayBatDau) {
      showNotification('error', 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu')
      return
    }
    if (tamHoanTu && tamHoanDen && tamHoanDen < tamHoanTu) {
      showNotification('error', 'Tháng kết thúc tạm hoãn phải sau hoặc bằng tháng bắt đầu')
      return
    }
    if (items.length === 0) {
      showNotification('error', 'Chọn ít nhất 1 máy trong hợp đồng')
      return
    }

    // Xác nhận trước khi TÁI KÝ (tạo kỳ mới + đóng kỳ cũ) — chống lỡ tay ở bước cuối.
    if (mode === 'renew') {
      const kyMoi = `${fmtDate(ngayBatDau)} → ${fmtDate(ngayKetThuc)}`
      const kyCu = initial ? `${fmtDate(initial.ngay_bat_dau)} → ${fmtDate(initial.ngay_ket_thuc)}` : ''
      const soCu = initial?.so_hddv || '(chưa có số)'
      const msg =
        `• Tạo kỳ HĐ MỚI: ${kyMoi} (${items.length} máy).\n` +
        (dongKyTruoc
          ? `• Đóng kỳ cũ ${soCu} (${kyCu}) → "Đã kết thúc".`
          : `• GIỮ kỳ cũ ${soCu} (${kyCu}) vẫn "Còn hạn".`) +
        `\n\nKỳ cũ KHÔNG bị xóa (giữ nguyên số HĐ, máy & lịch sử bảo trì). Tiếp tục tái ký?`
      if (!(await confirm(msg, { confirmLabel: 'Tái ký' }))) return
    }

    setSaving(true)
    try {
      const selCum = clusters.find(c => c.ma_khach_hang === maCum)
      const payload = {
        id: mode === 'edit' ? initial?.id : undefined,
        ma_khach_cum: maCum || null,
        ten_khach_hien_thi: selCum?.ten_khach_hang || initial?.ten_khach_hien_thi || items[0]?.ten_khach_hang || null,
        loai_hd: loaiHd,
        so_hddv: soHddv.trim() || null,
        ngay_ky_hddv: ngayKy || null,
        ngay_bat_dau: ngayBatDau,
        ngay_ket_thuc: ngayKetThuc,
        tam_hoan_tu_thang: tamHoanTu || null,
        tam_hoan_den_thang: tamHoanTu ? (tamHoanDen || null) : null,
        ghi_chu: ghiChu.trim() || null,
        trang_thai: trangThai,
        ky_truoc_id: mode === 'renew' ? initial?.id : undefined,
        dong_ky_truoc: mode === 'renew' ? dongKyTruoc : undefined,
        items: items.map(it => ({
          id_khach_hang: it.id_khach_hang,
          ma_may: it.ma_may,
          thang_bao_tri: it.thang_bao_tri || null,
          bat_dau_tu_thang: it.bat_dau_tu_thang || null,
          tam_dung_tu_thang: it.tam_dung_tu_thang || null,
          tam_dung_den_thang: it.tam_dung_tu_thang ? (it.tam_dung_den_thang || null) : null,
          ghi_chu_bao_tri: it.ghi_chu_bao_tri.trim() || null,
          ...(mode === 'renew' ? { don_gia_bt: it.don_gia_bt ?? null } : {}),
        })),
      }
      const sendTo = (force: boolean) =>
        fetch('/api/admin/hdbt', {
          method: mode === 'edit' ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(force ? { ...payload, force: true } : payload),
        })
      let res = await sendTo(false)
      let j = await res.json()
      // ① HĐ chồng kỳ: admin được xác nhận để vẫn tạo; non-admin bị chặn (báo lỗi gợi Tái ký).
      if (!res.ok && res.status === 409 && j?.overlap && j?.canOverride) {
        const ok = await confirm(`${j.error}\n\nVẫn tạo hợp đồng mới (chồng kỳ)?`, {
          danger: true,
          confirmLabel: 'Vẫn tạo mới',
        })
        if (!ok) return
        res = await sendTo(true)
        j = await res.json()
      }
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu hợp đồng')
      showNotification(
        'success',
        mode === 'renew'
          ? `Đã tái ký hợp đồng mới (${j.count} máy).`
          : mode === 'edit'
            ? `Đã cập nhật hợp đồng (${j.count} máy).`
            : `Đã tạo hợp đồng mới (${j.count} máy).`
      )
      onSaved()
      onClose()
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (mode !== 'edit' || !initial) return
    if (!(await confirm(`Xóa hợp đồng ${initial.so_hddv || getContractName(initial)}?\n(Không làm mất lịch sử sổ bảo trì đã nhập.)`, { danger: true, confirmLabel: 'Xóa HĐ' }))) return
    setSaving(true)
    try {
      const res = await fetch(`/api/admin/hdbt?id=${encodeURIComponent(initial.id)}`, { method: 'DELETE' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi xóa')
      showNotification('success', 'Đã xóa hợp đồng.')
      onSaved()
      onClose()
    } catch (e: unknown) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi xóa')
    } finally {
      setSaving(false)
    }
  }

  const periodMonths = monthsInRange(ngayBatDau, ngayKetThuc)

  return (
    <div className="fixed inset-0 z-[75] bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
              {mode === 'renew' ? <RefreshCw className="w-4 h-4 text-amber-600" /> : <CalendarClock className="w-4 h-4 text-blue-600" />}
              {mode === 'renew' ? 'Tái ký Hợp đồng Bảo trì kỳ mới' : mode === 'edit' ? 'Chỉnh sửa Hợp đồng Bảo trì' : 'Tạo Hợp đồng Bảo trì mới'}
              {mode !== 'create' && (
                <span
                  className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200"
                  title="Chỉ Admin sửa cấu trúc HĐ ở màn này. Số HĐDV · Ngày ký · Đơn giá · Số tháng vẫn do Office (cả staff) nhập ở màn Phí bảo trì."
                >
                  Chỉ Admin sửa cấu trúc
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Kỳ hợp đồng hỗ trợ vắt ngang 2 năm (VD 01/07/2026 → 30/06/2027). Tại đây chỉ Admin sửa <b>cấu trúc</b> (kỳ · máy · lịch · trạng thái); còn <b>Số HĐDV · Ngày ký · Đơn giá · Số tháng</b> do Office nhập ở màn &ldquo;Phí bảo trì&rdquo; (cả staff) và được giữ nguyên khi sửa HĐ.
            </p>
          </div>
          <button onClick={requestClose} className="text-slate-400 hover:text-slate-700 p-1"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {mode === 'renew' && skippedCount > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-amber-800">
              ℹ️ Đã tự bỏ chọn <b>{skippedCount} máy</b> từng đánh dấu tạm dừng vô hạn (hỏng/bỏ máy) ở kỳ trước. Có thể bấm <b>+ Thêm máy</b> nếu muốn đưa lại vào kỳ mới.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5 space-y-1">
              <label className="block font-medium text-slate-600">Khách cụm <span className="text-red-500">*</span></label>
              <ClusterCombobox
                clusters={clusters}
                value={maCum}
                onChange={ma => handleSelectCluster(ma)}
                allowEmpty={false}
                placeholder="Gõ mã / tên khách cụm…"
                invalid={!maCum}
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="block font-medium text-slate-600">Loại HĐ *</label>
              <select
                value={loaiHd}
                onChange={e => setLoaiHd(e.target.value as 'HĐBT' | 'MF')}
                className="w-full h-9 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800"
              >
                <option value="HĐBT">HĐBT (thu phí)</option>
                <option value="MF">MF (miễn phí)</option>
              </select>
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="block font-medium text-slate-600">Số HĐDV <span className="t3 font-normal text-slate-400">(trống = chờ số)</span></label>
              <Input value={soHddv} onChange={e => setSoHddv(e.target.value)} placeholder="VD: 125/2026/HĐBT" className="h-9 bg-white font-mono text-xs" />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="block font-medium text-slate-600">
                Ngày ký HĐ
                {mode === 'renew' && kyMode === 'theo_ngay_ky' && <span className="t3 font-normal text-indigo-600 ml-1">(mốc kỳ mới)</span>}
              </label>
              <DateField value={ngayKy} onChange={setNgayKy} heightClass="h-9" className="w-full" placeholder={mode === 'renew' && kyMode === 'theo_ngay_ky' ? 'Chọn ngày ký' : 'Tùy chọn'} />
            </div>
          </div>

          {mode === 'renew' && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-indigo-50/60 border border-indigo-200 px-3 py-2">
              <span className="font-medium text-indigo-800">Cách tính kỳ mới:</span>
              <div className="inline-flex rounded-md border border-indigo-300 overflow-hidden">
                <button
                  type="button"
                  onClick={() => applyKyMode('noi_tiep')}
                  className={`px-3 h-8 text-xs font-medium ${kyMode === 'noi_tiep' ? 'bg-indigo-600 text-white' : 'bg-white text-indigo-700 hover:bg-indigo-50'}`}
                >
                  Nối tiếp kỳ cũ
                </button>
                <button
                  type="button"
                  onClick={() => applyKyMode('theo_ngay_ky')}
                  className={`px-3 h-8 text-xs font-medium border-l border-indigo-300 ${kyMode === 'theo_ngay_ky' ? 'bg-indigo-600 text-white' : 'bg-white text-indigo-700 hover:bg-indigo-50'}`}
                >
                  Theo ngày ký mới
                </button>
              </div>
              <span className="t3 text-indigo-700/80 font-normal">
                {kyMode === 'noi_tiep'
                  ? 'Kỳ mới nối liền ngay sau kỳ cũ (+1 năm), không hở ngày.'
                  : 'Kỳ mới = 1 năm kể từ Ngày ký HĐ ở trên — dùng khi ký trễ / đổi mốc.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3 items-start">
            <div className="sm:col-span-3 space-y-1">
              <label className="flex items-center h-4 leading-4 font-medium text-slate-700">
                Kỳ HĐ từ ngày *
                {mode === 'renew' && kyMode === 'theo_ngay_ky' && <span className="t3 font-normal text-indigo-600 ml-1">(= Ngày ký)</span>}
              </label>
              <DateField
                value={ngayBatDau}
                onChange={setNgayBatDau}
                heightClass="h-9"
                className="w-full"
                disabled={mode === 'renew' && kyMode === 'theo_ngay_ky'}
              />
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="flex items-center h-4 leading-4 font-medium text-slate-700">Đến hết ngày *</label>
              <DateField value={ngayKetThuc} onChange={setNgayKetThuc} heightClass="h-9" className="w-full" />
              {periodMonths.length > 0 && (
                <div className="t3 text-blue-600 font-normal">
                  → {periodMonths.length} tháng ({fmtThang(periodMonths[0])} → {fmtThang(periodMonths[periodMonths.length - 1])})
                </div>
              )}
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="flex items-center gap-1 h-4 leading-4 font-medium text-amber-700"><PauseCircle className="w-3.5 h-3.5 shrink-0" /> Tạm hoãn cả HĐ từ</label>
              <MonthField value={tamHoanTu} onChange={setTamHoanTu} className="h-9 px-2.5 text-xs w-full" />
              {tamHoanTu && (
                <button type="button" onClick={() => { setTamHoanTu(''); setTamHoanDen('') }} className="t3 text-slate-400 hover:text-red-600">
                  ✕ Bỏ tạm hoãn cả HĐ
                </button>
              )}
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="flex items-center h-4 leading-4 font-medium text-amber-700">Tạm hoãn đến hết tháng</label>
              <MonthField value={tamHoanDen} onChange={setTamHoanDen} className="h-9 px-2.5 text-xs w-full" />
              <div className="t3 text-slate-400 font-normal">{tamHoanTu ? 'Trống = hoãn tới hết kỳ' : 'Chỉ dùng khi cả cụm tạm nghỉ'}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
            <div className="sm:col-span-8 space-y-1">
              <label className="block font-medium text-slate-600">Ghi chú hợp đồng</label>
              <Input value={ghiChu} onChange={e => setGhiChu(e.target.value)} placeholder="Ghi chú chung của kỳ hợp đồng (tùy chọn)…" className="h-9 bg-white text-xs" />
            </div>
            {mode === 'edit' && (
              <div className="sm:col-span-4 space-y-1">
                <label className="block font-medium text-slate-600">Trạng thái kỳ HĐ</label>
                <select
                  value={trangThai}
                  onChange={e => setTrangThai(e.target.value as 'hieu_luc' | 'ket_thuc')}
                  className="w-full h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="hieu_luc">Đang hiệu lực</option>
                  <option value="ket_thuc">Đã kết thúc (lưu lịch sử)</option>
                </select>
              </div>
            )}
            {mode === 'renew' && (
              <div className="sm:col-span-4 pt-4">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 font-medium">
                  <input type="checkbox" checked={dongKyTruoc} onChange={e => setDongKyTruoc(e.target.checked)} className="w-4 h-4 accent-blue-600" />
                  Chuyển kỳ cũ sang &quot;Đã kết thúc&quot;
                </label>
              </div>
            )}
          </div>

          {/* Danh sách máy trong hợp đồng */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="font-bold text-slate-700 uppercase tracking-wide text-[11px]">Danh sách máy trong hợp đồng ({items.length} máy)</div>
              <Button type="button" variant="outline" onClick={() => setAddOpen(v => !v)} className="h-8 px-3 text-xs gap-1">
                <Plus className="w-3.5 h-3.5" /> Thêm máy vào HĐ
              </Button>
            </div>

            {addOpen && (
              <div className="bg-blue-50/60 border border-blue-200 rounded-lg p-3 space-y-2">
                <SearchInput value={addSearch} onChange={setAddSearch} placeholder="Tìm mã máy / tên khách / model để thêm…" className="w-full sm:w-80" />
                <div className="max-h-40 overflow-y-auto bg-white border border-slate-200 rounded-md divide-y divide-slate-100">
                  {candidateMays.length === 0 ? (
                    <div className="p-3 text-slate-400 text-center italic">
                      {addSearch.trim() ? 'Không tìm thấy máy phù hợp (hoặc máy đã có trong HĐ).' : 'Gõ mã máy / tên khách để tìm thêm máy ngoài cụm.'}
                    </div>
                  ) : candidateMays.map(c => (
                    <div key={c.id} className="flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-slate-50">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-semibold text-slate-800">{c.ma_may}</span>
                        <span className="text-slate-500"> · {c.ten_khach_hang}</span>
                        {c.model && <span className="text-slate-400"> ({c.model})</span>}
                      </div>
                      <Button type="button" size="sm" onClick={() => addMay(c)} className="h-6 px-2 text-[11px] shrink-0">+ Thêm</Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-500 font-medium uppercase border-b border-slate-200">
                  <tr>
                    <th className="px-2.5 py-2 whitespace-nowrap">Mã máy · Model</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Lịch bảo trì</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Lắp giữa kỳ từ</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Tạm dừng từ</th>
                    <th className="px-2.5 py-2 whitespace-nowrap">Dừng đến tháng</th>
                    <th className="px-2.5 py-2">Lý do tạm dừng / Ghi chú</th>
                    <th className="px-2 py-2 w-10" aria-label="Xóa"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.length === 0 ? (
                    <tr><td colSpan={7} className="py-6 text-center text-slate-400 italic">Chưa có máy nào. Chọn Khách cụm ở trên hoặc bấm &quot;Thêm máy vào HĐ&quot;.</td></tr>
                  ) : items.map((it, idx) => (
                    <tr
                      key={it.id_khach_hang}
                      className={it.tam_dung_tu_thang ? 'bg-amber-50 border-l-2 border-amber-400' : 'hover:bg-slate-50'}
                    >
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className={`font-mono flex items-center gap-1.5 ${it.tam_dung_tu_thang ? 'text-amber-800 font-semibold' : 'font-normal text-slate-800'}`}>
                          {it.ma_may}
                          {it.tam_dung_tu_thang && (
                            <span
                              className="t3 font-sans font-normal px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-300 whitespace-nowrap"
                              title={`Tạm dừng theo dõi từ ${fmtThang(it.tam_dung_tu_thang)}${it.tam_dung_den_thang ? ` đến ${fmtThang(it.tam_dung_den_thang)}` : ''}`}
                            >
                              ⏸ Tạm dừng
                            </span>
                          )}
                        </div>
                        <div className="t2 text-slate-400 truncate max-w-[140px]" title={`${it.model} · ${it.ten_khach_hang}`}>
                          {it.model || it.ten_khach_hang || '—'}
                        </div>
                      </td>
                      <td className="px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => setEditLichIdx(editLichIdx === idx ? null : idx)}
                          className={`inline-flex items-center gap-1.5 px-2 py-1 rounded border text-left font-normal whitespace-nowrap transition ${
                            editLichIdx === idx
                              ? 'border-blue-400 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white hover:border-blue-400 text-slate-700'
                          }`}
                          title={editLichIdx === idx ? 'Bấm để đóng chọn lịch' : 'Bấm để chỉnh các tháng bảo trì'}
                        >
                          <span>{moTaLichBaoTri(it.thang_bao_tri)}</span>
                          {editLichIdx === idx ? <ChevronUp className="w-3.5 h-3.5 text-blue-600" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                        </button>
                        {editLichIdx === idx && (
                          <div className="mt-1.5 p-2 rounded-md border border-blue-200 bg-blue-50/60 space-y-1.5 w-[240px]">
                            <div className="flex items-center justify-between text-[10px] text-slate-500">
                              <span>Chọn các tháng bảo trì</span>
                              <button
                                type="button"
                                onClick={() => setEditLichIdx(null)}
                                className="text-slate-400 hover:text-slate-700 p-0.5 rounded"
                                title="Đóng chọn lịch"
                                aria-label="Đóng chọn lịch"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="grid grid-cols-6 gap-1">
                              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => {
                                const on = coBaoTriThang(it.thang_bao_tri, m)
                                return (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => {
                                      const cur = new Set(
                                        parseThangBaoTri(it.thang_bao_tri).length
                                          ? parseThangBaoTri(it.thang_bao_tri)
                                          : Array.from({ length: 12 }, (_, k) => k + 1)
                                      )
                                      if (cur.has(m)) { if (cur.size === 1) return; cur.delete(m) } else cur.add(m)
                                      updateItem(idx, { thang_bao_tri: formatThangBaoTri(Array.from(cur)) })
                                    }}
                                    className={`h-6 rounded text-[10px] font-medium border ${on ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'}`}
                                  >
                                    T{m}
                                  </button>
                                )
                              })}
                            </div>
                            <div className="flex items-center justify-between gap-1 pt-0.5 border-t border-blue-200/70">
                              <div className="flex flex-wrap gap-1 text-[10px]">
                                <button type="button" onClick={() => updateItem(idx, { thang_bao_tri: '' })} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100">Hằng tháng</button>
                                <button type="button" onClick={() => updateItem(idx, { thang_bao_tri: '2,4,6,8,10,12' })} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100">2th chẵn</button>
                                <button type="button" onClick={() => updateItem(idx, { thang_bao_tri: '1,3,5,7,9,11' })} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100">2th lẻ</button>
                                <button type="button" onClick={() => updateItem(idx, { thang_bao_tri: '1,4,7,10' })} className="px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-slate-100">3th/lần</button>
                              </div>
                              <button
                                type="button"
                                onClick={() => setEditLichIdx(null)}
                                className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] hover:bg-blue-700 shrink-0"
                              >
                                Xong
                              </button>
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2">
                        <MonthField value={it.bat_dau_tu_thang} onChange={v => updateItem(idx, { bat_dau_tu_thang: v })} className="h-8 px-2 text-xs w-[132px]" />
                      </td>
                      <td className="px-2.5 py-2">
                        <MonthField value={it.tam_dung_tu_thang} onChange={v => updateItem(idx, { tam_dung_tu_thang: v, ...(v ? {} : { tam_dung_den_thang: '' }) })} className="h-8 px-2 text-xs w-[132px]" />
                      </td>
                      <td className="px-2.5 py-2">
                        <MonthField value={it.tam_dung_den_thang} onChange={v => updateItem(idx, { tam_dung_den_thang: v })} className="h-8 px-2 text-xs w-[132px]" />
                      </td>
                      <td className="px-2.5 py-2">
                        <Input
                          value={it.ghi_chu_bao_tri}
                          onChange={e => updateItem(idx, { ghi_chu_bao_tri: e.target.value })}
                          placeholder="VD: máy hỏng, khách bỏ…"
                          className="h-8 bg-white text-xs min-w-[160px]"
                        />
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button type="button" onClick={() => removeItem(idx)} className="text-slate-300 hover:text-red-500 p-1" title="Bỏ máy khỏi hợp đồng">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div>
            {mode === 'edit' && (
              <Button variant="outline" onClick={handleDelete} disabled={saving} className="h-9 text-xs border-red-300 text-red-600 hover:bg-red-50 gap-1">
                <Trash2 className="w-3.5 h-3.5" /> Xóa HĐ
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={requestClose} disabled={saving} className="h-9 text-xs">Hủy</Button>
            <Button onClick={handleSave} disabled={saving || !isEditDirty} className="h-9 px-4 text-xs gap-1.5">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{saving ? 'Đang lưu…' : mode === 'renew' ? 'Xác nhận tái ký' : mode === 'edit' ? 'Lưu hợp đồng' : 'Tạo hợp đồng'}</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
