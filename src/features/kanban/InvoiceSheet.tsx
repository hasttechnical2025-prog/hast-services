"use client"

import { fmtMoneyDec } from '@/ui'
import { calcInvoiceTotals, lineMath, INVOICE_MAX_DECIMALS } from '@/lib/invoice-math'
import { docSoTien } from '@/lib/report/bao-gia'
import { fmtVnd, type InvBuyer, type InvItem, type InvSeller } from './kanban-helpers'

function Dash({ w = 120 }: { w?: number }) {
  return (
    <span
      style={{
        display: 'inline-block',
        width: w,
        borderBottom: '1px dotted #94a3b8',
        height: '0.85em',
        verticalAlign: 'middle',
      }}
    />
  )
}

// Bản xem trước HÓA ĐƠN dùng CHUNG (kỹ thuật + KD/lệnh xuất).
// Dựng tờ HĐ GTGT theo mẫu M-invoice. Nhận shape đã chuẩn hóa: tên hàng đã giải quyết sẵn.
export default function InvoiceSheet({
  seller,
  buyer,
  items,
  kyHieu,
  lamTron = 0,
}: {
  seller: InvSeller
  buyer: InvBuyer
  items: InvItem[]
  kyHieu: string
  lamTron?: number
}) {
  const totals = calcInvoiceTotals(items, lamTron)
  const congTien = totals.truocVat
  const tienThue = totals.tienVat
  const tong = totals.tong
  const vatRates = [...new Set(items.filter((it) => (Number(it.don_gia) || 0) > 0).map((it) => Number(it.vat) || 0))]
  const multiVat = vatRates.length > 1
  const thueSuat = vatRates.length ? vatRates[0] : 0
  const bTen = String(buyer.ten || '').trim().toUpperCase()
  const bDC = String(buyer.dia_chi || '').trim()
  const bMST = String(buyer.mst || '').trim()
  const bQhns = String(buyer.ma_qhns || '').trim()

  return (
    <div
      className="mx-auto bg-white border-[3px] border-double border-[#2f6db5] shadow-sm"
      style={{ maxWidth: 760, fontFamily: '"Times New Roman", Times, serif', color: '#0f172a' }}
    >
      <div className="p-5 space-y-2 text-[12.5px] leading-relaxed">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="w-1/4" />
          <div className="flex-1 text-center">
            <div className="text-[#c0122b] font-bold text-lg leading-tight">HÓA ĐƠN GIÁ TRỊ GIA TĂNG</div>
            <div className="italic t2 text-slate-500">(Bản thể hiện của hóa đơn điện tử)</div>
            <div className="text-[12px] mt-0.5">
              Ngày <Dash w={34} /> tháng <Dash w={34} /> năm <Dash w={40} />
            </div>
            <div className="text-[12px]">
              <span className="text-[#2f6db5] font-semibold">Mã của cơ quan thuế:</span> <Dash w={130} />
            </div>
          </div>
          <div className="w-1/4 text-[12px] text-right">
            <div>
              Ký hiệu: <b>{kyHieu ? kyHieu.toUpperCase() : <Dash w={60} />}</b>
            </div>
            <div>
              Số: <Dash w={50} />
            </div>
          </div>
        </div>

        {/* Người bán */}
        <div className="border-t border-dashed border-slate-300 pt-2">
          <div>
            <span className="text-[#2f6db5] font-bold">Đơn vị bán hàng: </span>
            <b>{seller.ten}</b>
          </div>
          <div>
            <span className="text-[#2f6db5] font-semibold">Mã số thuế: </span>
            <b>{seller.mst}</b>
          </div>
          <div>
            <span className="text-slate-600">Địa chỉ: </span>
            {seller.dia_chi}
          </div>
          <div>
            <span className="text-slate-600">Điện thoại: </span>
            {seller.dien_thoai}
            <span className="ml-6 text-slate-600">Email: </span>
            {seller.email}
          </div>
          {seller.stk1 && (
            <div>
              <span className="text-slate-600">Số tài khoản: </span>
              {seller.stk1}
            </div>
          )}
          {seller.stk2 && (
            <div>
              <span className="text-slate-600">Số tài khoản: </span>
              {seller.stk2}
            </div>
          )}
        </div>

        {/* Người mua */}
        <div className="border-t border-dashed border-slate-300 pt-2">
          <div>
            <span className="text-slate-600">Họ và tên người mua hàng: </span>
            <Dash w={150} />
          </div>
          <div>
            <span className="text-[#2f6db5] font-semibold">Tên đơn vị: </span>
            {bTen ? <b>{bTen}</b> : <span className="text-rose-600 font-bold">⚠ Thiếu tên đơn vị</span>}
          </div>
          <div>
            <span className="text-slate-600">Địa chỉ: </span>
            {bDC || <span className="text-rose-600 font-bold">⚠ Thiếu địa chỉ</span>}
          </div>
          <div>
            <span className="text-slate-600">Số tài khoản: </span>
            <Dash w={90} />
            <span className="ml-6 text-slate-600">Tại: </span>
            <Dash w={90} />
          </div>
          <div>
            <span className="text-slate-600">Hình thức thanh toán: </span>TM/CK
            <span className="ml-6 text-[#2f6db5] font-semibold">Mã số thuế: </span>
            {bMST ? <b>{bMST}</b> : <span className="text-rose-600 font-bold">⚠ Thiếu MST</span>}
          </div>
          {/* Mã đơn vị QHNS: trống là hợp lệ với DN thường -> KHÔNG tô đỏ cảnh báo. */}
          <div>
            <span className="text-slate-600">Mã đơn vị QHNS: </span>
            {bQhns && <b>{bQhns}</b>}
          </div>
        </div>

        {/* Bảng hàng hóa */}
        <table className="w-full border-collapse text-[12px] mt-1">
          <thead>
            <tr className="bg-[#eaf1fb] text-[#2f6db5] [&>th]:border [&>th]:border-[#9fbfe4] [&>th]:px-1.5 [&>th]:py-1 [&>th]:font-semibold">
              <th className="w-8">STT</th>
              <th>Tên hàng hóa, dịch vụ</th>
              <th className="w-14">ĐVT</th>
              <th className="w-16">Số lượng</th>
              <th className="w-24">Đơn giá</th>
              <th className="w-28">Thành tiền</th>
            </tr>
          </thead>
          <tbody className="[&>tr>td]:border [&>tr>td]:border-[#9fbfe4] [&>tr>td]:px-1.5 [&>tr>td]:py-1 align-top">
            {items.map((it, i) => {
              const tt = lineMath(it.so_luong, it.don_gia, it.vat).thanhTien
              const dvt0 = !String(it.dvt || '').trim()
              const gia0 = (Number(it.don_gia) || 0) === 0
              const sl0 = (Number(it.so_luong) || 0) === 0
              return (
                <tr key={i}>
                  <td className="text-center">{i + 1}</td>
                  <td>{it.ten}</td>
                  <td className={`text-center ${dvt0 ? 'text-rose-600 font-semibold' : ''}`}>
                    {String(it.dvt || '').trim() || '(trống)'}
                  </td>
                  <td className={`text-center ${sl0 ? 'text-rose-600 font-semibold' : ''}`}>{it.so_luong}</td>
                  <td className={`text-right ${gia0 ? 'text-rose-600 font-semibold' : ''}`}>
                    {fmtMoneyDec(it.don_gia, INVOICE_MAX_DECIMALS)}
                  </td>
                  <td className="text-right">{fmtVnd(tt)}</td>
                </tr>
              )
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-slate-400 italic py-3">
                  Thẻ không có dòng hàng.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Tổng */}
        <table className="w-full border-collapse text-[12px] border border-t-0 border-[#9fbfe4]">
          <tbody className="[&>tr>td]:border [&>tr>td]:border-[#9fbfe4] [&>tr>td]:px-2 [&>tr>td]:py-1">
            <tr>
              <td colSpan={2}>
                <div className="flex justify-end items-center gap-8">
                  <span className="font-semibold">Cộng tiền hàng hóa, dịch vụ:</span>
                  <b className="w-32 text-right">{fmtVnd(congTien)}</b>
                </div>
              </td>
            </tr>
            <tr>
              <td className="w-[45%]">
                Thuế suất GTGT: <b>{multiVat ? '(nhiều — phải tách HĐ)' : `${thueSuat}%`}</b>
              </td>
              <td>
                <div className="flex justify-end items-center gap-8">
                  <span>Tiền thuế GTGT:</span>
                  <b className="w-32 text-right">{fmtVnd(tienThue)}</b>
                </div>
              </td>
            </tr>
            <tr>
              <td colSpan={2}>
                <div className="flex justify-end items-center gap-8">
                  <span className="font-semibold">Tổng tiền thanh toán:</span>
                  <b className="w-32 text-right text-[#c0122b]">{fmtVnd(tong)}</b>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        {(Number(lamTron) || 0) !== 0 && (
          <div className="t2 text-amber-700 italic mt-0.5">
            ⚠ Đã làm tròn {lamTron > 0 ? '+' : ''}
            {fmtVnd(lamTron)} đ vào tổng — nhắc kế toán kiểm tra.
          </div>
        )}
        <div className="text-[12.5px]">
          <b>Số tiền bằng chữ:</b> <i>{docSoTien(tong).replace(/\s*\.\/\.\s*$/, '')}</i>
        </div>

        {/* Chữ ký */}
        <div className="flex justify-between text-center pt-3 text-[12px]">
          <div className="w-1/2">
            <div className="font-semibold">Người mua hàng</div>
            <div className="italic t2 text-slate-500">(Chữ ký điện tử, Chữ ký số)</div>
          </div>
          <div className="w-1/2">
            <div className="font-semibold">Người bán hàng</div>
            <div className="italic t2 text-slate-500">(Chữ ký điện tử, Chữ ký số)</div>
          </div>
        </div>
      </div>
    </div>
  )
}
