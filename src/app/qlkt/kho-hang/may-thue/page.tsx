'use client'
import { Suspense, useSyncExternalStore } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { useAlerts } from '@/features/_shell/AlertsProvider'
import KhoMayThueTool from '@/features/kho-hang/KhoMayThueTool'
import MucMayThueTool from '@/features/kho-hang/MucMayThueTool'
import CanhBaoVatTuTab from '@/features/kho-hang/CanhBaoVatTuTab'
import { V2_BASE } from '@/lib/v2-nav'

type TabKey = 'may' | 'vat_tu' | 'canh_bao'

function KhoMayThueContent() {
  const { customers, inventory, committed } = useShared()
  const { user } = useSession()
  const alerts = useAlerts()
  const { notify, toastNode } = useToast()
  const searchParams = useSearchParams()
  const router = useRouter()
  const isAdmin = user?.role === 'admin'

  const rawTab = searchParams.get('tab')
  const tab: TabKey = rawTab === 'vat_tu' ? 'vat_tu' : rawTab === 'canh_bao' ? 'canh_bao' : 'may'

  const switchTab = (next: TabKey) => {
    const target = next === 'may' ? `${V2_BASE}/kho-hang/may-thue` : `${V2_BASE}/kho-hang/may-thue?tab=${next}`
    router.replace(target, { scroll: false })
  }

  const nhom = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return localStorage.getItem('soct_cbvt_nhom2') || 'muc'
      } catch {
        return 'muc'
      }
    },
    () => 'muc'
  )
  const canhBaoCount = alerts.mucSapHet.filter(
    (r: { trang_thai?: string; nhom?: string }) =>
      (!r.trang_thai || r.trang_thai === 'canh_bao') && (nhom === 'all' || (r.nhom || 'muc') === nhom)
  ).length

  const pill = (k: TabKey, label: string, badge = 0) => (
    <button
      type="button"
      onClick={() => switchTab(k)}
      className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap inline-flex items-center gap-1.5 border-b-2 ${
        tab === k ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
      }`}
    >
      {label}
      {badge > 0 && (
        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white t3 font-bold">
          {badge}
        </span>
      )}
    </button>
  )

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-20 bg-slate-200 -mx-2 px-2 flex gap-1 border-b border-slate-200 overflow-x-auto">
        {pill('may', 'Máy thuê')}
        {pill('vat_tu', 'Vật tư tiêu hao')}
        {pill('canh_bao', 'Cảnh báo vật tư', canhBaoCount)}
      </div>
      {tab === 'may' && <KhoMayThueTool showNotification={notify} />}
      {tab === 'vat_tu' && (
        <MucMayThueTool
          customers={customers}
          inventory={inventory}
          committed={committed}
          showNotification={notify}
          readOnly={!isAdmin}
        />
      )}
      {tab === 'canh_bao' && <CanhBaoVatTuTab showNotification={notify} />}
      {toastNode}
    </div>
  )
}

// Kho hàng › Kho máy thuê — 3 tab: Máy thuê · Vật tư tiêu hao · Cảnh báo vật tư.
export default function KhoMayThuePage() {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-slate-400">Đang tải…</div>}>
      <KhoMayThueContent />
    </Suspense>
  )
}
