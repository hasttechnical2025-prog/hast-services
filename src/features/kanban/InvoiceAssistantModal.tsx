"use client"

import { useState, type ReactNode } from "react"
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle,
  CheckSquare,
  Download,
  FileText,
  Hash,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Upload,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fmtMoney, fmtMoneyDec, parseDecMoney } from "@/ui/format"
import {
  INVOICE_MAX_DECIMALS,
  calcInvoiceTotals,
  checkInvoicePreflight,
  lineMath,
  roundDec,
  solveUnitPriceFromAfterVat,
  tenHangKeToan,
  type AggVatTuRow,
} from "@/lib/invoice-math"

export type ModalBuyerInfo = {
  ten: string
  mst: string
  qhns: string
  diaChi: string
  email: string
}

export type SaveBatchItem = {
  line_ids: string[]
  ma_hang: string
  ten_hang?: string
  don_gia?: number
  don_vi_tinh?: string
  thu_tu: number
}

export type PendingHandoverDraft = {
  isDirty: boolean
  saveAsTemplate: boolean
  saveItems: SaveBatchItem[]
  previewItems: { ten: string; dvt: string; so_luong: number; don_gia: number; vat: number }[]
  preflightItems: { ten_hang: string; so_luong: number; don_gia: number; vat: number }[]
}

export type InvoiceAssistantModalProps = {
  trangThaiHd: 'Chờ xuất HĐ' | 'Đang xử lý HĐ' | 'Đã lên hóa đơn' | 'Đã thanh toán'
  reports: string[]
  buyer: ModalBuyerInfo
  rows: AggVatTuRow[]
  lamTron: number
  allMienPhi: boolean
  lyDoTra?: string | null
  hasTemplate: boolean
  hasOriginalSnapshot: boolean
  lockedByOther: boolean
  lockedByName?: string | null
  canEditItems: boolean
  isKeToan: boolean
  canGiao: boolean
  minvoiceExported: boolean
  minvoiceLan: number
  invoiceNum: string
  onInvoiceNumChange: (v: string) => void
  completing: boolean
  importingXlsx: boolean
  itemImportResult: { count: number } | null
  onClearImportResult: () => void
  onClose: () => void
  onSaveBatch: (items: SaveBatchItem[], saveAsTemplate: boolean) => Promise<boolean>
  onResetRow: (row: AggVatTuRow) => Promise<void>
  onRestoreOriginal: () => Promise<void>
  onApplyTemplate: () => Promise<void>
  onExportExcel: (rows: AggVatTuRow[]) => Promise<void>
  onImportExcel: (file: File) => Promise<void>
  onExportMinvoice: () => void
  onHandover: (draft: PendingHandoverDraft) => void
  onReturnToCol1: () => void
  onCompleteInvoice: () => void
  onMoveBackToCol2: () => void
  onOpenPayModal: () => void
  onUnmarkPaid: () => void
  renderSheetPreview: (items: { ten: string; dvt: string; so_luong: number; don_gia: number; vat: number }[]) => ReactNode
}

type DraftRow = {
  key: string
  line_ids: string[]
  ma_hang: string
  ten_hang: string
  ten0: string
  so_luong: number
  don_gia: number
  gia0: number
  dgText: string
  vat: number
  dvt: string
  dvt0: string
  ghepMa: boolean
  afterText: string
  solved: { diff: number; decimals: number } | null
}

type AfterVatMode = 'unit' | 'line'

const DVT_SUGGESTIONS = [
  'Cái', 'Hộp', 'Chiếc', 'Bộ', 'Ram', 'Cuộn', 'Chai', 'Lọ', 'Gói',
  'Thùng', 'Bình', 'Cây', 'Tờ', 'Kg', 'Mét', 'Tháng', 'Bản', 'Máy',
]

function parseIntMoney(str: string): number {
  const digits = String(str ?? '').replace(/[^\d]/g, '')
  return digits ? Number(digits) : 0
}

function formatAfterInput(sl: number, dg: number, vat: number, mode: AfterVatMode): string {
  const m = lineMath(sl, dg, vat)
  if (m.tong <= 0) return ''
  const v = mode === 'unit' && sl > 0 ? Math.round(m.tong / sl) : m.tong
  return fmtMoney(v)
}

function buildDraftRows(rows: AggVatTuRow[], mode: AfterVatMode): DraftRow[] {
  return rows.map(r => ({
    key: r.key,
    line_ids: r.line_ids,
    ma_hang: r.ma_hang,
    ten_hang: r.ten_hang,
    ten0: r.ten_hang,
    so_luong: r.so_luong,
    don_gia: r.don_gia,
    gia0: r.don_gia,
    dgText: r.don_gia ? fmtMoneyDec(r.don_gia, INVOICE_MAX_DECIMALS) : '',
    vat: r.vat,
    dvt: r.dvt,
    dvt0: r.dvt,
    ghepMa: r.ghepMa,
    afterText: formatAfterInput(r.so_luong, r.don_gia, r.vat, mode),
    solved: null,
  }))
}

function computeRowsSignature(rows: AggVatTuRow[]): string {
  return rows
    .map(r => `${r.key}|${r.ten_hang}|${r.dvt}|${r.don_gia}|${r.so_luong}|${r.vat}|${r._ord}`)
    .join(';;')
}

export default function InvoiceAssistantModal(props: InvoiceAssistantModalProps) {
  const {
    trangThaiHd,
    reports,
    buyer,
    rows,
    lamTron,
    allMienPhi,
    lyDoTra,
    hasTemplate,
    hasOriginalSnapshot,
    lockedByOther,
    lockedByName,
    canEditItems,
    isKeToan,
    canGiao,
    minvoiceExported,
    minvoiceLan,
    invoiceNum,
    onInvoiceNumChange,
    completing,
    importingXlsx,
    itemImportResult,
    onClearImportResult,
    onClose,
    onSaveBatch,
    onResetRow,
    onRestoreOriginal,
    onApplyTemplate,
    onExportExcel,
    onImportExcel,
    onExportMinvoice,
    onHandover,
    onReturnToCol1,
    onCompleteInvoice,
    onMoveBackToCol2,
    onOpenPayModal,
    onUnmarkPaid,
    renderSheetPreview,
  } = props

  // Mặc định: Đơn giá sau VAT (theo yêu cầu office)
  const [afterVatMode, setAfterVatMode] = useState<AfterVatMode>('unit')
  const [showSheetPreview, setShowSheetPreview] = useState(false)
  const [saveAsTemplate, setSaveAsTemplate] = useState(false)
  const [savingBatch, setSavingBatch] = useState(false)
  const [applyingTpl, setApplyingTpl] = useState(false)
  const [restoringOrig, setRestoringOrig] = useState(false)
  const [resettingKey, setResettingKey] = useState<string | null>(null)

  const serverSig = computeRowsSignature(rows)
  const [prevSig, setPrevSig] = useState(serverSig)
  const [draftRows, setDraftRows] = useState<DraftRow[]>(() => buildDraftRows(rows, 'unit'))

  // Đồng bộ lại bản nháp khi dữ liệu server thay đổi (sau Lưu, Áp mẫu, Nhập Excel, Reset)
  if (prevSig !== serverSig) {
    setPrevSig(serverSig)
    setDraftRows(buildDraftRows(rows, afterVatMode))
  }

  const isCol1 = trangThaiHd === 'Chờ xuất HĐ'
  const isCol2 = trangThaiHd === 'Đang xử lý HĐ'

  const effectiveRows = canEditItems ? draftRows : rows.map(r => ({
    key: r.key,
    line_ids: r.line_ids,
    ma_hang: r.ma_hang,
    ten_hang: r.ten_hang,
    ten0: r.ten_hang,
    so_luong: r.so_luong,
    don_gia: r.don_gia,
    gia0: r.don_gia,
    dgText: fmtMoneyDec(r.don_gia, INVOICE_MAX_DECIMALS),
    vat: r.vat,
    dvt: r.dvt,
    dvt0: r.dvt,
    ghepMa: r.ghepMa,
    afterText: '',
    solved: null,
  }))

  // Kiểm tra có thay đổi chưa lưu không (tên / ĐVT / đơn giá / thứ tự)
  const isDirty = canEditItems && (
    draftRows.length !== rows.length ||
    draftRows.some((r, idx) => {
      const orig = rows[idx]
      if (!orig || orig.key !== r.key) return true
      if (r.ten_hang.trim() !== r.ten0.trim()) return true
      if (r.dvt.trim() !== r.dvt0.trim()) return true
      if (Math.abs(r.don_gia - r.gia0) > 1e-6) return true
      return false
    })
  )

  // Khi đang sửa ở Cột 1, làm tròn luôn = 0 (không dùng lam_tron nữa).
  // Cột 3/4 lịch sử giữ nguyên lamTron read-only nếu khác 0.
  const effectiveLamTron = isCol1 ? 0 : lamTron
  const totals = calcInvoiceTotals(effectiveRows, effectiveLamTron)

  const preflight = checkInvoicePreflight({
    buyer: { ten: buyer.ten, mst: buyer.mst, dia_chi: buyer.diaChi },
    items: effectiveRows.map(r => ({
      ten_hang: r.ten_hang,
      so_luong: r.so_luong,
      don_gia: r.don_gia,
      vat: r.vat,
    })),
    allMienPhi,
  })

  const mstErr = preflight.errors.find(e => e.code === 'invalid_mst')
  const mstWarn = preflight.warnings.find(w => w.code === 'mst_checksum')

  const switchAfterMode = (mode: AfterVatMode) => {
    setAfterVatMode(mode)
    setDraftRows(prev =>
      prev.map(r => ({
        ...r,
        afterText: formatAfterInput(r.so_luong, r.don_gia, r.vat, mode),
      }))
    )
  }

  const moveDraftRow = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= draftRows.length || to >= draftRows.length) return
    setDraftRows(prev => {
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  const updateTen = (idx: number, val: string) => {
    setDraftRows(prev => prev.map((r, i) => (i === idx ? { ...r, ten_hang: val } : r)))
  }

  const updateDvt = (idx: number, val: string) => {
    setDraftRows(prev => prev.map((r, i) => (i === idx ? { ...r, dvt: val } : r)))
  }

  const updateDonGiaRaw = (idx: number, raw: string) => {
    setDraftRows(prev =>
      prev.map((r, i) => {
        if (i !== idx) return r
        const parsed = parseDecMoney(raw)
        const nextDg = parsed == null ? 0 : roundDec(parsed, INVOICE_MAX_DECIMALS)
        return {
          ...r,
          dgText: raw,
          don_gia: nextDg,
          solved: null,
          afterText: formatAfterInput(r.so_luong, nextDg, r.vat, afterVatMode),
        }
      })
    )
  }

  const blurDonGia = (idx: number) => {
    setDraftRows(prev =>
      prev.map((r, i) =>
        i === idx
          ? { ...r, dgText: r.don_gia ? fmtMoneyDec(r.don_gia, INVOICE_MAX_DECIMALS) : '' }
          : r
      )
    )
  }

  const updateAfterVatRaw = (idx: number, raw: string) => {
    const targetInput = parseIntMoney(raw)
    setDraftRows(prev =>
      prev.map((r, i) => {
        if (i !== idx) return r
        if (targetInput <= 0) {
          return {
            ...r,
            afterText: raw.replace(/[^\d.,]/g, ''),
            don_gia: 0,
            dgText: '',
            solved: null,
          }
        }
        const targetLineTotal = afterVatMode === 'unit' ? targetInput * r.so_luong : targetInput
        const res = solveUnitPriceFromAfterVat(targetLineTotal, r.so_luong, r.vat, INVOICE_MAX_DECIMALS)
        return {
          ...r,
          afterText: fmtMoney(targetInput),
          don_gia: res.donGia,
          dgText: fmtMoneyDec(res.donGia, INVOICE_MAX_DECIMALS),
          solved: { diff: res.diff, decimals: res.decimals },
        }
      })
    )
  }

  const buildSavePayload = (): SaveBatchItem[] =>
    draftRows.map((r, idx) => {
      const tenChanged = r.ten_hang.trim() !== r.ten0.trim()
      const giaChanged = Math.abs(r.don_gia - r.gia0) > 1e-6
      const dvtChanged = r.dvt.trim() !== r.dvt0.trim()
      // Gửi ten_hang khi tên thay đổi hoặc đang tick lưu mẫu khách.
      // Lưu ý: với hàng kho (ghepMa=true), tenHangKeToan luôn tự ghép " - <Mã>" nếu tên chưa chứa mã.
      const includeTen = tenChanged || saveAsTemplate
      return {
        line_ids: r.line_ids,
        ma_hang: r.ma_hang,
        ...(includeTen ? { ten_hang: r.ten_hang } : {}),
        ...(giaChanged || saveAsTemplate ? { don_gia: r.don_gia } : {}),
        ...(dvtChanged || saveAsTemplate ? { don_vi_tinh: r.dvt } : {}),
        thu_tu: idx,
      }
    })

  const handleSaveAll = async (): Promise<boolean> => {
    if (!canEditItems || draftRows.length === 0) return true
    setSavingBatch(true)
    try {
      return await onSaveBatch(buildSavePayload(), saveAsTemplate)
    } finally {
      setSavingBatch(false)
    }
  }

  // Bấm "Xem & Bàn giao Kế toán →": CHƯA ghi xuống DB! Đưa thẳng bản nháp lên form mô phỏng hóa đơn;
  // chỉ chốt lưu xuống DB khi office bấm xác nhận "Bàn giao kế toán →" ở form mô phỏng.
  const handleHandoverClick = () => {
    if (preflight.blocked) return
    onHandover({
      isDirty,
      saveAsTemplate,
      saveItems: buildSavePayload(),
      previewItems: sheetItems,
      preflightItems: effectiveRows.map(r => ({
        ten_hang: r.ten_hang,
        so_luong: r.so_luong,
        don_gia: r.don_gia,
        vat: r.vat,
      })),
    })
  }

  const handleRestoreOriginalClick = async () => {
    setRestoringOrig(true)
    try {
      await onRestoreOriginal()
    } finally {
      setRestoringOrig(false)
    }
  }

  const handleApplyTplClick = async () => {
    setApplyingTpl(true)
    try {
      await onApplyTemplate()
    } finally {
      setApplyingTpl(false)
    }
  }

  const handleResetRowClick = async (row: DraftRow) => {
    setResettingKey(row.key)
    try {
      await onResetRow({
        key: row.key,
        line_ids: row.line_ids,
        ma_hang: row.ma_hang,
        ten_hang: row.ten_hang,
        so_luong: row.so_luong,
        don_gia: row.don_gia,
        vat: row.vat,
        dvt: row.dvt,
        ghepMa: row.ghepMa,
        _ord: 0,
      })
    } finally {
      setResettingKey(null)
    }
  }

  const sheetItems = effectiveRows.map(r => ({
    ten: tenHangKeToan(r.ten_hang, r.ma_hang, r.ghepMa),
    dvt: r.dvt || 'Cái',
    so_luong: r.so_luong,
    don_gia: r.don_gia,
    vat: r.vat,
  }))

  const badgeTone = isCol1
    ? 'bg-blue-600 text-white'
    : isCol2
      ? 'bg-amber-500 text-white'
      : trangThaiHd === 'Đã lên hóa đơn'
        ? 'bg-emerald-600 text-white'
        : 'bg-indigo-600 text-white'

  const badgeLabel = isCol1
    ? 'Cột 1 · Chờ lên HĐ'
    : isCol2
      ? 'Cột 2 · KT-HC lên HĐ'
      : trangThaiHd === 'Đã lên hóa đơn'
        ? 'Cột 3 · Chờ thanh toán'
        : 'Cột 4 · Đã thanh toán'

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        className={`bg-white rounded-xl shadow-xl w-full ${canEditItems ? 'max-w-5xl' : 'max-w-4xl'} max-h-[92vh] flex flex-col overflow-hidden`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${badgeTone}`}>
              {badgeLabel}
            </span>
            <h3 className="text-base font-semibold text-slate-800 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-blue-600 shrink-0" />
              {canEditItems ? 'Trợ thủ lập Hóa đơn nhanh' : 'Chi tiết hóa đơn'}
            </h3>
            {reports.length > 0 && (
              <span className="text-xs text-slate-500 font-mono truncate">
                Phiếu: {reports.join(', ')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isCol2 && (
              <span
                className={`text-xs px-2.5 py-0.5 rounded-full border font-medium ${
                  minvoiceExported
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                {minvoiceExported
                  ? `✓ Đã xuất M-Invoice${minvoiceLan > 1 ? ` (${minvoiceLan}×)` : ''}`
                  : 'Chưa xuất file M-Invoice'}
              </span>
            )}
            <button
              onClick={onClose}
              aria-label="Đóng"
              className="text-slate-400 hover:text-slate-600 font-bold text-lg px-1"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Lý do kế toán trả lại (chỉ Cột 1) */}
          {isCol1 && lyDoTra && (
            <div className="text-xs bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5 text-rose-800">
              <b>⚠ Kế toán trả lại — cần sửa:</b> {lyDoTra}
            </div>
          )}

          {/* Khóa bởi đồng nghiệp */}
          {lockedByOther && (
            <div className="flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-xs px-3 py-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Phiếu đang được <b>{lockedByName || 'đồng nghiệp'}</b> khóa — chỉ xem, không sửa được.
              </span>
            </div>
          )}

          {/* Preflight Checklist ở Cột 1: lỗi bắt buộc (CHẶN) + cảnh báo */}
          {isCol1 && preflight.errors.length > 0 && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 text-rose-800 px-3.5 py-2.5 text-xs space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                Thiếu thông tin bắt buộc — chưa thể bàn giao Kế toán:
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {preflight.errors.map(err => (
                  <li key={err.code}>{err.message}</li>
                ))}
              </ul>
            </div>
          )}
          {isCol1 && preflight.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-800 px-3.5 py-2.5 text-xs space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                Lưu ý cần kiểm tra:
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {preflight.warnings.map(w => (
                  <li key={w.code}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Thông tin khách hàng (KHÔNG có bất kỳ nút Copy nào) */}
          <div className="bg-slate-50/80 p-3.5 rounded-lg border border-slate-200/80 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <div className="t3 font-bold text-slate-400 uppercase">Tên đơn vị mua</div>
              <div className="font-semibold text-slate-800 mt-0.5">
                {buyer.ten ? buyer.ten : <span className="text-rose-600 font-bold">⚠ Thiếu tên đơn vị</span>}
              </div>
            </div>
            <div>
              <div className="t3 font-bold text-slate-400 uppercase">Mã số thuế</div>
              <div className={`font-mono font-semibold mt-0.5 ${mstErr ? 'text-rose-600' : mstWarn ? 'text-amber-700' : 'text-slate-800'}`}>
                {buyer.mst ? (
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    <span>{buyer.mst}</span>
                    {mstErr && <span className="font-sans text-[11px] font-bold text-rose-600">⚠ Sai định dạng MST</span>}
                    {!mstErr && mstWarn && <span className="font-sans text-[11px] font-semibold text-amber-700">⚠ Kiểm tra lại số</span>}
                  </span>
                ) : (
                  <span className="text-slate-400 italic font-sans font-normal">Chưa khai báo MST</span>
                )}
              </div>
            </div>
            <div>
              <div className="t3 font-bold text-slate-400 uppercase" title="Mã đơn vị quan hệ ngân sách — chỉ đơn vị hưởng ngân sách NN">
                Mã đơn vị QHNS
              </div>
              <div className="font-mono text-slate-700 mt-0.5">
                {buyer.qhns || <span className="text-slate-400 italic">Không có</span>}
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="t3 font-bold text-slate-400 uppercase">Địa chỉ xuất hóa đơn</div>
              <div className="text-slate-800 mt-0.5 break-words">
                {buyer.diaChi ? buyer.diaChi : <span className="text-rose-600 font-bold">⚠ Thiếu địa chỉ xuất HĐ</span>}
              </div>
            </div>
            <div>
              <div className="t3 font-bold text-slate-400 uppercase">Email nhận hóa đơn</div>
              <div className="text-slate-800 mt-0.5 break-all leading-snug">
                {buyer.email
                  ? buyer.email.split(';').map(e => e.trim()).filter(Boolean).map((e, i) => <div key={i}>{e}</div>)
                  : <span className="text-slate-400 italic">Chưa khai báo Email</span>}
              </div>
            </div>
          </div>

          {/* Chế độ Xem dạng tờ Hóa đơn (inline preview cho Cột 2/3/4 hoặc Cột 1 khi bật) */}
          {showSheetPreview ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600 uppercase">Bản thể hiện tờ hóa đơn (khớp 100% M-Invoice)</span>
                <Button size="sm" variant="outline" onClick={() => setShowSheetPreview(false)} className="h-8 text-xs">
                  ← Quay lại bảng chi tiết
                </Button>
              </div>
              <div className="rounded-lg bg-slate-100 p-3 sm:p-4 overflow-x-auto border border-slate-200">
                {renderSheetPreview(sheetItems)}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Toolbar bảng hàng hóa */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Danh sách hàng hóa / dịch vụ ({effectiveRows.length} dòng)
                  </span>
                  {canEditItems && (
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
                      <button
                        type="button"
                        onClick={() => switchAfterMode('unit')}
                        className={`px-2.5 py-1 rounded-md font-semibold transition ${
                          afterVatMode === 'unit'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 hover:text-slate-800'
                        }`}
                      >
                        Đơn giá sau VAT
                      </button>
                      <button
                        type="button"
                        onClick={() => switchAfterMode('line')}
                        className={`px-2.5 py-1 rounded-md font-semibold transition ${
                          afterVatMode === 'line'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 hover:text-slate-800'
                        }`}
                      >
                        Thành tiền sau VAT
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {canEditItems && hasOriginalSnapshot && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleRestoreOriginalClick}
                      disabled={restoringOrig || savingBatch}
                      className="h-8 text-xs gap-1 border-slate-300 text-slate-600 hover:bg-slate-50"
                      title="Khôi phục lại giá / tên / ĐVT gốc như trước khi đẩy từ Công nợ"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {restoringOrig ? 'Đang khôi phục…' : 'Về giá gốc'}
                    </Button>
                  )}
                  {canEditItems && hasTemplate && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleApplyTplClick}
                      disabled={applyingTpl || savingBatch}
                      className="h-8 text-xs gap-1 border-amber-300 text-amber-700 hover:bg-amber-50"
                      title="Điền tên + đơn giá + ĐVT đã lưu của khách này"
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      {applyingTpl ? 'Đang áp…' : 'Áp mẫu khách'}
                    </Button>
                  )}

                  {canEditItems && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onExportExcel(draftRows.map((r, i) => ({ ...r, _ord: i })))}
                        className="h-8 text-xs gap-1"
                        title="Xuất Excel để đảo thứ tự / sửa hàng loạt (có sẵn cột nhập Đơn giá sau VAT)"
                      >
                        <Download className="w-3.5 h-3.5" /> Xuất Excel
                      </Button>
                      <label
                        className={`h-8 px-3 text-xs gap-1 inline-flex items-center rounded-md border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer text-slate-700 font-medium ${
                          importingXlsx ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        {importingXlsx ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        {importingXlsx ? 'Đang nhập…' : 'Nhập Excel'}
                        <input
                          type="file"
                          accept=".xlsx"
                          className="hidden"
                          disabled={importingXlsx}
                          onChange={e => {
                            const f = e.target.files?.[0]
                            if (f) onImportExcel(f)
                            e.target.value = ''
                          }}
                        />
                      </label>
                    </>
                  )}

                  {!canEditItems && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setShowSheetPreview(true)}
                      className="h-8 text-xs gap-1"
                    >
                      <FileText className="w-3.5 h-3.5" /> Xem dạng tờ HĐ
                    </Button>
                  )}

                  {isKeToan && isCol2 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onExportMinvoice}
                      className="h-8 text-xs gap-1 border-blue-300 text-blue-700 hover:bg-blue-50 font-semibold"
                      title="Xuất file Excel đúng mẫu M-invoice 32 cột để import"
                    >
                      <Download className="w-3.5 h-3.5" /> Xuất M-invoice
                    </Button>
                  )}
                </div>
              </div>

              {/* Thông báo sau khi Nhập Excel */}
              {itemImportResult && (
                <div className="flex items-center gap-2 t2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md px-2.5 py-1.5">
                  <CheckCircle className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>
                    Đã nhập Excel: cập nhật <b>{itemImportResult.count}</b> dòng hàng hóa. Kiểm tra lại bảng bên dưới trước khi bàn giao.
                  </span>
                  <button onClick={onClearImportResult} className="ml-auto text-emerald-600 hover:text-emerald-800 shrink-0" title="Đóng">
                    ✕
                  </button>
                </div>
              )}

              <datalist id="dvt-suggest">
                {DVT_SUGGESTIONS.map(u => <option key={u} value={u} />)}
              </datalist>

              {/* Bảng hàng hóa: Cột 1 = sửa trực tiếp toàn bảng; Cột 2/3/4 = chỉ đọc 0 nút Copy */}
              {canEditItems ? (
                <>
                  <div className="border border-slate-200 rounded-lg overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse min-w-[840px]">
                      <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-200">
                        <tr>
                          <th className="px-2 py-2.5 text-center w-14">TT</th>
                          <th className="px-2.5 py-2.5">Tên hàng trên hóa đơn</th>
                          <th className="px-2 py-2.5 text-center w-14">SL</th>
                          <th className="px-2 py-2.5 text-center w-20">ĐVT</th>
                          <th className="px-2.5 py-2.5 text-right w-28">Đơn giá trước VAT</th>
                          <th className="px-2 py-2.5 text-center w-14">VAT</th>
                          <th className="px-2.5 py-2.5 text-right w-28 bg-blue-50/80 text-blue-700 leading-tight">
                            {afterVatMode === 'unit' ? (
                              <>★ Đơn giá<br /><span className="normal-case font-semibold">(sau VAT)</span></>
                            ) : (
                              <>★ Thành tiền<br /><span className="normal-case font-semibold">(sau VAT)</span></>
                            )}
                          </th>
                          <th className="px-2.5 py-2.5 text-right w-32 leading-tight">
                            Tổng dòng<br /><span className="normal-case font-semibold whitespace-nowrap">(M-Inv)</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {draftRows.map((r, i) => {
                          const m = lineMath(r.so_luong, r.don_gia, r.vat)
                          const isZeroPrice = !allMienPhi && (Number(r.don_gia) || 0) <= 0
                          const resolvedInvoiceName = tenHangKeToan(r.ten_hang, r.ma_hang, r.ghepMa)
                          const willAppendCode = r.ghepMa && !!r.ten_hang.trim() && resolvedInvoiceName !== r.ten_hang.trim()
                          return (
                            <tr
                              key={r.key}
                              className="align-top hover:bg-slate-50/40"
                            >
                              <td className="px-1.5 py-2 text-center">
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => moveDraftRow(i, i - 1)}
                                    disabled={i === 0}
                                    className="p-0.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                    title="Đưa lên"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <span className="text-[11px] font-medium text-slate-500 leading-none py-0.5">{i + 1}</span>
                                  <button
                                    type="button"
                                    onClick={() => moveDraftRow(i, i + 1)}
                                    disabled={i === draftRows.length - 1}
                                    className="p-0.5 rounded border border-slate-200 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                    title="Đưa xuống"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              </td>
                              <td className="px-2 py-2">
                                <textarea
                                  value={r.ten_hang}
                                  onChange={e => updateTen(i, e.target.value.replace(/\n/g, ' '))}
                                  placeholder="Tên hàng trên hóa đơn"
                                  rows={1}
                                  className={`w-full min-h-8 rounded-md border bg-white px-2.5 py-1.5 text-xs leading-snug resize-none [field-sizing:content] break-words focus:outline-none focus:ring-2 focus:ring-blue-500 ${!r.ten_hang.trim() ? 'border-rose-400' : 'border-slate-200'}`}
                                />
                                <div className="flex items-center gap-2 mt-1 t3 text-slate-400 flex-wrap">
                                  <span className="font-mono">Mã: {r.ma_hang}</span>
                                  {willAppendCode && (
                                    <span className="text-blue-600 font-medium" title={`Tên sẽ xuất lên hóa đơn: ${resolvedInvoiceName}`}>
                                      · lên HĐ tự ghép: - {r.ma_hang}
                                    </span>
                                  )}
                                  {r.ma_hang !== 'PHIBT' && (
                                    <button
                                      type="button"
                                      onClick={() => handleResetRowClick(r)}
                                      disabled={resettingKey === r.key || savingBatch}
                                      className="inline-flex items-center gap-0.5 text-slate-400 hover:text-rose-600 ml-auto"
                                      title="Xóa mẫu khách của mã này & đưa về tên kho gốc"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      {resettingKey === r.key ? 'Đang reset…' : 'Reset mẫu'}
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className={`px-2 py-2.5 text-center font-semibold ${r.so_luong <= 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                                {r.so_luong}
                              </td>
                              <td className="px-2 py-2">
                                <Input
                                  value={r.dvt}
                                  onChange={e => updateDvt(i, e.target.value)}
                                  placeholder="Cái"
                                  list="dvt-suggest"
                                  className="h-8 bg-white text-xs text-center px-1.5"
                                />
                              </td>
                              <td className="px-2 py-2">
                                <Input
                                  value={r.dgText}
                                  onChange={e => updateDonGiaRaw(i, e.target.value)}
                                  onBlur={() => blurDonGia(i)}
                                  inputMode="decimal"
                                  placeholder="0"
                                  className={`h-8 bg-white text-xs font-mono text-right px-2 ${isZeroPrice ? 'border-amber-400 bg-amber-50/40' : ''}`}
                                />
                              </td>
                              <td className="px-2 py-2.5 text-center font-mono text-slate-600">{r.vat}%</td>
                              <td className="px-2 py-2 bg-blue-50/50">
                                <Input
                                  value={r.afterText}
                                  onChange={e => updateAfterVatRaw(i, e.target.value)}
                                  inputMode="numeric"
                                  placeholder={afterVatMode === 'unit' ? 'Đơn giá sau VAT' : 'Tổng dòng sau VAT'}
                                  className="h-8 bg-white border-blue-400 text-blue-700 font-bold text-xs font-mono text-right px-2 focus-visible:ring-blue-500"
                                />
                              </td>
                              <td className="px-2.5 py-2 text-right">
                                <div className="font-mono font-bold text-slate-800">{fmtMoney(m.tong)}</div>
                                {r.solved ? (
                                  r.solved.diff === 0 ? (
                                    <div className="t3 text-emerald-600 font-medium">
                                      ✓ Khớp M-Inv{r.solved.decimals >= 3 ? ` (${r.solved.decimals} tp)` : ''}
                                    </div>
                                  ) : (
                                    <div className="t3 text-amber-600 font-medium">Lệch {r.solved.diff}đ</div>
                                  )
                                ) : isZeroPrice ? (
                                  <div className="t3 text-amber-600 font-medium">Chưa có giá</div>
                                ) : (
                                  <div className="t3 text-slate-400">trước VAT: {fmtMoney(m.thanhTien)}</div>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                        {draftRows.length === 0 && (
                          <tr>
                            <td colSpan={8} className="px-3 py-6 text-center text-slate-400 italic">
                              Thẻ chưa có dòng hàng hóa nào.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="t3 text-slate-500 space-y-0.5 leading-relaxed">
                    <div>💡 Gõ số sau thuế vào cột xanh dương — hệ thống tự chia ngược ra đơn giá trước VAT (lên đến {INVOICE_MAX_DECIMALS} chữ số thập phân).</div>
                    <div>Vật tư chưa đổi tên vẫn giữ tự động ghép <b>Tên - Mã</b>.</div>
                  </div>
                </>
              ) : (
                /* Bảng CHỈ ĐỌC gọn gàng cho Cột 2 (KTHC) & Cột 3/4 — 0 nút Copy */
                <div className="border border-slate-200 rounded-lg overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-700 min-w-[640px]">
                    <thead className="bg-slate-50 text-slate-500 font-semibold uppercase border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5 text-center w-12">STT</th>
                        <th className="px-3 py-2.5">Tên hàng hóa, dịch vụ</th>
                        <th className="px-3 py-2.5 text-center w-16">ĐVT</th>
                        <th className="px-3 py-2.5 text-center w-14">SL</th>
                        <th className="px-3 py-2.5 text-right w-36">Đơn giá</th>
                        <th className="px-3 py-2.5 text-center w-14">VAT</th>
                        <th className="px-3 py-2.5 text-right w-32">Thành tiền</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white font-medium">
                      {effectiveRows.map((v, i) => {
                        const m = lineMath(v.so_luong, v.don_gia, v.vat)
                        return (
                          <tr key={v.key} className="hover:bg-slate-50/50">
                            <td className="px-3 py-2.5 text-center text-slate-400">{i + 1}</td>
                            <td className="px-3 py-2.5 text-slate-800">
                              {tenHangKeToan(v.ten_hang, v.ma_hang, v.ghepMa)}
                            </td>
                            <td className="px-3 py-2.5 text-center text-slate-500">{v.dvt || 'Cái'}</td>
                            <td className="px-3 py-2.5 text-center font-semibold">{v.so_luong}</td>
                            <td className="px-3 py-2.5 text-right font-mono">
                              {fmtMoneyDec(v.don_gia, INVOICE_MAX_DECIMALS)}
                            </td>
                            <td className="px-3 py-2.5 text-center font-mono">{v.vat}%</td>
                            <td className="px-3 py-2.5 text-right font-mono font-medium text-slate-800">
                              {fmtMoney(m.thanhTien)}
                            </td>
                          </tr>
                        )
                      })}
                      {effectiveRows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-6 text-center text-slate-400 italic">
                            Không có dòng hàng hóa.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tổng cộng tài chính — chuẩn từng dòng M-Invoice, KHÔNG có nút sửa làm tròn */}
          <div className="bg-slate-50/70 p-4 rounded-lg border border-slate-200/80 flex flex-col gap-1.5">
            <div className="flex justify-between items-center text-xs text-slate-500">
              <span>Cộng tiền hàng (trước thuế):</span>
              <span className="font-mono font-bold text-slate-700">{fmtMoney(totals.truocVat)} đ</span>
            </div>
            <div className="flex justify-between items-center text-xs text-slate-500">
              <span>Tiền thuế VAT:</span>
              <span className="font-mono font-bold text-slate-700">{fmtMoney(totals.tienVat)} đ</span>
            </div>
            {totals.lamTron !== 0 && (
              <div className="flex justify-between items-center text-xs text-amber-600">
                <span>Chênh lệch làm tròn (hóa đơn cũ):</span>
                <span className="font-mono font-bold">
                  {totals.lamTron > 0 ? '+' : ''}{fmtMoney(totals.lamTron)} đ
                </span>
              </div>
            )}
            <div className="flex justify-between items-center gap-2 text-sm border-t border-dashed border-slate-200 pt-2 font-bold text-slate-800">
              <span>TỔNG CỘNG THANH TOÁN:</span>
              <span className="font-mono text-blue-700 text-base">{fmtMoney(totals.tong)} đ</span>
            </div>
          </div>

          {/* Ô nhập Số hóa đơn kế toán (Cột 2/3/4) */}
          {!isCol1 && (
            <div className="space-y-1 bg-blue-50/40 p-3.5 rounded-lg border border-blue-100">
              <label className="text-xs font-bold text-blue-800 uppercase tracking-wider flex items-center gap-1">
                <Hash className="w-3.5 h-3.5" /> Số hóa đơn kế toán <span className="text-red-500">*</span>
              </label>
              <Input
                required
                placeholder="Nhập số hóa đơn sau khi phát hành trên M-Invoice (hoặc dùng Nhập báo cáo M-Invoice ở cột 2)"
                value={invoiceNum}
                onChange={e => onInvoiceNumChange(e.target.value)}
                disabled={!isCol2 || !isKeToan}
                className="h-10 mt-1 bg-white uppercase font-mono font-bold text-slate-800 border-blue-200 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-400"
              />
              {isCol2 && !isKeToan ? (
                <p className="t3 text-amber-600">Chỉ kế toán (KT-HC) mới nhập số hóa đơn và hoàn tất. Bạn chỉ xem/đối chiếu.</p>
              ) : (
                <p className="t3 text-blue-600">Lưu ý: Bắt buộc điền đúng Số hóa đơn đã phát hành trên M-Invoice để lưu vết đối chiếu.</p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap shrink-0">
          {canEditItems ? (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsTemplate}
                onChange={e => setSaveAsTemplate(e.target.checked)}
                className="w-4 h-4 accent-blue-600"
              />
              <span>
                Lưu Tên / ĐVT / Đơn giá làm <b>mẫu cho khách này</b> (dùng cho các kỳ sau)
              </span>
            </label>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2 flex-wrap ml-auto">
            <Button variant="outline" onClick={onClose} className="h-9 text-xs">
              Đóng
            </Button>

            {canEditItems && (
              <Button
                variant="outline"
                onClick={handleSaveAll}
                disabled={savingBatch || (!isDirty && !saveAsTemplate)}
                className={`h-9 text-xs gap-1.5 ${isDirty ? 'border-blue-400 text-blue-700 bg-blue-50/50 hover:bg-blue-50' : ''}`}
              >
                <Save className="w-3.5 h-3.5" />
                {savingBatch ? 'Đang lưu…' : isDirty ? 'Lưu thay đổi *' : 'Đã lưu'}
              </Button>
            )}

            {isCol1 && canGiao && (
              <Button
                onClick={handleHandoverClick}
                disabled={completing || savingBatch || preflight.blocked}
                title={preflight.blocked ? 'Cần khắc phục các lỗi đỏ ở trên trước khi bàn giao Kế toán' : 'Lưu (nếu có thay đổi) và xem trước bản bàn giao Kế toán'}
                className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50"
              >
                {savingBatch ? 'Đang lưu…' : 'Xem & Bàn giao Kế toán →'}
              </Button>
            )}

            {trangThaiHd === 'Đã lên hóa đơn' && isKeToan && (
              <>
                <Button variant="outline" onClick={onMoveBackToCol2} disabled={completing} className="h-9 text-xs">
                  ← Trả về xử lý
                </Button>
                <Button
                  onClick={onOpenPayModal}
                  disabled={completing}
                  className="h-9 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Thu tiền / Thanh toán →
                </Button>
              </>
            )}

            {trangThaiHd === 'Đã thanh toán' && isKeToan && (
              <Button variant="outline" onClick={onUnmarkPaid} disabled={completing} className="h-9 text-xs">
                ← Bỏ đánh dấu thanh toán
              </Button>
            )}

            {isCol2 && isKeToan && (
              <>
                <Button
                  variant="outline"
                  onClick={onReturnToCol1}
                  disabled={completing}
                  className="h-9 text-xs border-rose-200 text-rose-700 hover:bg-rose-50"
                  title="Trả phiếu về 'Chờ lên hóa đơn' cho office sửa thông tin"
                >
                  ← Trả lại (thiếu thông tin)
                </Button>
                <Button
                  onClick={onCompleteInvoice}
                  disabled={completing || !invoiceNum.trim()}
                  className="h-9 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  {completing ? 'Đang xử lý...' : 'Hoàn tất xuất hóa đơn'}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
