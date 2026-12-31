"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { AlertCircle, CheckCircle, Clock, User, Users, CheckSquare, Layers, FileText, RefreshCw, Landmark, Download, Upload, Info, Send, Lock, LockOpen, Scissors } from "lucide-react"
import { SearchInput, DateRangeField, fmtMoneyDec } from "@/ui"
import { exportRowsToExcel } from "@/lib/excel"
import {
  INVOICE_MAX_DECIMALS,
  aggVatTu,
  tenHangKeToan,
  calcInvoiceTotals,
  checkInvoicePreflight,
  validateVietnamMst,
  type AggVatTuRow,
} from "@/lib/invoice-math"
import { currentYmVN, todayIsoVN } from "@/lib/bao-tri"
import { DATA_EVENT, JOBS_TOPIC, LENHXUAT_TOPIC } from "@/lib/realtime"
import { useRealtimeRefetch } from "@/lib/useRealtime"
import InvoiceAssistantModal, { type SaveBatchItem, type PendingHandoverDraft } from "./InvoiceAssistantModal"
import InvoiceSheet from "./InvoiceSheet"
import {
  type Ticket,
  type GroupedCard,
  type KdTicket,
  type KdExportRow,
  type FastPayResult,
  type BankReconcileResult,
  type BankReconcileMatch,
  type BankTx,
  sellerFromCfg,
  fmtDate,
  fmtVnd,
  parseMoney,
  fmtMoneyInput,
  norm,
  daysSince,
  cardLamTron,
  cardTotals,
  cardTong,
  cardMinvoiceExported,
  cardMinvoicePending,
  soDonHangCard,
  canSelectCard,
  cardKhachTen,
  getColumnCards,
  groupByHd,
  checkSelectedCardsForGop,
  planGopHetTheoKhach,
} from "./kanban-helpers"
import {
  exportHangHoaExcel,
  parseHangHoaExcel,
  exportMinvoiceExcel,
  exportCongNoExcel,
  parseMinvoiceReportExcel,
  parseFastThanhToanExcel,
  parseBankStatementExcel,
  normalizeCustKey,
} from "./kanban-excel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import MonthField from "@/components/MonthField"
import DateField from "@/components/DateField"
import ThuTienPanel from "@/components/ThuTienPanel"

type KanbanColumnState = 'Chờ xuất HĐ' | 'Đang xử lý HĐ' | 'Đã lên hóa đơn' | 'Đã thanh toán'

interface KanbanCardColumnProps {
  cards: GroupedCard[]
  state: KanbanColumnState
  kdNodes: React.ReactNode
  kdCount: number
  role: string
  currentUserId?: string
  isKeToan: boolean
  selCot1: Record<string, boolean>
  gopBusy: boolean
  onToggleSelect: (cardId: string) => void
  onDragStart: (e: React.DragEvent, cardData: { id?: string; ids?: string[]; currentState: string }) => void
  onDrop: (e: React.DragEvent, targetState: KanbanColumnState) => void
  onOpenCard: (card: GroupedCard) => void
  onToggleLock: (card: GroupedCard) => void
  onExportMinvoiceCard: (card: GroupedCard) => void
  onRecallCard: (card: GroupedCard) => void
  onTachTicket: (ticketId: string) => void
  onExportDntt: (soHd: string) => void
}

function KanbanCardColumn({
  cards,
  state,
  kdNodes,
  kdCount,
  role,
  currentUserId,
  isKeToan,
  selCot1,
  gopBusy,
  onToggleSelect,
  onDragStart,
  onDrop,
  onOpenCard,
  onToggleLock,
  onExportMinvoiceCard,
  onRecallCard,
  onTachTicket,
  onExportDntt,
}: KanbanCardColumnProps) {
  const fmtDm = (s: string | null | undefined) => {
    if (!s) return '—'
    const p = String(s).slice(0, 10).split('-')
    return p.length === 3 ? `${p[2]}/${p[1]}` : '—'
  }
  const fmtFull = (lbl: string, s: string | null | undefined) =>
    `${lbl}: ${s ? fmtDate(String(s).slice(0, 10)) : '#N/A'}`

  return (
    <div
      onDragOver={e => e.preventDefault()}
      onDrop={e => onDrop(e, state)}
      className="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-50 min-h-[500px] max-h-[700px] rounded-b-xl border-t border-slate-100"
    >
      {cards.length === 0 && kdCount === 0 ? (
        <div className="text-center py-12 text-xs text-slate-400 italic">
          Trống
        </div>
      ) : (
        cards.map((card) => {
          const { truocVat, tong } = cardTotals(card.tickets, state !== 'Chờ xuất HĐ')
          const count = card.tickets.length
          const dragData = card.tickets.length > 1
            ? { ids: card.tickets.map((t) => t.id), currentState: state }
            : { id: card.tickets[0].id, currentState: state }
          const selectableCot1 = state === 'Chờ xuất HĐ' && canSelectCard(card)
          const selected = selectableCot1 && !!selCot1[card.id]
          const laLo = state === 'Chờ xuất HĐ' && count > 1 && !!card.tickets[0]?.hd_lo

          const cum = card.customer?.soct_khach_cum
          const tenKh = card.tickets[0]?.ten_khach_hd || (cum ? (cum.ten_khach_hang || '') : (card.customer?.ten_khach_hang || 'Khách hàng lẻ'))
          const mst = cum ? cum.ma_so_thue : card.customer?.ma_so_thue

          const lockedBy = card.tickets[0]?.khoa_boi || null
          const locked = !!lockedBy
          const nguoiKhoa = card.tickets[0]?.nguoi_khoa?.full_name || 'người khác'
          const daXuatMinv = cardMinvoiceExported(card.tickets)
          const lockedByOther = role !== 'admin' && !!lockedBy && lockedBy !== currentUserId
          const lyDoTra = state === 'Chờ xuất HĐ' ? card.tickets.find((t) => t.ly_do_tra)?.ly_do_tra : null
          const allMF = card.tickets.every((t) => t.mien_phi)
          const someMF = card.tickets.some((t) => t.mien_phi)
          const loai = String(card.customer?.loai_hd || '').trim()
          const loaiLbl = loai === 'Máy thuê' ? ' · Thuê' : loai === 'Máy CPC' ? ' · CPC' : ''

          const t0 = card.tickets[0]
          const bg = card.tickets.find((t) => t.ban_giao_kt_luc)?.ban_giao_kt_luc
          const xh = t0.ngay_xuat_hd
          const tt = t0.thanh_toan_luc
          const lt = cardLamTron(card.tickets)

          return (
            <div
              key={card.id}
              draggable
              onDragStart={e => onDragStart(e, dragData)}
              onClick={() => onOpenCard(card)}
              className={`bg-white border rounded-lg p-3 shadow-sm hover:shadow transition cursor-grab active:cursor-grabbing relative overflow-hidden hover:bg-slate-50/50 ${selected ? 'border-blue-500 ring-1 ring-blue-400' : 'border-slate-200'}`}
            >
              <div className={`absolute top-0 left-0 bottom-0 w-1 ${state === 'Chờ xuất HĐ' ? 'bg-blue-400' : state === 'Đang xử lý HĐ' ? 'bg-amber-400' : state === 'Đã lên hóa đơn' ? 'bg-emerald-500' : 'bg-indigo-500'}`}></div>

              <div className="pl-1.5 space-y-2">
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-800 t1 leading-snug line-clamp-2">
                      {tenKh}
                    </div>
                    {(state === 'Đang xử lý HĐ' || laLo) && card.tickets.length > 1 && (
                      <span className="inline-block mt-0.5 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200" title="Lô gộp — xuất 1 hóa đơn cho cả nhóm phiếu này">Gộp {card.tickets.length} phiếu</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {selectableCot1 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onToggleSelect(card.id) }}
                        title={selected ? 'Bỏ chọn thẻ' : 'Chọn thẻ để gộp'}
                        aria-label={selected ? 'Bỏ chọn thẻ' : 'Chọn thẻ để gộp'}
                        className={`p-1 rounded border transition ${selected ? 'text-blue-600 bg-blue-50 border-blue-300' : 'text-slate-400 border-slate-200 hover:text-slate-600 hover:bg-slate-50'}`}
                      >
                        {selected ? <CheckSquare className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {state === 'Chờ xuất HĐ' && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onToggleLock(card) }}
                        title={locked ? `Đang khóa bởi ${nguoiKhoa} — bấm để mở (chủ phiếu/admin)` : 'Khóa phiếu — đang làm dở, không cho người khác động'}
                        aria-label={locked ? 'Mở khóa phiếu' : 'Khóa phiếu'}
                        className={`p-1 rounded transition border ${locked ? 'text-blue-600 bg-blue-50 border-blue-200 hover:bg-blue-100' : 'text-slate-400 border-slate-200 hover:text-slate-600 hover:bg-slate-50'}`}
                      >
                        {locked ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {state === 'Đang xử lý HĐ' && isKeToan && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onExportMinvoiceCard(card) }}
                        title={daXuatMinv ? 'Thẻ đã xuất — bấm để XUẤT LẠI (có xác nhận)' : 'Xuất riêng thẻ này ra file M-invoice'}
                        className={`p-1 rounded transition border ${daXuatMinv ? 'text-amber-600 hover:text-amber-800 hover:bg-amber-50 border-amber-300' : 'text-blue-600 hover:text-blue-800 hover:bg-blue-50 border-blue-200'}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(state === 'Chờ xuất HĐ' || role === 'admin') && (
                      <button
                        disabled={lockedByOther}
                        onClick={(e) => {
                          e.stopPropagation()
                          if (lockedByOther) return
                          onRecallCard(card)
                        }}
                        className={`px-1 py-0.5 rounded transition t3 font-bold shrink-0 border ${lockedByOther ? 'text-slate-300 border-slate-200 cursor-not-allowed' : 'text-red-500 hover:text-red-700 hover:bg-red-50 border-red-200'}`}
                        title={lockedByOther ? `Đang khóa bởi ${nguoiKhoa} — không thu hồi được` : 'Thu hồi quay lại Công nợ'}
                      >
                        Thu hồi
                      </button>
                    )}
                  </div>
                </div>

                {mst && (
                  <div className="t3 text-slate-400 font-mono">
                    MST: {mst}
                  </div>
                )}
                {lyDoTra && (
                  <div className="t3 bg-rose-50 border border-rose-200 text-rose-700 rounded px-1.5 py-1 leading-snug">
                    <b>KT trả lại:</b> {lyDoTra}
                  </div>
                )}
                {someMF && (
                  <div className="flex flex-wrap gap-1">
                    {allMF
                      ? <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">MF{loaiLbl}</span>
                      : <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">MF một phần</span>}
                    {allMF && tong > 0 && <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200" title="Đánh dấu MF nhưng vẫn có tiền — kiểm tra lại">⚠ có tiền</span>}
                  </div>
                )}
                {state === 'Đang xử lý HĐ' && cardMinvoicePending(card.tickets) && (() => {
                  const t = card.tickets.find(x => x.minvoice_luc)
                  if (!t?.minvoice_luc) return null
                  const d = new Date(new Date(t.minvoice_luc).getTime() + 7 * 3600 * 1000)
                  const label = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`
                  const lan = Math.max(0, ...card.tickets.map(x => Number(x.minvoice_lan) || 0))
                  return (
                    <div className="t3 bg-amber-50 border border-amber-300 text-amber-800 rounded px-1.5 py-1 leading-snug" title="Đã xuất file M-invoice, chờ nhập số HĐ. Đối chiếu MISA rồi nhập số HĐ để chốt.">
                      ⚠ Đã xuất M-inv {label}{lan > 1 ? ` (${lan}×)` : ''} — <b>chưa có số HĐ</b>
                    </div>
                  )
                })()}
              </div>

              {laLo ? (
                <div className="space-y-1">
                  {card.tickets.map((t) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 t3 bg-slate-100 rounded px-2 py-1">
                      <span className="font-medium text-slate-600 truncate">Phiếu {t.report || '—'}</span>
                      <button
                        onClick={(e) => { e.stopPropagation(); onTachTicket(t.id) }}
                        disabled={gopBusy}
                        title="Tách phiếu này khỏi lô (lên hóa đơn riêng)"
                        className="inline-flex items-center gap-1 shrink-0 text-slate-500 border border-slate-300 rounded px-1.5 py-0.5 hover:bg-white hover:text-slate-700 disabled:opacity-50"
                      >
                        <Scissors className="w-3 h-3" /> Tách
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex justify-between items-start gap-2 t3 text-slate-500">
                  <span className="bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full text-[11px] font-medium leading-relaxed">
                    {count > 1 ? `${count} phiếu: ${card.tickets.map((t) => t.report || '—').join(', ')}` : `Phiếu: ${t0.report || '—'}`}
                  </span>
                  <span className="font-mono text-slate-400 shrink-0">
                    {count === 1 ? fmtDate(t0.ngay) : ''}
                  </span>
                </div>
              )}

              <div
                className="mt-1 flex items-center gap-1 text-[9px] text-slate-400 font-medium"
                title={[fmtFull('Bàn giao KT', bg), fmtFull('Lên hóa đơn', xh), fmtFull('Thanh toán', tt)].join('\n')}
              >
                <span className="inline-flex items-center gap-0.5"><Upload className="w-2.5 h-2.5" />{fmtDm(bg)}</span>
                <span className="text-slate-300">›</span>
                <span className="inline-flex items-center gap-0.5"><FileText className="w-2.5 h-2.5" />{fmtDm(xh)}</span>
                <span className="text-slate-300">›</span>
                <span className="inline-flex items-center gap-0.5"><Landmark className="w-2.5 h-2.5" />{fmtDm(tt)}</span>
              </div>

              <div className="pt-1.5 border-t border-dashed border-slate-100 flex justify-between items-end">
                <div className="t3 text-slate-400">Thành tiền:</div>
                <div className="text-right">
                  <div className="text-xs font-bold text-slate-800">{fmtVnd(tong)} đ</div>
                  <div className="text-[9px] text-slate-400 font-mono">Trước VAT: {fmtVnd(truocVat)}</div>
                </div>
              </div>

              {state === 'Đang xử lý HĐ' && lt !== 0 && (
                <div
                  className="mt-1 flex items-center gap-1 t3 font-semibold text-red-600"
                  title={`Tổng đã làm tròn. Vào MInvoice nhập ĐƠN GIÁ SAU THUẾ tay để tổng khớp ${fmtVnd(tong)}đ (MInvoice tự chia ngược trước thuế + 8%).`}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>Làm tròn {lt > 0 ? '+' : ''}{fmtVnd(lt)}đ. Cần kiểm tra.</span>
                </div>
              )}

              {(state === 'Đã lên hóa đơn' || state === 'Đã thanh toán') && t0.so_hoa_don && (
                <div className="mt-2 space-y-1">
                  <div className={`border rounded px-2 py-1 t3 font-semibold flex items-center gap-1 ${state === 'Đã thanh toán' ? 'bg-indigo-50 text-indigo-800 border-indigo-100' : 'bg-emerald-50 text-emerald-800 border-emerald-100'}`}>
                    <CheckCircle className="w-3.5 h-3.5" /> HĐ: {t0.so_hoa_don}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={(e) => { e.stopPropagation(); if (t0.so_hoa_don) onExportDntt(t0.so_hoa_don) }}
                      className="t3 font-semibold px-2 py-0.5 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1"
                      title="Xuất Đề nghị thanh toán (.docx)"
                    >
                      <FileText className="w-3 h-3" /> Xuất ĐNTT
                    </button>
                    {(() => {
                      const t = card.tickets.find(x => x.dntt_luc)
                      if (!t?.dntt_luc) return null
                      const d = new Date(new Date(t.dntt_luc).getTime() + 7 * 3600 * 1000)
                      const label = `${d.getUTCDate()}-${d.getUTCMonth() + 1}`
                      const lan = Math.max(0, ...card.tickets.map(x => Number(x.dntt_lan) || 0))
                      const soDntt = card.tickets.find(x => x.so_dntt)?.so_dntt || ''
                      return (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200" title={`ĐNTT số ${soDntt} · đã xuất ${lan} lần · lần gần nhất ${label}`}>
                          ✓ đã xuất {label}{lan > 0 ? ` (${lan})` : ''}
                        </span>
                      )
                    })()}
                  </div>
                  {(t0.nguoi_xuat?.full_name || t0.ngay_xuat_hd) && (
                    <div className="text-[9px] text-slate-400">
                      {[t0.nguoi_xuat?.full_name ? `KT: ${t0.nguoi_xuat.full_name}` : '', t0.ngay_xuat_hd ? fmtDate(t0.ngay_xuat_hd) : ''].filter(Boolean).join(' · ')}
                    </div>
                  )}
                  {state === 'Đã thanh toán' && t0.thanh_toan_luc && (
                    <div className="text-[9px] font-semibold text-indigo-500">Thu: {fmtDate(String(t0.thanh_toan_luc).slice(0, 10))}</div>
                  )}
                  {state === 'Đã lên hóa đơn' && (() => {
                    const daThu = Number(t0.so_tien_da_thu) || 0
                    const con = Math.max(0, tong - daThu)
                    return (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {daThu > 0 && (
                          <span className="inline-block border rounded-full px-2 py-0.5 text-[9px] font-semibold bg-blue-50 text-blue-700 border-blue-200">
                            Đã thu {fmtVnd(daThu)}{con > 0 ? ` · còn ${fmtVnd(con)}` : daThu > tong ? ` · dư ${fmtVnd(daThu - tong)}` : ' · đủ'}
                          </span>
                        )}
                        {(() => {
                          const d = daysSince(t0.ngay_xuat_hd)
                          if (d == null) return null
                          const cls = d > 30 ? 'bg-red-50 text-red-700 border-red-200' : d > 15 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-50 text-slate-500 border-slate-200'
                          return <span className={`inline-block border rounded-full px-2 py-0.5 text-[9px] font-semibold ${cls}`}>Chờ thu {d} ngày</span>
                        })()}
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>
          )
        })
      )}
      {kdNodes}
    </div>
  )
}

export default function KanbanHdTool({ role = 'staff', currentUserId, showNotification, v2Layout = false }: { role?: string, currentUserId?: string, showNotification: (type: 'success' | 'error', msg: string) => void, v2Layout?: boolean }) {
  const [tickets, setTickets] = useState<Ticket[]>([]) // scope 'active': cột 1 + cột 2 + cột 3 ≤7 ngày
  // Lazy-load (giảm egress): cột 3 lũy kế + cột 4 chỉ nạp khi cần, KHÔNG trên đường nóng realtime.
  const [col3Full, setCol3Full] = useState<Ticket[] | null>(null) // toàn bộ công nợ (Đã lên hóa đơn); null = chưa nạp
  const col3FullRef = useRef<Ticket[] | null>(null)
  const [loadingCol3Full, setLoadingCol3Full] = useState(false)
  const [col4Rows, setCol4Rows] = useState<Ticket[] | null>(null) // cột 4 tháng; null = chưa nạp
  const [loadingCol4, setLoadingCol4] = useState(false)
  const [summary, setSummary] = useState<{ col3: number; col4: number } | null>(null) // số đếm rẻ cho header
  const [kdTickets, setKdTickets] = useState<KdTicket[]>([]) // nguồn kinh doanh (lệnh xuất) — chỉ admin/kthc
  const [kdActive, setKdActive] = useState<KdTicket | null>(null) // modal xem thẻ KD
  const [kdInvoice, setKdInvoice] = useState<{ id: string; so_hoa_don: string; ten: string } | null>(null) // modal nhập số HĐ khi lên HĐ lệnh KD (2->3)
  const [kdReturn, setKdReturn] = useState<{ id: string; reason: string; ten: string } | null>(null) // modal kế toán trả lại lệnh KD (2->1)
  const [kdBusy, setKdBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("") // tìm khách / số phiếu / số hóa đơn
  const [col3ChiKyNay, setCol3ChiKyNay] = useState(false) // cột Chờ thanh toán: lọc theo kỳ hay lũy kế
  const [importingReport, setImportingReport] = useState(false) // đang import báo cáo M-invoice
  const [importResult, setImportResult] = useState<{ ok: number; total: number; skipped: { soHD: string; ten: string; reason: string }[]; failed: { soHD: string; reason: string }[] } | null>(null)
  const [payModal, setPayModal] = useState<{ soHd: string; ticketIds: string[]; tong: number; daThu: number; tenKh: string; soPhieu: string[] } | null>(null)
  const [payInput, setPayInput] = useState("")
  const [paying, setPaying] = useState(false)
  const [selCot1, setSelCot1] = useState<Record<string, boolean>>({}) // Cột 1: thẻ đang chọn để Gộp (key = card.id). Gộp/tách lưu hd_lo xuống DB.
  const [gopBusy, setGopBusy] = useState(false)
  const [activeCard, setActiveCard] = useState<{ type: 'single' | 'group', tickets: Ticket[] } | null>(null)
  const latestActiveRef = useRef<Ticket[] | null>(null)
  const [invoiceNum, setInvoiceNum] = useState("")
  const [completing, setCompleting] = useState(false)
  // Nhập Excel vật tư vào thẻ hóa đơn: cờ riêng để nút phản hồi chính xác + dải tóm tắt kết quả
  const [importingXlsx, setImportingXlsx] = useState(false)
  const [itemImportResult, setItemImportResult] = useState<{ count: number } | null>(null)
  const openOrCloseActiveCard = useCallback((next: { type: 'single' | 'group'; tickets: Ticket[] } | null) => {
    setItemImportResult(null)
    setActiveCard(next)
  }, [])
  useEffect(() => { latestActiveRef.current = activeCard ? activeCard.tickets : null }, [activeCard])
  // Import thanh toán FAST (đối ứng công nợ Cột 3)
  const [payImporting, setPayImporting] = useState(false)
  const [payResult, setPayResult] = useState<FastPayResult | null>(null)
  // Đối chiếu sao kê ngân hàng (MB/VCB) -> bù trừ công nợ Cột 3
  const [dcImporting, setDcImporting] = useState(false)
  const [dcResult, setDcResult] = useState<BankReconcileResult | null>(null) // { bank, matches:[{kind,tx,...,pick}], none, skipped, daDoiChieu }
  const [dcApplying, setDcApplying] = useState(false)
  const [dcNeedBank, setDcNeedBank] = useState<File | null>(null) // tự nhận diện trượt -> chọn tay
  // Bộ lọc Cột 3 (kthc/admin theo dõi công nợ)
  const [col3Pay, setCol3Pay] = useState<'all' | 'chua' | 'phan' | 'du'>('all')
  const [col3Age, setCol3Age] = useState<'all' | 'd30' | 'd15' | 'd0'>('all')
  // Kế toán TRẢ LẠI phiếu về Cột 1 kèm lý do (cho tech_admin/staff sửa).
  const [returnTarget, setReturnTarget] = useState<{ ids: string[]; reason: string } | null>(null)
  const [returning, setReturning] = useState(false)
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string
    message: string
    onConfirm: () => Promise<void>
  } | null>(null)
  // Hộp thoại Thu hồi phiếu Công nợ (kèm checkbox khôi phục giá gốc từ vat_tu_goc — mig 117).
  const [thuHoiDialog, setThuHoiDialog] = useState<{
    ids: string[]
    hasSnapshot: boolean
    restoreOriginal: boolean
    busy: boolean
  } | null>(null)
  // Chốt chặn REVIEW trước khi bàn giao kế toán (cột 1 -> 2): hiển thị bản nháp chưa lưu nếu mở từ modal.
  const [giaoReview, setGiaoReview] = useState<{
    tickets: Ticket[]
    onConfirm: () => Promise<void> | void
    pendingDraft?: PendingHandoverDraft
  } | null>(null)
  const [handingOver, setHandingOver] = useState(false)
  const [kdReview, setKdReview] = useState<{ ticket: KdTicket; onConfirm: () => void } | null>(null) // chốt chặn xem trước HĐ cho lệnh KD
  const [cfg, setCfg] = useState<Record<string, string>>({}) // cấu hình hệ thống (khối người bán hóa đơn...)
  const [thang, setThang] = useState(() => currentYmVN())

  // Xuất Excel công nợ (dữ liệu thô cho kthc pivot) — 2 sheet: chưa thu / đã thanh toán.
  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [expPhongBan, setExpPhongBan] = useState<'tat_ca' | 'ky_thuat' | 'kinh_doanh'>('tat_ca')
  const [expCutoff, setExpCutoff] = useState(() => todayIsoVN())
  const [expTu, setExpTu] = useState(() => `${currentYmVN()}-01`)
  const [expDen, setExpDen] = useState(() => todayIsoVN())

  // Xuất DS phiếu MIỄN PHÍ (MF) — kthc tự khai thác hàng tháng để đối chiếu phần mềm kế toán.
  // Mặc định: từ đầu tháng này -> hôm nay. Lấy trực tiếp từ CSDL (API riêng, cột khớp "Xuất DS giao việc").
  const [mfTu, setMfTu] = useState(() => `${currentYmVN()}-01`)
  const [mfDen, setMfDen] = useState(() => todayIsoVN())
  const [mfExporting, setMfExporting] = useState(false)
  const exportMf = async () => {
    setMfExporting(true)
    try {
      const res = await fetch(`/api/admin/kanban-hd/export-mf?tu=${mfTu}&den=${mfDen}`)
      const j = await res.json()
      if (!res.ok) { showNotification('error', j.error || 'Lỗi xuất DS phiếu MF'); return }
      if (!j.rows?.length) { showNotification('error', 'Không có phiếu MF nào trong khoảng ngày đã chọn.'); return }
      await exportRowsToExcel('phieu-mf', j.headers, j.rows)
      showNotification('success', `Đã xuất ${j.rows.length} phiếu MF.`)
    } catch { showNotification('error', 'Lỗi kết nối') }
    finally { setMfExporting(false) }
  }

  // Ký hiệu HĐ M-invoice — kế toán tự sửa ngay trên Bảng điều phối (không phụ thuộc admin).
  const [kyHieuMinvoice, setKyHieuMinvoice] = useState("")
  const [kyHieuEdit, setKyHieuEdit] = useState("")
  const [savingKyHieu, setSavingKyHieu] = useState(false)

  const load = useCallback(async (): Promise<Ticket[] | null> => {
    setLoading(true)
    try {
      // Đường nóng (mount + mọi realtime refetch): CHỈ scope 'active' = cột 1 + 2 + cột 3 ≤7 ngày.
      const res = await fetch(`/api/admin/kanban-hd?scope=active&thang_nam=${thang}`)
      const j = await res.json()
      let loadedFresh: Ticket[] | null = null
      if (res.ok) {
        const fresh: Ticket[] = j.data || []
        loadedFresh = fresh
        setTickets(fresh)
        // Modal đang mở -> ánh xạ lại thẻ theo dữ liệu mới (gồm cả cột 3 lũy kế / cột 4 đã nạp).
        setActiveCard(prev => {
          if (!prev) { latestActiveRef.current = null; return prev }
          const byId = new Map([...fresh, ...(col3FullRef.current || [])].map(t => [t.id, t]))
          const remapped = prev.tickets.map(t => byId.get(t.id) || t).filter(Boolean) as Ticket[]
          latestActiveRef.current = remapped.length ? remapped : null
          return remapped.length ? { ...prev, tickets: remapped } : null
        })
      } else {
        showNotification('error', j.error || 'Lỗi tải danh sách Kanban')
      }
      // Số đếm cột 3/4 cho header (head count, rẻ) — không phụ thuộc rows đã nạp.
      fetch(`/api/admin/kanban-hd?summary=1&thang_nam=${thang}`).then(r => r.json())
        .then(s => { if (typeof s?.col3_count === 'number') setSummary({ col3: s.col3_count, col4: s.col4_count || 0 }) })
        .catch(() => {})
      return loadedFresh
    } catch {
      showNotification('error', 'Lỗi kết nối hệ thống')
      return null
    } finally {
      setLoading(false)
    }
  }, [thang, showNotification])

  // Nạp TOÀN BỘ công nợ (cột 3 lũy kế) THEO YÊU CẦU — trả về mảng để handler khớp ngay (không chờ state).
  // force=true: luôn nạp mới (Import TT / Đối chiếu NH cần dữ liệu tươi để khớp đúng nợ cũ).
  const ensureCol3Full = useCallback(async (force = false): Promise<Ticket[]> => {
    if (!force && col3FullRef.current) return col3FullRef.current
    setLoadingCol3Full(true)
    try {
      const res = await fetch(`/api/admin/kanban-hd?scope=cot3_full&thang_nam=${thang}`)
      const j = await res.json()
      const data: Ticket[] = res.ok ? (j.data || []) : []
      col3FullRef.current = data
      setCol3Full(data)
      return data
    } catch { showNotification('error', 'Lỗi nạp công nợ'); return col3FullRef.current || [] }
    finally { setLoadingCol3Full(false) }
  }, [thang, showNotification])

  // Nạp cột 4 (đã thanh toán) tháng đang chọn theo yêu cầu.
  const loadCol4 = useCallback(async () => {
    setLoadingCol4(true)
    try {
      const res = await fetch(`/api/admin/kanban-hd?scope=cot4&thang_nam=${thang}`)
      const j = await res.json()
      setCol4Rows(res.ok ? (j.data || []) : [])
    } catch { showNotification('error', 'Lỗi nạp danh sách đã thanh toán') }
    finally { setLoadingCol4(false) }
  }, [thang, showNotification])

  // Gỡ cache lazy (sau thao tác thu tiền/đối chiếu) -> công nợ/đã thu nạp lại khi cần, không hiện cũ.
  const invalidateLazy = useCallback(() => { col3FullRef.current = null; setCol3Full(null); setCol4Rows(null) }, [])

  // Đổi tháng -> dữ liệu lazy cũ hết hiệu lực (cột 4 theo tháng; công nợ nạp lại khi cần).
  const handleThangChange = useCallback((nextThang: string) => {
    setThang(nextThang)
    invalidateLazy()
  }, [invalidateLazy])

  // Lấy cấu hình (ký hiệu M-invoice + khối người bán hóa đơn...) 1 lần.
  useEffect(() => {
    fetch('/api/admin/cau-hinh').then(r => r.json()).then(j => { if (j?.data) { setCfg(j.data); const k = j.data.minvoice_ky_hieu || ''; setKyHieuMinvoice(k); setKyHieuEdit(k) } }).catch(() => {})
  }, [])

  // Kế toán lưu ký hiệu M-invoice (endpoint riêng cho admin/kthc).
  const saveKyHieu = async () => {
    setSavingKyHieu(true)
    try {
      const res = await fetch('/api/admin/minvoice-kyhieu', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gia_tri: kyHieuEdit }) })
      if (res.ok) { const j = await res.json(); const k = j.gia_tri ?? kyHieuEdit.trim(); setKyHieuMinvoice(k); setKyHieuEdit(k); showNotification('success', 'Đã lưu ký hiệu M-invoice.') }
      else { const e = await res.json(); showNotification('error', e.error || 'Lỗi lưu ký hiệu') }
    } catch { showNotification('error', 'Lỗi kết nối') } finally { setSavingKyHieu(false) }
  }

  useEffect(() => {
    const id = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(id)
  }, [load])
  // Dùng hub useRealtimeRefetch (debounce 600ms, tự lành khi mất mạng, không ngắt kênh chung).
  useRealtimeRefetch(JOBS_TOPIC, DATA_EVENT, load)

  // Nguồn KINH DOANH (lệnh xuất): CHỈ kế toán (admin/kthc) thấy trên bàn này. tech_admin/staff = trống.
  const canSeeKd = role === 'admin' || role === 'kthc'
  const loadKd = useCallback(async () => {
    if (!canSeeKd) return
    try {
      const res = await fetch(`/api/admin/lenh-xuat?kanban=1&thang_nam=${thang}`)
      const j = await res.json()
      if (res.ok) {
        const fresh: KdTicket[] = j.data || []
        setKdTickets(fresh)
        setKdActive(prev => prev ? (fresh.find(t => t.id === prev.id) || null) : prev)
      }
    } catch { /* im lặng — nguồn phụ, không chặn bàn kỹ thuật */ }
  }, [canSeeKd, thang])

  useEffect(() => {
    if (!canSeeKd) return
    const id = setTimeout(() => { void loadKd() }, 0)
    return () => clearTimeout(id)
  }, [canSeeKd, loadKd])
  // Topic RIÊNG soct_lenhxuat -> không refetch chéo với Kanban kỹ thuật.
  useRealtimeRefetch(LENHXUAT_TOPIC, DATA_EVENT, loadKd, canSeeKd)

  // ===== Chuyển trạng thái thẻ KINH DOANH (lệnh xuất) — PUT /api/admin/lenh-xuat?kanban=1 =====
  // Endpoint RIÊNG (không đụng kanban-hd kỹ thuật). Server gate lại quyền theo role+cột; đây chỉ là UX.
  const kdMove = async (id: string, targetState: string, extra: Record<string, unknown> = {}) => {
    setKdBusy(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat?kanban=1', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, trang_thai_hd: targetState, ...extra }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { showNotification('success', 'Đã chuyển trạng thái lệnh KD.'); loadKd(); return true }
      showNotification('error', j.error || 'Lỗi chuyển trạng thái'); return false
    } catch { showNotification('error', 'Lỗi kết nối'); return false }
    finally { setKdBusy(false) }
  }

  // Thu hồi lệnh KD về Nháp (gỡ khỏi Kanban). CHỈ admin dùng ở bàn /admin (sale_admin thu hồi ở trang KD).
  const kdRecall = async (id: string) => {
    setKdBusy(true)
    try {
      const res = await fetch('/api/admin/lenh-xuat?recall=1', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { showNotification('success', 'Đã thu hồi lệnh về Nháp (trang Kinh doanh).'); setKdActive(null); loadKd() }
      else showNotification('error', j.error || 'Lỗi thu hồi')
    } catch { showNotification('error', 'Lỗi kết nối') } finally { setKdBusy(false) }
  }

  // Bảng chuyển hợp lệ cho thẻ KD trên BÀN KẾ TOÁN (admin/kthc). Handover 1->2 do sale_admin làm ở trang KD;
  // ở đây admin vẫn kéo được 1->2 (server cho admin). Trả về 2->1 đi qua modal lý do.
  const KD_TRANS: Record<string, string[]> = {
    'Chờ xuất HĐ': ['Đang xử lý HĐ'],
    'Đang xử lý HĐ': ['Đã lên hóa đơn', 'Chờ xuất HĐ'],
    'Đã lên hóa đơn': ['Đã thanh toán', 'Đang xử lý HĐ'],
    'Đã thanh toán': ['Đã lên hóa đơn'],
  }
  // Điều phối 1 thao tác kéo/nút cho thẻ KD (mở modal khi cần nhập thêm).
  const handleKdMove = (t: KdTicket, targetState: string): boolean => {
    if (!(KD_TRANS[t.trang_thai_hd] || []).includes(targetState)) {
      showNotification('error', 'Chuyển trạng thái không hợp lệ cho lệnh KD.'); return false
    }
    const ten = (t.ten_khach_hd || t.ten_khach_hang || 'Khách lẻ')
    if (t.trang_thai_hd === 'Đang xử lý HĐ' && targetState === 'Đã lên hóa đơn') {
      setKdInvoice({ id: t.id, so_hoa_don: t.so_hoa_don || '', ten }); return true // cần số HĐ
    }
    if (t.trang_thai_hd === 'Đang xử lý HĐ' && targetState === 'Chờ xuất HĐ') {
      setKdReturn({ id: t.id, reason: '', ten }); return true // cần lý do trả lại
    }
    // Bàn giao kế toán (cột 1 -> 2): LUÔN mở chốt chặn xem trước hóa đơn — khóa sửa sau đó (đồng bộ luồng kỹ thuật).
    if (t.trang_thai_hd === 'Chờ xuất HĐ' && targetState === 'Đang xử lý HĐ') {
      setKdReview({ ticket: t, onConfirm: () => kdMove(t.id, targetState) }); return true
    }
    kdMove(t.id, targetState); return true
  }

  // MỌI phiếu đã nạp (active + công nợ đầy đủ col3Full + cột 4 col4Rows) — resolve theo id cho
  // thao tác kéo thả / thu tiền. Lazy-load: phiếu nợ CŨ chỉ ở col3Full, phiếu đã thu ở col4Rows,
  // KHÔNG ở `tickets` -> nếu chỉ tìm trong `tickets` sẽ "kéo sang cột 4 không ăn".
  const allLoadedTickets: Ticket[] = (() => {
    const m = new Map<string, Ticket>()
    for (const t of tickets) m.set(t.id, t)
    for (const t of (col3Full || [])) if (!m.has(t.id)) m.set(t.id, t)
    for (const t of (col4Rows || [])) if (!m.has(t.id)) m.set(t.id, t)
    return [...m.values()]
  })()

  // Kéo thẻ (Drag Start)
  const handleDragStart = (e: React.DragEvent, cardData: { id?: string, ids?: string[], currentState: string }) => {
    e.dataTransfer.setData("text/plain", JSON.stringify(cardData))
  }

  // KHÓA / MỞ KHÓA thẻ Cột 1 ("tôi đang làm dở, đừng động"). Icon = trạng thái hiện tại:
  // ổ khóa MỞ = chưa khóa (bấm để khóa), ổ khóa ĐÓNG = đang khóa (bấm để mở — chủ phiếu/admin).
  const toggleLock = async (card: GroupedCard) => {
    const t0 = card.tickets[0]
    const lockedBy = t0?.khoa_boi || null
    const locked = !!lockedBy
    const isAdmin = role === 'admin'
    const action = locked ? 'mo' : 'khoa'
    // Chặn sớm (phản hồi tức thì, trùng luật server):
    if (action === 'mo') {
      const canUnlock = isAdmin || (lockedBy && lockedBy === currentUserId)
      if (!canUnlock) { showNotification('error', `Phiếu đang được ${t0?.nguoi_khoa?.full_name || 'người khác'} khóa — chỉ người đó hoặc admin mới mở được.`); return }
    } else {
      const ownAll = card.tickets.every((t) => t.created_by && t.created_by === currentUserId)
      if (!isAdmin && !ownAll) { showNotification('error', 'Chỉ khóa được phiếu do chính bạn đẩy.'); return }
    }
    const ids: string[] = card.tickets.map((t) => t.id)
    const newKhoaBoi = action === 'khoa' ? (currentUserId || null) : null
    const newNguoiKhoa = action === 'khoa' ? { full_name: 'Bạn' } : null
    // Cập nhật LẠC QUAN: đổi icon ngay tại chỗ, không chờ refetch toàn bảng. Lỗi -> load() revert.
    setTickets(prev => prev.map(t => ids.includes(t.id) ? { ...t, khoa_boi: newKhoaBoi, nguoi_khoa: newNguoiKhoa } : t))
    try {
      const res = await fetch('/api/admin/kanban-hd/khoa', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action }),
      })
      if (res.ok) { showNotification('success', action === 'khoa' ? 'Đã khóa phiếu.' : 'Đã mở khóa phiếu.') }
      else { const e = await res.json().catch(() => ({})); showNotification('error', e.error || 'Lỗi khóa/mở phiếu'); load() }
    } catch { showNotification('error', 'Lỗi kết nối'); load() }
  }

  // Xuất Đề nghị thanh toán (.docx) cho 1 số hóa đơn. Tải file + cập nhật badge (load lại).
  const exportDntt = async (so_hd: string) => {
    try {
      const res = await fetch(`/api/admin/dntt?so_hd=${encodeURIComponent(so_hd)}`)
      if (!res.ok) { const j = await res.json().catch(() => ({})); showNotification('error', j.error || 'Lỗi xuất ĐNTT'); return }
      const blob = await res.blob()
      const cd = res.headers.get('Content-Disposition') || ''
      const fname = decodeURIComponent((cd.match(/filename="?([^"]+)"?/) || [])[1] || 'DNTT.docx')
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = fname; a.click(); URL.revokeObjectURL(url)
      showNotification('success', 'Đã xuất Đề nghị thanh toán.')
      load()
      if (col3FullRef.current) ensureCol3Full(true)
    } catch { showNotification('error', 'Lỗi kết nối') }
  }

  // Đếm dòng hàng còn ĐƠN GIÁ 0đ (chưa trả về kho). Dùng để cảnh báo trước khi bàn giao kế
  // toán — sau bàn giao KHÔNG sửa được giá nữa, dễ để lọt giá 0 vào hóa đơn.
  // Thả thẻ (Drop)
  const handleDrop = async (e: React.DragEvent, targetState: 'Chờ xuất HĐ' | 'Đang xử lý HĐ' | 'Đã lên hóa đơn' | 'Đã thanh toán') => {
    e.preventDefault()
    try {
      const raw = e.dataTransfer.getData("text/plain")
      if (!raw) return
      const cardData = JSON.parse(raw)

      // Nhánh SỚM cho thẻ KINH DOANH (lệnh xuất) — đi endpoint riêng, KHÔNG đụng path kỹ thuật bên dưới.
      if (cardData.kind === 'kd') {
        if (cardData.currentState === targetState) return
        const t = kdTickets.find(k => k.id === cardData.id)
        if (t) handleKdMove(t, targetState)
        return
      }

      const targetIds = cardData.ids || [cardData.id]
      const sourceState = cardData.currentState

      // 0. KHÓA phiếu Cột 1: người khác (không phải admin) không kéo được thẻ đang bị đồng
      //    nghiệp khóa. (Server cũng chặn lại ở PUT — đây chỉ là chặn sớm cho mượt.)
      if (role !== 'admin' && currentUserId) {
        const lk = allLoadedTickets.find(t => targetIds.includes(t.id) && t.khoa_boi && t.khoa_boi !== currentUserId)
        if (lk) return showNotification('error', `Phiếu đang được ${lk.nguoi_khoa?.full_name || 'người khác'} khóa — không kéo được.`)
      }

      // 1. Kiểm tra phân quyền kéo/thả
      if (role !== 'admin') {
        if (role === 'tech_admin' || role === 'staff') {
          // Tech_admin & Staff: chỉ kéo Cột 1 -> Cột 2 (bàn giao Kế toán) + thu hồi về Công nợ.
          if (!(sourceState === 'Chờ xuất HĐ' && targetState === 'Đang xử lý HĐ')) {
            return showNotification('error', 'Bạn chỉ có quyền kéo thẻ từ Cột 1 (Chờ xuất HĐ) sang Cột 2 để bàn giao cho Kế toán.')
          }
        } else if (role === 'kthc') {
          // Kế toán (kthc): Chỉ được làm việc với Cột 2, 3, 4
          const isAllowedTransition =
            (sourceState === 'Đang xử lý HĐ' && targetState === 'Đã lên hóa đơn') ||
            (sourceState === 'Đã lên hóa đơn' && targetState === 'Đã thanh toán') ||
            (sourceState === 'Đã thanh toán' && targetState === 'Đã lên hóa đơn') ||
            (sourceState === 'Đã lên hóa đơn' && targetState === 'Đang xử lý HĐ')

          if (!isAllowedTransition) {
            return showNotification('error', 'Quyền kéo thả không hợp lệ đối với Kế toán.')
          }
        }
      }

      // 2. Thực hiện chuyển trạng thái
      if (targetState === 'Đã lên hóa đơn') {
        const matchedTickets = allLoadedTickets.filter(t => targetIds.includes(t.id))
        if (sourceState === 'Đang xử lý HĐ') {
          // Cột 2 -> Cột 3: mở Modal để nhập Số hóa đơn lần đầu
          setInvoiceNum(matchedTickets[0].so_hoa_don || "")
          openOrCloseActiveCard({ type: cardData.ids ? 'group' : 'single', tickets: matchedTickets })
        } else {
          // Cột 4 -> Cột 3 (bỏ đánh dấu đã thanh toán): giữ nguyên số HĐ + ngày xuất, chuyển thẳng.
          const res = await fetch('/api/admin/kanban-hd', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: targetIds, trang_thai_hd: 'Đã lên hóa đơn', so_hoa_don: matchedTickets[0].so_hoa_don, ngay_xuat_hd: matchedTickets[0].ngay_xuat_hd })
          })
          if (res.ok) { showNotification('success', 'Đã chuyển về "Chờ thanh toán".'); invalidateLazy(); load() }
          else { const err = await res.json(); showNotification('error', err.error || 'Lỗi chuyển trạng thái') }
        }
      } else if (sourceState === 'Đã lên hóa đơn' && targetState === 'Đang xử lý HĐ') {
        // Kéo ngược Cột 3 -> Cột 2 để sửa. GIỮ số HĐ (hệ thống nhớ lại) -> khi hoàn tất lại
        // khỏi gõ số HĐ. Chỉ gỡ ngày xuất + cờ hóa đơn (ra khỏi "chờ thanh toán").
        setConfirmDialog({
          title: "Trả về xử lý hóa đơn",
          message: "Trả phiếu này về cột 'KT-HC lên hóa đơn' để sửa?\nSố hóa đơn được GIỮ LẠI (khi hoàn tất lại sẽ điền sẵn).",
          onConfirm: async () => {
            const res = await fetch('/api/admin/kanban-hd', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ids: targetIds, trang_thai_hd: 'Đang xử lý HĐ' })
            })
            if (res.ok) {
              showNotification('success', 'Đã trả thẻ về xử lý hóa đơn (giữ số HĐ).')
              invalidateLazy()
              load()
            } else {
              const err = await res.json()
              showNotification('error', err.error || 'Lỗi chuyển trạng thái')
            }
          }
        })
      } else if (sourceState === 'Đã lên hóa đơn' && targetState === 'Đã thanh toán') {
        // Cột 3 -> Cột 4: KHÔNG chuyển thẳng — mở modal Thu tiền (ghi số tiền khách trả theo HĐ).
        openPayModal(targetIds)
      } else {
        // Cập nhật trạng thái trực tiếp (Ví dụ: 1 -> 2, 4 -> 3)
        const doMove = async () => {
          const moveBody: Record<string, unknown> = { ids: targetIds, trang_thai_hd: targetState }
          // Bàn giao kế toán (cột 1 -> 2): ghi ý định gom/lẻ theo cờ hiển thị hiện tại -> đi theo phiếu.
          if (sourceState === 'Chờ xuất HĐ' && targetState === 'Đang xử lý HĐ') moveBody.tach_rieng = true
          const res = await fetch('/api/admin/kanban-hd', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(moveBody)
          })
          if (res.ok) {
            showNotification('success', 'Đã chuyển trạng thái thẻ thành công.')
            if (sourceState === 'Đã lên hóa đơn' || sourceState === 'Đã thanh toán' || targetState === 'Đã thanh toán') {
              invalidateLazy()
            }
            load()
          } else {
            const err = await res.json()
            showNotification('error', err.error || 'Lỗi chuyển trạng thái')
          }
        }
        // Bàn giao kế toán (Cột 1 -> 2): LUÔN mở chốt review (soi Tên hàng/SL/ĐVT) trước khi đẩy — khóa sửa sau đó.
        if (sourceState === 'Chờ xuất HĐ' && targetState === 'Đang xử lý HĐ') {
          const mt = tickets.filter(t => targetIds.includes(t.id))
          const openReview = () => setGiaoReview({ tickets: mt, onConfirm: doMove })
          // CHỦ PHIẾU MỀM: nếu thẻ do ĐỒNG NGHIỆP đẩy (created_by khác mình) -> hỏi xác nhận
          // trước, tránh kéo nhầm phiếu người khác. Mọi office xác nhận là tiếp tục được.
          const fo = currentUserId ? mt.find(t => t.created_by && t.created_by !== currentUserId) : null
          if (fo) {
            const cum = fo.soct_khach_hang?.soct_khach_cum
            const tenKh = fo.ten_khach_hd || (cum ? cum.ten_khach_hang : fo.soct_khach_hang?.ten_khach_hang) || 'khách'
            setConfirmDialog({
              title: 'Phiếu của đồng nghiệp',
              message: `Thẻ "${tenKh}" do ${fo.nguoi_tao?.full_name || 'đồng nghiệp'} đẩy sang. Bạn chắc chắn muốn bàn giao cho Kế toán?`,
              onConfirm: async () => { openReview() },
            })
            return
          }
          openReview()
          return
        }
        await doMove()
      }
    } catch {
      showNotification('error', 'Lỗi kéo thả thẻ')
    }
  }

  // Hoàn tất xuất hóa đơn (Modal Submit). Có cảnh báo số HĐ trùng của KHÁCH KHÁC (chống gõ nhầm).
  const handleCompleteInvoice = async () => {
    if (!activeCard) return
    const cleanedInvoice = invoiceNum.trim()
    if (!cleanedInvoice) return showNotification('error', 'Vui lòng nhập Số hóa đơn!')

    const currentIds = new Set(activeCard.tickets.map(t => t.id))
    const curKh = activeCard.tickets[0]?.id_khach_hang
    const dup = allLoadedTickets.find(t => !currentIds.has(t.id) && (t.so_hoa_don || '').trim().toUpperCase() === cleanedInvoice.toUpperCase() && t.id_khach_hang !== curKh)
    if (dup) {
      const dupKh = dup.soct_khach_hang?.soct_khach_cum?.ten_khach_hang || dup.soct_khach_hang?.ten_khach_hang || 'khách khác'
      setConfirmDialog({
        title: 'Số hóa đơn có thể trùng',
        message: `Số hóa đơn "${cleanedInvoice}" đã dùng cho phiếu của "${dupKh}".\nBạn có chắc muốn dùng lại số này?`,
        onConfirm: async () => { await doCompleteInvoice(cleanedInvoice) },
      })
      return
    }
    await doCompleteInvoice(cleanedInvoice)
  }

  const doCompleteInvoice = async (cleanedInvoice: string) => {
    if (!activeCard) return
    setCompleting(true)
    try {
      const targetIds = activeCard.tickets.map(t => t.id)
      const res = await fetch('/api/admin/kanban-hd', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: targetIds, trang_thai_hd: 'Đã lên hóa đơn', so_hoa_don: cleanedInvoice })
      })
      if (res.ok) {
        showNotification('success', `Đã xuất hóa đơn ${cleanedInvoice} thành công!`)
        openOrCloseActiveCard(null)
        invalidateLazy()
        load()
      } else {
        const err = await res.json()
        showNotification('error', err.error || 'Lỗi lưu hóa đơn')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setCompleting(false)
    }
  }

  // Chuyển trạng thái trực tiếp từ NÚT trong modal (thay cho kéo thả — dùng được trên mobile).
  const moveStatus = async (targetState: string, keepInvoice = false, pendingDraft?: PendingHandoverDraft) => {
    if (!activeCard) return
    // Bàn giao kế toán (Cột 1 -> 2): LUÔN mở chốt review (soi tờ hóa đơn mô phỏng) trước khi lưu & đẩy.
    if (targetState === 'Đang xử lý HĐ' && activeCard.tickets[0]?.trang_thai_hd === 'Chờ xuất HĐ') {
      const freshTickets = latestActiveRef.current || activeCard.tickets
      setGiaoReview({ tickets: freshTickets, pendingDraft, onConfirm: () => doMoveStatus(targetState, keepInvoice) })
      return
    }
    await doMoveStatus(targetState, keepInvoice)
  }
  const doMoveStatus = async (targetState: string, keepInvoice = false) => {
    if (!activeCard) return
    setCompleting(true)
    try {
      const curState = activeCard.tickets[0]?.trang_thai_hd
      const targetIds = activeCard.tickets.map(t => t.id)
      const body: Record<string, unknown> = { ids: targetIds, trang_thai_hd: targetState }
      if (keepInvoice) { body.so_hoa_don = activeCard.tickets[0]?.so_hoa_don; body.ngay_xuat_hd = activeCard.tickets[0]?.ngay_xuat_hd }
      // Bàn giao kế toán từ nút modal (cột 1 -> 2): ghi ý định gom/lẻ theo cờ hiển thị -> đi theo phiếu.
      if (targetState === 'Đang xử lý HĐ' && curState === 'Chờ xuất HĐ') body.tach_rieng = true
      const res = await fetch('/api/admin/kanban-hd', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (res.ok) {
        showNotification('success', 'Đã chuyển trạng thái.')
        openOrCloseActiveCard(null)
        if (curState === 'Đã lên hóa đơn' || curState === 'Đã thanh toán' || targetState === 'Đã lên hóa đơn' || targetState === 'Đã thanh toán') {
          invalidateLazy()
        }
        load()
      }
      else { const err = await res.json(); showNotification('error', err.error || 'Lỗi chuyển trạng thái') }
    } catch { showNotification('error', 'Lỗi kết nối') } finally { setCompleting(false) }
  }

  // scope_key của khách đang mở modal (khớp cách gom: cụm nếu có, else điểm máy).
  // Mở modal Thu tiền cho một HÓA ĐƠN (theo danh sách phiếu cùng số HĐ).
  const openPayModal = (ticketIds: string[]) => {
    const ts = allLoadedTickets.filter(t => ticketIds.includes(t.id))
    if (ts.length === 0) return
    const soHd = ts[0].so_hoa_don || ''
    const tong = cardTong(ts, true)
    const daThu = Number(ts[0].so_tien_da_thu) || 0
    const cum = ts[0].soct_khach_hang?.soct_khach_cum
    const tenKh = ts[0].ten_khach_hd || (cum ? (cum.ten_khach_hang || '') : (ts[0].soct_khach_hang?.ten_khach_hang || 'Khách lẻ'))
    setPayInput("")
    setPayModal({ soHd, ticketIds, tong, daThu, tenKh, soPhieu: ts.map(t => t.report || '—') })
  }

  // Gọi API ghi thu tiền (cộng dồn); chuyen=true thì chuyển cả hóa đơn sang Đã thanh toán.
  const doPay = async (them: number, chuyen: boolean) => {
    if (!payModal) return
    setPaying(true)
    try {
      const res = await fetch('/api/admin/hd-thu', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ so_hoa_don: payModal.soHd, so_tien_them: them, chuyen }),
      })
      if (res.ok) {
        showNotification('success', chuyen ? 'Đã thu đủ — chuyển sang Đã thanh toán.' : 'Đã ghi nhận thanh toán.')
        setPayModal(null); invalidateLazy(); load()
      } else { const e = await res.json(); showNotification('error', e.error || 'Lỗi ghi thu') }
    } catch { showNotification('error', 'Lỗi kết nối') } finally { setPaying(false) }
  }

  // Bấm Xác nhận trong modal Thu tiền -> phân nhánh thiếu / đủ / dư.
  const submitPay = () => {
    if (!payModal) return
    const them = parseMoney(payInput)
    if (them <= 0) return showNotification('error', 'Nhập số tiền khách thanh toán.')
    const moi = payModal.daThu + them
    const con = payModal.tong - moi
    if (con > 0) {
      // Còn thiếu -> ghi nhận, thẻ ở lại Chờ thanh toán.
      doPay(them, false)
    } else if (con === 0) {
      setConfirmDialog({
        title: 'Đã thu đủ',
        message: `Hóa đơn ${payModal.soHd} đã thu đủ ${fmtVnd(payModal.tong)} đ.\nChuyển sang "Đã thanh toán"?`,
        onConfirm: async () => { await doPay(them, true) },
      })
    } else {
      setConfirmDialog({
        title: 'Khách trả DƯ',
        message: `Tổng hóa đơn ${fmtVnd(payModal.tong)} đ, nhưng đã thu ${fmtVnd(moi)} đ (dư ${fmtVnd(-con)} đ).\nVẫn ghi nhận và chuyển sang "Đã thanh toán"?`,
        onConfirm: async () => { await doPay(them, true) },
      })
    }
  }

  // Admin đặt lại số đã thu của hóa đơn (cứu khi gõ nhầm).
  const resetThu = () => {
    if (!payModal) return
    setConfirmDialog({
      title: 'Đặt lại số đã thu',
      message: `Đặt lại "đã thu" của hóa đơn ${payModal.soHd} về 0?`,
      onConfirm: async () => {
        setPaying(true)
        try {
          const res = await fetch('/api/admin/hd-thu', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ so_hoa_don: payModal.soHd, reset: true }) })
          if (res.ok) { showNotification('success', 'Đã đặt lại số đã thu.'); setPayModal(null); invalidateLazy(); load() }
          else { const e = await res.json(); showNotification('error', e.error || 'Lỗi đặt lại') }
        } catch { showNotification('error', 'Lỗi kết nối') } finally { setPaying(false) }
      },
    })
  }

  const modalScopeKey = (() => {
    const t0 = activeCard?.tickets[0]
    if (!t0) return ''
    return t0.soct_khach_hang?.ma_khach_cum ? `cum:${t0.soct_khach_hang.ma_khach_cum}` : `may:${t0.id_khach_hang}`
  })()

  // Lưu hàng loạt Tên / ĐVT / Đơn giá / Thứ tự trong 1 request duy nhất (dùng line_ids chống ghi đè trùng mã).
  // `silent = true` khi lưu ngay trước lúc bàn giao Kế toán (sẽ reload sau bước chuyển trạng thái).
  const saveBatchLines = async (items: SaveBatchItem[], saveAsTemplate: boolean, silent = false): Promise<boolean> => {
    if (!activeCard) return false
    try {
      const ticketIds = activeCard.tickets.map(t => t.id)
      const res = await fetch('/api/admin/ten-hang-rieng', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pham_vi: 'hoa_don',
          ticket_ids: ticketIds,
          items,
          ...(saveAsTemplate && modalScopeKey ? { scope_key: modalScopeKey } : {}),
        }),
      })
      if (res.ok) {
        if (!silent) {
          const fresh = await load()
          if (fresh) {
            const byId = new Map(fresh.map(t => [t.id, t]))
            latestActiveRef.current = ticketIds.map(id => byId.get(id)).filter(Boolean) as Ticket[]
          }
          showNotification(
            'success',
            saveAsTemplate
              ? 'Đã lưu thay đổi cho hóa đơn và lưu mẫu cho khách (dùng cho các kỳ sau).'
              : 'Đã lưu toàn bộ thay đổi hóa đơn.'
          )
        }
        return true
      }
      const e = await res.json().catch(() => ({}))
      showNotification('error', e.error || 'Lỗi lưu thay đổi')
      return false
    } catch {
      showNotification('error', 'Lỗi kết nối')
      return false
    }
  }

  // Khôi phục toàn bộ giá / tên / ĐVT / thứ tự về bản gốc trước khi đẩy từ Công nợ (mig 117).
  const restoreOriginalCard = async () => {
    if (!activeCard) return
    const ticketIds = activeCard.tickets.map(t => t.id)
    setConfirmDialog({
      title: 'Khôi phục về giá gốc Công nợ',
      message: 'Đưa toàn bộ đơn giá, tên hàng, ĐVT và thứ tự dòng của thẻ này quay về đúng như lúc mới đẩy từ Công nợ?',
      onConfirm: async () => {
        try {
          const res = await fetch('/api/admin/ten-hang-rieng', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pham_vi: 'khoi_phuc_goc', ticket_ids: ticketIds }),
          })
          if (res.ok) {
            showNotification('success', 'Đã khôi phục toàn bộ dòng hàng về giá gốc Công nợ.')
            await load()
          } else {
            const e = await res.json().catch(() => ({}))
            showNotification('error', e.error || 'Lỗi khôi phục giá gốc')
          }
        } catch {
          showNotification('error', 'Lỗi kết nối')
        }
      },
    })
  }

  // RESET 1 dòng: xóa MẪU khách của mã hàng + đưa dòng vật tư kho về tên kho gốc.
  const resetRowTemplate = async (row: AggVatTuRow) => {
    if (!activeCard) return
    try {
      const res = await fetch('/api/admin/ten-hang-rieng', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pham_vi: 'reset',
          ma_hang: row.ma_hang,
          line_ids: row.line_ids,
          scope_key: modalScopeKey,
          ticket_ids: activeCard.tickets.map(t => t.id),
        }),
      })
      if (res.ok) {
        const j = await res.json().catch(() => ({}))
        showNotification(
          'success',
          j.reverted
            ? 'Đã xóa mẫu khách và đưa dòng về tên kho.'
            : 'Đã xóa mẫu khách. Dòng dịch vụ giữ tên hiện tại.'
        )
        await load()
      } else {
        const e = await res.json().catch(() => ({}))
        showNotification('error', e.error || 'Lỗi reset')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    }
  }

  // Áp MẪU tên/giá đã lưu của khách vào các dòng của phiếu này (bấm nút -> ghi vào dòng).
  const applyTemplate = async () => {
    if (!activeCard) return
    try {
      const res = await fetch('/api/admin/ten-hang-rieng', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pham_vi: 'ap_khach', scope_key: modalScopeKey, ticket_ids: activeCard.tickets.map(t => t.id) }),
      })
      if (res.ok) { showNotification('success', 'Đã áp mẫu tên/giá của khách. Vui lòng kiểm tra lại.'); await load() }
      else { const e = await res.json(); showNotification('error', e.error || 'Lỗi áp mẫu') }
    } catch { showNotification('error', 'Lỗi kết nối') }
  }

  // Xuất Excel danh sách vật tư để đảo thứ tự / sửa hàng loạt.
  // Cột 1-7 giữ nguyên tương thích cũ; thêm cột 8 (H) màu xanh nhạt: gõ Đơn giá sau VAT -> tự chia ngược.
  const exportExcel = async (rowsOverride?: AggVatTuRow[]) => {
    if (!activeCard) return
    const rowsToExport = rowsOverride || modalDisplayRows
    const fname = `hanghoa-${activeCard.tickets[0]?.so_hoa_don || activeCard.tickets[0]?.report || 'phieu'}.xlsx`
    await exportHangHoaExcel(rowsToExport, fname)
  }

  // ── XUẤT EXCEL CÔNG NỢ (dữ liệu thô cho kthc pivot) ─────────────────────────────
  const runExportCongNo = async () => {
    setExporting(true)
    try {
      const params = new URLSearchParams({ phong_ban: expPhongBan })
      if (expCutoff) params.set('cutoff', expCutoff)
      if (expTu) params.set('tu', expTu)
      if (expDen) params.set('den', expDen)
      const res = await fetch(`/api/admin/kanban-hd/export?${params.toString()}`)
      const j = await res.json()
      if (!res.ok) { showNotification('error', j.error || 'Lỗi tải dữ liệu xuất'); return }
      const chuaThu: Ticket[] = (j.chua_thu || []).filter(matchSearch)
      const daThanhToan: Ticket[] = (j.da_thanh_toan || []).filter(matchSearch)
      const kw = search.trim().toLowerCase()
      const kdMatchExport = (k: KdExportRow) => !kw || [k.ten_khach, k.so_lenh, k.so_hoa_don, k.nv_kinh_doanh].filter(Boolean).join(' ').toLowerCase().includes(kw)
      const kdChuaThu: KdExportRow[] = (j.kd_chua_thu || []).filter(kdMatchExport)
      const kdDaThanhToan: KdExportRow[] = (j.kd_da_thanh_toan || []).filter(kdMatchExport)
      if (chuaThu.length === 0 && daThanhToan.length === 0 && kdChuaThu.length === 0 && kdDaThanhToan.length === 0) {
        showNotification('error', 'Không có dữ liệu công nợ khớp bộ lọc.')
        return
      }
      await exportCongNoExcel({ chuaThu, daThanhToan, kdChuaThu, kdDaThanhToan })
      showNotification('success', 'Đã xuất file công nợ.')
      setExportOpen(false)
    } catch {
      showNotification('error', 'Lỗi xuất Excel')
    } finally { setExporting(false) }
  }

  // Kế toán TRẢ LẠI phiếu (Cột 2 -> Cột 1) kèm lý do -> tech_admin/staff sửa thông tin.
  const doReturn = async () => {
    if (!returnTarget) return
    const reason = returnTarget.reason.trim()
    if (!reason) { showNotification('error', 'Nhập lý do trả lại để tech_admin biết cần sửa gì.'); return }
    setReturning(true)
    try {
      const res = await fetch('/api/admin/kanban-hd', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: returnTarget.ids, trang_thai_hd: 'Chờ xuất HĐ', ly_do_tra: reason }),
      })
      if (res.ok) { showNotification('success', 'Đã trả phiếu về "Chờ lên hóa đơn" (kèm lý do).'); setReturnTarget(null); openOrCloseActiveCard(null); load() }
      else { const e = await res.json(); showNotification('error', e.error || 'Lỗi trả phiếu') }
    } catch { showNotification('error', 'Lỗi kết nối') } finally { setReturning(false) }
  }

  // Xuất Excel ĐÚNG MẪU M-invoice (import qua "Tạo hóa đơn từ file excel"). invoices: mỗi phần tử = 1 HĐ.
  const exportMinvoice = async (invoices: { tickets: Ticket[]; soDonHang: string }[], filename: string) => {
    if (!kyHieuMinvoice.trim()) { showNotification('error', 'Chưa khai "Ký hiệu HĐ M-invoice" ở Hệ thống → Cấu hình.'); return }
    const valid = invoices.filter(inv => aggVatTu(inv.tickets.flatMap(t => t.soct_chi_tiet_vat_tu || [])).length > 0)
    if (valid.length === 0) { showNotification('error', 'Không có dòng hàng để xuất.'); return }
    try {
      await exportMinvoiceExcel(valid, kyHieuMinvoice, filename)
      // Đóng dấu "đã xuất M-invoice" cho mọi phiếu vừa xuất -> chống xuất trùng + nuôi banner đếm.
      const ids = Array.from(new Set(valid.flatMap(inv => inv.tickets.map(t => t.id))))
      try {
        const r = await fetch('/api/admin/minvoice-xuat', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket_ids: ids }) })
        if (!r.ok) { const e = await r.json(); showNotification('error', e.error || 'Đã tải file nhưng chưa đóng dấu được — kiểm tra lại.') }
      } catch { showNotification('error', 'Đã tải file nhưng chưa đóng dấu được (lỗi mạng).') }
      await load()
      showNotification('success', `Đã xuất ${valid.length} hóa đơn cho M-invoice.`)
    } catch { showNotification('error', 'Lỗi xuất Excel M-invoice') }
  }

  // Nhập lại Excel -> cập nhật ĐƠN GIÁ (thật) + TÊN + ĐVT + THỨ TỰ.
  const importExcel = async (file: File) => {
    if (!activeCard) return
    setImportingXlsx(true); setItemImportResult(null)
    try {
      const items = await parseHangHoaExcel(file)
      if (items.length === 0) { showNotification('error', 'File không có dòng hợp lệ.'); return }
      const res = await fetch('/api/admin/ten-hang-rieng', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pham_vi: 'hoa_don', ticket_ids: activeCard.tickets.map(t => t.id), items, scope_key: modalScopeKey }),
      })
      if (res.ok) { showNotification('success', `Đã cập nhật ${items.length} mặt hàng từ Excel.`); setItemImportResult({ count: items.length }); await load() }
      else { const e = await res.json(); showNotification('error', e.error || 'Lỗi nhập Excel') }
    } catch { showNotification('error', 'Lỗi đọc file Excel') } finally { setImportingXlsx(false) }
  }

  // Tìm kiếm: khách hàng (cụm/lẻ) + số phiếu (report) + số hóa đơn. Áp cho CẢ 4 cột ->
  // gõ vào là thấy phiếu đang nằm cột nào = trạng thái hóa đơn/thanh toán.
  const sTokens = norm(search.trim()).split(/\s+/).filter(Boolean)
  const matchSearch = (t: Ticket) => {
    if (!sTokens.length) return true
    const kh = t.soct_khach_hang; const cum = kh?.soct_khach_cum
    const ten = cum ? (cum.ten_khach_hang || '') : (kh?.ten_khach_hang || '')
    const hay = norm(`${ten} ${t.report || ''} ${t.so_hoa_don || ''}`)
    return sTokens.every(tok => hay.includes(tok))
  }
  const shown = tickets.filter(matchSearch)

  // Phân bổ thẻ lên các cột. Cột 1/2 từ scope 'active'. Cột 3: công nợ ĐẦY ĐỦ nếu đã nạp
  // (Xem toàn bộ / đối chiếu), ngược lại chỉ 7 ngày (có sẵn trong 'tickets'). Cột 4: chỉ khi đã nạp.
  const col1Tickets = shown.filter(t => t.trang_thai_hd === 'Chờ xuất HĐ')
  const col2Tickets = shown.filter(t => t.trang_thai_hd === 'Đang xử lý HĐ')
  const col3FullLoaded = col3Full !== null
  // Nguồn cột 3: nếu đã nạp full -> HỢP NHẤT full + cột 3 trong 'active' (HĐ mới ≤7 ngày),
  // ưu tiên bản active (tươi hơn) -> HĐ vừa lên không bị khuất sau cache full.
  const col3Base: Ticket[] = col3FullLoaded
    ? (() => { const m = new Map<string, Ticket>(); for (const t of col3Full!) m.set(t.id, t); for (const t of tickets) if (t.trang_thai_hd === 'Đã lên hóa đơn') m.set(t.id, t); return [...m.values()] })()
    : tickets
  const col3Tickets = col3Base.filter(matchSearch).filter(t => t.trang_thai_hd === 'Đã lên hóa đơn'
    && (!col3ChiKyNay || String(t.ngay_xuat_hd || '').startsWith(thang)))
  const col4Loaded = col4Rows !== null
  const col4Tickets = (col4Rows ?? []).filter(matchSearch).filter(t => t.trang_thai_hd === 'Đã thanh toán')

  // ===== Nguồn KINH DOANH (lệnh xuất) — thẻ RIÊNG, 1 lệnh = 1 thẻ (không gom cụm). =====
  const kdMatch = (t: KdTicket) => {
    if (!sTokens.length) return true
    const hay = norm(`${t.ten_khach_hang || ''} ${t.so_lenh || ''} ${t.so_hoa_don || ''} ${t.so_hop_dong || ''} ${t.nguoi_kd_ten || ''}`)
    return sTokens.every(tok => hay.includes(tok))
  }
  const kdShown = kdTickets.filter(kdMatch)
  const kdCol1 = kdShown.filter(t => t.trang_thai_hd === 'Chờ xuất HĐ').sort((a, b) => String(b.ngay).localeCompare(String(a.ngay)))
  const kdCol2 = kdShown.filter(t => t.trang_thai_hd === 'Đang xử lý HĐ').sort((a, b) => String(b.ban_giao_kt_luc || b.ngay).localeCompare(String(a.ban_giao_kt_luc || a.ngay)))
  const kdCol3 = kdShown.filter(t => t.trang_thai_hd === 'Đã lên hóa đơn' && (!col3ChiKyNay || String(t.ngay_xuat_hd || '').startsWith(thang))).sort((a, b) => String(b.ngay_xuat_hd || '').localeCompare(String(a.ngay_xuat_hd || '')))
  const kdCol4 = kdShown.filter(t => t.trang_thai_hd === 'Đã thanh toán').sort((a, b) => String(b.thanh_toan_luc || '').localeCompare(String(a.thanh_toan_luc || '')))

  // SẮP XẾP THẺ: mọi cột "mới nhất lên đầu". Cột 1 theo NGÀY PHIẾU; cột 2 theo NGÀY BÀN GIAO
  // (khớp mốc ↥ hiển thị trên thẻ — thẻ mới đẩy lên đầu); cột 3/4 theo NGÀY XUẤT HĐ / NGÀY THU.
  const cardNgay = (c: GroupedCard) => (c.tickets || []).reduce((m: string, t) => (String(t.ngay || '') > m ? String(t.ngay || '') : m), '')
  const cardBanGiao = (c: GroupedCard) => (c.tickets || []).reduce((m: string, t) => { const d = String(t.ban_giao_kt_luc || t.ngay || ''); return d > m ? d : m }, '')
  const cardXuat = (c: GroupedCard) => (c.tickets || []).reduce((m: string, t) => { const d = String(t.ngay_xuat_hd || t.ngay || ''); return d > m ? d : m }, '')
  const cardThu = (c: GroupedCard) => (c.tickets || []).reduce((m: string, t) => { const d = String(t.thanh_toan_luc || t.ngay_xuat_hd || ''); return d > m ? d : m }, '')

  const cardsCol1 = getColumnCards(col1Tickets, 'Chờ xuất HĐ').sort((a, b) => cardNgay(b).localeCompare(cardNgay(a)))

  // ——— GỘP/TÁCH THỦ CÔNG (cột 1) ———
  const selCardIds = Object.keys(selCot1).filter(k => selCot1[k] && cardsCol1.some(c => c.id === k))
  const clearSel = () => setSelCot1({})

  const callGopApi = async (action: 'gop' | 'tach', ids: string[]) => {
    setGopBusy(true)
    try {
      const res = await fetch('/api/admin/kanban-hd/gop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ids }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok) { showNotification('success', action === 'gop' ? 'Đã gộp thành 1 thẻ (1 hóa đơn).' : 'Đã tách phiếu khỏi lô.'); clearSel(); load() }
      else showNotification('error', j.error || (action === 'gop' ? 'Lỗi gộp thẻ' : 'Lỗi tách phiếu'))
    } catch { showNotification('error', 'Lỗi kết nối') }
    finally { setGopBusy(false) }
  }

  // Gộp các THẺ đang chọn: kiểm khóa + cùng khách + cùng mức VAT (khớp chốt chặn server).
  const doGopSelected = () => {
    const cards = cardsCol1.filter(c => selCardIds.includes(c.id))
    const check = checkSelectedCardsForGop(cards)
    if (!check.ok) { showNotification('error', check.error); return }
    callGopApi('gop', check.ids)
  }

  // Tách 1 phiếu khỏi lô.
  const doTach = (ticketId: string) => callGopApi('tach', [ticketId])

  // "Gộp hết theo khách": tự chia lô theo (khách + mức VAT) để cùng khách khác VAT vẫn gộp sạch thành các lô riêng.
  const doGopHetTheoKhach = () => {
    const { batches, lockedCount, mixedVatCount } = planGopHetTheoKhach(cardsCol1)
    const notes: string[] = []
    if (lockedCount > 0) notes.push(`bỏ qua ${lockedCount} thẻ đang khóa`)
    if (mixedVatCount > 0) notes.push(`bỏ qua ${mixedVatCount} thẻ trộn nhiều VAT`)
    const extraNote = notes.length > 0 ? ` (${notes.join(', ')})` : ''
    if (batches.length === 0) { showNotification('error', `Không có khách nào có từ 2 thẻ cùng mức VAT trở lên để gộp${extraNote}.`); return }
    const soThe = batches.reduce((s, g) => s + g.length, 0)
    setConfirmDialog({
      title: 'Gộp hết theo khách hàng?',
      message: `Sẽ gộp ${soThe} thẻ thành ${batches.length} lô (tự tách riêng nếu cùng khách nhưng khác mức VAT)${extraNote}. Sau đó bạn vẫn Tách lẻ lại được. Tiếp tục?`,
      onConfirm: async () => {
        setGopBusy(true)
        let ok = 0; const failed: string[] = []
        try {
          for (const g of batches) {
            const ids = g.flatMap(c => c.tickets.map(t => t.id))
            try {
              const res = await fetch('/api/admin/kanban-hd/gop', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'gop', ids }),
              })
              if (res.ok) ok++; else failed.push(cardKhachTen(g[0]))
            } catch { failed.push(cardKhachTen(g[0])) }
          }
          const parts = [`Đã gộp ${ok}/${batches.length} lô`, ...notes]
          if (failed.length > 0) {
            const list = failed.slice(0, 5).join(', ') + (failed.length > 5 ? '…' : '')
            showNotification('error', `${parts.join(' · ')} · ${failed.length} lô lỗi: ${list}`)
          } else {
            showNotification('success', parts.join(' · '))
          }
          clearSel(); load()
        } finally { setGopBusy(false) }
      },
    })
  }

  // Cột 2: gom theo LÔ ĐẨY (giữ nguyên qua bàn giao).
  const cardsCol2 = getColumnCards(col2Tickets, 'Đang xử lý HĐ').sort((a, b) => cardBanGiao(b).localeCompare(cardBanGiao(a)))
  const cardsCol2ChuaXuat = cardsCol2.filter(c => !cardMinvoiceExported(c.tickets))
  const col2PendingCount = cardsCol2.filter(c => cardMinvoicePending(c.tickets)).length

  // Cột 3 & Cột 4: GOM THEO SỐ HÓA ĐƠN (1 thẻ = 1 hóa đơn = đơn vị thu tiền).
  const cardsCol3 = groupByHd(col3Tickets, 'Đã lên hóa đơn').sort((a, b) => cardXuat(b).localeCompare(cardXuat(a)))
  const cardsCol4 = groupByHd(col4Tickets, 'Đã thanh toán').sort((a, b) => cardThu(b).localeCompare(cardThu(a)))

  // Thông tin thu của 1 thẻ Cột 3 (chuẩn M-Invoice).
  const cardPay = (c: GroupedCard) => {
    const tong = cardTong(c.tickets, true); const daThu = Number(c.tickets[0].so_tien_da_thu) || 0
    const con = tong - daThu
    const pay = daThu <= 0 ? 'chua' : daThu > tong ? 'du' : daThu < tong ? 'phan' : 'du_dung'
    return { tong, daThu, con, pay, days: daysSince(c.tickets[0].ngay_xuat_hd) }
  }
  // Cột 3 sau bộ lọc trạng thái thu + tuổi nợ (kthc/admin). Banner giữ nguyên tổng (toàn cột).
  const cardsCol3Shown = cardsCol3.filter(c => {
    const info = cardPay(c)
    if (col3Pay !== 'all' && info.pay !== col3Pay) return false
    if (col3Age !== 'all') {
      if (info.con <= 0 || info.days == null) return false
      if (col3Age === 'd30' && !(info.days > 30)) return false
      if (col3Age === 'd15' && !(info.days >= 15 && info.days <= 30)) return false
      if (col3Age === 'd0' && !(info.days < 15)) return false
    }
    return true
  })

  // IMPORT THANH TOÁN (FAST): đọc "Sổ chi tiết TK 112" -> đối ứng công nợ Cột 3.
  const importThanhToanFast = async (file: File) => {
    setPayImporting(true)
    try {
      const parsed = await parseFastThanhToanExcel(file)
      if (!parsed.ok) { showNotification('error', parsed.error); return }
      const { pays, lumpRows } = parsed.data
      const custMatch = (a: string, b: string) => !!a && !!b && (a === b || a.includes(b) || b.includes(a))

      const cardsCol3Full = groupByHd(await ensureCol3Full(true), 'Đã lên hóa đơn')
      const col3ByHd = new Map<string, GroupedCard>()
      for (const c of cardsCol3Full) { const hd = String(c.tickets[0].so_hoa_don || '').trim(); if (hd) col3ByHd.set(hd, c) }

      const moved: FastPayResult['moved'] = []
      const partial: FastPayResult['partial'] = []
      const over: FastPayResult['over'] = []
      const failed: FastPayResult['failed'] = []
      const applied = new Set<(typeof pays)[number]>()

      for (const [hd, card] of col3ByHd) {
        const ck = normalizeCustKey(card.tickets[0]?.ten_khach_hd || card.customer?.soct_khach_cum?.ten_khach_hang || card.customer?.ten_khach_hang || '')
        const matched = pays.filter(p => p.hd === hd && custMatch(p.kkey, ck))
        if (matched.length === 0) continue
        matched.forEach(p => applied.add(p))
        const sum = matched.reduce((s, p) => s + p.h, 0)
        const tong = cardTong(card.tickets, true)
        const exact = sum === tong
        try {
          const res = await fetch('/api/admin/hd-thu', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ so_hoa_don: hd, set_to: sum, chuyen: exact }),
          })
          if (!res.ok) { const e = await res.json(); failed.push({ hd, reason: e.error || 'Lỗi ghi nhận' }); continue }
          if (exact) moved.push({ hd, tien: sum })
          else if (sum > tong) over.push({ hd, daThu: sum, tong })
          else partial.push({ hd, daThu: sum, tong })
        } catch { failed.push({ hd, reason: 'Lỗi kết nối' }) }
      }
      const khacCount = pays.filter(p => !applied.has(p)).length

      const lumpMap = new Map<string, { khach: string; rows: { h: number; ngay: string }[] }>()
      for (const lr of lumpRows) {
        const g = lumpMap.get(lr.kk) || { khach: lr.khach, rows: [] }
        g.rows.push({ h: lr.h, ngay: lr.ngay })
        lumpMap.set(lr.kk, g)
      }
      const lumps = [...lumpMap.entries()].map(([kk, g]) => {
        const hds = cardsCol3Full
          .filter(c => custMatch(normalizeCustKey(c.tickets[0]?.ten_khach_hd || c.customer?.soct_khach_cum?.ten_khach_hang || c.customer?.ten_khach_hang || ''), kk))
          .map(c => ({ hd: c.tickets[0].so_hoa_don, ngayXuat: c.tickets[0].ngay_xuat_hd || '', con: Math.max(0, cardPay(c).con) }))
        if (hds.length === 0) return null
        const moc = hds.map(h => h.ngayXuat).filter(Boolean).sort()[0] || ''
        if (!moc) return null
        let tienSau = 0, tuNgay = '', denNgay = ''
        for (const r of g.rows) {
          if (!r.ngay || r.ngay < moc) continue
          tienSau += r.h
          if (!tuNgay || r.ngay < tuNgay) tuNgay = r.ngay
          if (r.ngay > denNgay) denNgay = r.ngay
        }
        if (tienSau <= 0) return null
        const tongCon = hds.reduce((s, h) => s + h.con, 0)
        return { khach: g.khach, tienSau, hds, tongCon, tuNgay, denNgay }
      }).filter((l): l is NonNullable<typeof l> => !!l).sort((a, b) => b.tienSau - a.tienSau)

      invalidateLazy(); await load()
      setPayResult({ moved, partial, over, khacCount, failed, lumps })
    } catch (e: unknown) { showNotification('error', 'Lỗi đọc file FAST: ' + (e instanceof Error ? e.message : '')) }
    finally { setPayImporting(false) }
  }

  // ===== ĐỐI CHIẾU SAO KÊ NGÂN HÀNG (MB / VCB) =====
  const doiChieuNH = async (file: File, forced?: 'MB' | 'VCB') => {
    setDcImporting(true)
    try {
      const parsed = await parseBankStatementExcel(file, forced)
      if (!parsed.ok) {
        if (parsed.needBank) { setDcNeedBank(file); return }
        showNotification('error', parsed.error)
        return
      }
      setDcNeedBank(null)
      const { bank, rows } = parsed

      let doneKeys = new Set<string>()
      try { const res = await fetch('/api/admin/doi-chieu-nh'); const j = await res.json(); if (res.ok) doneKeys = new Set(j.keys || []) } catch { /* vẫn chạy được, chỉ mất chống-trùng phía client */ }
      const fresh = rows.filter(t => !doneKeys.has(t.tx_key))
      const daDoiChieu = rows.length - fresh.length

      const cardsCol3Full = groupByHd(await ensureCol3Full(true), 'Đã lên hóa đơn')
      const normHd = (s: unknown) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '')
      const custMatch = (a: string, b: string) => !!a && !!b && a.length >= 4 && b.length >= 4 && (a === b || a.includes(b) || b.includes(a))
      const col3 = cardsCol3Full.map(c => {
        const khach = c.tickets[0]?.ten_khach_hd || c.customer?.soct_khach_cum?.ten_khach_hang || c.customer?.ten_khach_hang || '—'
        return {
          c,
          hd: normHd(c.tickets[0].so_hoa_don || ''),
          tong: cardTong(c.tickets, true),
          name: normalizeCustKey(khach, true),
          khach,
          soHdRaw: c.tickets[0].so_hoa_don || '',
          id: c.tickets[0].id,
          xuat: String(c.tickets[0].ngay_xuat_hd || '').slice(0, 10),
        }
      })
      const TOL = 1000
      const DAY_SLACK = 5
      const dGap = (txNgay: string, xuat: string) => (txNgay && xuat) ? Math.round((Date.parse(txNgay) - Date.parse(xuat)) / 86400000) : null
      const dateOk = (txNgay: string, xuat: string) => { const g = dGap(txNgay, xuat); return g == null || g >= -DAY_SLACK }
      const usedCard = new Set<string>(); const usedTx = new Set<number>()
      const matches: BankReconcileMatch[] = []
      const pack = (x: (typeof col3)[number], tx: BankTx, kind: 'exact' | 'suggest', reason: string, pick: boolean): BankReconcileMatch => ({
        kind, reason, pick, tx, khach: x.khach, so_hoa_don: x.soHdRaw, id_cong_viec: x.id, tong: x.tong,
        con: Math.max(0, x.tong - (Number(x.c.tickets[0].so_tien_da_thu) || 0)), xuat: x.xuat, gap: dGap(tx.ngay, x.xuat),
      })

      // Pass 1: KHỚP CHẮC = số HĐ + số tiền + NGÀY hợp lệ (auto-tick).
      fresh.forEach((tx, i) => {
        if (!tx.soHD) return
        const cand = col3.find(x => !usedCard.has(x.c.id) && x.hd && x.hd === tx.soHD && Math.abs(x.tong - tx.so_tien) <= TOL && dateOk(tx.ngay, x.xuat))
        if (cand) { usedTx.add(i); usedCard.add(cand.c.id); matches.push(pack(cand, tx, 'exact', 'Số HĐ + số tiền + ngày khớp', true)) }
      })
      // Pass 2: GỢI Ý = số HĐ khớp nhưng LỆCH tiền hoặc SAI ngày.
      fresh.forEach((tx, i) => {
        if (usedTx.has(i) || !tx.soHD) return
        const cand = col3.find(x => !usedCard.has(x.c.id) && x.hd && x.hd === tx.soHD)
        if (cand) {
          const tienLech = Math.abs(cand.tong - tx.so_tien) > TOL
          const gap = dGap(tx.ngay, cand.xuat)
          const reason = tienLech && !dateOk(tx.ngay, cand.xuat)
            ? 'Số HĐ khớp nhưng tiền LỆCH và ngày GD trước ngày HĐ'
            : tienLech ? 'Số HĐ khớp, số tiền lệch'
              : `Số HĐ + tiền khớp nhưng NGÀY GD trước ngày HĐ ${gap != null ? Math.abs(gap) : '?'} ngày (kiểm HĐ trùng số năm trước)`
          usedTx.add(i); usedCard.add(cand.c.id); matches.push(pack(cand, tx, 'suggest', reason, false))
        }
      })
      // Pass 3: GỢI Ý = tên khách + số tiền + NGÀY hợp lệ (không bắt được số HĐ).
      fresh.forEach((tx, i) => {
        if (usedTx.has(i) || !tx.nkey) return
        const cand = col3.find(x => !usedCard.has(x.c.id) && x.name && custMatch(x.name, tx.nkey) && Math.abs(x.tong - tx.so_tien) <= TOL && dateOk(tx.ngay, x.xuat))
        if (cand) { usedTx.add(i); usedCard.add(cand.c.id); matches.push(pack(cand, tx, 'suggest', 'Tên khách + số tiền + ngày khớp (không có số HĐ)', false)) }
      })
      const none = fresh.filter((tx, i) => !usedTx.has(i) && tx.soHD).map(tx => ({ tx }))
      const skipped = fresh.length - usedTx.size - none.length

      setDcResult({ bank, matches, none, skipped, daDoiChieu, total: rows.length })
    } catch (e: unknown) {
      showNotification('error', 'Lỗi đọc sao kê: ' + (e instanceof Error ? e.message : ''))
    } finally { setDcImporting(false) }
  }

  // Ghi nhận các cặp đã tick trong modal duyệt -> gọi API đối chiếu.
  const applyDoiChieu = async () => {
    if (!dcResult) return
    const picked = dcResult.matches.filter(m => m.pick)
    if (picked.length === 0) return showNotification('error', 'Chưa chọn cặp nào để ghi nhận.')
    setDcApplying(true)
    try {
      const items = picked.map(m => ({
        tx_key: m.tx.tx_key, ngan_hang: dcResult.bank, ref: m.tx.ref, ngay: m.tx.ngay,
        so_tien: m.tx.so_tien, nguoi_chuyen: m.tx.nguoi, noi_dung: m.tx.nd,
        so_hoa_don: m.so_hoa_don, id_cong_viec: m.id_cong_viec, tong: m.tong,
      }))
      const res = await fetch('/api/admin/doi-chieu-nh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })
      const j = await res.json()
      if (res.ok) {
        showNotification('success', `Đã ghi thu ${j.thu} HĐ, chuyển "Đã thanh toán" ${j.chuyen}.${(j.failed || []).length ? ` ${j.failed.length} lỗi.` : ''}`)
        setDcResult(null); invalidateLazy(); await load()
      } else showNotification('error', j.error || 'Lỗi ghi nhận')
    } catch { showNotification('error', 'Lỗi kết nối!') } finally { setDcApplying(false) }
  }

  // IMPORT BÁO CÁO M-INVOICE: đọc file "Báo cáo tổng hợp doanh thu hóa đơn" -> khớp Cột 2 -> Cột 3.
  const importMinvoiceReport = async (file: File) => {
    setImportingReport(true)
    try {
      const parsed = await parseMinvoiceReportExcel(file)
      if (!parsed.ok) { showNotification('error', parsed.error); return }
      const dataRows = parsed.rows

      const matched: { card: GroupedCard; soHD: string; ngay: string }[] = []
      const skipped: { soHD: string; ten: string; reason: string }[] = []
      const usedCards = new Set<string>()
      for (const row of dataRows) {
        if (row.tong <= 0) { skipped.push({ soHD: row.soHD, ten: row.ten, reason: 'HĐ điều chỉnh/hủy (tổng ≤ 0) — bỏ qua' }); continue }
        if (!row.soDH) { skipped.push({ soHD: row.soHD, ten: row.ten, reason: 'Thiếu "Số đơn hàng" — HĐ nhập tay, không khớp tự động' }); continue }
        const card = cardsCol2.find(
          c =>
            !usedCards.has(c.id) &&
            (c.tickets.some(t => String(t.report || '').trim() === row.soDH) ||
              soDonHangCard(c.tickets) === row.soDH)
        )
        if (!card) { skipped.push({ soHD: row.soHD, ten: row.ten, reason: `Không thấy thẻ "KT-HC lên hóa đơn" cho đơn hàng ${row.soDH} (có thể đã xử lý)` }); continue }
        const expectedTong = cardTong(card.tickets, false)
        const diff = Math.abs(expectedTong - row.tong)
        if (diff > 1000) { skipped.push({ soHD: row.soHD, ten: row.ten, reason: `Lệch tổng tiền: thẻ ${fmtVnd(expectedTong)}đ ≠ HĐ ${fmtVnd(row.tong)}đ` }); continue }
        usedCards.add(card.id)
        matched.push({ card, soHD: row.soHD, ngay: row.ngay })
      }

      let ok = 0
      const failed: { soHD: string; reason: string }[] = []
      for (const m of matched) {
        try {
          const res = await fetch('/api/admin/kanban-hd', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: m.card.tickets.map(t => t.id), trang_thai_hd: 'Đã lên hóa đơn', so_hoa_don: m.soHD, ...(m.ngay ? { ngay_xuat_hd: m.ngay } : {}) }),
          })
          if (res.ok) ok++
          else { const e = await res.json(); failed.push({ soHD: m.soHD, reason: e.error || 'Lỗi cập nhật' }) }
        } catch { failed.push({ soHD: m.soHD, reason: 'Lỗi kết nối' }) }
      }
      invalidateLazy(); await load()
      setImportResult({ ok, total: dataRows.length, skipped, failed })
    } catch (e: unknown) { showNotification('error', 'Lỗi đọc file báo cáo: ' + (e instanceof Error ? e.message : '')) }
    finally { setImportingReport(false) }
  }

  // Tổng nợ đọng cột 3 (Chờ thanh toán) theo TUỔI NỢ (chuẩn M-Invoice).
  const col3Debt = (() => {
    const b = { n0: 0, t0: 0, n1: 0, t1: 0, n2: 0, t2: 0, nAll: 0, tAll: 0 }
    for (const c of cardsCol3) {
      const tong = cardTong(c.tickets, true)
      const con = Math.max(0, tong - (Number(c.tickets[0].so_tien_da_thu) || 0))
      if (con <= 0) continue
      const d = daysSince(c.tickets[0].ngay_xuat_hd)
      b.nAll++; b.tAll += con
      if (d != null && d > 30) { b.n2++; b.t2 += con }
      else if (d != null && d >= 15) { b.n1++; b.t1 += con }
      else { b.n0++; b.t0 += con }
    }
    return b
  })()

  // Thẻ KINH DOANH (lệnh xuất) — đọc-thôi (4a). Viền tím để phân biệt phiếu kỹ thuật; click mở modal xem.
  const renderKdCard = (t: KdTicket) => {
    const chuaBanGiao = t.trang_thai_hd === 'Chờ xuất HĐ'
    const con = Math.max(0, t.tong_sau_vat - t.da_thu)
    // Kéo được nếu cột hiện tại có đích hợp lệ (server vẫn gate quyền theo role).
    const canDrag = (KD_TRANS[t.trang_thai_hd] || []).length > 0
    return (
      <div key={`kd:${t.id}`}
        draggable={canDrag}
        onDragStart={e => e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'kd', id: t.id, currentState: t.trang_thai_hd }))}
        onClick={() => setKdActive(t)}
        className="bg-white border rounded-lg p-3 shadow-sm hover:shadow transition cursor-pointer border-violet-200 relative overflow-hidden hover:bg-violet-50/30">
        <div className="absolute top-0 left-0 bottom-0 w-1 bg-violet-400"></div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 uppercase tracking-wide shrink-0">KD{t.so_lenh ? ` · ${t.so_lenh}` : ''}</span>
          <span className="t3 text-slate-400 shrink-0">{fmtDate(t.ngay)}</span>
        </div>
        <div className="t1 font-semibold text-slate-800 leading-tight">{(t.ten_khach_hd || t.ten_khach_hang || 'Khách lẻ').toUpperCase()}</div>
        {t.ma_so_thue && <div className="t3 text-slate-400 font-mono">MST {t.ma_so_thue}</div>}
        <div className="flex items-center gap-1 t3 text-slate-500 mt-1"><User className="w-3 h-3" /> {t.nguoi_kd_ten || '—'}{t.so_hop_dong ? ` · HĐ ${t.so_hop_dong}` : ''}</div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="t3 text-slate-400">{t.lines.length} dòng hàng</span>
          <span className="t1 font-semibold text-slate-800">{fmtVnd(t.tong_sau_vat)} đ</span>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {t.ban_giao_kt_luc && <span className="inline-flex items-center gap-0.5 text-[9px] text-slate-400" title="Ngày bàn giao kế toán"><Upload className="w-2.5 h-2.5" />{fmtDate(t.ban_giao_kt_luc)}</span>}
          {t.so_hoa_don && <span className="inline-block border rounded-full px-2 py-0.5 text-[11px] font-mono font-medium bg-emerald-50 text-emerald-700 border-emerald-200">HĐ {t.so_hoa_don}</span>}
          {chuaBanGiao && <span className="inline-block border rounded-full px-2 py-0.5 text-[11px] font-medium bg-slate-50 text-slate-500 border-slate-200">chưa bàn giao</span>}
          {chuaBanGiao && t.ly_do_tra && <span className="inline-block border rounded-full px-2 py-0.5 text-[11px] font-medium bg-rose-50 text-rose-700 border-rose-200" title={t.ly_do_tra}>KT trả lại</span>}
          {t.da_thu > 0 && <span className="inline-block border rounded-full px-2 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border-emerald-200">Đã thu {fmtVnd(t.da_thu)}{con > 0 ? ` · còn ${fmtVnd(con)}` : ''}</span>}
          {t.cho_duyet > 0 && <span className="inline-block border rounded-full px-2 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-700 border-amber-200">Chờ duyệt {fmtVnd(t.cho_duyet)}</span>}
        </div>
      </div>
    )
  }

  const handleOpenCard = (card: GroupedCard) => {
    setInvoiceNum(card.tickets[0].so_hoa_don || "")
    openOrCloseActiveCard({
      type: card.tickets.length > 1 ? 'group' : 'single',
      tickets: card.tickets,
    })
  }

  const handleExportMinvoiceCard = (card: GroupedCard) => {
    const daXuat = cardMinvoiceExported(card.tickets)
    const doExport = () => exportMinvoice(
      [{ tickets: card.tickets, soDonHang: soDonHangCard(card.tickets) }],
      `minvoice-${soDonHangCard(card.tickets)}.xlsx`
    )
    if (daXuat) {
      setConfirmDialog({
        title: 'Xuất lại M-invoice thẻ này?',
        message: 'Thẻ này ĐÃ xuất M-invoice. Chỉ xuất lại khi đã đối chiếu MISA và chắc chắn hóa đơn CHƯA được tạo (VD lỡ quên import). Nếu MISA đã có hóa đơn, hãy nhập số HĐ thay vì xuất lại (xuất lại có thể gây hóa đơn đúp).',
        onConfirm: doExport,
      })
    } else {
      doExport()
    }
  }

  const handleRecallCard = (card: GroupedCard) => {
    const laThueCpc = card.tickets.every((t) => t.nguon === 'thue_cpc')
    const laPhiBT = card.tickets.every((t) => t.nguon === 'phi_bao_tri')
    const laBilling = laThueCpc || laPhiBT
    if (!laBilling) {
      const hasSnap = card.tickets.some((t) => !!t._co_gia_goc)
      setThuHoiDialog({
        ids: card.tickets.map((t) => t.id),
        hasSnapshot: hasSnap,
        restoreOriginal: hasSnap,
        busy: false,
      })
      return
    }
    setConfirmDialog({
      title: laThueCpc ? "Gỡ phiếu Thuê/CPC" : "Gỡ phiếu Phí bảo trì",
      message: laThueCpc
        ? "Phiếu Thuê/CPC không có Công nợ. Thu hồi = GỠ phiếu này khỏi Kanban (bảng kê sẽ đẩy lại được). Tiếp tục?"
        : "Phiếu Phí bảo trì không có Công nợ. Thu hồi = GỠ phiếu này khỏi Kanban, xử lý lại ở tab Phí bảo trì (dòng dịch vụ đã sửa tay sẽ nhập lại). Tiếp tục?",
      onConfirm: async () => {
        try {
          const targetIds = card.tickets.map((t) => t.id)
          const res = await fetch('/api/admin/kanban-hd', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: targetIds, trang_thai_hd: 'Chưa hóa đơn' })
          })
          if (res.ok) {
            showNotification('success', 'Đã gỡ phiếu khỏi Kanban (xử lý lại ở tab nguồn).')
            invalidateLazy()
            load()
          } else {
            const err = await res.json()
            showNotification('error', err.error || 'Lỗi thu hồi')
          }
        } catch {
          showNotification('error', 'Lỗi kết nối')
        }
      }
    })
  }

  // Thu thập toàn bộ danh sách vật tư gộp (1 nguồn chân lý từ invoice-math.ts)
  const modalAllVt = activeCard ? activeCard.tickets.flatMap(t => t.soct_chi_tiet_vat_tu || []) : []
  const modalDisplayRows = aggVatTu(modalAllVt)
  const modalLamTron = activeCard ? cardLamTron(activeCard.tickets) : 0
  const modalKh = activeCard?.tickets[0]?.soct_khach_hang

  // Giải quyết thông tin Khách hàng Cụm nếu có, nếu không lấy của khách lẻ
  const modalCum = modalKh?.soct_khach_cum
  const modalTenKh = activeCard?.tickets[0]?.ten_khach_hd || (modalCum ? (modalCum.ten_khach_hang || '') : (modalKh?.ten_khach_hang || ''))
  const modalMst = (modalCum ? modalCum.ma_so_thue : modalKh?.ma_so_thue) || ''
  const modalQhns = (modalCum ? modalCum.ma_qhns : '') || ''  // chỉ cụm (đơn vị ngân sách) mới có
  const modalEmail = (modalCum ? modalCum.email_ke_toan : modalKh?.email_ke_toan) || ''
  const modalDiaChi = (modalCum ? modalCum.dia_chi : modalKh?.dia_chi) || ''

  // Chỉ được sửa tên/đơn giá/nhập Excel khi phiếu CÒN Ở "Chờ xuất HĐ" (chưa đưa sang kế toán).
  // Thẻ đang bị ĐỒNG NGHIỆP khóa -> office khác chỉ XEM (không sửa được).
  const activeLockedByOther = !!activeCard && role !== 'admin' && !!activeCard.tickets[0]?.khoa_boi && activeCard.tickets[0]?.khoa_boi !== currentUserId
  const canEditItems = activeCard?.tickets[0]?.trang_thai_hd === 'Chờ xuất HĐ' && !activeLockedByOther
  // Chỉ kế toán (admin/kthc) mới nhập số HĐ + hoàn tất xuất hóa đơn. tech_admin/staff chỉ bàn giao.
  const isKeToan = role === 'admin' || role === 'kthc'
  const canGiao = role === 'admin' || role === 'tech_admin' || role === 'staff'

  return (
    <div className="space-y-4">
      {/* Header điều phối */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
        {/* Tiêu đề — ẩn ở v2 (breadcrumb đã có), giữ ở admin */}
        {!v2Layout && (
        <div>
          <h2 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" /> Bảng điều phối hóa đơn (Kanban)
          </h2>
          <p className="text-xs text-slate-400">Tech_admin giao việc {`->`} Kế toán xuất hóa đơn trên MISA/Fast/SAPP và dán Số hóa đơn để hoàn tất.</p>
        </div>
        )}

        {/* Hàng 1: LỌC (trái) · HÀNH ĐỘNG (phải) */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <SearchInput value={search} onChange={setSearch} placeholder="Tìm khách / số phiếu / số HĐ..." className="w-64" />
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              Kỳ đối chiếu:
              <MonthField value={thang} onChange={handleThangChange} className="h-9 px-2 text-xs w-36" />
              <span className="inline-flex" title="Kỳ đối chiếu = THÁNG THU. Cột 'Đã thanh toán' hiện HĐ thu trong tháng này (theo ngày thu, KHÔNG theo ngày xuất HĐ) → HĐ xuất cuối tháng trước thu đầu tháng này vẫn hiện đúng. Tick 'chỉ kỳ này' bên dưới để áp thêm cột 'Chờ thanh toán'. Cột 1, 2 luôn hiện toàn bộ.">
                <Info className="w-3.5 h-3.5 text-slate-400 cursor-help shrink-0" aria-label="Trợ giúp" />
              </span>
            </label>
            {/* Ký hiệu HĐ M-invoice — CHỈ kế toán (admin/kthc) thấy + tự sửa (không phụ thuộc admin Cấu hình). */}
            {isKeToan && (
              <div className="flex items-center gap-1.5 text-xs text-slate-600" title="Ký hiệu mẫu số hóa đơn (TT78) dùng khi Xuất Excel M-invoice. Kế toán tự khai/đổi.">
                <span className="font-medium">Ký hiệu HĐ:</span>
                <Input value={kyHieuEdit} onChange={e => setKyHieuEdit(e.target.value.toUpperCase())} placeholder="1C26TST" className="h-9 w-28 bg-white text-xs font-mono uppercase" />
                <Button size="sm" variant="outline" onClick={saveKyHieu} disabled={savingKyHieu || kyHieuEdit.trim() === kyHieuMinvoice.trim()} title="Lưu ký hiệu HĐ" className="h-9 w-9 p-0">{savingKyHieu ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}</Button>
              </div>
            )}
          </div>

          {/* Hành động dồn phải, cạnh nhau */}
          <div className="flex items-center gap-2">
            {role === 'admin' && (
              <Button
                onClick={async () => {
                  try {
                    const r = await fetch('/api/admin/push/test', { method: 'POST' })
                    const j = await r.json()
                    if (!r.ok) { showNotification('error', j.error || 'Lỗi gửi thử'); return }
                    showNotification(j.sent > 0 ? 'success' : 'error', j.sent > 0 ? `Đã gửi thử tới ${j.sent} thiết bị kthc.` : 'Chưa có thiết bị kthc nào bật thông báo (hoặc chưa cấu hình VAPID).')
                  } catch { showNotification('error', 'Lỗi kết nối') }
                }}
                size="sm" variant="outline" title="Gửi thử thông báo hóa đơn tới các máy kthc đã bật (giả lập bàn giao Kanban)" className="h-9 gap-1.5 bg-white text-xs">
                <Send className="w-3.5 h-3.5" /> Gửi thử HĐ
              </Button>
            )}
            <Button onClick={() => setExportOpen(true)} size="sm" variant="outline" title="Xuất công nợ (kế toán)" className="h-9 px-3 gap-1.5 text-xs font-medium bg-white">
              <Download className="w-3.5 h-3.5" /> Xuất công nợ
            </Button>
            <Button onClick={load} disabled={loading} size="sm" variant="outline" title="Tải lại" className="h-9 px-3 gap-1.5 text-xs font-medium bg-white">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
            </Button>
          </div>
        </div>

        {/* Hàng 2: TÙY CHỌN hiển thị (chữ nhỏ, xám) */}
        <div className="flex items-center gap-5 flex-wrap pt-2.5 border-t border-slate-100">
          <label className="flex items-center gap-1.5 t2 text-slate-500 cursor-pointer select-none" title="Bật: cột Chờ thanh toán chỉ hiện HĐ trong kỳ đang chọn. Tắt: lũy kế toàn bộ nợ chưa thu.">
            <input type="checkbox" checked={col3ChiKyNay} onChange={e => setCol3ChiKyNay(e.target.checked)} className="w-3.5 h-3.5 accent-blue-600" />
            Chờ thanh toán: chỉ kỳ này
          </label>
          {/* Xuất DS phiếu MIỄN PHÍ (MF) — CHỈ kế toán (admin/kthc). Lấy trực tiếp từ CSDL theo khoảng ngày phiếu; cột khớp "Xuất DS giao việc". */}
          {isKeToan && (
            <div className="flex items-center gap-2 ml-auto">
              <span className="t2 font-medium text-slate-600 whitespace-nowrap">Phiếu MF</span>
              <DateRangeField label="" from={mfTu} to={mfDen} onFrom={setMfTu} onTo={setMfDen} width="w-32" />
              <Button onClick={exportMf} disabled={mfExporting} size="sm" title="Xuất Excel danh sách phiếu Miễn phí (MF) đã Hoàn thành trong khoảng ngày — để kế toán đối chiếu phần mềm kế toán." className="h-9 px-3 gap-1.5 text-xs font-medium">
                {mfExporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} {mfExporting ? 'Đang xuất…' : 'Xuất phiếu MF'}
              </Button>
            </div>
          )}
        </div>
      </div>

      {loading && tickets.length === 0 ? (
        <div className="text-center py-24 text-sm text-slate-400 bg-white border border-slate-200 rounded-xl shadow-sm">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-blue-600" />Đang tải bảng Kanban...
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-5 ${role === 'kthc' ? 'md:grid-cols-3' : 'md:grid-cols-4'}`}>
          {/* CỘT 1: CHỜ XUẤT HĐ (Chỉ hiện với Admin, Tech_admin, Staff) */}
          {role !== 'kthc' && (
            <div className="border border-slate-200 rounded-xl bg-white flex flex-col shadow-sm">
              <div className="p-3 bg-blue-50/50 rounded-t-xl flex justify-between items-center gap-2">
                <h3 className="text-xs font-semibold text-blue-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-4 h-4" /> 1. Chờ lên hóa đơn ({cardsCol1.length + kdCol1.length})
                </h3>
                <button
                  onClick={doGopHetTheoKhach}
                  disabled={gopBusy}
                  title="Gộp các thẻ cùng khách ở cột này thành 1 lô/khách (1 hóa đơn). Sau đó vẫn tách lẻ lại được."
                  className="inline-flex items-center gap-1 t2 font-medium text-blue-800 border border-blue-300 rounded px-2 py-1 bg-white hover:bg-blue-50 disabled:opacity-50 shrink-0"
                >
                  <Users className="w-3.5 h-3.5" /> Gộp toàn bộ
                </button>
              </div>
              {/* Thanh thao tác GỘP: hiện khi chọn >=1 thẻ ở cột 1. Gộp = lưu hd_lo xuống DB. */}
              {selCardIds.length > 0 && (
                <div className="px-3 py-2 bg-blue-50 border-b border-blue-100 flex items-center justify-between gap-2">
                  <span className="t2 font-semibold text-blue-700">Đã chọn {selCardIds.length} thẻ</span>
                  <div className="flex items-center gap-1.5">
                    <button onClick={doGopSelected} disabled={gopBusy || selCardIds.length < 2}
                      className="inline-flex items-center gap-1 t2 font-semibold px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
                      <Layers className="w-3.5 h-3.5" /> {gopBusy ? 'Đang gộp…' : 'Gộp thẻ đã chọn'}
                    </button>
                    <button onClick={clearSel} disabled={gopBusy}
                      className="t2 px-2 py-1 rounded border border-slate-300 text-slate-600 hover:bg-white disabled:opacity-50">Bỏ chọn</button>
                  </div>
                </div>
              )}
              <KanbanCardColumn
                cards={cardsCol1}
                state="Chờ xuất HĐ"
                kdNodes={kdCol1.map(renderKdCard)}
                kdCount={kdCol1.length}
                role={role}
                currentUserId={currentUserId}
                isKeToan={isKeToan}
                selCot1={selCot1}
                gopBusy={gopBusy}
                onToggleSelect={(cardId) => setSelCot1(s => ({ ...s, [cardId]: !s[cardId] }))}
                onDragStart={handleDragStart}
                onDrop={handleDrop}
                onOpenCard={handleOpenCard}
                onToggleLock={toggleLock}
                onExportMinvoiceCard={handleExportMinvoiceCard}
                onRecallCard={handleRecallCard}
                onTachTicket={doTach}
                onExportDntt={exportDntt}
              />
            </div>
          )}

          {/* CỘT 2: ĐANG XỬ LÝ HĐ */}
          <div className="border border-slate-200 rounded-xl bg-white flex flex-col shadow-sm">
            <div className="p-3 bg-amber-50/50 rounded-t-xl flex flex-col items-stretch gap-2">
              <h3 className="text-xs font-semibold text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
                <FileText className="w-4 h-4" /> {role === 'kthc' ? '1.' : '2.'} KT-HC lên hóa đơn ({cardsCol2.length + kdCol2.length})
              </h3>
              {isKeToan && (
                <div className="flex gap-2 flex-wrap">
                <button
                  disabled={cardsCol2ChuaXuat.length === 0}
                  onClick={() => {
                    const runExport = () => {
                      const d = new Date(); const stamp = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`
                      return exportMinvoice(cardsCol2ChuaXuat.map((c) => ({ tickets: c.tickets, soDonHang: soDonHangCard(c.tickets) })), `minvoice-cot2-${stamp}.xlsx`)
                    }
                    // Còn phiếu đã xuất mà CHƯA có số HĐ -> nhắc đối chiếu MISA trước khi tạo lô mới (chống đúp).
                    if (col2PendingCount > 0) {
                      setConfirmDialog({
                        title: 'Còn phiếu chưa chốt số HĐ',
                        message: `Đang có ${col2PendingCount} phiếu ĐÃ xuất M-invoice lần trước nhưng CHƯA nhập số HĐ. Bạn đã đối chiếu (đã lên trên MISA) chưa?\n\nBấm Đồng ý để chỉ xuất ${cardsCol2ChuaXuat.length} phiếu MỚI (chưa xuất). Các phiếu đã xuất sẽ KHÔNG xuất lại (tránh hóa đơn đúp).`,
                        onConfirm: runExport,
                      })
                    } else runExport()
                  }}
                  title={cardsCol2ChuaXuat.length === 0 ? 'Mọi thẻ trong cột đã xuất M-invoice' : `Xuất ${cardsCol2ChuaXuat.length} thẻ CHƯA xuất thành 1 file M-invoice`}
                  className="shrink-0 inline-flex items-center gap-1 t3 font-semibold px-2 py-1 rounded border border-blue-200 text-blue-700 bg-white hover:bg-blue-50 disabled:opacity-40 disabled:cursor-not-allowed">
                  <Download className="w-3 h-3" /> M-invoice{cardsCol2ChuaXuat.length > 0 ? ` (${cardsCol2ChuaXuat.length} chưa xuất)` : ''}
                </button>
                <label title={cardsCol2.length === 0 ? 'Cột trống — không có thẻ nào để đối chiếu' : "Nhập file 'Báo cáo tổng hợp doanh thu hóa đơn' từ M-invoice → tự điền số HĐ + chuyển thẻ khớp sang Chờ thanh toán"}
                  className={`shrink-0 inline-flex items-center gap-1 t3 font-semibold px-2 py-1 rounded border border-emerald-200 text-emerald-700 bg-white hover:bg-emerald-50 cursor-pointer ${importingReport || cardsCol2.length === 0 ? 'opacity-40 pointer-events-none' : ''}`}>
                  <Upload className="w-3 h-3" /> {importingReport ? 'Đang khớp…' : 'Import báo cáo'}
                  <input type="file" accept=".xlsx" className="hidden" disabled={importingReport || cardsCol2.length === 0}
                    onChange={e => { const f = e.target.files?.[0]; if (f) importMinvoiceReport(f); e.target.value = '' }} />
                </label>
                </div>
              )}
            </div>
            {/* Banner an toàn: đếm phiếu ĐÃ xuất file nhưng CHƯA nhập số HĐ -> nhắc đối chiếu MISA, chống quên. */}
            {isKeToan && col2PendingCount > 0 && (
              <div className="mx-3 mt-2 -mb-1 t3 leading-snug bg-amber-50 border border-amber-200 text-amber-800 rounded px-2 py-1.5">
                ⚠ <b>{col2PendingCount}</b> phiếu đã xuất M-invoice nhưng <b>chưa nhập số HĐ</b>. Hãy đối chiếu đã lên hóa đơn trên MISA chưa — nhập số HĐ để chốt sang <i>Chờ thanh toán</i>. (Nếu thực sự chưa lên: mở thẻ, bấm <b>Xuất lại</b>.)
              </div>
            )}
            <KanbanCardColumn
              cards={cardsCol2}
              state="Đang xử lý HĐ"
              kdNodes={kdCol2.map(renderKdCard)}
              kdCount={kdCol2.length}
              role={role}
              currentUserId={currentUserId}
              isKeToan={isKeToan}
              selCot1={selCot1}
              gopBusy={gopBusy}
              onToggleSelect={(cardId) => setSelCot1(s => ({ ...s, [cardId]: !s[cardId] }))}
              onDragStart={handleDragStart}
              onDrop={handleDrop}
              onOpenCard={handleOpenCard}
              onToggleLock={toggleLock}
              onExportMinvoiceCard={handleExportMinvoiceCard}
              onRecallCard={handleRecallCard}
              onTachTicket={doTach}
              onExportDntt={exportDntt}
            />
          </div>

          {/* CỘT 3: CHỜ THANH TOÁN (Trạng thái Đã lên hóa đơn) */}
          <div className="border border-slate-200 rounded-xl bg-white flex flex-col shadow-sm">
            <div className="p-3 bg-emerald-50/50 rounded-t-xl flex flex-col items-stretch gap-2">
              <h3 className="text-xs font-semibold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle className="w-4 h-4" /> {role === 'kthc' ? '2.' : '3.'} Chờ thanh toán ({col3FullLoaded ? (col3Pay !== 'all' || col3Age !== 'all' ? `${cardsCol3Shown.length + kdCol3.length}/${cardsCol3.length + kdCol3.length}` : cardsCol3.length + kdCol3.length) : ((summary?.col3 ?? cardsCol3.length) + kdCol3.length)})
              </h3>
              {isKeToan && (
                <div className="flex gap-2 flex-wrap">
                  <label title="Import thanh toán từ FAST (Sổ chi tiết TK 112) → đối ứng công nợ, thu = tổng HĐ tự chuyển Đã thanh toán"
                    className={`shrink-0 inline-flex items-center gap-1 t3 font-semibold px-2 py-1 rounded border border-emerald-200 text-emerald-700 bg-white hover:bg-emerald-50 cursor-pointer ${payImporting ? 'opacity-50 pointer-events-none' : ''}`}>
                    <Upload className="w-3 h-3" /> {payImporting ? 'Đang đối ứng…' : 'Import Thanh toán'}
                    <input type="file" accept=".xlsx" className="hidden" disabled={payImporting}
                      onChange={e => { const f = e.target.files?.[0]; if (f) importThanhToanFast(f); e.target.value = '' }} />
                  </label>
                  <label title="Đối chiếu sao kê ngân hàng (MB/VCB) → khớp số HĐ + số tiền với HĐ đang chờ thu; duyệt trước khi ghi"
                    className={`shrink-0 inline-flex items-center gap-1 t3 font-semibold px-2 py-1 rounded border border-blue-200 text-blue-700 bg-white hover:bg-blue-50 cursor-pointer ${dcImporting ? 'opacity-50 pointer-events-none' : ''}`}>
                    <Landmark className="w-3 h-3" /> {dcImporting ? 'Đang đọc…' : 'Đối chiếu ngân hàng'}
                    <input type="file" accept=".xlsx" className="hidden" disabled={dcImporting}
                      onChange={e => { const f = e.target.files?.[0]; if (f) doiChieuNH(f); e.target.value = '' }} />
                  </label>
                </div>
              )}
              {isKeToan && dcNeedBank && (
                <div className="t3 bg-amber-50 border border-amber-200 text-amber-800 rounded px-2 py-1.5 flex items-center gap-2 flex-wrap">
                  <span>Không tự nhận diện được ngân hàng. Đây là:</span>
                  <button onClick={() => { const f = dcNeedBank; setDcNeedBank(null); if (f) doiChieuNH(f, 'MB') }} className="px-2 py-0.5 rounded border border-blue-300 text-blue-700 bg-white font-semibold">MB</button>
                  <button onClick={() => { const f = dcNeedBank; setDcNeedBank(null); if (f) doiChieuNH(f, 'VCB') }} className="px-2 py-0.5 rounded border border-blue-300 text-blue-700 bg-white font-semibold">VCB</button>
                  <button onClick={() => setDcNeedBank(null)} className="px-2 py-0.5 rounded border border-slate-300 text-slate-500 bg-white">Bỏ</button>
                </div>
              )}
            </div>
            {/* LAZY-LOAD: mặc định chỉ hiện HĐ 7 ngày gần nhất (đủ cho ĐNTT). Nợ cũ + banner nợ đọng
                nạp khi bấm "Xem toàn bộ công nợ" (hoặc khi Import TT / Đối chiếu NH). */}
            {!col3FullLoaded && (
              <div className="mx-3 mt-2 -mb-1 t3 bg-slate-50 border border-slate-200 text-slate-600 rounded px-2 py-1.5 flex items-center justify-between gap-2 flex-wrap">
                <span>Đang hiện HĐ <b>7 ngày gần nhất</b>{typeof summary?.col3 === 'number' ? ` · tổng ${summary.col3} phiếu công nợ` : ''}</span>
                <button onClick={() => ensureCol3Full()} disabled={loadingCol3Full}
                  className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 bg-white hover:bg-emerald-50 disabled:opacity-50">
                  <RefreshCw className={`w-3 h-3 ${loadingCol3Full ? 'animate-spin' : ''}`} /> {loadingCol3Full ? 'Đang nạp…' : 'Xem toàn bộ công nợ'}
                </button>
              </div>
            )}
            {/* Banner NỢ ĐỌNG theo tuổi — bấm 1 mức để LỌC theo tuổi (bấm lại bỏ lọc). */}
            {col3FullLoaded && col3Debt.nAll > 0 && (
              <div className="mx-3 mt-2 -mb-1 space-y-1">
                <div className="t3 text-slate-600">
                  Còn nợ: <b className="text-slate-800">{fmtVnd(col3Debt.tAll)} đ</b> · {col3Debt.nAll} hóa đơn
                </div>
                <div className="flex flex-wrap gap-1">
                  {col3Debt.n2 > 0 && (
                    <button onClick={() => setCol3Age(col3Age === 'd30' ? 'all' : 'd30')} className={`t3 font-semibold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-200 ${col3Age === 'd30' ? 'ring-2 ring-red-300' : ''}`} title="Lọc: quá hạn >30 ngày">
                      🔴 &gt;30 ngày: {col3Debt.n2} HĐ · {fmtVnd(col3Debt.t2)}
                    </button>
                  )}
                  {col3Debt.n1 > 0 && (
                    <button onClick={() => setCol3Age(col3Age === 'd15' ? 'all' : 'd15')} className={`t3 font-semibold px-1.5 py-0.5 rounded border bg-amber-50 text-amber-700 border-amber-200 ${col3Age === 'd15' ? 'ring-2 ring-amber-300' : ''}`} title="Lọc: 15–30 ngày">
                      🟠 15–30 ngày: {col3Debt.n1} HĐ · {fmtVnd(col3Debt.t1)}
                    </button>
                  )}
                  {col3Debt.n0 > 0 && (
                    <button onClick={() => setCol3Age(col3Age === 'd0' ? 'all' : 'd0')} className={`t3 font-semibold px-1.5 py-0.5 rounded border bg-slate-50 text-slate-500 border-slate-200 ${col3Age === 'd0' ? 'ring-2 ring-slate-300' : ''}`} title="Lọc: <15 ngày">
                      ⚪ &lt;15 ngày: {col3Debt.n0} HĐ · {fmtVnd(col3Debt.t0)}
                    </button>
                  )}
                </div>
              </div>
            )}
            {/* Lọc trạng thái thu (kthc/admin theo dõi công nợ). */}
            {isKeToan && (
              <div className="mx-3 mt-2 -mb-1 flex flex-wrap items-center gap-1">
                {([['all', 'Tất cả'], ['chua', 'Chưa thu'], ['phan', 'Thu một phần'], ['du', 'Thu dư']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setCol3Pay(k)} className={`t3 font-semibold px-1.5 py-0.5 rounded-full border ${col3Pay === k ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-500 border-slate-200'}`}>{l}</button>
                ))}
                {(col3Pay !== 'all' || col3Age !== 'all') && (
                  <button onClick={() => { setCol3Pay('all'); setCol3Age('all') }} className="t3 text-rose-500 hover:text-rose-700 px-1">Bỏ lọc</button>
                )}
              </div>
            )}
            <KanbanCardColumn
              cards={cardsCol3Shown}
              state="Đã lên hóa đơn"
              kdNodes={kdCol3.map(renderKdCard)}
              kdCount={kdCol3.length}
              role={role}
              currentUserId={currentUserId}
              isKeToan={isKeToan}
              selCot1={selCot1}
              gopBusy={gopBusy}
              onToggleSelect={(cardId) => setSelCot1(s => ({ ...s, [cardId]: !s[cardId] }))}
              onDragStart={handleDragStart}
              onDrop={handleDrop}
              onOpenCard={handleOpenCard}
              onToggleLock={toggleLock}
              onExportMinvoiceCard={handleExportMinvoiceCard}
              onRecallCard={handleRecallCard}
              onTachTicket={doTach}
              onExportDntt={exportDntt}
            />
          </div>

          {/* CỘT 4: ĐÃ THANH TOÁN — lazy-load (họa hoằn mới xem): mặc định thu gọn, bấm "Tải danh sách". */}
          <div className="border border-slate-200 rounded-xl bg-white flex flex-col shadow-sm">
            <div className="p-3 bg-indigo-50/50 rounded-t-xl flex justify-between items-center gap-2">
              <h3 className="text-xs font-semibold text-indigo-800 uppercase tracking-wider flex items-center gap-1.5">
                <Landmark className="w-4 h-4" /> {role === 'kthc' ? '3.' : '4.'} Đã thanh toán ({col4Loaded ? (cardsCol4.length + kdCol4.length) : ((summary?.col4 ?? 0) + kdCol4.length)})
              </h3>
              {!col4Loaded && (
                <button onClick={loadCol4} disabled={loadingCol4}
                  className="inline-flex items-center gap-1 t3 font-semibold px-2 py-1 rounded border border-indigo-300 text-indigo-700 bg-white hover:bg-indigo-50 disabled:opacity-50">
                  <RefreshCw className={`w-3 h-3 ${loadingCol4 ? 'animate-spin' : ''}`} /> {loadingCol4 ? 'Đang tải…' : 'Tải danh sách'}
                </button>
              )}
            </div>
            {col4Loaded
              ? (
                <KanbanCardColumn
                  cards={cardsCol4}
                  state="Đã thanh toán"
                  kdNodes={kdCol4.map(renderKdCard)}
                  kdCount={kdCol4.length}
                  role={role}
                  currentUserId={currentUserId}
                  isKeToan={isKeToan}
                  selCot1={selCot1}
                  gopBusy={gopBusy}
                  onToggleSelect={(cardId) => setSelCot1(s => ({ ...s, [cardId]: !s[cardId] }))}
                  onDragStart={handleDragStart}
                  onDrop={handleDrop}
                  onOpenCard={handleOpenCard}
                  onToggleLock={toggleLock}
                  onExportMinvoiceCard={handleExportMinvoiceCard}
                  onRecallCard={handleRecallCard}
                  onTachTicket={doTach}
                  onExportDntt={exportDntt}
                />
              )
              : (
                /* Cột 4 thu gọn (lazy) nhưng VẪN là vùng thả — kéo thẻ "Chờ thanh toán" vào đây
                   để ghi thu/chuyển Đã thanh toán (mở modal thu tiền), khỏi phải Tải danh sách trước. */
                <div
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => handleDrop(e, 'Đã thanh toán')}
                  className="flex-1 p-6 text-center text-xs text-slate-400 bg-slate-50 min-h-[200px] rounded-b-xl border-t border-slate-100"
                >
                  {summary?.col4 ? `${summary.col4} phiếu đã thu trong tháng này.` : 'Chưa tải.'}<br />
                  Kéo thẻ đã thu vào đây để thu tiền, hoặc bấm <b>Tải danh sách</b> để xem.
                </div>
              )}
          </div>
        </div>
      )}

      {/* MODAL XEM THẺ KINH DOANH (lệnh xuất) — đọc-thôi (4a) */}
      {kdActive && (
        <div className="fixed inset-0 bg-slate-900/60 z-50 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl my-6 flex flex-col max-h-[92vh] overflow-hidden border border-slate-200" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-slate-200 bg-violet-50 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                <span className="inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200 uppercase">KD</span>
                Lệnh xuất {kdActive.so_lenh || ''}
              </h3>
              <button onClick={() => setKdActive(null)} className="text-slate-400 hover:text-slate-600 p-1"><span className="text-xl leading-none">×</span></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 flex-1 text-xs">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                <div><span className="text-slate-400">Khách hàng: </span><b className="text-slate-800">{kdActive.ten_khach_hd || kdActive.ten_khach_hang}</b></div>
                <div><span className="text-slate-400">NV kinh doanh: </span><b className="text-slate-700">{kdActive.nguoi_kd_ten || '—'}</b></div>
                <div><span className="text-slate-400">Ngày lập: </span>{fmtDate(kdActive.ngay)}</div>
                <div><span className="text-slate-400">Số hợp đồng: </span>{kdActive.so_hop_dong || '—'}</div>
                {kdActive.ma_so_thue && <div><span className="text-slate-400">MST: </span><span className="font-mono">{kdActive.ma_so_thue}</span></div>}
                {kdActive.email_nhan_hd && <div><span className="text-slate-400">Email nhận HĐ: </span>{kdActive.email_nhan_hd}</div>}
                {kdActive.dia_chi && <div className="col-span-2"><span className="text-slate-400">Địa chỉ: </span>{kdActive.dia_chi}</div>}
                {kdActive.so_hoa_don && <div><span className="text-slate-400">Số HĐ: </span><b className="font-mono text-emerald-700">{kdActive.so_hoa_don}</b></div>}
                {kdActive.ngay_xuat_hd && <div><span className="text-slate-400">Ngày xuất HĐ: </span>{fmtDate(kdActive.ngay_xuat_hd)}</div>}
              </div>
              <div className="overflow-hidden rounded-md border border-slate-200">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 t3 uppercase text-slate-500 [&>th]:px-2 [&>th]:py-1.5 [&>th]:text-left [&>th]:border-b [&>th]:border-slate-200">
                      <th>Mã</th><th>Tên hàng</th><th className="!text-center">ĐVT</th><th className="!text-center">SL</th><th className="!text-right">Đơn giá</th><th className="!text-center">VAT</th><th className="!text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr>td]:px-2 [&>tr>td]:py-1.5 [&>tr>td]:border-t [&>tr>td]:border-slate-100">
                    {kdActive.lines.map((l, i) => (
                      <tr key={i}>
                        <td className="font-mono">{l.ma_hang || ''}</td>
                        <td>{l.ten_hang_hd || l.ten_hang || ''}</td>
                        <td className="text-center">{l.dvt || 'Cái'}</td>
                        <td className="text-center font-semibold">{l.so_luong}</td>
                        <td className="text-right">{fmtMoneyDec(l.don_gia, INVOICE_MAX_DECIMALS) || '0'}</td>
                        <td className="text-center">{l.vat}%</td>
                        <td className="text-right font-semibold">{fmtVnd(l.thanh_tien)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end gap-6 text-xs pt-1">
                <div><span className="text-slate-400">Trước VAT: </span><b>{fmtVnd(kdActive.tong_truoc_vat)} đ</b></div>
                <div><span className="text-slate-400">Tổng sau VAT: </span><b className="text-slate-800 text-sm">{fmtVnd(kdActive.tong_sau_vat)} đ</b></div>
              </div>
              {(kdActive.da_thu > 0 || kdActive.cho_duyet > 0) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {kdActive.da_thu > 0 && <span className="inline-block border rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border-emerald-200">Đã thu (đã duyệt): {fmtVnd(kdActive.da_thu)} đ</span>}
                  {kdActive.cho_duyet > 0 && <span className="inline-block border rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-amber-50 text-amber-700 border-amber-200">Chờ kế toán duyệt: {fmtVnd(kdActive.cho_duyet)} đ</span>}
                </div>
              )}
              {kdActive.trang_thai_hd === 'Chờ xuất HĐ' && kdActive.ly_do_tra && (
                <div className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 t2 text-rose-700"><b>⚠ Kế toán trả lại — cần sửa:</b> {kdActive.ly_do_tra}</div>
              )}
              {/* Thu tiền + DUYỆT (Lát 5) — từ cột 2 trở đi; kế toán khai & duyệt tại đây. */}
              {['Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán'].includes(kdActive.trang_thai_hd) && (
                <ThuTienPanel lenhId={kdActive.id} role={role} canKhai={isKeToan} tongSauVat={kdActive.tong_sau_vat} onChanged={loadKd} notify={showNotification} />
              )}
            </div>
            {/* Footer thao tác thẻ KD (nút thay kéo — dùng được trên điện thoại). Server gate lại theo role. */}
            {(() => {
              const st = kdActive.trang_thai_hd
              const isKt = role === 'admin' || role === 'kthc'
              const btns: React.ReactNode[] = []
              if (st === 'Chờ xuất HĐ' && role === 'admin') {
                btns.push(<Button key="thuhoi" variant="outline" onClick={() => kdRecall(kdActive.id)} disabled={kdBusy} className="h-9 text-xs border-amber-200 text-amber-700 hover:bg-amber-50">← Thu hồi</Button>)
                btns.push(<Button key="giao" onClick={() => handleKdMove(kdActive, 'Đang xử lý HĐ')} disabled={kdBusy} className="h-9 bg-blue-600 hover:bg-blue-700 text-white text-xs">Xem &amp; Bàn giao Kế toán →</Button>)
              }
              if (st === 'Đang xử lý HĐ' && isKt) {
                btns.push(<Button key="tra" variant="outline" onClick={() => handleKdMove(kdActive, 'Chờ xuất HĐ')} disabled={kdBusy} className="h-9 text-xs border-rose-200 text-rose-700 hover:bg-rose-50">← Trả lại</Button>)
                btns.push(<Button key="hd" onClick={() => handleKdMove(kdActive, 'Đã lên hóa đơn')} disabled={kdBusy} className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-xs">Lên hóa đơn →</Button>)
              }
              if (st === 'Đã lên hóa đơn' && isKt) {
                btns.push(<Button key="back" variant="outline" onClick={() => handleKdMove(kdActive, 'Đang xử lý HĐ')} disabled={kdBusy} className="h-9 text-xs">← Trả về xử lý</Button>)
                btns.push(<Button key="tt" onClick={() => handleKdMove(kdActive, 'Đã thanh toán')} disabled={kdBusy} className="h-9 bg-indigo-600 hover:bg-indigo-700 text-white text-xs">Đánh dấu đã thanh toán →</Button>)
              }
              if (st === 'Đã thanh toán' && isKt)
                btns.push(<Button key="unpaid" variant="outline" onClick={() => handleKdMove(kdActive, 'Đã lên hóa đơn')} disabled={kdBusy} className="h-9 text-xs">← Bỏ đánh dấu thanh toán</Button>)
              return (
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex justify-end gap-2 shrink-0 flex-wrap">
                  <Button variant="outline" onClick={() => setKdActive(null)} className="h-9 text-xs">Đóng</Button>
                  {btns}
                </div>
              )
            })()}
          </div>
        </div>
      )}

      {/* MODAL nhập SỐ HĐ khi lên hóa đơn lệnh KD (2->3) */}
      {kdInvoice && (
        <div className="fixed inset-0 bg-black/50 z-[72] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="p-4 bg-emerald-50 border-b border-emerald-100">
              <h3 className="text-base font-semibold text-emerald-800">Lên hóa đơn lệnh KD</h3>
              <p className="text-xs text-emerald-600 mt-0.5">{kdInvoice.ten}</p>
            </div>
            <div className="p-5 space-y-1">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wide">Số hóa đơn <span className="text-red-500">*</span></label>
              <Input value={kdInvoice.so_hoa_don} onChange={e => setKdInvoice(v => v ? { ...v, so_hoa_don: e.target.value.toUpperCase() } : v)} placeholder="Nhập số hóa đơn đã xuất trên phần mềm" className="h-10 bg-white uppercase font-mono font-bold text-slate-800" />
              <p className="t3 text-slate-400">Số HĐ phải duy nhất (không trùng lệnh khác / phiếu kỹ thuật).</p>
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setKdInvoice(null)} disabled={kdBusy} className="h-9 text-xs">Hủy</Button>
              <Button onClick={async () => { const ok = await kdMove(kdInvoice.id, 'Đã lên hóa đơn', { so_hoa_don: kdInvoice.so_hoa_don.trim() }); if (ok) setKdInvoice(null) }} disabled={kdBusy || !kdInvoice.so_hoa_don.trim()} className="h-9 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">{kdBusy ? 'Đang lưu…' : 'Hoàn tất lên HĐ'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL kế toán TRẢ LẠI lệnh KD về cột 1 (nhập lý do) */}
      {kdReturn && (
        <div className="fixed inset-0 bg-black/50 z-[75] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="p-4 bg-rose-50 border-b border-rose-100">
              <h3 className="text-base font-semibold text-rose-800">Trả lệnh về phòng Kinh doanh</h3>
              <p className="text-xs text-rose-600 mt-0.5">{kdReturn.ten} · nêu rõ cần sửa gì.</p>
            </div>
            <div className="p-5">
              <label className="text-xs font-semibold text-slate-600">Lý do trả lại <span className="text-red-500">*</span></label>
              <textarea value={kdReturn.reason} onChange={e => setKdReturn(r => r ? { ...r, reason: e.target.value } : r)} rows={4} placeholder="VD: Thiếu MST khách; sai đơn giá dòng máy; chưa có số hợp đồng…" className="mt-1 w-full rounded-md border border-slate-200 p-2.5 text-sm outline-none focus:ring-2 focus:ring-rose-300 resize-none" />
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setKdReturn(null)} disabled={kdBusy} className="text-xs">Hủy</Button>
              <Button size="sm" onClick={async () => { const ok = await kdMove(kdReturn.id, 'Chờ xuất HĐ', { ly_do_tra: kdReturn.reason.trim() }); if (ok) { setKdReturn(null); setKdActive(null) } }} disabled={kdBusy || !kdReturn.reason.trim()} className="text-xs bg-rose-600 hover:bg-rose-700 text-white">{kdBusy ? 'Đang trả…' : 'Trả lại lệnh'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* HỘP THOẠI XUẤT EXCEL CÔNG NỢ (dữ liệu thô) */}
      {exportOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <div className="p-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-1.5">
                <Download className="w-5 h-5 text-blue-600" /> Xuất công nợ (kế toán)
              </h3>
              <button onClick={() => !exporting && setExportOpen(false)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <p className="t2 text-slate-500">File dữ liệu thô, 2 sheet (Chưa thu · Đã thanh toán) để tự pivot/tổng hợp báo cáo.</p>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">Phòng ban</label>
                <div className="flex gap-1.5">
                  {(([['tat_ca', 'Tất cả'], ['ky_thuat', 'Kỹ thuật'], ['kinh_doanh', 'Kinh doanh']]) as [typeof expPhongBan, string][]).map(([v, l]) => (
                    <button key={v} onClick={() => setExpPhongBan(v)}
                      className={`px-3 py-1.5 rounded border text-xs font-medium transition ${expPhongBan === v ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{l}</button>
                  ))}
                </div>
                {expPhongBan === 'kinh_doanh' && <p className="t2 text-slate-500 mt-1.5">Chỉ lệnh xuất hàng (phòng Kinh doanh); &quot;Đã thu&quot; = tổng khoản kế toán ĐÃ DUYỆT.</p>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">① Công nợ chưa thu — Nợ tính đến ngày</label>
                <DateField value={expCutoff} onChange={setExpCutoff} heightClass="h-9" className="w-36" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">② Đã thanh toán — theo ngày xuất HĐ</label>
                <div className="flex items-center gap-2">
                  <DateField value={expTu} onChange={setExpTu} heightClass="h-9" className="w-36" />
                  <span className="text-slate-400 text-xs">đến</span>
                  <DateField value={expDen} onChange={setExpDen} heightClass="h-9" className="w-36" />
                </div>
                <p className="t2 text-slate-400 mt-1">Để trống một đầu = không giới hạn đầu đó.</p>
              </div>
              {search.trim() && <div className="t2 text-blue-700 bg-blue-50 border border-blue-100 rounded px-2 py-1.5">Đang áp bộ tìm kiếm: &quot;{search.trim()}&quot;</div>}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setExportOpen(false)} disabled={exporting} className="text-xs">Hủy</Button>
              <Button size="sm" onClick={runExportCongNo} disabled={exporting} className="gap-1 text-xs">
                {exporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Xuất
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TRỢ THỦ LẬP HÓA ĐƠN (Cột 1 sửa trực tiếp chia ngược VAT · Cột 2/3/4 chỉ đọc, 0 nút Copy) */}
      {activeCard && (
        <InvoiceAssistantModal
          key={activeCard.tickets.map(t => t.id).join(',')}
          trangThaiHd={activeCard.tickets[0].trang_thai_hd}
          reports={[...new Set(activeCard.tickets.map(t => t.report).filter(Boolean) as string[])]}
          buyer={{
            ten: modalTenKh,
            mst: modalMst,
            qhns: modalQhns,
            diaChi: modalDiaChi,
            email: modalEmail,
          }}
          rows={modalDisplayRows}
          lamTron={modalLamTron}
          allMienPhi={activeCard.tickets.every(t => !!t.mien_phi)}
          lyDoTra={activeCard.tickets.find(t => t.ly_do_tra)?.ly_do_tra}
          hasTemplate={!!activeCard.tickets[0]?._co_mau}
          hasOriginalSnapshot={activeCard.tickets.some(t => !!t._co_gia_goc)}
          lockedByOther={activeLockedByOther}
          lockedByName={activeCard.tickets[0]?.nguoi_khoa?.full_name}
          canEditItems={canEditItems}
          isKeToan={isKeToan}
          canGiao={canGiao}
          minvoiceExported={cardMinvoiceExported(activeCard.tickets)}
          minvoiceLan={Math.max(0, ...activeCard.tickets.map(t => Number(t.minvoice_lan) || 0))}
          invoiceNum={invoiceNum}
          onInvoiceNumChange={setInvoiceNum}
          completing={completing}
          importingXlsx={importingXlsx}
          itemImportResult={itemImportResult}
          onClearImportResult={() => setItemImportResult(null)}
          onClose={() => { latestActiveRef.current = null; openOrCloseActiveCard(null) }}
          onSaveBatch={saveBatchLines}
          onResetRow={resetRowTemplate}
          onRestoreOriginal={restoreOriginalCard}
          onApplyTemplate={applyTemplate}
          onExportExcel={exportExcel}
          onImportExcel={importExcel}
          onExportMinvoice={() => {
            if (!activeCard) return
            const doExp = () => exportMinvoice(
              [{ tickets: activeCard.tickets, soDonHang: soDonHangCard(activeCard.tickets) }],
              `minvoice-${soDonHangCard(activeCard.tickets)}.xlsx`
            )
            if (cardMinvoiceExported(activeCard.tickets)) {
              setConfirmDialog({
                title: 'Xuất lại M-invoice thẻ này?',
                message: 'Thẻ này ĐÃ xuất M-invoice. Chỉ xuất lại khi đã đối chiếu M-Invoice và chắc chắn hóa đơn CHƯA được tạo (tránh gây hóa đơn trùng).',
                onConfirm: doExp,
              })
            } else {
              doExp()
            }
          }}
          onHandover={(draft) => moveStatus('Đang xử lý HĐ', false, draft)}
          onReturnToCol1={() => setReturnTarget({ ids: activeCard.tickets.map(t => t.id), reason: '' })}
          onCompleteInvoice={handleCompleteInvoice}
          onMoveBackToCol2={() => moveStatus('Đang xử lý HĐ')}
          onOpenPayModal={() => { const ids = activeCard.tickets.map(t => t.id); openOrCloseActiveCard(null); openPayModal(ids) }}
          onUnmarkPaid={() => moveStatus('Đã lên hóa đơn', true)}
          renderSheetPreview={(sheetItems) => (
            <InvoiceSheet
              seller={sellerFromCfg(cfg)}
              buyer={{ ten: modalTenKh, dia_chi: modalDiaChi, mst: modalMst, ma_qhns: modalQhns }}
              items={sheetItems}
              kyHieu={kyHieuMinvoice}
              lamTron={activeCard.tickets[0].trang_thai_hd === 'Chờ xuất HĐ' ? 0 : modalLamTron}
            />
          )}
        />
      )}

      {/* MODAL THU TIỀN (theo số hóa đơn) */}
      {payModal && (() => {
        const con = Math.max(0, payModal.tong - payModal.daThu)
        return (
          <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="p-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center">
                <h3 className="text-base font-semibold text-slate-800 flex items-center gap-1.5"><Landmark className="w-5 h-5 text-indigo-600" /> Thu tiền hóa đơn</h3>
                <button onClick={() => setPayModal(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
              </div>
              <div className="p-5 space-y-4">
                <div className="text-sm">
                  <div className="font-semibold text-slate-800">{payModal.tenKh}</div>
                  <div className="text-xs text-slate-500 mt-0.5">Số HĐ: <b className="font-mono">{payModal.soHd || '—'}</b> · {payModal.soPhieu.length} phiếu ({payModal.soPhieu.join(', ')})</div>
                </div>
                <div className="bg-slate-50 rounded-lg border border-slate-100 p-3 space-y-1.5 text-sm">
                  <div className="flex justify-between"><span className="text-slate-500">Tổng hóa đơn (sau VAT):</span><b className="font-mono">{fmtVnd(payModal.tong)} đ</b></div>
                  <div className="flex justify-between"><span className="text-slate-500">Đã thu trước đó:</span><span className="font-mono">{fmtVnd(payModal.daThu)} đ</span></div>
                  <div className="flex justify-between border-t border-dashed border-slate-200 pt-1.5"><span className="font-semibold text-slate-700">Còn phải thu:</span><b className="font-mono text-blue-700">{fmtVnd(con)} đ</b></div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-600 uppercase tracking-wide">Số tiền khách thanh toán (đợt này)</label>
                  <div className="flex gap-2">
                    <Input value={payInput} onChange={e => setPayInput(fmtMoneyInput(e.target.value))} inputMode="numeric" placeholder="0" className="h-10 bg-white text-right font-mono font-bold text-slate-800" />
                    <Button variant="outline" onClick={() => setPayInput(fmtMoneyInput(String(con)))} className="h-10 whitespace-nowrap">Trả đủ</Button>
                  </div>
                  <p className="t3 text-slate-400">Trả thiếu → thẻ ở lại &quot;Chờ thanh toán&quot;. Trả đủ/dư → xác nhận rồi chuyển &quot;Đã thanh toán&quot;.</p>
                </div>
              </div>
              <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-between items-center gap-2">
                {role === 'admin'
                  ? <button onClick={resetThu} disabled={paying} className="text-xs text-slate-400 hover:text-rose-600">Đặt lại đã thu</button>
                  : <span />}
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setPayModal(null)} disabled={paying} className="h-10">Đóng</Button>
                  <Button onClick={submitPay} disabled={paying || !parseMoney(payInput)} className="h-10 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">{paying ? 'Đang ghi...' : 'Ghi nhận'}</Button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* MODAL XÁC NHẬN (THAY THẾ WINDOW.CONFIRM) */}
      {/* HỘP THOẠI KẾ TOÁN TRẢ LẠI PHIẾU (nhập lý do) */}
      {returnTarget && (
        <div className="fixed inset-0 bg-black/50 z-[75] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="p-4 bg-rose-50 border-b border-rose-100">
              <h3 className="text-base font-semibold text-rose-800">Trả phiếu về &quot;Chờ lên hóa đơn&quot;</h3>
              <p className="text-xs text-rose-600 mt-0.5">Phiếu quay lại cột 1 cho tech_admin/staff sửa. Nêu rõ cần sửa gì.</p>
            </div>
            <div className="p-5">
              <label className="text-xs font-semibold text-slate-600">Lý do trả lại <span className="text-red-500">*</span></label>
              <textarea
                value={returnTarget.reason}
                onChange={e => setReturnTarget(r => r ? { ...r, reason: e.target.value } : r)}
                placeholder="VD: Thiếu MST khách; sai đơn giá dòng Mực TN514; chưa có địa chỉ xuất hóa đơn…"
                rows={4}
                className="mt-1 w-full rounded-md border border-slate-200 p-2.5 text-sm outline-none focus:ring-2 focus:ring-rose-300 resize-none"
              />
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReturnTarget(null)} disabled={returning} className="text-xs">Hủy</Button>
              <Button size="sm" onClick={doReturn} disabled={returning || !returnTarget.reason.trim()} className="text-xs bg-rose-600 hover:bg-rose-700 text-white">
                {returning ? 'Đang trả…' : 'Trả lại phiếu'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CHỐT CHẶN: kiểm tra trước khi BÀN GIAO KẾ TOÁN (cột 1 -> 2). Chốt lưu bản nháp khi bấm Bàn giao. */}
      {giaoReview && (() => {
        const draft = giaoReview.pendingDraft
        const allVt = giaoReview.tickets.flatMap(t => t.soct_chi_tiet_vat_tu || [])
        const aggItems = aggVatTu(allVt)
        const previewItems = draft
          ? draft.previewItems
          : aggItems.map(it => ({
              ten: tenHangKeToan(it.ten_hang, it.ma_hang, it.ghepMa),
              dvt: it.dvt || 'Cái',
              so_luong: it.so_luong,
              don_gia: it.don_gia,
              vat: it.vat,
            }))
        const preflightItems = draft
          ? draft.preflightItems
          : aggItems.map(it => ({ ten_hang: it.ten_hang, so_luong: it.so_luong, don_gia: it.don_gia, vat: it.vat }))
        const tong = calcInvoiceTotals(previewItems, 0).tong
        const soPhieu = [...new Set(giaoReview.tickets.map(t => t.report).filter(Boolean))].join(', ')
        const t0 = giaoReview.tickets[0]
        const kh = t0?.soct_khach_hang
        const cum = kh?.soct_khach_cum
        const muaTen = String(t0?.ten_khach_hd || cum?.ten_khach_hang || kh?.ten_khach_hang || '').trim().toUpperCase()
        const muaDC = String(cum?.dia_chi || kh?.dia_chi || '').trim()
        const muaMST = String(cum?.ma_so_thue || kh?.ma_so_thue || '').trim()
        const muaQhns = String(cum?.ma_qhns || '').trim()
        const preflight = checkInvoicePreflight({
          buyer: { ten: muaTen, mst: muaMST, dia_chi: muaDC },
          items: preflightItems,
          allMienPhi: giaoReview.tickets.every(t => !!t.mien_phi),
        })
        const S = sellerFromCfg(cfg)
        const handleConfirmHandover = async () => {
          if (preflight.blocked || handingOver) return
          setHandingOver(true)
          try {
            if (draft && (draft.isDirty || draft.saveAsTemplate)) {
              const savedOk = await saveBatchLines(draft.saveItems, draft.saveAsTemplate, true)
              if (!savedOk) return // Lỗi lưu -> DỪNG NGAY, tuyệt đối không đẩy số liệu cũ sang Cột 2!
            }
            const fn = giaoReview.onConfirm
            setGiaoReview(null)
            await fn()
          } finally {
            setHandingOver(false)
          }
        }
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className={`p-4 border-b ${preflight.blocked ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
                <h3 className={`text-base font-semibold flex items-center gap-2 ${preflight.blocked ? 'text-rose-800' : 'text-amber-800'}`}>
                  <AlertCircle className="w-5 h-5" />
                  {preflight.blocked ? 'Chưa thể bàn giao — thiếu thông tin bắt buộc' : 'Kiểm tra trước khi bàn giao kế toán'}
                </h3>
                <p className={`text-xs mt-1 ${preflight.blocked ? 'text-rose-700' : 'text-amber-700'}`}>
                  Soi kỹ <b>Tên hàng · SL · ĐVT · MST/địa chỉ khách</b> như trên hóa đơn dưới đây. Khi bấm <b>Bàn giao kế toán</b> hệ thống sẽ chốt lưu toàn bộ thay đổi và <b>KHÓA sửa</b>.{soPhieu ? ` · Phiếu: ${soPhieu}` : ''}
                </p>
                {preflight.errors.length > 0 && (
                  <ul className="list-disc pl-5 mt-1.5 space-y-0.5 text-xs font-semibold text-rose-700">
                    {preflight.errors.map(err => <li key={err.code}>{err.message}</li>)}
                  </ul>
                )}
                {preflight.warnings.length > 0 && (
                  <ul className="list-disc pl-5 mt-1.5 space-y-0.5 text-xs font-semibold text-amber-800">
                    {preflight.warnings.map(w => <li key={w.code}>⚠ {w.message}</li>)}
                  </ul>
                )}
              </div>

              <div className="overflow-auto flex-1 bg-slate-100 p-4">
                  <div className="mb-3 rounded-md bg-blue-50 border border-blue-200 text-blue-700 t2 px-3 py-2 text-center">
                    🧾 <b>BẢN XEM TRƯỚC</b> để office đối chiếu — Số HĐ · Ngày · Mã CQ thuế do kế toán phát hành trên M-Invoice.
                    {draft?.isDirty && <span className="ml-1 font-semibold">(Đang hiện bản nháp mới sửa — chưa ghi DB cho tới khi bấm Bàn giao)</span>}
                  </div>
                  <InvoiceSheet
                    seller={S}
                    buyer={{ ten: muaTen, dia_chi: muaDC, mst: muaMST, ma_qhns: muaQhns }}
                    items={previewItems}
                    kyHieu={kyHieuMinvoice}
                    lamTron={0}
                  />
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-slate-500">Tổng sau VAT: <b className="text-slate-800 text-sm">{fmtVnd(tong)} đ</b></span>
                <div className="flex gap-2">
                  <Button variant="outline" disabled={handingOver} onClick={() => setGiaoReview(null)} className="h-9 text-xs">
                    {draft ? '← Quay lại sửa' : 'Hủy'}
                  </Button>
                  {!draft && (
                    <Button variant="outline" disabled={handingOver} onClick={() => { const ts = giaoReview.tickets; setGiaoReview(null); latestActiveRef.current = null; setInvoiceNum(ts[0]?.so_hoa_don || ''); openOrCloseActiveCard({ type: ts.length > 1 ? 'group' : 'single', tickets: ts }) }} className="h-9 text-xs">
                      Mở thẻ để sửa
                    </Button>
                  )}
                  <Button
                    disabled={preflight.blocked || handingOver}
                    title={preflight.blocked ? 'Khắc phục các lỗi thiếu thông tin bắt buộc trước khi bàn giao' : 'Lưu toàn bộ thay đổi và bàn giao sang Cột 2 cho Kế toán'}
                    onClick={handleConfirmHandover}
                    className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                  >
                    {handingOver ? 'Đang lưu & bàn giao…' : 'Bàn giao kế toán →'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* HỘP THOẠI THU HỒI PHIẾU CÔNG NỢ (kèm tùy chọn khôi phục giá gốc từ vat_tu_goc) */}
      {thuHoiDialog && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="p-5 space-y-3">
              <h3 className="text-base font-semibold text-red-700 flex items-center gap-2">
                <AlertCircle className="w-5 h-5" /> Thu hồi phiếu về Công nợ
              </h3>
              <p className="text-sm text-slate-600">
                Bạn có chắc chắn muốn thu hồi {thuHoiDialog.ids.length > 1 ? `${thuHoiDialog.ids.length} phiếu` : 'phiếu này'} quay lại Công nợ không?
              </p>
              {thuHoiDialog.hasSnapshot && (
                <label className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={thuHoiDialog.restoreOriginal}
                    onChange={e => setThuHoiDialog(d => d ? { ...d, restoreOriginal: e.target.checked } : d)}
                    className="w-4 h-4 accent-blue-600 mt-0.5 shrink-0"
                  />
                  <span className="leading-relaxed">
                    <b>Khôi phục lại giá / tên / ĐVT gốc như trước khi đẩy sang Kanban</b>
                    <span className="block text-slate-500 mt-0.5">
                      Bỏ tick nếu bạn muốn giữ nguyên giá mới vừa nhập mang về Công nợ.
                    </span>
                  </span>
                </label>
              )}
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <Button variant="outline" disabled={thuHoiDialog.busy} onClick={() => setThuHoiDialog(null)} className="h-9 text-xs">
                Hủy bỏ
              </Button>
              <Button
                variant="destructive"
                disabled={thuHoiDialog.busy}
                onClick={async () => {
                  const dlg = thuHoiDialog
                  setThuHoiDialog(d => d ? { ...d, busy: true } : d)
                  try {
                    const res = await fetch('/api/admin/kanban-hd', {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        ids: dlg.ids,
                        trang_thai_hd: 'Chưa hóa đơn',
                        khoi_phuc_goc: dlg.hasSnapshot && dlg.restoreOriginal,
                      }),
                    })
                    if (res.ok) {
                      showNotification(
                        'success',
                        dlg.hasSnapshot && dlg.restoreOriginal
                          ? 'Đã thu hồi về Công nợ và khôi phục giá gốc.'
                          : 'Đã thu hồi phiếu quay lại Công nợ.'
                      )
                      setThuHoiDialog(null)
                      invalidateLazy()
                      load()
                    } else {
                      const err = await res.json().catch(() => ({}))
                      showNotification('error', err.error || 'Lỗi thu hồi')
                      setThuHoiDialog(d => d ? { ...d, busy: false } : d)
                    }
                  } catch {
                    showNotification('error', 'Lỗi kết nối')
                    setThuHoiDialog(d => d ? { ...d, busy: false } : d)
                  }
                }}
                className="h-9 text-xs"
              >
                {thuHoiDialog.busy ? 'Đang thu hồi…' : 'Xác nhận thu hồi'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CHỐT CHẶN xem trước hóa đơn cho LỆNH KD (cột 1 -> 2) — dùng chung InvoiceSheet. */}
      {kdReview && (() => {
        const t = kdReview.ticket
        const kdItems = t.lines.map(l => ({ ten: String(l.ten_hang_hd || l.ten_hang || '').trim(), dvt: l.dvt || 'Cái', so_luong: l.so_luong, don_gia: l.don_gia, vat: l.vat }))
        const canhBao = kdItems.reduce((n, it) => n + ((Number(it.don_gia) || 0) === 0 || !String(it.dvt || '').trim() || (Number(it.so_luong) || 0) === 0 ? 1 : 0), 0)
        const vatRates = [...new Set(kdItems.filter(it => (Number(it.don_gia) || 0) > 0).map(it => Number(it.vat) || 0))]
        const multiVat = vatRates.length > 1
        const mstCheck = validateVietnamMst(t.ma_so_thue)
        const kdBlocked = multiVat || !mstCheck.ok
        const lt = Number(t.lam_tron) || 0
        const tong = calcInvoiceTotals(kdItems, lt).tong
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className={`p-4 border-b ${kdBlocked ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
                <h3 className={`text-base font-semibold flex items-center gap-2 ${kdBlocked ? 'text-rose-800' : 'text-amber-800'}`}><AlertCircle className="w-5 h-5" /> {kdBlocked ? 'Chưa thể bàn giao (lệnh KD) — kiểm tra lỗi bên dưới' : 'Kiểm tra trước khi bàn giao kế toán (lệnh KD)'}</h3>
                <p className={`text-xs mt-1 ${kdBlocked ? 'text-rose-700' : 'text-amber-700'}`}>Soi kỹ <b>Tên hàng · SL · ĐVT · MST/địa chỉ khách</b> như trên hóa đơn dưới đây. Sau khi bàn giao sẽ <b>KHÓA sửa</b> — kế toán lên hóa đơn ngay.{t.so_lenh ? ` · Lệnh: ${t.so_lenh}` : ''}</p>
                {!mstCheck.ok && mstCheck.error && <p className="text-xs font-semibold text-rose-700 mt-1">✕ {mstCheck.error}</p>}
                {mstCheck.ok && mstCheck.warning && <p className="text-xs font-semibold text-amber-800 mt-1">⚠ {mstCheck.warning}</p>}
                {canhBao > 0 && <p className="text-xs font-semibold text-rose-600 mt-1">⚠ {canhBao} dòng cần xem lại (tô đỏ bên dưới): giá 0đ / ĐVT trống / SL 0.</p>}
                {multiVat && <p className="text-xs font-semibold text-rose-600 mt-1">⚠ Lô có nhiều thuế suất ({vatRates.map(v => v + '%').join(', ')}) — 1 hóa đơn chỉ 1 thuế suất, phải TÁCH hóa đơn riêng.</p>}
              </div>
              <div className="overflow-auto flex-1 bg-slate-100 p-4">
                <div className="mb-3 rounded-md bg-blue-50 border border-blue-200 text-blue-700 t2 px-3 py-2 text-center">
                  🧾 <b>BẢN XEM TRƯỚC</b> để office đối chiếu — <b>chưa phải hóa đơn hợp lệ</b>. Số HĐ · Ngày · Mã CQ thuế do kế toán phát hành trên M-invoice.
                </div>
                <InvoiceSheet
                  seller={sellerFromCfg(cfg)}
                  buyer={{ ten: t.ten_khach_hd || t.ten_khach_hang, dia_chi: t.dia_chi || '', mst: t.ma_so_thue || '' }}
                  items={kdItems}
                  kyHieu={kyHieuMinvoice}
                  lamTron={lt}
                />
              </div>
              <div className="p-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-slate-500">Tổng sau VAT: <b className="text-slate-800 text-sm">{fmtVnd(tong)} đ</b></span>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setKdReview(null)} className="h-9 text-xs">Hủy</Button>
                  <Button variant="outline" onClick={() => { setKdReview(null); setKdActive(t) }} className="h-9 text-xs">Mở chi tiết lệnh</Button>
                  <Button disabled={kdBlocked} onClick={() => { if (kdBlocked) return; const fn = kdReview.onConfirm; setKdReview(null); fn() }} className="h-9 text-xs bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white">Bàn giao kế toán →</Button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {confirmDialog && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="p-5 space-y-3">
              <h3 className="text-lg font-semibold text-red-700 flex items-center gap-2">
                <AlertCircle className="w-5 h-5" /> {confirmDialog.title}
              </h3>
              <p className="text-sm text-slate-600 whitespace-pre-wrap">
                {confirmDialog.message}
              </p>
            </div>
            <div className="bg-slate-50 p-4 flex justify-end gap-2 border-t border-slate-100">
              <Button variant="outline" onClick={() => setConfirmDialog(null)} className="h-9">Hủy bỏ</Button>
              <Button
                variant="destructive"
                onClick={async () => {
                  const act = confirmDialog.onConfirm
                  setConfirmDialog(null)
                  await act()
                }}
                className="h-9"
              >
                Xác nhận
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* KẾT QUẢ IMPORT BÁO CÁO M-INVOICE */}
      {importResult && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-100 shrink-0">
              <h3 className="font-semibold text-slate-800">Kết quả import báo cáo M-invoice</h3>
              <p className="text-xs text-slate-500 mt-0.5">Đã đọc {importResult.total} hóa đơn trong file.</p>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
              <div className="flex flex-wrap gap-3">
                <div className="flex-1 min-w-[140px] rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <div className="text-2xl font-bold text-emerald-700">{importResult.ok}</div>
                  <div className="text-xs text-emerald-700">thẻ đã điền số HĐ + chuyển sang <b>Chờ thanh toán</b></div>
                </div>
                <div className="flex-1 min-w-[140px] rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                  <div className="text-2xl font-bold text-amber-700">{importResult.skipped.length + importResult.failed.length}</div>
                  <div className="text-xs text-amber-700">dòng chưa xử lý — cần làm tay</div>
                </div>
              </div>

              {importResult.failed.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-red-600 uppercase mb-1.5">Lỗi khi cập nhật ({importResult.failed.length})</p>
                  <div className="rounded-lg border border-red-100 divide-y divide-red-50">
                    {importResult.failed.map((f, i) => (
                      <div key={i} className="px-3 py-2 text-xs flex gap-2"><span className="font-mono font-semibold text-slate-700 shrink-0">HĐ {f.soHD}</span><span className="text-red-600">{f.reason}</span></div>
                    ))}
                  </div>
                </div>
              )}

              {importResult.skipped.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-amber-600 uppercase mb-1.5">Không khớp — cần xử lý tay ({importResult.skipped.length})</p>
                  <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 max-h-[40vh] overflow-y-auto">
                    {importResult.skipped.map((s, i) => (
                      <div key={i} className="px-3 py-2 text-xs">
                        <div className="flex gap-2 items-baseline"><span className="font-mono font-semibold text-slate-700 shrink-0">HĐ {s.soHD}</span><span className="text-slate-500 truncate">{s.ten}</span></div>
                        <div className="text-amber-700 mt-0.5">{s.reason}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {importResult.ok === importResult.total && (
                <div className="rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3 py-2">✓ Tất cả hóa đơn trong file đều đã khớp và xử lý xong.</div>
              )}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex justify-end shrink-0">
              <Button onClick={() => setImportResult(null)} className="h-9 bg-blue-600 hover:bg-blue-700">Đóng</Button>
            </div>
          </div>
        </div>
      )}

      {/* KẾT QUẢ IMPORT THANH TOÁN (FAST) */}
      {payResult && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-100 shrink-0">
              <h3 className="font-semibold text-slate-800">Kết quả đối ứng thanh toán (FAST)</h3>
              <p className="text-xs text-slate-500 mt-0.5">Thu = tổng HĐ → tự chuyển &quot;Đã thanh toán&quot;. Các trường hợp khác giữ ở &quot;Chờ thanh toán&quot; để đối soát.</p>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0 text-sm">
              <div className="flex flex-wrap gap-3">
                <div className="flex-1 min-w-[120px] rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3">
                  <div className="text-2xl font-bold text-indigo-700">{payResult.moved.length}</div>
                  <div className="text-xs text-indigo-700">HĐ thu đủ → chuyển <b>Đã thanh toán</b></div>
                </div>
                <div className="flex-1 min-w-[120px] rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                  <div className="text-2xl font-bold text-amber-700">{payResult.partial.length + payResult.over.length}</div>
                  <div className="text-xs text-amber-700">HĐ ghi nhận đã thu (giữ ở Chờ thanh toán)</div>
                </div>
                <div className="flex-1 min-w-[120px] rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="text-2xl font-bold text-slate-700">{payResult.lumps.length}</div>
                  <div className="text-xs text-slate-600">Khoản gộp cần đối chiếu tay</div>
                </div>
              </div>

              {payResult.failed.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-red-600 uppercase mb-1.5">Lỗi ghi nhận ({payResult.failed.length})</p>
                  <div className="rounded-lg border border-red-100 divide-y divide-red-50">
                    {payResult.failed.map((f, i) => <div key={i} className="px-3 py-1.5 text-xs flex gap-2"><span className="font-mono font-semibold shrink-0">HĐ {f.hd}</span><span className="text-red-600">{f.reason}</span></div>)}
                  </div>
                </div>
              )}

              {(payResult.partial.length > 0 || payResult.over.length > 0) && (
                <div>
                  <p className="text-xs font-semibold text-amber-600 uppercase mb-1.5">Đã ghi nhận — ở lại Chờ thanh toán</p>
                  <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 max-h-[24vh] overflow-y-auto">
                    {payResult.partial.map((p, i) => <div key={'p' + i} className="px-3 py-1.5 text-xs flex justify-between gap-2"><span className="font-mono font-semibold">HĐ {p.hd}</span><span className="text-amber-700">đã thu {fmtVnd(p.daThu)} / {fmtVnd(p.tong)} · còn {fmtVnd(p.tong - p.daThu)}</span></div>)}
                    {payResult.over.map((p, i) => <div key={'o' + i} className="px-3 py-1.5 text-xs flex justify-between gap-2"><span className="font-mono font-semibold">HĐ {p.hd}</span><span className="text-rose-600">thu DƯ {fmtVnd(p.daThu - p.tong)} (thu {fmtVnd(p.daThu)} / {fmtVnd(p.tong)}) — kiểm tra</span></div>)}
                  </div>
                </div>
              )}

              {payResult.lumps.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-600 uppercase mb-1.5">Khoản gộp &quot;Thu tiền hàng&quot; — đối chiếu tay theo khách</p>
                  <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 max-h-[28vh] overflow-y-auto">
                    {payResult.lumps.map((l, i) => (
                      <div key={i} className="px-3 py-2 text-xs space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium text-slate-800 truncate">{l.khach}</span>
                          <span className="t3 text-slate-400 shrink-0">chuyển {l.tuNgay ? fmtDate(l.tuNgay) : '?'}{l.denNgay && l.denNgay !== l.tuNgay ? `–${fmtDate(l.denNgay)}` : ''}</span>
                        </div>
                        <div className="text-emerald-700 font-semibold">Đã chuyển (sau ngày xuất HĐ): {fmtVnd(l.tienSau)} đ</div>
                        <div className="t2 text-slate-500">
                          HĐ chờ (tổng còn nợ <b className="text-slate-700">{fmtVnd(l.tongCon)}</b>): {l.hds.map((h) => `${h.hd}${h.ngayXuat ? ` · xuất ${fmtDate(h.ngayXuat)}` : ''} · còn ${fmtVnd(h.con)}`).join('  ·  ')}
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="t3 text-slate-400 mt-1">Khoản gộp không ghi số HĐ nên không tự đối ứng — kế toán tự thu tiền cho HĐ tương ứng.</p>
                </div>
              )}

              {payResult.khacCount > 0 && (
                <p className="t2 text-slate-400">Bỏ qua <b>{payResult.khacCount}</b> khoản thu cho HĐ không thuộc &quot;Chờ thanh toán&quot; (đã ở Đã thanh toán / kỳ khác).</p>
              )}
            </div>
            <div className="px-5 py-4 border-t border-slate-100 flex justify-end shrink-0">
              <Button onClick={() => setPayResult(null)} className="h-9 bg-blue-600 hover:bg-blue-700">Đóng</Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DUYỆT ĐỐI CHIẾU SAO KÊ NGÂN HÀNG */}
      {dcResult && (() => {
        const exact = dcResult.matches.filter((m) => m.kind === 'exact')
        const suggest = dcResult.matches.filter((m) => m.kind === 'suggest')
        const nPicked = dcResult.matches.filter((m) => m.pick).length
        const toggle = (target: BankReconcileMatch) => setDcResult(prev => prev ? { ...prev, matches: prev.matches.map(m => m === target ? { ...m, pick: !m.pick } : m) } : prev)
        const row = (m: BankReconcileMatch, idx: number) => (
          <label key={idx} className={`flex items-start gap-2 px-3 py-2 text-xs cursor-pointer ${m.pick ? 'bg-emerald-50/60' : ''}`}>
            <input type="checkbox" checked={m.pick} onChange={() => toggle(m)} className="mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-slate-800 truncate">{m.khach}</span>
                <span className="font-mono font-semibold text-slate-700 shrink-0">HĐ {m.so_hoa_don}</span>
              </div>
              <div className="text-slate-500 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>GD: <b className="text-slate-700">{fmtVnd(m.tx.so_tien)}đ</b>{m.tx.ngay ? ` · ${fmtDate(m.tx.ngay)}` : ''}</span>
                <span>Tổng HĐ: {fmtVnd(m.tong)}đ{m.xuat ? ` · xuất ${fmtDate(m.xuat)}` : ''}</span>
                {Math.abs(m.tong - m.tx.so_tien) > 1000 && <span className="text-rose-600">lệch {fmtVnd(Math.abs(m.tong - m.tx.so_tien))}đ</span>}
                {m.gap != null && m.gap < -5 && <span className="text-rose-600">GD trước HĐ {Math.abs(m.gap)} ngày</span>}
              </div>
              {m.tx.nguoi && <div className="t3 text-slate-400 truncate">Người chuyển: {m.tx.nguoi}</div>}
              {m.kind === 'suggest' && <div className="t3 text-amber-600">⚠ {m.reason}</div>}
            </div>
          </label>
        )
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
              <div className="px-5 py-4 border-b border-slate-100 shrink-0">
                <h3 className="font-semibold text-slate-800">Đối chiếu sao kê — <span className="text-blue-700">{dcResult.bank}</span> · {dcResult.total} giao dịch</h3>
                <p className="text-xs text-slate-500 mt-0.5">Khớp chắc (HĐ + tiền) đã tick sẵn. Gợi ý cần bạn kiểm rồi tick. Chỉ ghi khi bấm <b>Ghi nhận</b>.</p>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0 text-sm">
                <div className="flex flex-wrap gap-3">
                  <div className="flex-1 min-w-[110px] rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
                    <div className="text-2xl font-bold text-emerald-700">{exact.length}</div>
                    <div className="text-xs text-emerald-700">Khớp chắc (HĐ + tiền)</div>
                  </div>
                  <div className="flex-1 min-w-[110px] rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
                    <div className="text-2xl font-bold text-amber-700">{suggest.length}</div>
                    <div className="text-xs text-amber-700">Gợi ý (chờ duyệt)</div>
                  </div>
                  <div className="flex-1 min-w-[110px] rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                    <div className="text-2xl font-bold text-slate-600">{dcResult.none.length}</div>
                    <div className="text-xs text-slate-600">Có HĐ, không ở chờ thu</div>
                  </div>
                </div>

                {exact.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-emerald-600 uppercase mb-1.5">Khớp chắc — tick sẵn</p>
                    <div className="rounded-lg border border-emerald-100 divide-y divide-emerald-50 max-h-[30vh] overflow-y-auto">
                      {exact.map((m, i) => row(m, i))}
                    </div>
                  </div>
                )}

                {suggest.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-amber-600 uppercase mb-1.5">Gợi ý — kiểm rồi tick</p>
                    <div className="rounded-lg border border-amber-100 divide-y divide-amber-50 max-h-[26vh] overflow-y-auto">
                      {suggest.map((m, i) => row(m, i))}
                    </div>
                  </div>
                )}

                {dcResult.none.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold text-slate-500 uppercase mb-1.5">Giao dịch có số HĐ nhưng không ở &quot;Chờ thanh toán&quot;</p>
                    <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 max-h-[20vh] overflow-y-auto">
                      {dcResult.none.map((n, i) => (
                        <div key={i} className="px-3 py-1.5 text-xs flex justify-between gap-2">
                          <span className="font-mono font-semibold shrink-0">HĐ {n.tx.soHD}</span>
                          <span className="text-slate-500 truncate flex-1">{n.tx.nguoi || n.tx.nd.slice(0, 40)}</span>
                          <span className="shrink-0">{fmtVnd(n.tx.so_tien)}đ</span>
                        </div>
                      ))}
                    </div>
                    <p className="t3 text-slate-400 mt-1">Có thể HĐ đã thanh toán / thuộc kỳ khác / chưa lên HĐ. Bỏ qua.</p>
                  </div>
                )}

                <p className="t2 text-slate-400">
                  Bỏ qua <b>{dcResult.skipped}</b> giao dịch không liên quan (không khớp HĐ/khách nào ở chờ thu).
                  {dcResult.daDoiChieu > 0 && <> Đã loại <b>{dcResult.daDoiChieu}</b> giao dịch đối chiếu từ lần trước.</>}
                </p>
              </div>
              <div className="px-5 py-4 border-t border-slate-100 flex justify-between items-center shrink-0">
                <span className="text-xs text-slate-500">Đã chọn <b className="text-slate-800">{nPicked}</b> cặp</span>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setDcResult(null)} disabled={dcApplying} className="h-9">Đóng</Button>
                  <Button onClick={applyDoiChieu} disabled={dcApplying || nPicked === 0} className="h-9 bg-blue-600 hover:bg-blue-700">{dcApplying ? 'Đang ghi…' : `Ghi nhận (${nPicked})`}</Button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

    </div>
  )
}