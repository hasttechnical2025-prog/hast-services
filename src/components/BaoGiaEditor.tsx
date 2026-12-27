"use client"

import { useState, type ReactNode } from "react"
import { Download, Plus, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { todayIsoVN } from "@/lib/bao-tri"
import { INVOICE_MAX_DECIMALS, calcInvoiceTotals, lineMath, roundDec } from "@/lib/invoice-math"
import { fmtMoney, fmtMoneyDec, parseDecMoney } from "@/ui"

// soPhieu / srcIds: CHỈ dùng hiển thị & khoanh vùng phiếu trong app (Công nợ) — KHÔNG
// đưa vào file báo giá .docx (bị lọc bỏ khi xuất). Giám định không dùng 2 field này.
// maHang/lineIds/ten0/gia0/vat0/dvt0: CHỈ dùng nội bộ Công nợ để theo dõi dòng gốc lúc nạp
// (chỉ ghi ngược xuống dòng vật tư khi user thực sự sửa giá/VAT/ĐVT). Báo giá .docx bỏ qua.
export type BaoGiaRow = {
  ten: string
  dvt: string
  sl: number
  gia: number
  vat: number
  gc: string
  soPhieu?: string
  soPhieuList?: string
  srcIds?: string[]
  maHang?: string
  lineIds?: string[]
  ten0?: string
  gia0?: number
  vat0?: number
  dvt0?: string
}

export const emptyBaoGiaRow = (defaultVat = 8): BaoGiaRow => ({ ten: '', dvt: 'Cái', sl: 1, gia: 0, vat: defaultVat, gc: '' })

const digits = (s: string) => s.replace(/[^\d]/g, '')
const asciiFile = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'khach'

// Soạn & xuất báo giá .docx (4 trang: giá gốc + 3 báo giá cạnh tranh theo % tự nhập).
// Dùng chung cho Tài chính > Công nợ và Theo dõi máy > Giám định — chỉ khác nguồn nạp `rows`.
export default function BaoGiaEditor({
  rows, onRowsChange, khachHang, onKhachHangChange, diaChi, onDiaChiChange,
  showNotification, onExported, toolbarExtra, rightToolbarExtra, footerExtra, emptyText, canExport = true, showSoPhieu = false,
  slDisabled = false, phieuChips = true, allowAddRow = true, footerRow2, defaultVat = 8,
}: {
  rows: BaoGiaRow[]
  onRowsChange: (rows: BaoGiaRow[]) => void
  khachHang: string
  onKhachHangChange: (v: string) => void
  diaChi: string
  onDiaChiChange: (v: string) => void
  showNotification: (type: 'success' | 'error', msg: string) => void
  onExported?: () => void
  toolbarExtra?: ReactNode
  rightToolbarExtra?: ReactNode
  footerExtra?: ReactNode
  emptyText?: string
  canExport?: boolean
  showSoPhieu?: boolean
  slDisabled?: boolean   // Công nợ: SL khóa (sửa SL dùng nút Tách dòng)
  phieuChips?: boolean   // false: ẩn chips "Xóa cả phiếu" (Công nợ tự quản việc chọn phiếu)
  allowAddRow?: boolean  // false: ẩn nút [+] Thêm dòng (Công nợ: phiếu sao hiện vậy, không thêm tay)
  footerRow2?: ReactNode // hàng nút thứ 2 dưới tổng tiền (Công nợ: Áp mẫu/Lưu mẫu · Tách/Excel)
  defaultVat?: number    // mức thuế VAT mặc định khi thêm dòng mới
}) {
  const [markups, setMarkups] = useState({ a: '3', b: '5', c: '6' })
  const [nam, setNam] = useState(() => todayIsoVN().slice(0, 4))
  const [exporting, setExporting] = useState(false)
  const [editingGia, setEditingGia] = useState<{ idx: number; raw: string } | null>(null)

  const upd = <K extends keyof BaoGiaRow>(i: number, f: K, v: BaoGiaRow[K]) =>
    onRowsChange(rows.map((r, idx) => (idx === i ? { ...r, [f]: v } : r)))
  const addRow = () => onRowsChange([...rows, emptyBaoGiaRow(defaultVat)])
  const delRow = (i: number) => {
    setEditingGia(null)
    onRowsChange(rows.filter((_, idx) => idx !== i))
  }
  // Danh sách phiếu đang có trong bảng (để "Xóa cả phiếu" 1 bấm) — chỉ ở Công nợ.
  const phieu: { id: string; label: string }[] = []
  if (showSoPhieu) {
    const seen = new Set<string>()
    for (const r of rows) for (const id of r.srcIds || []) {
      if (seen.has(id)) continue
      seen.add(id)
      phieu.push({ id, label: r.soPhieu && r.soPhieu !== 'nhiều' ? r.soPhieu : id.slice(0, 6) })
    }
  }
  // Xóa cả phiếu: gỡ mọi dòng có cùng phiếu nguồn (srcId).
  const delPhieu = (id: string) => {
    setEditingGia(null)
    onRowsChange(rows.filter(r => !(r.srcIds || []).includes(id)))
  }

  const totals = calcInvoiceTotals(
    rows.map(r => ({ so_luong: Number(r.sl) || 0, don_gia: Number(r.gia) || 0, vat: Number(r.vat) || 0 }))
  )

  const exportQuote = async () => {
    if (!canExport || rows.length === 0) return showNotification('error', 'Chưa có dữ liệu báo giá.')
    setExporting(true)
    try {
      const res = await fetch('/api/admin/bao-gia', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          khach_hang: khachHang, dia_chi: diaChi, nam,
          // Chỉ gửi các field của báo giá — bỏ soPhieu/srcIds/gia0/vat0/dvt0 (chỉ dùng nội bộ app)
          rows: rows.map(r => ({ ten: r.ten, dvt: r.dvt, sl: r.sl, gia: r.gia, vat: r.vat, gc: r.gc })),
          markups: [parseFloat(markups.a) || 0, parseFloat(markups.b) || 0, parseFloat(markups.c) || 0],
        }),
      })
      if (!res.ok) { const j = await res.json().catch(() => ({})); showNotification('error', j.error || 'Xuất thất bại'); return }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob); const a = document.createElement('a')
      a.href = url; a.download = `Bao-gia-${asciiFile(khachHang || 'khach')}.docx`; a.click(); URL.revokeObjectURL(url)
      showNotification('success', 'Đã xuất báo giá .docx.')
      onExported?.()
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setExporting(false) }
  }

  return (
    <>
      <div className="p-4 border-b border-slate-200 bg-slate-50/50 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Kính gửi</label>
            <Input value={khachHang} onChange={e => onKhachHangChange(e.target.value)} className="bg-white" placeholder="Tên hiển thị trên báo giá" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Địa chỉ</label>
            <Input value={diaChi} onChange={e => onDiaChiChange(e.target.value)} className="bg-white" />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {toolbarExtra}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Năm báo giá</label>
            <Input value={nam} onChange={e => setNam(digits(e.target.value))} className="bg-white w-24" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">% cạnh tranh (3 báo giá)</label>
            <div className="flex gap-1">
              <Input value={markups.a} onChange={e => setMarkups({ ...markups, a: e.target.value })} className="bg-white w-16 text-center" />
              <Input value={markups.b} onChange={e => setMarkups({ ...markups, b: e.target.value })} className="bg-white w-16 text-center" />
              <Input value={markups.c} onChange={e => setMarkups({ ...markups, c: e.target.value })} className="bg-white w-16 text-center" />
            </div>
          </div>
          {allowAddRow && <Button variant="outline" onClick={addRow} title="Thêm dòng" aria-label="Thêm dòng" className="h-9 w-9 p-0"><Plus className="w-4 h-4" /></Button>}
          <div className="ml-auto flex items-center gap-2">
            {rightToolbarExtra}
            <Button onClick={exportQuote} disabled={exporting || !canExport} title={exporting ? 'Đang xuất…' : 'Xuất báo giá (.docx)'} className="h-9 gap-1.5"><Download className={`w-4 h-4 ${exporting ? 'animate-pulse' : ''}`} /> Xuất báo giá (.docx)</Button>
          </div>
        </div>
      </div>

      {phieuChips && showSoPhieu && phieu.length > 0 && (
        <div className="px-4 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-500 mr-1">Xóa cả phiếu:</span>
          {phieu.map(p => (
            <button key={p.id} type="button" onClick={() => delPhieu(p.id)} title="Xóa toàn bộ dòng của phiếu này"
              className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono text-slate-600 bg-slate-100 hover:bg-red-50 hover:text-red-600 border border-slate-200 hover:border-red-200 rounded-full transition">
              {p.label} <X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 w-8">TT</th>
              {showSoPhieu && <th className="px-2 py-2 w-20">Số phiếu</th>}
              <th className="px-3 py-2">Tên hàng hóa</th>
              <th className="px-2 py-2 w-16">ĐVT</th>
              <th className="px-2 py-2 w-14 text-center">SL</th>
              <th className="px-3 py-2 w-32 text-right">Đơn giá</th>
              <th className="px-2 py-2 w-14 text-center">VAT</th>
              <th className="px-3 py-2 w-28 text-right">Thành tiền</th>
              <th className="px-3 py-2 w-36">Ghi chú</th>
              <th className="px-2 py-2 w-16 text-center">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr><td colSpan={showSoPhieu ? 10 : 9} className="px-4 py-6 text-center text-slate-400">{emptyText || 'Chưa có dòng nào. Bấm "Thêm dòng" để nhập thủ công.'}</td></tr>
            ) : rows.map((r, i) => {
              const rowMath = lineMath(r.sl, r.gia, r.vat)
              const giaVal = editingGia && editingGia.idx === i
                ? editingGia.raw
                : fmtMoneyDec(r.gia, INVOICE_MAX_DECIMALS)
              return (
                <tr key={i} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 text-slate-400">{i + 1}</td>
                  {showSoPhieu && <td className="px-2 py-1.5 t2 font-mono font-medium text-slate-700 whitespace-nowrap">{r.soPhieu === 'nhiều' && r.soPhieuList
                    ? <span className="cursor-help border-b border-dotted border-slate-300" title={`Gồm phiếu: ${r.soPhieuList}`}>nhiều</span>
                    : (r.soPhieu || '—')}</td>}
                  <td className="px-3 py-1.5"><Input value={r.ten} onChange={e => upd(i, 'ten', e.target.value)} className="h-8 bg-white" /></td>
                  <td className="px-2 py-1.5"><Input value={r.dvt} onChange={e => upd(i, 'dvt', e.target.value)} className="h-8 bg-white" /></td>
                  <td className="px-2 py-1.5">{slDisabled
                    ? <div className="h-8 flex items-center justify-center text-slate-700 font-medium" title="Sửa số lượng bằng nút Tách dòng">{r.sl}</div>
                    : <Input value={String(r.sl)} onChange={e => upd(i, 'sl', parseInt(digits(e.target.value)) || 0)} className="h-8 bg-white text-center" />}</td>
                  <td className="px-3 py-1.5">
                    <Input
                      value={giaVal}
                      onFocus={() => setEditingGia({ idx: i, raw: r.gia ? String(roundDec(r.gia, INVOICE_MAX_DECIMALS)).replace('.', ',') : '' })}
                      onChange={e => {
                        const raw = e.target.value
                        setEditingGia({ idx: i, raw })
                        const parsed = parseDecMoney(raw)
                        upd(i, 'gia', parsed == null ? 0 : roundDec(parsed, INVOICE_MAX_DECIMALS))
                      }}
                      onBlur={() => setEditingGia(null)}
                      className="h-8 bg-white text-right font-mono"
                    />
                  </td>
                  <td className="px-2 py-1.5"><Input value={String(r.vat)} onChange={e => upd(i, 'vat', parseFloat(e.target.value.replace(',', '.')) || 0)} className="h-8 bg-white text-center" /></td>
                  <td className="px-3 py-1.5 text-right font-mono font-medium text-slate-700 whitespace-nowrap">{fmtMoney(rowMath.thanhTien)}</td>
                  <td className="px-3 py-1.5"><Input value={r.gc} onChange={e => upd(i, 'gc', e.target.value)} className="h-8 bg-white" /></td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => delRow(i)}
                      title="Xóa dòng"
                      aria-label="Xóa dòng"
                      className="w-7 h-7 inline-flex items-center justify-center rounded border border-red-200 bg-white text-red-500 hover:bg-red-50 hover:text-red-700 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="p-4 border-t border-slate-200 bg-slate-50/50 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
            <span>Cộng: <b className="font-mono text-slate-800">{fmtMoney(totals.truocVat)} đ</b></span>
            <span>Thuế GTGT: <b className="font-mono text-slate-800">{fmtMoney(totals.tienVat)} đ</b></span>
            <span>Tổng cộng: <b className="font-mono text-slate-800">{fmtMoney(totals.tong)} đ</b></span>
          </div>
          {footerExtra && <div className="flex gap-2">{footerExtra}</div>}
        </div>
        {footerRow2}
      </div>
    </>
  )
}
