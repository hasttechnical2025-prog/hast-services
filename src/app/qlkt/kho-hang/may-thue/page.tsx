'use client'
import { useState, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import KhoMayThueTool from '@/features/kho-hang/KhoMayThueTool'
import MucMayThueTool from '@/features/kho-hang/MucMayThueTool'
import { V2_BASE } from '@/lib/v2-nav'

function KhoMayThueContent() {
  const { customers, inventory, committed } = useShared()
  const { user } = useSession()
  const { notify, toastNode } = useToast()
  const searchParams = useSearchParams()
  const router = useRouter()
  const isAdmin = user?.role === 'admin'

  const urlTab = searchParams.get('tab') === 'vat_tu' ? 'vat_tu' : 'may'
  const [localTab, setLocalTab] = useState<'may' | 'vat_tu' | null>(null)
  const tab = localTab ?? urlTab

  const switchTab = (next: 'may' | 'vat_tu') => {
    setLocalTab(next)
    const target = next === 'vat_tu' ? `${V2_BASE}/kho-hang/may-thue?tab=vat_tu` : `${V2_BASE}/kho-hang/may-thue`
    router.replace(target, { scroll: false })
  }

  const pill = (k: 'may' | 'vat_tu', label: string) => (
    <button
      type="button"
      onClick={() => switchTab(k)}
      className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
        tab === k ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="space-y-3">
      <div className="sticky top-0 z-20 bg-slate-200 -mx-2 px-2 flex gap-1 border-b border-slate-200">
        {pill('may', 'Máy thuê')}
        {pill('vat_tu', 'Vật tư tiêu hao')}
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
      {toastNode}
    </div>
  )
}

// Kho hàng › Kho máy thuê — 2 tab: Máy thuê (biên bản Techbot) · Vật tư tiêu hao (Admin sửa, role khác chỉ xem).
export default function KhoMayThuePage() {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-slate-400">Đang tải…</div>}>
      <KhoMayThueContent />
    </Suspense>
  )
}
