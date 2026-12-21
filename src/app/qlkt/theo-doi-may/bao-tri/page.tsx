'use client'
import { Suspense } from 'react'
import { useToast, BoxLoading } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { BaoTriTool } from '@/features/bao-tri/BaoTriTool'

// Theo dõi máy › Bảo trì — port nguyên BaoTriTool (dán counter + 5 tab cháu + in Sổ theo dõi).
// Gọi lại API cũ /api/admin/bao-tri.
export default function BaoTriPage() {
  const { customers, refetchCustomers } = useShared()
  const { user, subSubVisible } = useSession()
  const { notify, toastNode } = useToast()
  return (
    <>
      <Suspense fallback={<BoxLoading label="Đang tải bảo trì..." />}>
        <BaoTriTool
          customers={customers}
          role={user?.role}
          showNotification={notify}
          onCustomersChanged={refetchCustomers}
          canSub={(g) => subSubVisible('theo_doi_may', 'bao_tri', g)}
        />
      </Suspense>
      {toastNode}
    </>
  )
}
