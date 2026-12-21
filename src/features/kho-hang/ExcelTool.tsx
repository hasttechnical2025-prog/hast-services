'use client'
import { useRef, useState } from 'react'
import { Download, Upload, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

// Công cụ Nhập/Xuất Excel (.xlsx) dùng chung.
export type ExcelCol = { header: string; key: string; toCsv?: (v: string | null | undefined) => string; parse?: (raw: string) => unknown }

type ExcelRow = Record<string, unknown>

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
}) {
  const [parsed, setParsed] = useState<ExcelRow[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const toStrOrUndef = (v: unknown): string | null | undefined => (v === undefined ? undefined : v == null ? null : String(v))
  const cellText = (r: ExcelRow, c: ExcelCol) => {
    if (r[c.key] === undefined) return ''
    return c.toCsv ? c.toCsv(toStrOrUndef(r[c.key])) : String(r[c.key] ?? '')
  }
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
      const headers = grid[0].map(h => h.trim().toLowerCase())
      const colIdx = columns.map(c => headers.indexOf(c.header.toLowerCase()))
      const hasHeaderMatch = colIdx.some(idx => idx >= 0)
      const recs: ExcelRow[] = []
      for (let i = 1; i < grid.length; i++) {
        const line = grid[i]
        if (!line.some(c => c.trim() !== '')) continue
        const obj: ExcelRow = {}
        columns.forEach((c, ci) => {
          // Nếu file có dòng tiêu đề khớp tên cột nhưng thiếu cột tùy chọn (VD file mẫu cũ) -> bỏ qua key để server không ghi đè null.
          if (hasHeaderMatch && colIdx[ci] < 0) return
          const raw = ((hasHeaderMatch ? line[colIdx[ci]] : line[ci]) ?? '').trim()
          obj[c.key] = c.parse ? c.parse(raw) : (raw || null)
        })
        if (requiredKeys.every(k => obj[k] != null && String(obj[k]).trim() !== '')) recs.push(obj)
      }
      if (recs.length === 0) { showNotification('error', 'Không có dòng hợp lệ (thiếu cột bắt buộc).'); setParsed(null); return }
      setParsed(recs)
    } catch { showNotification('error', 'Không đọc được file Excel.') }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = '' }
  }

  const doImport = async () => {
    if (!parsed) return
    setImporting(true)
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [payloadKey]: parsed }) })
      if (res.ok) {
        const d = await res.json() as { count?: number; geocoded?: number }
        showNotification('success', `Đã import ${d.count ?? parsed.length} ${unit}.` + (d.geocoded ? ` Tự tính KM cho ${d.geocoded} dòng.` : ''))
        setParsed(null)
        onSuccess()
      } else {
        const err = await res.json().catch(() => ({ error: 'Lỗi không xác định' })) as { error?: string }
        showNotification('error', 'Lỗi import: ' + (err.error || 'Lỗi không xác định'))
      }
    } catch { showNotification('error', 'Lỗi kết nối khi import.') }
    finally { setImporting(false) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={exportExcel} disabled={busy} className="gap-2">{busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {busy ? 'Đang xử lý…' : `${exportLabel} (${rows.length})`}</Button>
        {canImport && (
          <>
            <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} className="hidden" />
            <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy} className="gap-2">{busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} {busy ? 'Đang đọc file…' : 'Nhập từ Excel'}</Button>
          </>
        )}
      </div>
      {canImport && parsed && (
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
                {parsed.slice(0, 50).map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">{columns.map(c => <td key={c.key} className="px-3 py-2">{cellText(r, c)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsed.length > 50 && <p className="text-xs text-slate-400">Xem trước 50/{parsed.length} dòng đầu.</p>}
        </div>
      )}
    </div>
  )
}
