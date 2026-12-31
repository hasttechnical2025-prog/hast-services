// Công thức & tiện ích chuẩn hóa 1 nguồn chân lý cho Trợ thủ lập Hóa đơn (Kanban Cột 1 & 2),
// Bản xem trước (InvoiceSheet), Xuất M-Invoice và Đối chiếu báo cáo M-Invoice.

export const INVOICE_MAX_DECIMALS = 3

// Các mã dịch vụ ảo (không thuộc kho vật tư) — không ghép mã hàng phía sau tên trên hóa đơn.
export const SERVICE_MA_HANG = new Set(['PHIBT', 'DVTM', 'DVCR', 'DVBDT', 'DVBM'])

export type VatTuLike = {
  id: string
  ma_hang: string
  so_luong: number
  don_gia: number
  vat: number
  da_tra?: boolean
  ten_hang_hd?: string | null
  ten_hd?: string | null
  thu_tu?: number | null
  don_vi_tinh?: string | null
  soct_kho_hang?: { ten_hang: string } | null
}

export type AggVatTuRow = {
  key: string
  line_ids: string[]
  ma_hang: string
  ten_hang: string
  so_luong: number
  don_gia: number
  vat: number
  dvt: string
  ghepMa: boolean
  _ord: number
}

export function roundDec(n: number, maxDecimals = INVOICE_MAX_DECIMALS): number {
  const num = Number(n)
  if (!Number.isFinite(num)) return 0
  const factor = Math.pow(10, maxDecimals)
  return Math.round(num * factor) / factor
}

// Gộp vật tư theo (mã hàng + đơn giá), bỏ dòng đã trả về kho, sắp theo thu_tu.
// Mã dịch vụ ảo PHIBT ("mỗi máy 1 dòng") giữ riêng theo id để không gộp.
// Lưu danh sách line_ids gốc để khi sửa 1 dòng không ghi đè nhầm dòng khác cùng ma_hang.
export function aggVatTu(vtList: VatTuLike[]): AggVatTuRow[] {
  const map: Record<string, AggVatTuRow> = {}
  for (const v of vtList) {
    if (v.da_tra) continue
    const dg = Number(v.don_gia) || 0
    const k = v.ma_hang === 'PHIBT' ? `PHIBT__${v.id}` : `${v.ma_hang}_${dg}`
    if (!map[k]) {
      map[k] = {
        key: k,
        line_ids: [],
        ma_hang: v.ma_hang,
        ten_hang: v.ten_hd || v.ten_hang_hd || v.soct_kho_hang?.ten_hang || v.ma_hang,
        so_luong: 0,
        don_gia: dg,
        vat: Number(v.vat) || 0,
        dvt: String(v.don_vi_tinh || '').trim(),
        // Mọi mặt hàng kho (có bản ghi soct_kho_hang và không phải mã dịch vụ ảo) luôn bật ghép mã
        // để tenHangKeToan tự kiểm tra: nếu tên (kể cả tên sửa tay / áp mẫu khách) chưa chứa mã thì ghép " - <Mã>".
        ghepMa: !!v.soct_kho_hang && !SERVICE_MA_HANG.has(String(v.ma_hang || '').trim().toUpperCase()),
        _ord: Number.POSITIVE_INFINITY,
      }
    }
    map[k].line_ids.push(v.id)
    map[k].so_luong += Number(v.so_luong) || 0
    if (!map[k].dvt && String(v.don_vi_tinh || '').trim()) {
      map[k].dvt = String(v.don_vi_tinh || '').trim()
    }
    map[k]._ord = Math.min(map[k]._ord, Number(v.thu_tu ?? 1e9))
  }
  return Object.values(map).sort((a, b) => a._ord - b._ord)
}

// Tên hàng hiển thị trên hóa đơn cho kế toán: với mọi mặt hàng kho (ghepMa=true),
// nếu tên (dù tên gốc, sửa tay hay áp mẫu khách) chưa chứa mã hàng thì bắt buộc ghép "Tên - Mã".
// Các dòng dịch vụ ảo (PHIBT/DVTM/DVCR/DVBDT/DVBM) có ghepMa=false nên giữ nguyên.
export function tenHangKeToan(ten: string, ma: string, ghepMa: boolean): string {
  const t = String(ten || '').trim()
  const m = String(ma || '').trim()
  if (!ghepMa || !m) return t
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const nm = norm(m)
  if (nm && norm(t).includes(nm)) return t
  return `${t} - ${m}`
}

// Công thức tính tiền CHUẨN M-Invoice trên từng dòng:
// Thành tiền trước thuế = round(SL * don_gia)
// Tiền thuế VAT         = round(SL * don_gia * vat / 100)
// Tổng dòng sau thuế    = Thành tiền + Tiền thuế
export function lineMath(soLuong: number, donGia: number, vat: number): {
  thanhTien: number
  tienThue: number
  tong: number
} {
  const sl = Number(soLuong) || 0
  const dg = Number(donGia) || 0
  const v = Number(vat) || 0
  const raw = sl * dg
  const thanhTien = Math.round(raw)
  const tienThue = Math.round((raw * v) / 100)
  return { thanhTien, tienThue, tong: thanhTien + tienThue }
}

export type InvoiceTotals = {
  truocVat: number
  tienVat: number
  sauVatChuaLamTron: number
  lamTron: number
  tong: number
}

// Tổng hóa đơn chuẩn từng dòng M-Invoice.
// `lamTron` chỉ dùng read-only cho hóa đơn lịch sử (Cột 3/4) đã lưu khoản làm tròn trước đây.
export function calcInvoiceTotals(
  items: { so_luong: number; don_gia: number; vat: number }[],
  lamTron = 0
): InvoiceTotals {
  let truocVat = 0
  let tienVat = 0
  for (const it of items) {
    const m = lineMath(it.so_luong, it.don_gia, it.vat)
    truocVat += m.thanhTien
    tienVat += m.tienThue
  }
  const sauVatChuaLamTron = truocVat + tienVat
  const lt = Math.round(Number(lamTron) || 0)
  return {
    truocVat,
    tienVat,
    sauVatChuaLamTron,
    lamTron: lt,
    tong: sauVatChuaLamTron + lt,
  }
}

export type SolveResult = {
  donGia: number
  decimals: number
  diff: number
  lineTotal: number
}

// Chia ngược từ tổng dòng sau VAT (targetLineTotalAfterVat) -> tìm đơn giá trước VAT
// với ít chữ số thập phân nhất (ưu tiên 0 -> 1 -> 2 -> 3 chữ số, tối đa maxDecimals)
// sao cho công thức M-Invoice ra KHỚP TỪNG ĐỒNG (diff = 0) và đồng nhất với công thức tổng thô (ĐNTT).
export function solveUnitPriceFromAfterVat(
  targetLineTotalAfterVat: number,
  soLuong: number,
  vat: number,
  maxDecimals = INVOICE_MAX_DECIMALS
): SolveResult {
  const target = Math.round(Number(targetLineTotalAfterVat) || 0)
  const q = Number(soLuong) || 0
  const v = Number(vat) || 0
  if (target <= 0 || q <= 0) {
    return { donGia: 0, decimals: 0, diff: 0, lineTotal: 0 }
  }

  const factor = 1 + v / 100
  const exact = target / q / factor

  const precisions: number[] = []
  if (maxDecimals >= 0) precisions.push(0)
  for (let d = 1; d <= maxDecimals; d++) precisions.push(d)

  let globalBest: SolveResult | null = null

  for (const dec of precisions) {
    const scale = Math.pow(10, dec)
    const stepSize = 1 / scale
    const base = Math.round(exact * scale) / scale

    // Ứng viên tốt nhất ở mức thập phân hiện tại: ưu tiên vừa khớp M-Invoice vừa khớp tổng thô (rawDiff === 0).
    let exactMinvOnly: SolveResult | null = null
    const maxOffset = dec === 0 ? 1 : dec === maxDecimals ? 15 : 6

    for (let offset = 0; offset <= maxOffset; offset++) {
      const signs = offset === 0 ? [0] : [-1, 1]
      for (const sign of signs) {
        const cand = Math.round((base + sign * offset * stepSize) * scale) / scale
        if (cand < 0) continue
        const m = lineMath(q, cand, v)
        const diff = Math.abs(m.tong - target)
        const rawDiff = Math.abs(Math.round(q * cand * factor) - target)

        const res: SolveResult = { donGia: cand, decimals: dec, diff, lineTotal: m.tong }
        if (diff === 0 && rawDiff === 0) {
          return res
        }
        if (diff === 0 && !exactMinvOnly) {
          exactMinvOnly = res
        }
        if (!globalBest || diff < globalBest.diff) {
          globalBest = res
        }
      }
    }

    if (exactMinvOnly) {
      return exactMinvOnly
    }
  }

  return globalBest ?? {
    donGia: roundDec(exact, maxDecimals),
    decimals: maxDecimals,
    diff: Math.abs(lineMath(q, roundDec(exact, maxDecimals), v).tong - target),
    lineTotal: lineMath(q, roundDec(exact, maxDecimals), v).tong,
  }
}

export type MstCheckResult = {
  ok: boolean
  kind: 'empty' | 'enterprise_10' | 'branch_13' | 'personal_cccd_12' | 'invalid'
  checksumOk: boolean
  error?: string
  warning?: string
}

const VN_MST_WEIGHTS = [31, 29, 23, 19, 17, 13, 7, 5, 3]

function verifyVnMst10Checksum(digits10: string): boolean {
  let sum = 0
  for (let i = 0; i < 9; i++) {
    sum += Number(digits10[i]) * VN_MST_WEIGHTS[i]
  }
  const expected = 10 - (sum % 11)
  return expected === Number(digits10[9])
}

/**
 * Kiểm tra Mã số thuế Việt Nam (Thông tư 105/2020/TT-BTC & Thông tư 86/2024/TT-BTC):
 * - Rỗng -> hợp lệ (không chặn cơ quan nhà nước / công an / cá nhân không có MST).
 * - Đã nhập -> phải khớp 1 trong 3 chuẩn:
 *   1) 10 chữ số (Doanh nghiệp / Tổ chức độc lập)
 *   2) 10 chữ số + "-" + 3 chữ số (Chi nhánh / Đơn vị phụ thuộc, VD: 0100233103-001)
 *   3) 12 chữ số (Cá nhân / Hộ kinh doanh dùng CCCD theo TT 86/2024)
 * - Với MST 10 số (và phần đầu MST 10-3 số), kiểm tra thêm chữ số kiểm tra thứ 10 (warning, không chặn cứng).
 */
export function validateVietnamMst(raw?: string | null): MstCheckResult {
  const s = String(raw || '').trim()
  if (!s) return { ok: true, kind: 'empty', checksumOk: true }

  if (/^\d{10}$/.test(s)) {
    const checksumOk = verifyVnMst10Checksum(s)
    return {
      ok: true,
      kind: 'enterprise_10',
      checksumOk,
      ...(checksumOk
        ? {}
        : {
            warning: `Mã số thuế "${s}" không khớp chữ số kiểm tra chuẩn Tổng cục Thuế — rà lại xem có gõ nhầm số không.`,
          }),
    }
  }

  const branchMatch = /^(\d{10})-(\d{3})$/.exec(s)
  if (branchMatch) {
    const base10 = branchMatch[1]
    const suffix3 = branchMatch[2]
    const checksumOk = verifyVnMst10Checksum(base10) && suffix3 !== '000'
    return {
      ok: true,
      kind: 'branch_13',
      checksumOk,
      ...(checksumOk
        ? {}
        : {
            warning:
              suffix3 === '000'
                ? `Mã số thuế chi nhánh "${s}" có mã đuôi -000 bất thường — rà lại MST chi nhánh.`
                : `Mã số thuế chi nhánh "${s}" không khớp chữ số kiểm tra chuẩn Tổng cục Thuế — rà lại xem có gõ nhầm số không.`,
          }),
    }
  }

  if (/^\d{12}$/.test(s)) {
    return { ok: true, kind: 'personal_cccd_12', checksumOk: true }
  }

  if (/^\d{13}$/.test(s)) {
    return {
      ok: false,
      kind: 'invalid',
      checksumOk: false,
      error: `Mã số thuế "${s}" gồm 13 chữ số liền nhau — MST chi nhánh cần có dấu gạch ngang dạng XXXXXXXXXX-XXX (VD: ${s.slice(0, 10)}-${s.slice(10)}).`,
    }
  }

  if (/[^0-9-]/.test(s)) {
    return {
      ok: false,
      kind: 'invalid',
      checksumOk: false,
      error: `Mã số thuế "${s}" chứa ký tự hoặc khoảng trắng không hợp lệ — chỉ được gồm chữ số (và dấu "-" cho MST chi nhánh 10-3 số).`,
    }
  }

  const digitCount = s.replace(/\D/g, '').length
  return {
    ok: false,
    kind: 'invalid',
    checksumOk: false,
    error: `Mã số thuế "${s}" đang có ${digitCount} chữ số — MST Việt Nam phải gồm 10 số, 10 số-3 số chi nhánh (VD: 0100233103-001) hoặc 12 số CCCD.`,
  }
}

export type PreflightIssue = {
  code:
    | 'missing_name'
    | 'missing_address'
    | 'invalid_mst'
    | 'mst_checksum'
    | 'no_items'
    | 'multi_vat'
    | 'missing_item_name'
    | 'zero_qty'
    | 'zero_price'
    | 'mf_has_amount'
  message: string
  severity: 'error' | 'warning'
}

export type PreflightResult = {
  issues: PreflightIssue[]
  errors: PreflightIssue[]
  warnings: PreflightIssue[]
  blocked: boolean
  vatRates: number[]
}

// Kiểm tra điều kiện bắt buộc trước khi bàn giao từ Cột 1 -> Cột 2.
// Lưu ý: KHÔNG chặn thiếu MST (một số đơn vị nhà nước/công an/cá nhân không có MST).
// `errors` (blocked=true): thiếu Tên đơn vị mua / Địa chỉ, không có dòng hàng, nhiều thuế suất,
// dòng trống tên hoặc SL <= 0 -> CHẶN bàn giao và cảnh báo.
// `warnings` (blocked=false): dòng giá 0đ (không phải MF) hoặc phiếu MF nhưng tổng > 0đ -> cảnh báo kiểm tra.
export function checkInvoicePreflight(params: {
  buyer: { ten?: string | null; mst?: string | null; dia_chi?: string | null }
  items: { ten_hang?: string | null; so_luong: number; don_gia: number; vat: number }[]
  allMienPhi?: boolean
}): PreflightResult {
  const issues: PreflightIssue[] = []
  const ten = String(params.buyer.ten || '').trim()
  const diaChi = String(params.buyer.dia_chi || '').trim()

  if (!ten) {
    issues.push({
      code: 'missing_name',
      severity: 'error',
      message: 'Thiếu Tên đơn vị mua — cập nhật thông tin khách hàng trước khi bàn giao.',
    })
  }
  if (!diaChi) {
    issues.push({
      code: 'missing_address',
      severity: 'error',
      message: 'Thiếu Địa chỉ xuất hóa đơn — cập nhật thông tin khách hàng trước khi bàn giao.',
    })
  }

  const mstCheck = validateVietnamMst(params.buyer.mst)
  if (!mstCheck.ok && mstCheck.error) {
    issues.push({
      code: 'invalid_mst',
      severity: 'error',
      message: `${mstCheck.error} Cập nhật lại ở Khách cụm / Khách hàng trước khi bàn giao.`,
    })
  } else if (mstCheck.warning) {
    issues.push({
      code: 'mst_checksum',
      severity: 'warning',
      message: mstCheck.warning,
    })
  }

  if (params.items.length === 0) {
    issues.push({
      code: 'no_items',
      severity: 'error',
      message: 'Thẻ chưa có dòng hàng hóa / dịch vụ nào để xuất hóa đơn.',
    })
  }

  const missingNameCount = params.items.filter(it => !String(it.ten_hang || '').trim()).length
  if (missingNameCount > 0) {
    issues.push({
      code: 'missing_item_name',
      severity: 'error',
      message: `Có ${missingNameCount} dòng bị trống Tên hàng hóa.`,
    })
  }

  const zeroQtyCount = params.items.filter(it => (Number(it.so_luong) || 0) <= 0).length
  if (zeroQtyCount > 0) {
    issues.push({
      code: 'zero_qty',
      severity: 'error',
      message: `Có ${zeroQtyCount} dòng có Số lượng ≤ 0.`,
    })
  }

  const vatRates = [
    ...new Set(
      params.items
        .filter(it => (Number(it.don_gia) || 0) > 0)
        .map(it => Number(it.vat) || 0)
    ),
  ]
  if (vatRates.length > 1) {
    issues.push({
      code: 'multi_vat',
      severity: 'error',
      message: `Thẻ đang có nhiều thuế suất (${vatRates.map(v => `${v}%`).join(', ')}) — 1 hóa đơn chỉ được 1 thuế suất, cần tách hóa đơn.`,
    })
  }

  if (!params.allMienPhi) {
    const zeroPriceCount = params.items.filter(it => (Number(it.don_gia) || 0) <= 0).length
    if (zeroPriceCount > 0) {
      issues.push({
        code: 'zero_price',
        severity: 'warning',
        message: `Có ${zeroPriceCount} dòng đang có đơn giá 0đ — kiểm tra lại nếu phiếu đẩy sang chưa có giá.`,
      })
    }
  } else {
    const totals = calcInvoiceTotals(params.items)
    if (totals.tong > 0) {
      issues.push({
        code: 'mf_has_amount',
        severity: 'warning',
        message: 'Phiếu đánh dấu Miễn phí (MF) nhưng tổng tiền vẫn > 0đ — kiểm tra lại.',
      })
    }
  }

  const errors = issues.filter(i => i.severity === 'error')
  const warnings = issues.filter(i => i.severity === 'warning')
  return { issues, errors, warnings, blocked: errors.length > 0, vatRates }
}
