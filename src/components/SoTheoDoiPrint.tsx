"use client"

// SỔ THEO DÕI MÁY — in 2 trang A4 NGANG cho 1 máy (điểm máy loai_hd ∈ {HĐBT, MF}).
// Trang 1: logo + QR (mã máy) + thông tin máy/HĐ. Trang 2: 12 ô để KTV ghi tay hàng tháng.
// QR mã hóa `ma_may` (khớp luồng quét /admin/scan). Ảnh thương hiệu đặt ở /public/sotheodoi/.
// Mốc nhập tay lúc in (hộp thoại): Người liên hệ, Số điện thoại, Thời hạn HĐ (từ/đến), Số serial, Ngày in sổ.

import { useState } from "react"
import QRCodeLib from "qrcode"
import { Printer, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import DateField from "@/components/DateField"
import { nextContractPeriod, todayIsoVN } from "@/lib/bao-tri"

export type MayInfo = {
  ma_may?: string | null
  model?: string | null
  loai_hd?: string | null
  serial?: string | null
  ngay_bat_dau?: string | null
  ngay_ky_hddv?: string | null
  ngay_het_han_hdbt?: string | null
  ten_khach_hang?: string | null
  dia_chi?: string | null
  vi_tri_dat_may?: string | null
  soct_khach_cum?: { ten_khach_hang?: string | null; dia_chi?: string | null } | null
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const todayVN = () => { const d = new Date(Date.now() + 7 * 3600 * 1000); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}` }
const dmy = (s: string) => { if (!s) return ''; const [y, m, d] = s.split('-'); return y && m && d ? `${d}/${m}/${y}` : s }

// Ô checkbox in: vuông, tick khi checked.
const box = (label: string, checked = false) =>
  `<span class="cb"><span class="bx">${checked ? '✔' : ''}</span>${esc(label)}</span>`

type ManFields = {
  tenKhach: string
  diaChi: string
  nguoiLienHe: string
  soDienThoai: string
  hdTu: string
  hdDen: string
  soSerial: string
  hinhThuc: string
  /** ISO YYYY-MM-DD; '' = để trống viết tay; undefined = hôm nay (VN) */
  ngayIn?: string
}

export type SoTheoDoiBatchOverride = {
  hinhThuc?: 'auto' | 'HĐBT' | 'MF'
  periodMode?: 'keep' | 'custom' | 'blank'
  hdTu?: string
  hdDen?: string
  /** ISO YYYY-MM-DD; '' = để trống viết tay; undefined = hôm nay (VN) */
  ngayIn?: string
}

// Dựng 2 trang (trang 1 + trang 2) cho MỘT máy — KHÔNG kèm <head>/<style> (để wrapDoc bọc chung).
function pagesFor(may: MayInfo, man: ManFields, qr: string): string {
  const khName = String(man.tenKhach || '').toUpperCase()
  const diaChi = man.diaChi || ''
  const maMay = may.ma_may || ''
  const loaiMay = may.model || ''
  const isMF = String(man.hinhThuc || '').trim().toUpperCase() === 'MF'
  const thoiHan = (man.hdTu || man.hdDen) ? `Từ&nbsp; <b>${esc(dmy(man.hdTu))}</b> &nbsp;đến&nbsp; <b>${esc(dmy(man.hdDen))}</b>` : ''
  const ngayInText = man.ngayIn === undefined ? todayVN() : (man.ngayIn ? esc(dmy(man.ngayIn)) : '')

  // 12 ô trang 2 (4 cột × 3 hàng)
  const cell = () => `
    <div class="cell">
      <div class="cell-date"><i>Ngày ..... tháng ..... năm 20.....</i></div>
      <div class="ln f">KTV: <span class="dot"></span></div>
      <div class="ln f">Số đếm: <span class="dot"></span></div>
      <div class="ln">Công việc: ${box('Bảo trì')} ${box('Lắp máy')}</div>
      <div class="ln">T.trạng máy: ${box('Tốt')} ${box('TBình')} ${box('Kém')}</div>
      <div class="ln f">Ghi chú: <span class="dot"></span></div>
      <div class="ghi2"></div>
      <div class="sign"><span>KHÁCH HÀNG</span><span>KS NỘI BỘ</span></div>
    </div>`
  const cells = Array.from({ length: 12 }).map(cell).join('')

  const inst = [
    '1. Kiểm tra các chức năng của máy',
    '2. Kiểm tra các bộ phận trên máy',
    '3. Kiểm tra thông số kỹ thuật theo quy định của NSX',
    'Kiểm tra kết nối của máy tới mạng máy tính (nếu có)',
    '4. Hiệu chỉnh phần mềm trên máy cho phù hợp với yêu cầu sử dụng của Khách hàng',
    '5. Cập nhật các thông số của máy vào Sổ theo dõi máy',
    '6. Sao chụp/ in ấn kiểm tra',
    '7. Đề nghị Khách hàng kiểm tra lại máy và ký xác nhận',
  ].map(t => `<div>${esc(t)}</div>`).join('')

  return `
<div class="page p1">
  <div class="p1-left">
    <img class="logo-big" src="/sotheodoi/logo-slogan.png" alt="logo" onerror="this.style.display='none'">
    <div class="mays"><img src="/sotheodoi/mays.png" alt="" onerror="this.style.display='none'"></div>
    <div class="inst">${inst}</div>
  </div>

  <div class="p1-right">
    <img class="letterhead" src="/sotheodoi/letterhead.png" alt="" onerror="this.style.display='none'">
    <div class="card">

    <div class="r-title-row">
      <div class="r-phong">PHÒNG KỸ THUẬT</div>
      <img class="qr" src="${qr}" alt="QR mã máy">
    </div>
    <div class="r-title">SỔ THEO DÕI MÁY</div>

    <div class="info">
      <div class="kh-row"><span class="lbl">Khách hàng:</span><b class="kh">${esc(khName)}</b></div>
      <div><span class="lbl">Địa chỉ:</span> &nbsp;${esc(diaChi)}</div>
      <div><span class="lbl">Vị trí đặt máy:</span></div>
      <div><span class="lbl">Số điện thoại:</span> &nbsp;${esc(man.soDienThoai)}</div>
      <div><span class="lbl">Người liên hệ:</span> &nbsp;${esc(man.nguoiLienHe)}</div>
    </div>

    <div class="two">
      <div class="b"><div class="h">LOẠI MÁY</div><div class="v">${esc(loaiMay)}</div></div>
      <div class="b"><div class="h">MÃ MÁY</div><div class="v">${esc(maMay)}</div></div>
    </div>

    <div class="row-b"><span class="lbl">Số serial:</span> &nbsp;${esc(man.soSerial)}</div>
    <div class="row-b"><span class="lbl">Hình thức hợp đồng:</span> &nbsp;&nbsp; ${box('HĐBT', !isMF)} &nbsp;&nbsp; ${box('MF', isMF)}</div>
    <div class="row-b"><span class="lbl">Thời hạn hợp đồng:</span> &nbsp;${thoiHan}</div>

    <div class="print-date"><span class="lbl">Ngày in sổ:</span> &nbsp;${ngayInText}</div>
    </div>
  </div>
</div>

<div class="page">
  <div class="p2-head">
    <img class="p2-logo" src="/sotheodoi/logo.png" alt="" onerror="this.style.display='none'">
    <div class="mm">Mã máy: <b>${esc(maMay)}</b></div>
  </div>
  <div class="grid">${cells}</div>
</div>`
}

const DOC_STYLE = `<style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; font-family: Arial, "Helvetica Neue", Helvetica, sans-serif; color: #111; }
  .page { width: 297mm; height: 210mm; padding: 8mm 10mm; position: relative; page-break-after: always; overflow: hidden; }
  .page:last-child { page-break-after: auto; }
  .brand-blue { color: #1a3a8f; }

  /* ---- TRANG 1: 2 nửa A5 BẰNG NHAU (gập đôi khít gáy) ---- */
  .page.p1 { padding: 0; }
  .p1 { display: flex; height: 210mm; }
  .p1-left, .p1-right { width: 148.5mm; padding: 9mm 7mm; }
  .p1-left { display: flex; flex-direction: column; align-items: center; }
  .logo-big { width: 92%; max-height: 42mm; object-fit: contain; }
  .mays { display: flex; align-items: center; justify-content: center; margin: 6mm 0; width: 100%; }
  .mays img { max-height: 64mm; max-width: 100%; object-fit: contain; }
  .inst { margin-top: auto; border: 1.5px solid #111; border-radius: 8px; padding: 4mm 5mm; width: 100%; font-size: 11pt; line-height: 1.55; }
  .inst div { margin: 0.4mm 0; }

  .p1-right { display: flex; flex-direction: column; }
  .letterhead { width: 100%; max-height: 12mm; object-fit: contain; display: block; margin-bottom: 2.5mm; }
  .card { border: 1.5px solid #111; border-radius: 6px; padding: 4mm; width: 100%; flex: 1; display: flex; flex-direction: column; }
  .r-title-row { display: flex; justify-content: space-between; align-items: flex-start; margin: 1mm 0; }
  .r-phong { font-size: 11pt; font-weight: bold; }
  .qr { width: 20mm; height: 20mm; }
  .r-title { text-align: center; font-size: 23pt; font-weight: bold; letter-spacing: 0.5px; margin: 16mm 0 16mm; }
  .info { border: 1.2px solid #111; border-radius: 8px; padding: 2.5mm 3.5mm; font-size: 10.5pt; line-height: 1.6; }
  .info b.kh { font-size: 11.5pt; }
  .info .lbl { font-weight: bold; }
  .info .kh-row { display: flex; gap: 1.5mm; align-items: baseline; }
  .info .kh-row .lbl { flex-shrink: 0; }
  .info .kh-row .kh { flex: 1; }
  .two { display: flex; gap: 3mm; margin-top: 2.5mm; }
  .two .b { flex: 1; border: 1.2px solid #111; border-radius: 4px; text-align: center; padding: 3.5mm 1.5mm; }
  .two .b .h { font-weight: bold; font-size: 10.5pt; }
  .two .b .v { font-size: 15pt; font-weight: bold; margin-top: 3mm; }
  .row-b { border: 1.2px solid #111; border-radius: 4px; padding: 1.5mm 3mm; margin-top: 2.5mm; font-size: 10.5pt; }
  .row-b .lbl { font-weight: bold; }
  .cb { display: inline-flex; align-items: center; gap: 0.8mm; margin-right: 2.5mm; white-space: nowrap; }
  .cb .bx { display: inline-block; width: 3mm; height: 3mm; border: 1.2px solid #111; text-align: center; line-height: 2.6mm; font-size: 9pt; }
  .print-date { margin-top: auto; font-size: 10pt; }
  .print-date .lbl { font-weight: bold; }

  /* ---- TRANG 2 ---- */
  .p2-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 3mm; }
  .p2-logo { height: 7mm; object-fit: contain; }
  .p2-head .mm { font-size: 12pt; } .p2-head .mm b { font-size: 15pt; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(3, 1fr); gap: 0; border: 1.5px solid #111; height: 178mm; }
  .cell { border: 0.8px solid #111; padding: 2.5mm 2mm; font-size: 10pt; display: flex; flex-direction: column; overflow: hidden; }
  .cell-date { text-align: center; margin-bottom: 0.5mm; }
  .cell .ln { margin: 0.4mm 0; white-space: nowrap; }
  .cell .ln.f { display: flex; align-items: baseline; gap: 1.5mm; }
  .cell .dot { border-bottom: 1px dotted #333; }
  .cell .ln.f .dot { flex: 1; min-width: 0; }
  .cell .ghi2 { border-bottom: 1px dotted #333; margin-top: 3mm; }
  .cell .sign { margin-top: 2mm; display: flex; justify-content: space-around; font-weight: bold; font-size: 9.5pt; }
</style>`

// Bọc N trang (mỗi máy 2 trang) thành 1 tài liệu in hoàn chỉnh A4 ngang, tự gọi print.
function wrapDoc(pages: string, origin: string): string {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Sổ theo dõi máy</title>
<base href="${esc(origin)}/">
${DOC_STYLE}
</head><body>
${pages}
<script>window.onload = function(){ setTimeout(function(){ window.print(); }, 400); };</script>
</body></html>`
}

// Kỳ hợp đồng (LUÔN 1 năm) cho sổ theo dõi — xem docs/so-theo-doi-thoi-han-spec.md.
// CHỈ mượn NGÀY/THÁNG (mốc kỷ niệm HĐ) từ ngày hết hạn; NĂM do HÔM NAY (giờ VN) quyết định
// -> in TRƯỚC hay SAU khi ký lại hợp đồng đều ra cùng một kỳ đúng (năm đang lưu không tham gia).
// đến = mốc kỷ niệm sắp tới tính từ hôm nay; từ = đến − 1 năm. base = ngay_het_han_hdbt (YYYY-MM-DD).
function kyHopDongTheoMoc(base: string, now: Date = new Date()): { tu: string; den: string } {
  if (!base || base.length < 10) return { tu: '', den: '' }
  const mm = base.slice(5, 7), dd = base.slice(8, 10)
  if (!/^\d{2}$/.test(mm) || !/^\d{2}$/.test(dd)) return { tu: '', den: '' }
  const todayStr = new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10) // hôm nay giờ VN
  const yNow = Number(todayStr.slice(0, 4))
  const mocNayNay = `${yNow}-${mm}-${dd}` // mốc kỷ niệm trong năm nay (so chuỗi YYYY-MM-DD an toàn TZ)
  return todayStr < mocNayNay
    ? { tu: `${yNow - 1}-${mm}-${dd}`, den: mocNayNay }
    : { tu: mocNayNay, den: `${yNow + 1}-${mm}-${dd}` }
}

function resolvePeriod(may: MayInfo): { tu: string; den: string } {
  const tuRaw = String(may.ngay_bat_dau || may.ngay_ky_hddv || '').slice(0, 10)
  const denRaw = String(may.ngay_het_han_hdbt || '').slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(tuRaw) && /^\d{4}-\d{2}-\d{2}$/.test(denRaw)) {
    return { tu: tuRaw, den: denRaw }
  }
  return kyHopDongTheoMoc(denRaw)
}

// Suy các trường tự động (không nhập tay) cho in HÀNG LOẠT — dựa hoàn toàn vào DB.
function autoMan(may: MayInfo): ManFields {
  const { tu: hdTu, den: hdDen } = resolvePeriod(may)
  return {
    tenKhach: may.ten_khach_hang || may.soct_khach_cum?.ten_khach_hang || '',
    diaChi: may.dia_chi || may.soct_khach_cum?.dia_chi || '',
    nguoiLienHe: '', soDienThoai: '', hdTu, hdDen,
    soSerial: may.serial ? String(may.serial) : '',
    hinhThuc: String(may.loai_hd || '').trim().toUpperCase() === 'MF' ? 'MF' : 'HĐBT',
  }
}

// IN HÀNG LOẠT: dựng 1 tài liệu chứa sổ của NHIỀU máy (tự điền từ DB) rồi in một lần.
// override cho phép xác nhận trước khi in:
//  - hinhThuc: 'auto' (giữ theo từng máy) | 'HĐBT' | 'MF'
//  - periodMode: 'keep' (theo kỳ từng máy) | 'custom' (áp hdTu/hdDen chung) | 'blank' (để trống ghi tay)
//  - ngayIn: ISO YYYY-MM-DD ('' = để trống, undefined = hôm nay)
export async function printSoTheoDoiBatch(
  mays: MayInfo[],
  origin: string,
  override?: SoTheoDoiBatchOverride,
): Promise<{ ok: boolean; n: number; err?: string }> {
  const list = mays.filter(m => m.ma_may)
  if (!list.length) return { ok: false, n: 0, err: 'Không có máy hợp lệ (thiếu mã máy) để in.' }
  const mode = override?.periodMode ?? ((override?.hdTu || override?.hdDen) ? 'custom' : 'keep')
  const hasNgayIn = Boolean(override && 'ngayIn' in override)
  try {
    const parts: string[] = []
    for (const m of list) {
      const qr = await QRCodeLib.toDataURL(String(m.ma_may), { width: 320, margin: 1 })
      const man = autoMan(m)
      if (override?.hinhThuc === 'HĐBT' || override?.hinhThuc === 'MF') {
        man.hinhThuc = override.hinhThuc
      }
      if (mode === 'blank') {
        man.hdTu = ''
        man.hdDen = ''
      } else if (mode === 'custom') {
        man.hdTu = override?.hdTu || ''
        man.hdDen = override?.hdDen || ''
      }
      if (hasNgayIn) {
        man.ngayIn = override?.ngayIn ?? ''
      }
      parts.push(pagesFor(m, man, qr))
    }
    const w = window.open('', '_blank')
    if (!w) return { ok: false, n: 0, err: 'Trình duyệt chặn cửa sổ in — cho phép popup rồi thử lại.' }
    w.document.open(); w.document.write(wrapDoc(parts.join('\n'), origin)); w.document.close()
    return { ok: true, n: list.length }
  } catch (e: unknown) {
    return { ok: false, n: 0, err: e instanceof Error ? e.message : 'Lỗi tạo sổ in hàng loạt' }
  }
}

// FORM ĐỆM XÁC NHẬN IN SỔ LOẠT (dùng chung cho "Đối chiếu & In sổ" và "Đối chiếu tổng hợp năm").
export function SoTheoDoiBatchDialog({
  open,
  title,
  subtitle,
  mays,
  defaultPeriod,
  busy = false,
  onClose,
  onConfirm,
}: {
  open: boolean
  title?: string
  subtitle?: string
  mays: MayInfo[]
  defaultPeriod?: { tu?: string; den?: string }
  busy?: boolean
  onClose: () => void
  onConfirm: (override: SoTheoDoiBatchOverride) => void | Promise<void>
}) {
  if (!open) return null
  return (
    <SoTheoDoiBatchDialogInner
      title={title}
      subtitle={subtitle}
      mays={mays}
      defaultPeriod={defaultPeriod}
      busy={busy}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}

function SoTheoDoiBatchDialogInner({
  title,
  subtitle,
  mays,
  defaultPeriod,
  busy,
  onClose,
  onConfirm,
}: {
  title?: string
  subtitle?: string
  mays: MayInfo[]
  defaultPeriod?: { tu?: string; den?: string }
  busy: boolean
  onClose: () => void
  onConfirm: (override: SoTheoDoiBatchOverride) => void | Promise<void>
}) {
  const todayIso = todayIsoVN()
  const defTu = String(defaultPeriod?.tu || '').slice(0, 10)
  const defDen = String(defaultPeriod?.den || '').slice(0, 10)
  const hasDefPeriod = /^\d{4}-\d{2}-\d{2}$/.test(defTu) && /^\d{4}-\d{2}-\d{2}$/.test(defDen)
  const nextP = hasDefPeriod ? nextContractPeriod(defTu, defDen) : null
  const suggestYear = hasDefPeriod ? Number(defTu.slice(0, 4)) : Number(todayIso.slice(0, 4))

  const [hinhThuc, setHinhThuc] = useState<'auto' | 'HĐBT' | 'MF'>('auto')
  const [periodMode, setPeriodMode] = useState<'keep' | 'custom' | 'blank'>('keep')
  const [hdTu, setHdTu] = useState(() => nextP?.ngay_bat_dau || defTu || '')
  const [hdDen, setHdDen] = useState(() => nextP?.ngay_ket_thuc || defDen || '')
  const [ngayIn, setNgayIn] = useState(todayIso)

  const validMays = mays.filter(m => m.ma_may)
  const mfCount = validMays.filter(m => String(m.loai_hd || '').trim().toUpperCase() === 'MF').length
  const hdbtCount = validMays.length - mfCount
  const dataSummary = [
    hdbtCount > 0 ? `${hdbtCount} HĐBT` : '',
    mfCount > 0 ? `${mfCount} MF` : '',
  ].filter(Boolean).join(' · ')

  const dauKyIso = periodMode === 'custom' ? (hdTu || defTu) : defTu

  const handleSubmit = () => {
    void onConfirm({
      hinhThuc,
      periodMode,
      hdTu: periodMode === 'custom' ? hdTu : '',
      hdDen: periodMode === 'custom' ? hdDen : '',
      ngayIn,
    })
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[85] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-800">
              {title || `Xác nhận thông tin In sổ loạt (${validMays.length} máy)`}
            </h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Đóng"
            className="text-slate-400 hover:text-slate-600 p-0.5 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* 1. Hình thức hợp đồng */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-700">1. Hình thức hợp đồng in trên sổ</label>
              {dataSummary && <span className="text-slate-400">Hiện có: {dataSummary}</span>}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['auto', 'Theo từng máy'],
                  ['HĐBT', 'Ép tất cả: HĐBT'],
                  ['MF', 'Ép tất cả: MF'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setHinhThuc(k)}
                  className={`h-9 px-2 rounded-lg border text-xs font-medium transition ${
                    hinhThuc === k
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400">
              Chọn <b>Ép tất cả: HĐBT / MF</b> khi in sổ trước lúc cập nhật loại HĐ hoặc khách đổi hình thức.
            </p>
          </div>

          {/* 2. Thời hạn hợp đồng */}
          <div className="space-y-2">
            <label className="font-semibold text-slate-700 block">2. Thời hạn hợp đồng in trên sổ</label>

            <div className="space-y-2">
              <label className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition ${
                periodMode === 'keep' ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50/60'
              }`}>
                <input
                  type="radio"
                  name="sotheodoi-batch-period"
                  checked={periodMode === 'keep'}
                  onChange={() => setPeriodMode('keep')}
                  className="mt-0.5 accent-blue-600"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-800">Giữ nguyên theo kỳ HĐ của từng máy</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {hasDefPeriod
                      ? <>Lấy đúng kỳ đang lưu (<span className="font-mono">{dmy(defTu)} → {dmy(defDen)}</span>; nếu cụm nhiều kỳ sẽ in đúng từng máy).</>
                      : 'Mỗi máy tự lấy theo kỳ hợp đồng / ngày hết hạn đang lưu trên hệ thống.'}
                  </div>
                </div>
              </label>

              <div className={`p-3 rounded-lg border space-y-2.5 transition ${
                periodMode === 'custom' ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200'
              }`}>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="sotheodoi-batch-period"
                    checked={periodMode === 'custom'}
                    onChange={() => setPeriodMode('custom')}
                    className="mt-0.5 accent-blue-600"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-800">Nhập thời hạn chung cho cả loạt</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Dùng khi in sổ cho kỳ mới trước khi ký / tái ký HĐ trên phần mềm.
                    </div>
                  </div>
                </label>

                {periodMode === 'custom' && (
                  <div className="pl-6 space-y-2">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                      <DateField value={hdTu} onChange={setHdTu} heightClass="h-9" className="w-full min-w-0" placeholder="Từ ngày" />
                      <span className="text-xs text-slate-400 font-medium shrink-0">đến</span>
                      <DateField value={hdDen} onChange={setHdDen} heightClass="h-9" className="w-full min-w-0" placeholder="Đến ngày" />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {nextP && (
                        <button
                          type="button"
                          onClick={() => { setHdTu(nextP.ngay_bat_dau); setHdDen(nextP.ngay_ket_thuc) }}
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-700 transition"
                        >
                          +1 năm ({dmy(nextP.ngay_bat_dau)} → {dmy(nextP.ngay_ket_thuc)})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setHdTu(`${suggestYear}-01-01`); setHdDen(`${suggestYear}-12-31`) }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-700 transition"
                      >
                        Cả năm {suggestYear}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <label className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer transition ${
                periodMode === 'blank' ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50/60'
              }`}>
                <input
                  type="radio"
                  name="sotheodoi-batch-period"
                  checked={periodMode === 'blank'}
                  onChange={() => setPeriodMode('blank')}
                  className="mt-0.5 accent-blue-600"
                />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-800">Để trống thời hạn HĐ (ghi tay sau)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Khi chưa chốt ngày ký HĐ — dòng &ldquo;Thời hạn hợp đồng&rdquo; trên sổ để trống để điền tay.
                  </div>
                </div>
              </label>
            </div>
          </div>

          {/* 3. Ngày in sổ */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold text-slate-700">3. Ngày in sổ</label>
              <span className="text-[11px] text-slate-400">Chỉnh lùi quá khứ hoặc tiến tương lai</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <DateField value={ngayIn} onChange={setNgayIn} heightClass="h-9" className="w-40" placeholder="DD/MM/YYYY" />
              <button
                type="button"
                onClick={() => setNgayIn(todayIso)}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-700 transition"
              >
                Hôm nay
              </button>
              {dauKyIso && /^\d{4}-\d{2}-\d{2}$/.test(dauKyIso) && (
                <button
                  type="button"
                  onClick={() => setNgayIn(dauKyIso)}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-white text-slate-600 hover:border-blue-400 hover:text-blue-700 transition"
                >
                  Đầu kỳ ({dmy(dauKyIso)})
                </button>
              )}
              {ngayIn && (
                <button
                  type="button"
                  onClick={() => setNgayIn('')}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium border border-slate-200 bg-white text-slate-500 hover:border-slate-400 hover:text-slate-700 transition"
                >
                  Để trống
                </button>
              )}
            </div>
          </div>

          {/* Tóm tắt */}
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-500 space-y-0.5">
            <div>
              Sẽ dựng <b className="text-slate-700">{validMays.length} sổ</b> ({validMays.length * 2} trang A4 ngang)
              {validMays.length > 0 && (
                <>: <span className="font-mono text-slate-600">{validMays.slice(0, 6).map(m => m.ma_may).join(', ')}</span>{validMays.length > 6 ? ` …(+${validMays.length - 6} máy)` : ''}</>
              )}.
            </div>
            <div>Chỉ áp dụng cho bản in, <b>không làm thay đổi</b> dữ liệu hợp đồng trong hệ thống.</div>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
          <Button variant="outline" onClick={onClose} disabled={busy} className="h-9 text-xs">Hủy</Button>
          <Button onClick={handleSubmit} disabled={busy || validMays.length === 0} className="h-9 gap-1.5 text-xs">
            <Printer className="w-4 h-4" /> {busy ? 'Đang dựng…' : `Xác nhận & In sổ loạt (${validMays.length})`}
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function SoTheoDoiPrintButton({ may, showNotification }: {
  may: MayInfo
  showNotification?: (t: 'success' | 'error', m: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({
    tenKhach: '',
    diaChi: '',
    nguoiLienHe: '',
    soDienThoai: '',
    hdTu: '',
    hdDen: '',
    soSerial: '',
    hinhThuc: 'HĐBT',
    ngayIn: '',
  })

  // Mở modal + tự điền kỳ hợp đồng theo mốc ngày/tháng + hôm nay (xem kyHopDongTheoMoc).
  // Đúng cả khi in TRƯỚC/ SAU khi ký lại HĐ. Số serial ← may.serial. Ngày in sổ ← hôm nay (sửa lùi/tiến được).
  const openModal = () => {
    const { tu, den } = resolvePeriod(may)
    const hinhThuc = String(may.loai_hd || '').trim().toUpperCase() === 'MF' ? 'MF' : 'HĐBT'
    const tenKhach = may.ten_khach_hang || may.soct_khach_cum?.ten_khach_hang || ''
    const diaChi = may.dia_chi || may.soct_khach_cum?.dia_chi || ''
    setF({
      tenKhach,
      diaChi,
      nguoiLienHe: '',
      soDienThoai: '',
      hdTu: tu,
      hdDen: den,
      soSerial: may.serial ? String(may.serial) : '',
      hinhThuc,
      ngayIn: todayIsoVN(),
    })
    setOpen(true)
  }

  const doPrint = async () => {
    if (!may.ma_may) { showNotification?.('error', 'Máy chưa có mã máy — không tạo được QR.'); return }
    setBusy(true)
    try {
      const qr = await QRCodeLib.toDataURL(String(may.ma_may), { width: 320, margin: 1 })
      const html = wrapDoc(pagesFor(may, f, qr), window.location.origin)
      const w = window.open('', '_blank')
      if (!w) { showNotification?.('error', 'Trình duyệt chặn cửa sổ in — cho phép popup rồi thử lại.'); return }
      w.document.open(); w.document.write(html); w.document.close()
      setOpen(false)
    } catch (e: unknown) {
      showNotification?.('error', e instanceof Error ? e.message : 'Lỗi tạo sổ in')
    } finally { setBusy(false) }
  }

  const todayIso = todayIsoVN()

  return (
    <>
      <Button variant="outline" onClick={openModal} title="In sổ theo dõi máy (2 trang A4 ngang)" className="h-9 gap-1.5">
        <Printer className="w-4 h-4" /> In sổ máy
      </Button>
      {open && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-800">In Sổ theo dõi máy — {may.ma_may}</h3>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-500">Các trường nhập tay (để trống nếu để KTV viết tay). Còn lại tự lấy theo máy. Tên &amp; địa chỉ đã điền sẵn — sửa/rút gọn nếu cần (nhất là khách cụm).</p>
            <div className="space-y-2.5">
              <div className="space-y-1"><label className="text-xs font-semibold text-slate-600">Tên khách hàng</label>
                <Input value={f.tenKhach} onChange={e => setF({ ...f, tenKhach: e.target.value })} placeholder="Tên in trên sổ" className="bg-white h-9" /></div>
              <div className="space-y-1"><label className="text-xs font-semibold text-slate-600">Địa chỉ</label>
                <textarea value={f.diaChi} onChange={e => setF({ ...f, diaChi: e.target.value })} rows={2} placeholder="Địa chỉ in trên sổ (rút gọn nếu quá dài)" className="w-full bg-white rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 resize-none" /></div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Hình thức hợp đồng</label>
                <div className="flex gap-2">
                  {(['HĐBT', 'MF'] as const).map(v => (
                    <button key={v} type="button" onClick={() => setF({ ...f, hinhThuc: v })}
                      className={`flex-1 h-9 rounded-md border text-sm font-medium transition ${f.hinhThuc === v ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{v}</button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400">Mặc định theo máy ({may.loai_hd || '—'}); đổi tại đây nếu danh sách khách chưa cập nhật.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1"><label className="text-xs font-semibold text-slate-600">Người liên hệ</label>
                  <Input value={f.nguoiLienHe} onChange={e => setF({ ...f, nguoiLienHe: e.target.value })} placeholder="VD: Mr Huy" className="bg-white h-9" /></div>
                <div className="space-y-1"><label className="text-xs font-semibold text-slate-600">Số điện thoại</label>
                  <Input value={f.soDienThoai} onChange={e => setF({ ...f, soDienThoai: e.target.value })} placeholder="VD: 0977.452.239" className="bg-white h-9" /></div>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Thời hạn hợp đồng</label>
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                  <DateField value={f.hdTu} onChange={v => setF({ ...f, hdTu: v })} heightClass="h-9" className="w-full min-w-0" placeholder="Từ ngày" />
                  <span className="text-xs text-slate-400 font-medium shrink-0">đến</span>
                  <DateField value={f.hdDen} onChange={v => setF({ ...f, hdDen: v })} heightClass="h-9" className="w-full min-w-0" placeholder="Đến ngày" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1"><label className="text-xs font-semibold text-slate-600">Số serial</label>
                  <Input value={f.soSerial} onChange={e => setF({ ...f, soSerial: e.target.value })} placeholder="Để trống nếu viết tay" className="bg-white h-9 font-mono text-xs" /></div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1">
                    <label className="text-xs font-semibold text-slate-600">Ngày in sổ</label>
                    <div className="flex items-center gap-2 text-[11px]">
                      {f.ngayIn !== todayIso && (
                        <button type="button" onClick={() => setF({ ...f, ngayIn: todayIso })} className="text-blue-600 hover:underline">Hôm nay</button>
                      )}
                      {f.ngayIn && (
                        <button type="button" onClick={() => setF({ ...f, ngayIn: '' })} className="text-slate-400 hover:text-slate-600">Xóa</button>
                      )}
                    </div>
                  </div>
                  <DateField value={f.ngayIn} onChange={v => setF({ ...f, ngayIn: v })} heightClass="h-9" className="w-full" placeholder="DD/MM/YYYY" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setOpen(false)} disabled={busy} className="h-9">Hủy</Button>
              <Button onClick={doPrint} disabled={busy} className="h-9 gap-1.5"><Printer className="w-4 h-4" /> {busy ? 'Đang tạo…' : 'In sổ'}</Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
