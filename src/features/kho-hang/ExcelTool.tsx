'use client'
import { useRef, useState, useMemo } from 'react'
import { Download, Upload, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { normVi } from '@/ui'

// Công cụ Nhập/Xuất Excel (.xlsx) dùng chung.
export type ExcelCol = { header: string; key: string; toCsv?: (v: string | null | undefined) => string; parse?: (raw: string) => unknown }

type ExcelRow = Record<string, unknown>
type ParsedRow = { row: ExcelRow; excelRow: number }
type RowStatus = 'new' | 'update' | 'unchanged' | 'error'
type RowDiag = { row: ExcelRow; excelRow: number; errors: string[]; status: RowStatus; changed: Set<string> }

export function ExcelTool({
  columns,
  rows,
  filename,
  endpoint,
  payloadKey,
  requiredKeys,
  unit,
  onSuccess,
  showNotification,
  exportLabel = 'Xuất Excel',
  canImport = true,
  matchKey,
  validateRow,
  ignoreDiffKeys,
  buttonClassName = '',
}: {
  columns: ExcelCol[]
  rows: ExcelRow[]
  filename: string
  endpoint: string
  payloadKey: string
  requiredKeys: string[]
  unit: string
  onSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
  exportLabel?: string
  canImport?: boolean
  // Opt-in CHẾ ĐỘ DIFF: khi truyền matchKey, xem trước sẽ gắn nhãn TẠO MỚI / CẬP NHẬT / KHÔNG ĐỔI / LỖI,
  // tô ô thay đổi (cũ → mới), và CHẶN nhập khi còn dòng lỗi. Không truyền -> giữ chế độ đơn giản như cũ.
  matchKey?: string
  validateRow?: (row: ExcelRow) => string[]
  ignoreDiffKeys?: (row: ExcelRow, existing: ExcelRow | undefined) => string[]
  buttonClassName?: string
}) {
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const richMode = !!matchKey
  const headerOf = (key: string) => columns.find(c => c.key === key)?.header ?? key

  const toStrOrUndef = (v: unknown): string | null | undefined => (v === undefined ? undefined : v == null ? null : String(v))
  const cellText = (r: ExcelRow, c: ExcelCol) => {
    if (r[c.key] === undefined) return ''
    return c.toCsv ? c.toCsv(toStrOrUndef(r[c.key])) : String(r[c.key] ?? '')
  }
  // Giá trị hiển thị/so sánh chuẩn hóa theo cột (dùng toCsv để cũ↔mới cùng định dạng)
  const dispVal = (v: unknown, c: ExcelCol): string => (c.toCsv ? c.toCsv(toStrOrUndef(v)) : (v == null ? '' : String(v))).trim()
  const exportVal = (r: ExcelRow, c: ExcelCol) => c.toCsv ? c.toCsv(toStrOrUndef(r[c.key])) : (r[c.key] == null ? '' : r[c.key])
  const cellToStr = (v: unknown): string => {
    if (v == null) return ''
    if (v instanceof Date) return `${String(v.getDate()).padStart(2, '0')}/${String(v.getMonth() + 1).padStart(2, '0')}/${v.getFullYear()}`
    if (typeof v === 'object') {
      const obj = v as { text?: unknown; result?: unknown; richText?: Array<{ text?: string }> }
      if ('text' in obj && obj.text != null) return String(obj.text)
      if ('result' in obj && obj.result != null) return String(obj.result)
      if (Array.isArray(obj.richText)) return obj.richText.map(t => t.text || '').join('')
      return ''
    }
    return String(v)
  }

  // Map dữ liệu HIỆN CÓ theo matchKey (để tính diff mới/cập nhật/không đổi)
  const existingByKey = useMemo(() => {
    const m = new Map<string, ExcelRow>()
    if (!matchKey) return m
    for (const r of rows) {
      const k = String(r[matchKey] ?? '').trim().toLowerCase()
      if (k) m.set(k, r)
    }
    return m
  }, [rows, matchKey])

  // Chẩn đoán từng dòng (chỉ ở chế độ diff)
  const diags = useMemo<RowDiag[]>(() => {
    if (!parsed || !matchKey) return []
    return parsed.map(({ row, excelRow }) => {
      const errors: string[] = []
      for (const k of requiredKeys) {
        if (row[k] == null || String(row[k]).trim() === '') errors.push(`Thiếu ${headerOf(k)}`)
      }
      if (validateRow) errors.push(...validateRow(row))
      const key = String(row[matchKey] ?? '').trim().toLowerCase()
      const existing = key ? existingByKey.get(key) : undefined
      const changed = new Set<string>()
      let status: RowStatus
      if (errors.length) status = 'error'
      else if (!existing) status = 'new'
      else {
        const ignore = new Set(ignoreDiffKeys ? ignoreDiffKeys(row, existing) : [])
        for (const c of columns) {
          if (c.key === matchKey) continue
          if (!(c.key in row)) continue          // cột không có trong file -> server giữ nguyên -> không tính đổi
          if (ignore.has(c.key)) continue
          if (dispVal(existing[c.key], c) !== dispVal(row[c.key], c)) changed.add(c.key)
        }
        status = changed.size ? 'update' : 'unchanged'
      }
      return { row, excelRow, errors, status, changed }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, matchKey, existingByKey, columns, requiredKeys, validateRow, ignoreDiffKeys])

  const summary = useMemo(() => {
    const s = { new: 0, update: 0, unchanged: 0, error: 0 }
    for (const d of diags) s[d.status]++
    return s
  }, [diags])
  const hasError = summary.error > 0

  const exportExcel = async () => {
    setBusy(true)
    try {
      const mod = await import('exceljs')
      const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('Data')
      const head = ws.addRow(columns.map(c => c.header)); head.font = { bold: true }
      for (const r of rows) ws.addRow(columns.map(c => exportVal(r, c)))
      columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(12, c.header.length + 4) })
      const buf = await wb.xlsx.writeBuffer()
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const vnDate = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)
      const url = URL.createObjectURL(blob); const a = document.createElement('a')
      a.href = url; a.download = `${filename}-${vnDate}.xlsx`; a.click(); URL.revokeObjectURL(url)
    } catch { showNotification('error', 'Không tạo được file Excel.') }
    finally { setBusy(false) }
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return
    setBusy(true)
    try {
      const mod = await import('exceljs')
      const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.load(await file.arrayBuffer())
      const ws = wb.worksheets[0]
      if (!ws) { showNotification('error', 'File Excel không có dữ liệu.'); setParsed(null); return }
      const grid: string[][] = []
      let maxCols = columns.length
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = row.values as unknown[]
        const len = Math.max(maxCols, vals.length - 1)
        if (len > maxCols) maxCols = len
        const arr: string[] = []
        for (let i = 0; i < len; i++) arr.push(cellToStr(vals[i + 1]))
        grid.push(arr)
      })
      if (grid.length < 2) { showNotification('error', 'File Excel trống hoặc chỉ có dòng tiêu đề.'); setParsed(null); return }
      // Khớp tiêu đề BỎ DẤU + gộp khoảng trắng -> chịu được lệch dấu/khoảng trắng khi copy-paste
      const normHead = (s: string) => normVi(s).replace(/\s+/g, ' ').trim()
      const headers = grid[0].map(normHead)
      const colIdx = columns.map(c => headers.indexOf(normHead(c.header)))
      const hasHeaderMatch = colIdx.some(idx => idx >= 0)

      // Chẩn đoán tiêu đề rõ ràng (thay cho lỗi chung chung)
      if (hasHeaderMatch) {
        const missReq = columns.filter((c, ci) => requiredKeys.includes(c.key) && colIdx[ci] < 0).map(c => c.header)
        if (missReq.length) {
          showNotification('error', `Dòng tiêu đề thiếu cột bắt buộc: ${missReq.join(', ')}. Giữ nguyên tên cột như file đã xuất.`)
          setParsed(null); return
        }
      } else {
        showNotification('error', 'Không nhận ra dòng tiêu đề (hàng 1). Hãy GIỮ NGUYÊN hàng tiêu đề của file đã xuất, chỉ thay dữ liệu bên dưới.')
        setParsed(null); return
      }

      const out: ParsedRow[] = []
      let droppedSimple = 0
      for (let i = 1; i < grid.length; i++) {
        const line = grid[i]
        if (!line.some(c => c.trim() !== '')) continue
        const obj: ExcelRow = {}
        columns.forEach((c, ci) => {
          if (hasHeaderMatch && colIdx[ci] < 0) return // cột tùy chọn thiếu trong file -> bỏ key (server giữ nguyên)
          const raw = ((hasHeaderMatch ? line[colIdx[ci]] : line[ci]) ?? '').trim()
          obj[c.key] = c.parse ? c.parse(raw) : (raw || null)
        })
        if (richMode) {
          out.push({ row: obj, excelRow: i + 1 })
        } else {
          // Chế độ cũ: chỉ giữ dòng đủ cột bắt buộc
          if (requiredKeys.every(k => obj[k] != null && String(obj[k]).trim() !== '')) out.push({ row: obj, excelRow: i + 1 })
          else droppedSimple++
        }
      }
      if (out.length === 0) {
        showNotification('error', droppedSimple > 0 ? 'Không có dòng hợp lệ (thiếu cột bắt buộc).' : 'File không có dòng dữ liệu.')
        setParsed(null); return
      }
      setParsed(out)
    } catch { showNotification('error', 'Không đọc được file Excel.') }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const doImport = async () => {
    if (!parsed) return
    if (richMode && hasError) { showNotification('error', 'Còn dòng lỗi — sửa file rồi nhập lại (không nhập khi còn lỗi).'); return }
    // Chế độ diff: chỉ ghi dòng TẠO MỚI / CẬP NHẬT (bỏ dòng KHÔNG ĐỔI). Chế độ cũ: ghi tất cả.
    const payload = richMode
      ? diags.filter(d => d.status === 'new' || d.status === 'update').map(d => d.row)
      : parsed.map(p => p.row)
    if (payload.length === 0) { showNotification('error', 'Không có dòng nào cần ghi.'); return }
    setImporting(true)
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [payloadKey]: payload }) })
      if (res.ok) {
        const d = await res.json() as { count?: number; geocoded?: number }
        showNotification('success', `Đã import ${d.count ?? payload.length} ${unit}.` + (d.geocoded ? ` Tự tính KM cho ${d.geocoded} dòng.` : ''))
        setParsed(null)
        onSuccess()
      } else {
        const err = await res.json().catch(() => ({ error: 'Lỗi không xác định' })) as { error?: string }
        showNotification('error', 'Lỗi import: ' + (err.error || 'Lỗi không xác định'))
      }
    } catch { showNotification('error', 'Lỗi kết nối khi import.') }
    finally { setImporting(false) }
  }

  // ---- Chế độ DIFF (matchKey) ----
  const STATUS_BADGE: Record<RowStatus, { label: string; cls: string }> = {
    new: { label: 'TẠO MỚI', cls: 'bg-emerald-100 text-emerald-700' },
    update: { label: 'CẬP NHẬT', cls: 'bg-amber-100 text-amber-700' },
    unchanged: { label: 'KHÔNG ĐỔI', cls: 'bg-slate-100 text-slate-400' },
    error: { label: 'LỖI', cls: 'bg-red-100 text-red-700' },
  }
  const ROW_BG: Record<RowStatus, string> = {
    new: 'bg-emerald-50/40', update: 'bg-amber-50/40', unchanged: '', error: 'bg-red-50/60',
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportExcel} disabled={busy} className={`gap-2 ${buttonClassName}`}>{busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {busy ? 'Đang xử lý…' : `${exportLabel} (${rows.length})`}</Button>
        {canImport && (
          <>
            <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} className="hidden" />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy} className={`gap-2 ${buttonClassName}`}>{busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {busy ? 'Đang đọc file…' : 'Nhập từ Excel'}</Button>
          </>
        )}
      </div>

      {/* Chế độ ĐƠN GIẢN (các module khác) */}
      {canImport && parsed && !richMode && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-sm text-slate-600">Đã đọc <b>{parsed.length}</b> dòng hợp lệ.</span>
            <Button onClick={doImport} disabled={importing} className="bg-emerald-600 hover:bg-emerald-700 h-9">{importing ? 'Đang nhập...' : `Xác nhận nhập ${parsed.length} ${unit}`}</Button>
            <button onClick={() => setParsed(null)} className="text-xs text-slate-500 hover:underline">Hủy</button>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-100 text-slate-600 font-medium sticky top-0 border-b border-slate-200">
                <tr>{columns.map(c => <th key={c.key} className="px-3 py-2 whitespace-nowrap">{c.header}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {parsed.slice(0, 50).map((p, i) => (
                  <tr key={i} className="hover:bg-slate-50">{columns.map(c => <td key={c.key} className="px-3 py-2">{cellText(p.row, c)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsed.length > 50 && <p className="text-xs text-slate-400">Xem trước 50/{parsed.length} dòng đầu.</p>}
        </div>
      )}

      {/* Chế độ DIFF: MODAL nổi giữa màn hình (bất kể cuộn ở đâu) */}
      {canImport && parsed && richMode && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex justify-between items-center shrink-0">
              <h3 className="text-base font-semibold text-slate-800">Xem trước nhập Excel</h3>
              <button onClick={() => setParsed(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-emerald-200 bg-emerald-50 text-emerald-700">Tạo mới {summary.new}</span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-amber-200 bg-amber-50 text-amber-700">Cập nhật {summary.update}</span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-slate-200 bg-slate-100 text-slate-500">Không đổi {summary.unchanged}</span>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${hasError ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>Lỗi {summary.error}</span>
              </div>
              {hasError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  Có <b>{summary.error}</b> dòng lỗi — <b>không nhập được</b> cho tới khi sửa hết. Mỗi dòng lỗi ghi rõ lý do (kèm số hàng Excel).
                </div>
              )}
              <div className="border border-slate-200 rounded-lg overflow-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-100 text-slate-600 font-medium sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="px-2 py-2 whitespace-nowrap">Hàng</th>
                      <th className="px-2 py-2 whitespace-nowrap">Trạng thái</th>
                      {columns.map(c => <th key={c.key} className="px-3 py-2 whitespace-nowrap">{c.header}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {diags.slice(0, 200).map((d, i) => {
                      const key = String(d.row[matchKey!] ?? '').trim().toLowerCase()
                      const existing = key ? existingByKey.get(key) : undefined
                      return (
                        <tr key={i} className={ROW_BG[d.status]}>
                          <td className="px-2 py-2 text-slate-400 font-mono align-top">{d.excelRow}</td>
                          <td className="px-2 py-2 align-top">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${STATUS_BADGE[d.status].cls}`}>{STATUS_BADGE[d.status].label}</span>
                            {d.status === 'error' && <div className="mt-1 text-[11px] text-red-600 leading-tight max-w-[180px]">{d.errors.join('; ')}</div>}
                          </td>
                          {columns.map(c => {
                            const isChanged = d.changed.has(c.key)
                            const newText = cellText(d.row, c)
                            if (d.status === 'update' && isChanged) {
                              const oldText = existing ? dispVal(existing[c.key], c) : ''
                              return (
                                <td key={c.key} className="px-3 py-2 align-top whitespace-nowrap">
                                  {oldText && <span className="text-slate-400 line-through mr-1">{oldText}</span>}
                                  <span className="text-amber-700 font-semibold">{newText || '∅'}</span>
                                </td>
                              )
                            }
                            return <td key={c.key} className={`px-3 py-2 align-top ${d.status === 'unchanged' ? 'text-slate-400' : ''}`}>{newText}</td>
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {diags.length > 200 && <p className="text-xs text-slate-400">Xem trước 200/{diags.length} dòng đầu.</p>}
            </div>
            <div className="p-3 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0">
              {summary.new + summary.update === 0 && !hasError && <span className="text-xs text-slate-400 mr-auto">Không có gì để ghi (mọi dòng không đổi).</span>}
              <button onClick={() => setParsed(null)} className="h-9 px-4 rounded-md border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50">Hủy</button>
              <Button onClick={doImport} disabled={importing || hasError || (summary.new + summary.update === 0)} className="bg-emerald-600 hover:bg-emerald-700 h-9">
                {importing ? 'Đang nhập...' : `Xác nhận nhập (${summary.new + summary.update} dòng ghi)`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
