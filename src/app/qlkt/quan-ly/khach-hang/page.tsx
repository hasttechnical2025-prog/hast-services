'use client'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { useToast, fmtDate, BoxLoading } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { CustomerListTool } from '@/features/quan-ly/CustomerListTool'
import { KhachCumTool } from '@/features/quan-ly/KhachCumTool'
import { ExcelTool, type ExcelCol } from '@/features/kho-hang/ExcelTool'
import { fmtThang, parseThangBaoTri, formatThangBaoTri, LOAI_HD_BAO_TRI } from '@/lib/bao-tri'

// Cột bảo trì mà bulk import KHÔNG ghi đè cho máy HĐBT/MF (giữ mirror từ Hợp đồng) -> bỏ khỏi diff để không báo đổi ảo.
const BAO_TRI_KEYS = ['ngay_het_han_hdbt', 'thang_bao_tri', 'bat_dau_tu_thang', 'tam_dung_tu_thang', 'tam_dung_den_thang', 'ghi_chu_bao_tri']

// Quản lý › Khách hàng — gộp "Điểm máy" (CustomerListTool + Excel) và "Khách cụm" (KhachCumTool)
// vào 1 mục, 2 tab con sticky. Gating từng tab theo quyền khach_hang / khach_cum.
function parseDDMMYYYY(s: string): string | null {
  const m = (s || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

function parseMMYYYY(s: string): string | null {
  const m = String(s || '').trim().match(/^(\d{1,2})\/(\d{4})$/)
  return m ? `${m[2]}-${String(Number(m[1])).padStart(2, '0')}` : null
}

const EXCEL_COLS: ExcelCol[] = [
  { header: 'Mã máy', key: 'ma_may' },
  { header: 'Serial', key: 'serial' },
  { header: 'Tên khách hàng', key: 'ten_khach_hang' },
  { header: 'Địa chỉ', key: 'dia_chi' },
  { header: 'Nơi đặt máy', key: 'vi_tri_dat_may' },
  { header: 'Mã số thuế', key: 'ma_so_thue' },
  { header: 'Email nhận HĐ', key: 'email_ke_toan' },
  { header: 'Mã khách cụm', key: 'ma_khach_cum' },
  { header: 'Model', key: 'model' },
  { header: 'Hãng', key: 'hang' },
  { header: 'Km', key: 'km_mac_dinh', parse: (s) => s ? (parseFloat(s.replace(',', '.')) || 0) : null },
  { header: 'Loại HĐ', key: 'loai_hd' },
  { header: 'Ngày hết hạn HĐBT', key: 'ngay_het_han_hdbt', toCsv: (v) => v ? fmtDate(v) : '', parse: (s) => parseDDMMYYYY(s) },
  { header: 'Tháng bảo trì', key: 'thang_bao_tri', toCsv: (v) => v || '', parse: (s) => formatThangBaoTri(parseThangBaoTri(String(s || '').replace(/[^\d,]/g, ''))) || null },
  { header: 'Bắt đầu từ tháng', key: 'bat_dau_tu_thang', toCsv: (v) => fmtThang(v), parse: (s) => parseMMYYYY(s) },
  { header: 'Tạm dừng từ tháng', key: 'tam_dung_tu_thang', toCsv: (v) => fmtThang(v), parse: (s) => parseMMYYYY(s) },
  { header: 'Ghi chú bảo trì', key: 'ghi_chu_bao_tri' },
]

function KhachHangContent() {
  const { customers, dmOptions, refetchCustomers, loading } = useShared()
  const { user, config, subVisible } = useSession()
  const { notify, toastNode } = useToast()
  const searchParams = useSearchParams()

  const isAdmin = user?.role === 'admin'
  const canDiemMay = subVisible('quan_ly', 'khach_hang')
  const canCum = subVisible('quan_ly', 'khach_cum')
  const tabs = [
    ...(canDiemMay ? [{ slug: 'diem-may', label: 'Điểm máy' }] : []),
    ...(canCum ? [{ slug: 'khach-cum', label: 'Khách cụm' }] : []),
  ]

  // Đồng bộ theo ?tab= (deep-link từ chuông "Công nợ chưa gán khách cụm" → Khách cụm, kể cả khi đang đứng trên trang).
  const tabParam = searchParams.get('tab')
  const [tabOverride, setTabOverride] = useState<{ param: string | null; slug: string } | null>(null)
  const urlTab = tabParam === 'khach-cum' || tabParam === 'diem-may' ? tabParam : (tabs[0]?.slug || 'diem-may')
  const rawTab = tabOverride && tabOverride.param === tabParam ? tabOverride.slug : urlTab
  const active = tabs.some(t => t.slug === rawTab) ? rawTab : (tabs[0]?.slug || 'diem-may')
  const setTab = (slug: string) => setTabOverride({ param: tabParam, slug })

  const hdbtCanhBaoThang = parseInt(config?.hdbt_canh_bao_thang || '2', 10) || 2
  const loaiHdOptions = dmOptions('loai_hd', ['HĐBT', 'MF'])
  const hangOptions = dmOptions('hang', ['Konica', 'Fuji', 'Khác'])

  // Nạp mã cụm hợp lệ để validate import phía client (server vẫn validate lại).
  const [validCum, setValidCum] = useState<Set<string>>(new Set())
  useEffect(() => {
    let ok = true
    fetch('/api/admin/khach-cum?lite=1').then(r => r.ok ? r.json() : null)
      .then((j: { data?: { ma_khach_hang: string }[] } | null) => { if (ok && j?.data) setValidCum(new Set(j.data.map(c => c.ma_khach_hang))) })
      .catch(() => {})
    return () => { ok = false }
  }, [])

  // Validate từng dòng import: HĐBT/MF bắt buộc cụm + cụm phải tồn tại (required ma_may/tên/địa chỉ do ExcelTool lo).
  const validateCustomerRow = useCallback((r: Record<string, unknown>): string[] => {
    const errs: string[] = []
    const loai = String(r.loai_hd ?? '').trim()
    const cum = String(r.ma_khach_cum ?? '').trim()
    if (LOAI_HD_BAO_TRI.includes(loai) && !cum) errs.push('HĐBT/MF cần Mã khách cụm')
    if (cum && validCum.size > 0 && !validCum.has(cum)) errs.push(`Cụm "${cum}" chưa tồn tại`)
    return errs
  }, [validCum])

  const ignoreDiffCustomer = useCallback((row: Record<string, unknown>, existing: Record<string, unknown> | undefined): string[] => {
    const nextLoai = String(row.loai_hd ?? existing?.loai_hd ?? '').trim()
    const curLoai = String(existing?.loai_hd ?? '').trim()
    return (LOAI_HD_BAO_TRI.includes(nextLoai) || LOAI_HD_BAO_TRI.includes(curLoai)) ? BAO_TRI_KEYS : []
  }, [])

  return (
    <div className="space-y-4">
      {/* Thanh tab con STICKY kiểu UNDERLINE (chuẩn chung v2). */}
      {tabs.length > 1 && (
        <div className="sticky top-0 z-20 -mx-2 px-2 pt-1 bg-slate-200/95 backdrop-blur flex gap-1 border-b border-slate-200">
          {tabs.map(t => {
            const on = t.slug === active
            return (
              <button
                key={t.slug}
                onClick={() => setTab(t.slug)}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${on ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {t.label}
              </button>
            )
          })}
        </div>
      )}

      {active === 'diem-may' && canDiemMay && (loading && customers.length === 0 ? (
        <BoxLoading label="Đang tải khách hàng..." />
      ) : (
        <div className="space-y-6">
          <CustomerListTool
            customers={customers}
            loaiHdOptions={loaiHdOptions}
            hangOptions={hangOptions}
            hdbtCanhBaoThang={hdbtCanhBaoThang}
            onUpdateSuccess={refetchCustomers}
            showNotification={notify}
            isAdmin={isAdmin}
          />
          <div className="border border-slate-200 rounded-lg p-6 bg-white">
            <h3 className="text-lg font-semibold text-slate-700 mb-2">
              {isAdmin ? 'Nhập / Xuất khách hàng (Excel)' : 'Xuất danh sách khách hàng (Excel)'}
            </h3>
            {isAdmin ? (
              <p className="text-sm text-slate-500 mb-4">
                Import <b>cập nhật theo Mã máy</b> — không xóa khách cũ, giữ nguyên lịch sử. Với máy <b>HĐBT / MF</b>, import tự động <b>giữ nguyên</b> ngày hết hạn &amp; lịch bảo trì đang quản lý tại <b>Theo dõi máy › Bảo trì</b>.<br />
                <b>Cột:</b> Mã máy | Serial | Tên khách hàng | Địa chỉ | Nơi đặt máy | Mã số thuế | Email nhận HĐ | Mã khách cụm | Model | Hãng | Km | Loại HĐ | Ngày hết hạn HĐBT (DD/MM/YYYY) | Tháng bảo trì | Bắt đầu từ tháng (MM/YYYY) | Tạm dừng từ tháng (MM/YYYY) | Ghi chú bảo trì.<br />
                <span className="text-xs text-slate-400"><b>Km</b> trống = tự tính từ địa chỉ. File mẫu cũ thiếu cột tùy chọn vẫn nhập an toàn, không ghi đè dữ liệu hiện có.</span>
              </p>
            ) : (
              <p className="text-sm text-slate-500 mb-4">
                Xuất toàn bộ danh sách điểm máy (gồm Mã máy, Serial, Tên, Địa chỉ, Nơi đặt máy, MST, Email nhận HĐ, Mã khách cụm, Model, Hãng, Km, Loại HĐ &amp; lịch bảo trì) ra file Excel.
              </p>
            )}
            <ExcelTool
              rows={customers}
              filename="khach-hang"
              endpoint="/api/admin/khach-hang/bulk"
              payloadKey="customers"
              unit="khách hàng"
              requiredKeys={['ma_may', 'ten_khach_hang', 'dia_chi']}
              columns={EXCEL_COLS}
              onSuccess={refetchCustomers}
              showNotification={notify}
              exportLabel="Xuất DS khách hàng"
              canImport={isAdmin}
              matchKey="ma_may"
              validateRow={validateCustomerRow}
              ignoreDiffKeys={ignoreDiffCustomer}
            />
          </div>
        </div>
      ))}

      {active === 'khach-cum' && canCum && (
        <KhachCumTool
          customers={customers}
          onUpdateSuccess={refetchCustomers}
          showNotification={notify}
          currentUserRole={user?.role || ''}
        />
      )}

      {toastNode}
    </div>
  )
}

export default function KhachHangPage() {
  return (
    <Suspense fallback={<BoxLoading label="Đang tải khách hàng..." />}>
      <KhachHangContent />
    </Suspense>
  )
}
