import { INVOICE_MAX_DECIMALS, solveUnitPriceFromAfterVat, type AggVatTuRow } from '@/lib/invoice-math'
import { todayIsoVN } from '@/lib/bao-tri'
import {
  MINV_HEADERS,
  buildMinvoiceRows,
  cardTotals,
  daysSince,
  fmtDate,
  fmtVnd,
  groupByHd,
  norm,
  parseExcelIsoDate,
  type BankTx,
  type GroupedCard,
  type KdExportRow,
  type Ticket,
} from './kanban-helpers'

// Đọc giá trị ô ExcelJS an toàn (hỗ trợ công thức, hyperlink, richText).
function unwrapCell(v: unknown): unknown {
  let x = v
  if (x && typeof x === 'object' && 'result' in x) x = (x as { result: unknown }).result
  if (x && typeof x === 'object' && 'text' in x) x = (x as { text: unknown }).text
  if (x && typeof x === 'object' && 'richText' in x && Array.isArray((x as { richText: unknown[] }).richText)) {
    x = (x as { richText: { text?: string }[] }).richText.map((r) => r.text || '').join('')
  }
  return x
}

function normSpace(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim()
}

function triggerDownload(buf: ArrayBuffer | Uint8Array, filename: string) {
  const bytes = buf instanceof Uint8Array ? new Uint8Array(buf) : new Uint8Array(buf)
  const url = URL.createObjectURL(
    new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  )
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

async function loadExcelJS() {
  const mod = await import('exceljs')
  return mod.default ?? mod
}

// 1. Xuất Excel danh sách vật tư để sửa tên / ĐVT / đảo thứ tự / nhập Đơn giá sau VAT (cột H).
export async function exportHangHoaExcel(rows: AggVatTuRow[], filename: string): Promise<void> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('HangHoa')
  ws.addRow([
    'Mã hàng',
    'Tên hàng',
    'SL',
    'ĐVT',
    'Đơn giá',
    'VAT (%)',
    'Thành tiền (chưa VAT)',
    'Nhập Đơn giá sau VAT (tùy chọn)',
  ])
  rows.forEach((v, idx) => {
    const rIdx = idx + 2
    ws.addRow([v.ma_hang, v.ten_hang, v.so_luong, v.dvt || 'Cái', v.don_gia, v.vat, { formula: `ROUND(C${rIdx}*E${rIdx},0)` }, ''])
  })
  ws.getRow(1).font = { bold: true }
  const HL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFF2CC' } }
  const HL_BLUE = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFDBEAFE' } }
  for (let rN = 1; rN <= ws.rowCount; rN++) {
    ws.getCell(rN, 2).fill = HL
    ws.getCell(rN, 4).fill = HL
    ws.getCell(rN, 8).fill = HL_BLUE
  }
  ws.getColumn(1).width = 16
  ws.getColumn(2).width = 44
  ws.getColumn(3).width = 8
  ws.getColumn(4).width = 10
  ws.getColumn(5).width = 18
  ws.getColumn(5).numFmt = '#,##0.#####'
  ws.getColumn(6).width = 10
  ws.getColumn(7).width = 20
  ws.getColumn(7).numFmt = '#,##0'
  ws.getColumn(8).width = 28
  ws.getColumn(8).numFmt = '#,##0'
  const buf = await wb.xlsx.writeBuffer()
  triggerDownload(buf, filename)
}

export type ParsedHangHoaItem = {
  ma_hang: string
  ten_hang: string
  don_vi_tinh: string
  don_gia: unknown
  thu_tu: number
}

// 2. Nhập lại file Excel vật tư -> hỗ trợ chia ngược Đơn giá sau VAT ở cột H (cột 8).
export async function parseHangHoaExcel(file: File): Promise<ParsedHangHoaItem[]> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return []

  const items: ParsedHangHoaItem[] = []
  ws.eachRow({ includeEmpty: false }, (row, idx) => {
    if (idx === 1) return
    const vals = row.values as unknown[]
    const ma = String(unwrapCell(vals[1]) ?? '').trim()
    if (!ma) return
    const sl = Number(unwrapCell(vals[3])) || 1
    const vat = Number(unwrapCell(vals[6])) || 0
    const afterUnitRaw = unwrapCell(vals[8])
    const afterUnit =
      typeof afterUnitRaw === 'number'
        ? afterUnitRaw
        : Number(String(afterUnitRaw ?? '').replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.'))
    let donGia = unwrapCell(vals[5])
    if (Number.isFinite(afterUnit) && afterUnit > 0) {
      donGia = solveUnitPriceFromAfterVat(Math.round(afterUnit * sl), sl, vat, INVOICE_MAX_DECIMALS).donGia
    }
    items.push({
      ma_hang: ma,
      ten_hang: String(unwrapCell(vals[2]) ?? ''),
      don_vi_tinh: String(unwrapCell(vals[4]) ?? '').trim(),
      don_gia: donGia,
      thu_tu: items.length,
    })
  })
  return items
}

// 3. Xuất Excel ĐÚNG MẪU M-invoice (32 cột Sheet1). Ngày HĐ dùng UTC-midnight của ngày lịch VN.
export async function exportMinvoiceExcel(
  invoices: { tickets: Ticket[]; soDonHang: string }[],
  kyHieu: string,
  filename: string
): Promise<void> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1')
  ws.addRow(MINV_HEADERS)
  ws.getRow(1).font = { bold: true }

  const [y, m, d] = todayIsoVN().split('-').map(Number)
  const ngayHD = new Date(Date.UTC(y, m - 1, d))
  const cleanKh = kyHieu.trim().toUpperCase()

  for (const inv of invoices) {
    for (const row of buildMinvoiceRows(inv.tickets, cleanKh, ngayHD, inv.soDonHang)) {
      ws.addRow(row)
    }
  }
  ws.getColumn(3).numFmt = 'dd/mm/yyyy'
  const buf = await wb.xlsx.writeBuffer()
  triggerDownload(buf, filename)
}

// 4. Xuất Excel CÔNG NỢ 2 sheet (Chưa thu · Đã thanh toán) — dùng chuẩn tổng tiền M-Invoice.
export async function exportCongNoExcel(params: {
  chuaThu: Ticket[]
  daThanhToan: Ticket[]
  kdChuaThu: KdExportRow[]
  kdDaThanhToan: KdExportRow[]
}): Promise<void> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()

  const buildSheet = (
    ws: ReturnType<typeof wb.addWorksheet>,
    list: Ticket[],
    isChuaThu: boolean,
    kdRows: KdExportRow[]
  ) => {
    const headers = [
      'STT',
      'Phòng ban',
      'NV kinh doanh',
      'Số HĐ',
      'Ngày HĐ',
      'Khách hàng',
      'MST',
      'Địa chỉ',
      'Số phiếu',
      'SL phiếu',
      'Trước VAT',
      'VAT (%)',
      'Tiền VAT',
      'Tổng sau VAT',
      'Đã thu',
    ]
    if (isChuaThu) headers.push('Còn nợ', 'Tuổi nợ')
    headers.push('Người lập HĐ', 'Số ĐNTT', 'MF', 'Ghi chú')
    ws.addRow(headers)

    const cards = groupByHd(list, isChuaThu ? 'Đã lên hóa đơn' : 'Đã thanh toán')
    const khName = (c: GroupedCard) => {
      const cum = c.customer?.soct_khach_cum
      return norm(c.tickets[0]?.ten_khach_hd || (cum ? cum.ten_khach_hang || '' : c.customer?.ten_khach_hang || ''))
    }
    cards.sort((a, b) => {
      const ka = khName(a)
      const kb = khName(b)
      if (ka !== kb) return ka < kb ? -1 : 1
      const da = a.tickets[0]?.ngay_xuat_hd || ''
      const db = b.tickets[0]?.ngay_xuat_hd || ''
      return da < db ? -1 : da > db ? 1 : 0
    })

    const toDate = (s?: string | null) => {
      if (!s) return null
      const [y, m, d] = String(s).slice(0, 10).split('-').map(Number)
      return y && m && d ? new Date(Date.UTC(y, m - 1, d)) : null
    }

    cards.forEach((card, i) => {
      const t0 = card.tickets[0]
      const totals = cardTotals(card.tickets, true)
      const activeVt = card.tickets.flatMap((t) => (t.soct_chi_tiet_vat_tu || []).filter((v) => !v.da_tra))
      const rates = [...new Set(activeVt.map((v) => Number(v.vat) || 0))]
      const vatRate: number | string = rates.length === 0 ? '' : rates.length === 1 ? rates[0] : 'mix'
      const cum = card.customer?.soct_khach_cum
      const tenKh =
        t0?.ten_khach_hd || (cum ? cum.ten_khach_hang || '' : card.customer?.ten_khach_hang || 'Khách hàng lẻ')
      const mst = (cum ? cum.ma_so_thue : card.customer?.ma_so_thue) || ''
      const diaChi = (cum ? cum.dia_chi : card.customer?.dia_chi) || ''
      const soPhieu = card.tickets.map((t) => t.report || '—').join(', ')
      const truoc = totals.truocVat
      const tong = totals.tong
      const daThu = Math.round(Number(t0.so_tien_da_thu) || 0)
      const conNo = Math.max(0, tong - daThu)
      const du = daThu - tong
      const mf = card.tickets.every((t) => t.mien_phi)
        ? 'x'
        : card.tickets.some((t) => t.mien_phi)
          ? 'một phần'
          : ''
      const soDntt = card.tickets.find((t) => t.so_dntt)?.so_dntt || ''
      const tuoiNo = daysSince(t0.ngay_xuat_hd)

      const row: (string | number | Date | null)[] = [
        i + 1,
        'Kỹ thuật',
        '',
        t0.so_hoa_don || '',
        toDate(t0.ngay_xuat_hd),
        tenKh,
        mst,
        diaChi,
        soPhieu,
        card.tickets.length,
        truoc,
        vatRate,
        tong - truoc,
        tong,
        daThu,
      ]
      if (isChuaThu) row.push(conNo, tuoiNo == null ? '' : tuoiNo)
      row.push(t0.nguoi_xuat?.full_name || '', soDntt, mf, du > 0 ? `(dư ${fmtVnd(du)})` : '')
      ws.addRow(row)
    })

    kdRows.forEach((k, j) => {
      const tong = Math.round(Number(k.tong_sau_vat) || 0)
      const daThu = Math.round(Number(k.da_thu) || 0)
      const kRow: (string | number | Date | null)[] = [
        cards.length + j + 1,
        'Kinh doanh',
        k.nv_kinh_doanh || '',
        k.so_hoa_don || '',
        toDate(k.ngay_xuat_hd),
        k.ten_khach || '',
        k.mst || '',
        k.dia_chi || '',
        k.so_lenh || '',
        1,
        Math.round(Number(k.truoc_vat) || 0),
        k.vat_rate,
        Math.round(Number(k.tien_vat) || 0),
        tong,
        daThu,
      ]
      if (isChuaThu) {
        const tuoi = daysSince(k.ngay_xuat_hd)
        kRow.push(Math.max(0, tong - daThu), tuoi == null ? '' : tuoi)
      }
      kRow.push(k.nguoi_lap || '', k.so_dntt || '', '', '')
      ws.addRow(kRow)
    })

    ws.getRow(1).font = { bold: true }
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    const lastCol = ws.getColumn(headers.length).letter
    ws.autoFilter = `A1:${lastCol}${Math.max(1, ws.rowCount)}`
    const moneyCols = isChuaThu ? [11, 13, 14, 15, 16] : [11, 13, 14, 15]
    moneyCols.forEach((c) => {
      ws.getColumn(c).numFmt = '#,##0'
    })
    ws.getColumn(12).numFmt = '0"%"'
    ws.getColumn(5).numFmt = 'dd/mm/yyyy'
    const widths = isChuaThu
      ? [5, 10, 16, 10, 12, 32, 14, 32, 24, 8, 14, 8, 12, 14, 14, 14, 8, 16, 12, 6, 14]
      : [5, 10, 16, 10, 12, 32, 14, 32, 24, 8, 14, 8, 12, 14, 14, 16, 12, 6, 14]
    widths.forEach((w, idx) => {
      ws.getColumn(idx + 1).width = w
    })
  }

  buildSheet(wb.addWorksheet('Cong no chua thu'), params.chuaThu, true, params.kdChuaThu)
  buildSheet(wb.addWorksheet('Da thanh toan'), params.daThanhToan, false, params.kdDaThanhToan)
  const buf = await wb.xlsx.writeBuffer()
  const stamp = fmtDate(todayIsoVN()).replace(/\//g, '-')
  triggerDownload(buf, `cong-no_${stamp}.xlsx`)
}

// 5. Đọc báo cáo tổng hợp doanh thu hóa đơn M-invoice (chuẩn hóa ngày bằng parseExcelIsoDate).
export type MinvoiceReportRow = {
  soHD: string
  soDH: string
  tong: number
  ngay: string
  ten: string
}

export async function parseMinvoiceReportExcel(
  file: File
): Promise<{ ok: true; rows: MinvoiceReportRow[] } | { ok: false; error: string }> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return { ok: false, error: 'File Excel trống.' }

  let headRow = -1
  let colHD = -1
  let colDH = -1
  let colTong = -1
  let colNgay = -1
  let colTen = -1

  for (let r = 1; r <= Math.min(ws.rowCount, 15); r++) {
    const row = ws.getRow(r)
    for (let c = 1; c <= ws.columnCount; c++) {
      const t = normSpace(unwrapCell(row.getCell(c).value))
      if (t === 'Số HĐ') {
        headRow = r
        colHD = c
      }
      if (headRow === r) {
        if (t === 'Số đơn hàng') colDH = c
        else if (t === 'Tổng tiền sau thuế') colTong = c
        else if (t === 'Ngày hóa đơn') colNgay = c
        else if (t === 'Tên đơn vị bên mua') colTen = c
      }
    }
    if (headRow === r) break
  }

  if (headRow < 0 || colHD < 0 || colDH < 0 || colTong < 0) {
    return {
      ok: false,
      error: 'Không nhận diện được file báo cáo M-invoice (thiếu cột Số HĐ / Số đơn hàng / Tổng tiền sau thuế).',
    }
  }

  const rows: MinvoiceReportRow[] = []
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const soHDraw = unwrapCell(row.getCell(colHD).value)
    const soHD = soHDraw == null ? '' : String(soHDraw).trim()
    if (!soHD) continue
    const soDH = normSpace(unwrapCell(row.getCell(colDH).value))
    const tong = Number(unwrapCell(row.getCell(colTong).value)) || 0
    const ten = colTen > 0 ? normSpace(unwrapCell(row.getCell(colTen).value)) : ''
    const ngay = colNgay > 0 ? parseExcelIsoDate(unwrapCell(row.getCell(colNgay).value)) : ''
    rows.push({ soHD, soDH, tong, ngay, ten })
  }

  if (rows.length === 0) return { ok: false, error: 'File không có dòng hóa đơn nào.' }
  return { ok: true, rows }
}

// 6. Đọc Sổ chi tiết TK 112 từ FAST (chuẩn hóa ngày bằng parseExcelIsoDate).
export function normalizeCustKey(s: unknown, stripChiNhanh = false): string {
  const base = norm(s)
  const re = stripChiNhanh
    ? /cong ty|co phan|trach nhiem huu han|tnhh|mot thanh vien|mtv|cty|ctcp|\bcp\b|chi nhanh/g
    : /cong ty|co phan|trach nhiem huu han|tnhh|mot thanh vien|mtv/g
  return base.replace(re, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export type FastParsedData = {
  pays: { hd: string; kkey: string; h: number }[]
  lumpRows: { khach: string; kk: string; h: number; ngay: string }[]
}

export async function parseFastThanhToanExcel(
  file: File
): Promise<{ ok: true; data: FastParsedData } | { ok: false; error: string }> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return { ok: false, error: 'File Excel trống.' }

  let headRow = -1
  let colF = 6
  let colH = 8
  let colKhach = 5
  let colNgay = 1

  for (let r = 1; r <= Math.min(ws.rowCount, 15); r++) {
    const row = ws.getRow(r)
    let hit = false
    for (let c = 1; c <= Math.min(ws.columnCount, 20); c++) {
      const t = normSpace(unwrapCell(row.getCell(c).value))
      if (t === 'Diễn giải') {
        colF = c
        hit = true
      } else if (t === 'Phát sinh nợ') colH = c
      else if (t === 'Tên khách hàng') colKhach = c
      else if (t === 'Ngày ct') colNgay = c
    }
    if (hit) {
      headRow = r
      break
    }
  }

  if (headRow < 0) {
    return { ok: false, error: 'Không nhận diện được file FAST (thiếu cột "Diễn giải" / "Phát sinh nợ").' }
  }

  const pays: FastParsedData['pays'] = []
  const lumpRows: FastParsedData['lumpRows'] = []
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const h = Number(unwrapCell(row.getCell(colH).value)) || 0
    if (h <= 0) continue
    const f = normSpace(unwrapCell(row.getCell(colF).value))
    const khach = normSpace(unwrapCell(row.getCell(colKhach).value))
    if (/^\d{1,7}$/.test(f)) {
      pays.push({ hd: f, kkey: normalizeCustKey(khach), h })
      continue
    }
    if (!khach) continue
    const ngay = parseExcelIsoDate(unwrapCell(row.getCell(colNgay).value))
    lumpRows.push({ khach, kk: normalizeCustKey(khach), h, ngay })
  }

  return { ok: true, data: { pays, lumpRows } }
}

// 7. Đọc sao kê ngân hàng MB / VCB (chuẩn hóa ngày bằng parseExcelIsoDate).
export async function parseBankStatementExcel(
  file: File,
  forced?: 'MB' | 'VCB'
): Promise<
  | { ok: true; bank: 'MB' | 'VCB'; rows: BankTx[] }
  | { ok: false; needBank: true }
  | { ok: false; needBank: false; error: string }
> {
  const ExcelJS = await loadExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return { ok: false, needBank: false, error: 'File sao kê trống.' }

  const up = (s: unknown) => normSpace(s).toUpperCase()
  let bank: 'MB' | 'VCB' | '' = forced || ''
  let headRow = -1
  let colNgay = -1
  let colTien = -1
  let colNguoi = -1
  let colND = -1
  let colRef = -1

  for (let r = 1; r <= Math.min(ws.rowCount, 15); r++) {
    const row = ws.getRow(r)
    let ngay = -1
    let tien = -1
    let nguoi = -1
    let nd = -1
    let ref = -1
    let isVCB = false
    let isMB = false
    for (let c = 1; c <= Math.min(ws.columnCount, 20); c++) {
      const t = up(unwrapCell(row.getCell(c).value))
      if (!t) continue
      if (t === 'SỐ TIỀN GHI CÓ') {
        isVCB = true
        tien = c
      } else if (t === 'MÔ TẢ') nd = c
      else if (t === 'SỐ THAM CHIẾU') ref = c
      else if (t === 'PHÁT SINH CÓ') {
        isMB = true
        if (tien < 0) tien = c
      } else if (t.startsWith('ĐƠN VỊ THỤ HƯỞNG')) nguoi = c
      else if (t === 'NỘI DUNG' && nd < 0) nd = c
      else if (t === 'NGÀY GIAO DỊCH' && ngay < 0) ngay = c
    }
    const detected = forced || (isVCB ? 'VCB' : isMB ? 'MB' : '')
    if (detected && tien > 0) {
      bank = detected
      headRow = r
      colNgay = ngay
      colTien = tien
      colNguoi = nguoi
      colND = nd
      colRef = ref
      break
    }
  }

  if (!bank || headRow < 0 || colTien < 0 || colND < 0) {
    return { ok: false, needBank: true }
  }

  const parseAmt = (v: unknown) => Number(String(v ?? '').replace(/[^\d]/g, '')) || 0
  const extractHd = (nd: string) => {
    for (const s of [normSpace(nd), normSpace(nd).replace(/\s+/g, '')]) {
      const m = s.match(/(H[ĐD]|HOA\s*DON|SO\s*HD|HOADON|SOHD)[^0-9]{0,4}(\d{2,7})/i)
      if (m) return m[2].replace(/^0+/, '')
    }
    return ''
  }

  const rows: BankTx[] = []
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const so_tien = parseAmt(unwrapCell(row.getCell(colTien).value))
    if (so_tien <= 0) continue
    const nd = normSpace(unwrapCell(row.getCell(colND).value))
    if (!nd && colNguoi < 0) continue
    const ngay = colNgay > 0 ? parseExcelIsoDate(unwrapCell(row.getCell(colNgay).value)) : ''
    const ref = colRef > 0 ? normSpace(unwrapCell(row.getCell(colRef).value)) : ''
    let nguoi = ''
    if (colNguoi > 0) {
      nguoi = normSpace(unwrapCell(row.getCell(colNguoi).value))
    }
    if (!nguoi) {
      const bo = normSpace(nd).match(/BO:\s*([^.]+?)(?:\.|Remark|DD:|$)/i)
      if (bo) nguoi = bo[1].trim()
    }
    const soHD = extractHd(nd)
    const tx_key = `${bank}|${ngay}|${so_tien}|${ref}|${nd.slice(0, 50)}`
    rows.push({ ngay, so_tien, nguoi, nkey: normalizeCustKey(nguoi, true), nd, ref, soHD, tx_key })
  }

  if (rows.length === 0) {
    return { ok: false, needBank: false, error: `Sao kê ${bank}: không đọc được giao dịch Có nào.` }
  }
  return { ok: true, bank, rows }
}
