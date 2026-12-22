'use client'

// Module Billing Máy thuê / CPC — 3 tab gọn:
//   1. Chốt counter          (nhập chỉ số, lưu hàng loạt, ước tính, lập Word & đẩy Kanban nhanh)
//   2. Bảng kê & Đẩy HĐ      (card HĐ khung 1 chạm + tạo & quản lý bảng kê + đẩy Kanban)
//   3. Danh sách máy & HĐ khung (đơn giá từng máy + hợp đồng khung)
// (Cảnh báo vật tư & Vật tư tiêu hao đã chuyển về Kho hàng › Kho máy thuê.)
import { useState, useEffect, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import MonthField from '@/components/MonthField'
import { defaultBillingMonthVN } from '@/lib/thue-cpc'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { THUECPC_TOPIC } from '@/lib/realtime'
import { V2_BASE } from '@/lib/v2-nav'
import { useSession } from '@/features/_shell/SessionProvider'
import { useAlerts } from '@/features/_shell/AlertsProvider'
import CounterTab from './thue-cpc/CounterTab'
import BangKeTab from './thue-cpc/BangKeTab'
import DonGiaKhungTab from './thue-cpc/DonGiaKhungTab'
import type { Notify } from './thue-cpc/types'

type SubKey = 'counter' | 'bang_ke' | 'don_gia'

function resolveTabParam(raw: string | null): SubKey | null {
  if (raw === 'counter' || raw === 'bang_ke' || raw === 'don_gia') return raw
  if (raw === 'danh_sach' || raw === 'khung') return 'don_gia'
  return null
}

export default function ThueCpcModule({
  showNotification,
  canSub,
}: {
  showNotification: Notify
  canSub?: (g: string) => boolean
}) {
  const canS = canSub || (() => true)
  const { config } = useSession()
  const alerts = useAlerts()
  const searchParams = useSearchParams()
  const router = useRouter()

  // Đọc cấu hình trực tiếp từ SessionProvider (không gọi thừa /api/admin/cau-hinh)
  const chuyenKyNgay = Math.max(1, Math.min(28, parseInt(config?.counter_chuyen_ky_ngay || '20', 10) || 20))
  const baoTruocNgay = Math.max(0, Math.min(30, parseInt(config?.counter_bao_truoc_ngay || '3', 10) || 3))

  // Chuyển hướng bookmark cũ (?tab=canh_bao_muc hoặc ?tab=vat_tu) sang Kho hàng › Kho máy thuê
  const rawParam = searchParams.get('tab')
  useEffect(() => {
    if (rawParam === 'canh_bao_muc') {
      router.replace(`${V2_BASE}/kho-hang/may-thue?tab=canh_bao`)
    } else if (rawParam === 'vat_tu') {
      router.replace(`${V2_BASE}/kho-hang/may-thue?tab=vat_tu`)
    }
  }, [rawParam, router])

  const [sub, setSub] = useState<SubKey>(() => resolveTabParam(rawParam) ?? 'counter')
  const [counterThang, setCounterThang] = useState<string>(() => defaultBillingMonthVN(chuyenKyNgay))
  const [thangTouched, setThangTouched] = useState(false)
  const [liveDueCount, setLiveDueCount] = useState<number | null>(null)
  const [refreshVer, setRefreshVer] = useState(0)

  const handleThangChange = useCallback((v: string) => {
    setThangTouched(true)
    setCounterThang(v)
  }, [])

  // Tab đang mở lấy `sub` làm nguồn chân lý (click đổi ngay, không phụ thuộc router.replace).
  // Đồng bộ NGƯỢC từ URL khi URL đổi từ bên ngoài (bấm chuông) — mẫu "điều chỉnh state khi prop
  // đổi" ngay trong render của React (react.dev/learn/you-might-not-need-an-effect).
  const [prevRaw, setPrevRaw] = useState(rawParam)
  if (rawParam !== prevRaw) {
    setPrevRaw(rawParam)
    const p = resolveTabParam(rawParam)
    if (p && p !== sub) setSub(p)
  }

  const switchTab = (next: SubKey) => {
    setSub(next)
    const target = next === 'counter' ? `${V2_BASE}/tai-chinh/thue-cpc` : `${V2_BASE}/tai-chinh/thue-cpc?tab=${next}`
    router.replace(target, { scroll: false })
  }

  useRealtimeRefetch(THUECPC_TOPIC, 'changed', () => setRefreshVer(v => v + 1))

  const allTabs: [SubKey, string, boolean][] = [
    ['counter', 'Chốt counter', canS('counter')],
    ['bang_ke', 'Bảng kê & Đẩy HĐ', canS('bang_ke')],
    ['don_gia', 'Danh sách máy & HĐ khung', canS('don_gia')],
  ]
  const tabs = allTabs.filter(([, , ok]) => ok)
  const active: SubKey = tabs.some(([k]) => k === sub) ? sub : tabs[0]?.[0] ?? 'counter'

  // Khi chưa tự đổi kỳ, lấy mặc định theo counter_chuyen_ky_ngay; khi đã tự chọn giữ nguyên
  const activeThang = thangTouched ? counterThang : defaultBillingMonthVN(chuyenKyNgay)
  // Badge tab Chốt counter: dùng giá trị live từ CounterTab, fallback alerts.counterDueList (0 fetch thừa)
  const dueCount = liveDueCount ?? alerts.counterDueList.length

  return (
    <div className="space-y-4">
      <div className="sticky top-[calc(var(--head-h)+2.5rem)] z-10 pt-1 pb-0 bg-slate-200">
        <div className="flex items-center gap-2 border-b border-slate-200 w-full">
          <div className="flex gap-1 overflow-x-auto">
            {tabs.map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => switchTab(k)}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap inline-flex items-center gap-1.5 border-b-2 ${
                  active === k ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {l}
                {k === 'counter' && dueCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white t3 font-bold">
                    {dueCount}
                  </span>
                )}
              </button>
            ))}
          </div>
          {(active === 'counter' || active === 'bang_ke') && (
            <label className="ml-auto flex items-center gap-1.5 text-xs font-medium text-slate-600 shrink-0 pb-1.5 pr-0.5">
              <span>Kỳ</span>
              <MonthField value={activeThang} onChange={handleThangChange} className="h-8 w-36 text-xs" />
            </label>
          )}
        </div>
      </div>

      {active === 'counter' && (
        <CounterTab
          showNotification={showNotification}
          thang={activeThang}
          chuyenKyNgay={chuyenKyNgay}
          baoTruocNgay={baoTruocNgay}
          onDueCount={setLiveDueCount}
          refreshVer={refreshVer}
        />
      )}
      {active === 'bang_ke' && (
        <BangKeTab
          showNotification={showNotification}
          thang={activeThang}
          refreshVer={refreshVer}
        />
      )}
      {active === 'don_gia' && <DonGiaKhungTab showNotification={showNotification} />}
    </div>
  )
}
