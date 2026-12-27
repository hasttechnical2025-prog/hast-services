// Helper thuần cho cấu hình thuế suất VAT mặc định + ngày áp dụng mức mới (lưu soct_cau_hinh).
// Nguyên tắc an toàn:
//  - Phiếu/chứng từ đã lưu trong DB luôn giữ nguyên VAT đã ghi tại từng dòng/bảng kê.
//  - Chứng từ tạo mới đối chiếu ngày tham chiếu (refDate: YYYY-MM-DD hoặc kỳ YYYY-MM) với `vat_ap_dung_tu`:
//      refDate >= vat_ap_dung_tu -> dùng `vat_moi`; ngược lại -> dùng `vat_mac_dinh` (mặc định 8%).
//  - Thuê/CPC (Cách A): `vat_thue_cpc == null` nghĩa là tự động theo VAT mặc định hệ thống của kỳ bảng kê;
//    nếu máy/HĐ khung khai báo số cụ thể (VD: 0%, 5%) thì ưu tiên số riêng đó.
import { isValidIsoDate } from '@/lib/cau-hinh-validate'

export const VAT_CFG_KEYS = ['vat_mac_dinh', 'vat_moi', 'vat_ap_dung_tu'] as const
export const FALLBACK_VAT_RATE = 8

export type VatConfig = {
  currentVat: number
  nextVat: number | null
  effectiveFrom: string // 'YYYY-MM-DD' hoặc ''
}

function parseVatNum(raw: string | undefined | null): number | null {
  const s = String(raw ?? '').trim().replace(',', '.')
  if (!s) return null
  const n = Number(s)
  if (!Number.isFinite(n) || n < 0 || n > 100) return null
  return n
}

export function vnTodayIso(now: Date = new Date()): string {
  const vn = new Date(now.getTime() + 7 * 3600 * 1000)
  return vn.toISOString().slice(0, 10)
}

export function parseVatConfig(cfg?: Record<string, string> | null): VatConfig {
  const currentVat = parseVatNum(cfg?.vat_mac_dinh) ?? FALLBACK_VAT_RATE
  const nextVat = parseVatNum(cfg?.vat_moi)
  const rawDate = String(cfg?.vat_ap_dung_tu ?? '').trim()
  const effectiveFrom = rawDate && isValidIsoDate(rawDate) ? rawDate : ''
  return { currentVat, nextVat, effectiveFrom }
}

function normalizeRefDate(refDate?: string | null, now?: Date): string {
  const s = String(refDate ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  // Kỳ kế toán dạng 'YYYY-MM' (VD '2026-12' -> '2026-12-01', '2027-01' -> '2027-01-01')
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`
  // Chuỗi ISO datetime (VD '2027-01-02T03:00:00Z')
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s.slice(0, 10)
  return vnTodayIso(now)
}

/**
 * Xác định mức thuế VAT mặc định (%) cho một chứng từ mới theo ngày/kỳ tham chiếu.
 * Nếu không truyền `refDate`, dùng ngày hôm nay theo giờ Việt Nam (UTC+7).
 */
export function resolveDefaultVat(
  cfg?: Record<string, string> | null,
  refDate?: string | null,
  now?: Date,
): number {
  const { currentVat, nextVat, effectiveFrom } = parseVatConfig(cfg)
  if (nextVat !== null && effectiveFrom) {
    const refIso = normalizeRefDate(refDate, now)
    if (refIso >= effectiveFrom) return nextVat
  }
  return currentVat
}

/**
 * Xác định mức VAT hiệu lực cho Thuê/CPC (Cách A):
 * - Nếu máy/HĐ khung có khai báo mức VAT riêng (`vat_thue_cpc != null`) -> dùng mức riêng đó.
 * - Nếu để trống (`null`/`undefined`) -> tự động áp thuế VAT mặc định hệ thống theo kỳ `thangNam` (`YYYY-MM`).
 */
export function resolveThueCpcVat(
  explicitVat: number | null | undefined,
  cfg?: Record<string, string> | null,
  thangNam?: string | null,
  now?: Date,
): number {
  if (explicitVat !== null && explicitVat !== undefined) {
    const n = Number(explicitVat)
    if (Number.isFinite(n) && n >= 0 && n <= 100) return n
  }
  return resolveDefaultVat(cfg, thangNam, now)
}

export function validateVatConfigFields(raw: {
  vat_mac_dinh: string
  vat_moi: string
  vat_ap_dung_tu: string
}): {
  error?: string
  values?: { vat_mac_dinh: string; vat_moi: string; vat_ap_dung_tu: string }
} {
  const curStr = raw.vat_mac_dinh.trim().replace(',', '.')
  const curNum = curStr === '' ? FALLBACK_VAT_RATE : Number(curStr)
  if (!Number.isFinite(curNum) || curNum < 0 || curNum > 100) {
    return { error: 'Thuế VAT hiện hành phải là số từ 0 đến 100 (%).' }
  }

  const nextStr = raw.vat_moi.trim().replace(',', '.')
  const dateStr = raw.vat_ap_dung_tu.trim()

  if (!nextStr && !dateStr) {
    return {
      values: {
        vat_mac_dinh: String(curNum),
        vat_moi: '',
        vat_ap_dung_tu: '',
      },
    }
  }

  if (nextStr && !dateStr) {
    return { error: 'Vui lòng chọn "Áp dụng mức mới từ ngày" khi đã nhập Thuế VAT mức mới.' }
  }
  if (!nextStr && dateStr) {
    return { error: 'Vui lòng nhập "Thuế VAT mức mới (%)" khi đã chọn ngày áp dụng.' }
  }

  const nextNum = Number(nextStr)
  if (!Number.isFinite(nextNum) || nextNum < 0 || nextNum > 100) {
    return { error: 'Thuế VAT mức mới phải là số từ 0 đến 100 (%).' }
  }
  if (!isValidIsoDate(dateStr)) {
    return { error: 'Ngày áp dụng thuế VAT mới không hợp lệ.' }
  }

  return {
    values: {
      vat_mac_dinh: String(curNum),
      vat_moi: String(nextNum),
      vat_ap_dung_tu: dateStr,
    },
  }
}
