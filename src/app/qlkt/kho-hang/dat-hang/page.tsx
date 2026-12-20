'use client'
import { useState, useCallback, useEffect } from 'react'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { DatHangTool, type CanhBaoGroup } from '@/features/kho-hang/DatHangTool'
import { useDatHangCart } from '@/features/kho-hang/useDatHangCart'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { KHO_TOPIC, DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'

// Kho hàng › Đặt hàng — giỏ hàng dùng chung Thống kê nhập (useDatHangCart).
export default function DatHangPage() {
  const { inventory, committed, dmOptions, refetchInventory } = useShared()
  const { user } = useSession()
  const { notify, toastNode } = useToast()
  const { lines, setLines } = useDatHangCart()
  const [canhBao, setCanhBao] = useState<CanhBaoGroup[]>([])

  const refetchCanhBao = useCallback(() => {
    fetch('/api/admin/canh-bao-ton')
      .then(r => r.ok ? r.json() : { items: [] })
      .then(j => setCanhBao(j.items || []))
      .catch(() => {})
  }, [])

  useEffect(() => { refetchCanhBao() }, [refetchCanhBao])
  useRealtimeRefetch([KHO_TOPIC, DATHANG_TOPIC], DATA_EVENT, refetchCanhBao, !!user, 0, undefined, 45000)

  const onUpdateSuccess = useCallback(() => {
    refetchInventory()
    refetchCanhBao()
  }, [refetchInventory, refetchCanhBao])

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
        canhBao={canhBao}
      />
      {toastNode}
    </>
  )
}
