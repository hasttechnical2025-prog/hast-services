'use client'
import { useState, useCallback } from 'react'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { DatHangTool } from '@/features/kho-hang/DatHangTool'
import type { DatHangLine } from '@/features/kho-hang/useDatHangCart'

// Tra cứu Đơn hàng (kthc) — mượn lại DatHangTool ở chế độ readOnly: chỉ xem danh sách đơn +
// lọc + xuất, không thao tác ghi. Server chỉ mở GET /api/admin/dat-hang cho kthc.
// KHÔNG dùng giỏ hàng chung (useDatHangCart) / canh-bao-ton — tab Tạo đơn bị ẩn nên không cần.
export default function TraCuuDonHangPage() {
  const { inventory, committed, dmOptions, refetchInventory } = useShared()
  const { user } = useSession()
  const { notify, toastNode } = useToast()
  const [lines, setLines] = useState<DatHangLine[]>([])

  const onUpdateSuccess = useCallback(() => { refetchInventory() }, [refetchInventory])

  return (
    <>
      <DatHangTool
        inventory={inventory}
        committed={committed}
        nhaCungCapOptions={dmOptions('nha_cung_cap')}
        hangOptions={dmOptions('hang', ['Konica', 'Fuji', 'Khác'])}
        onUpdateSuccess={onUpdateSuccess}
        showNotification={notify}
        currentUserRole={user?.role || ''}
        lines={lines}
        setLines={setLines}
        readOnly
      />
      {toastNode}
    </>
  )
}
