'use client'
import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { NhapHangThangTool, type CanhBaoItem } from '@/features/kho-hang/NhapHangThangTool'
import { useDatHangCart } from '@/features/kho-hang/useDatHangCart'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { KHO_TOPIC, DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { V2_BASE } from '@/lib/v2-nav'

// Kho hàng › Thống kê nhập — panel Cảnh báo tồn + Thống kê nhập theo tháng.
export default function ThongKeNhapPage() {
  const { dmOptions } = useShared()
  const { subVisible } = useSession()
  const { notify, toastNode } = useToast()
  const router = useRouter()
  const { lines, addToCart } = useDatHangCart()
  const [canhBao, setCanhBao] = useState<CanhBaoItem[]>([])

  const canDatHang = subVisible('kho_hang', 'dat_hang')

  const refetchCanhBao = useCallback(() => {
    fetch('/api/admin/canh-bao-ton')
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((j: { items?: CanhBaoItem[] }) => setCanhBao(j.items || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/canh-bao-ton')
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then((j: { items?: CanhBaoItem[] }) => {
        if (!cancelled) setCanhBao(j.items || [])
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useRealtimeRefetch([KHO_TOPIC, DATHANG_TOPIC], DATA_EVENT, refetchCanhBao, true, 0, undefined, 45000)

  const onAddToCart = useCallback((items: { ma_hang: string; sl_dat: string }[], redirect?: boolean) => {
    addToCart(items)
    if (redirect) router.push(`${V2_BASE}/kho-hang/dat-hang`)
  }, [addToCart, router])

  return (
    <>
      <NhapHangThangTool
        showNotification={notify}
        canhBao={canhBao}
        refetchCanhBao={refetchCanhBao}
        hangOptions={dmOptions('hang', ['Konica', 'Fuji', 'Khác'])}
        cartCount={canDatHang ? lines.length : undefined}
        onAddToCart={canDatHang ? onAddToCart : undefined}
        onGoToCart={canDatHang ? () => router.push(`${V2_BASE}/kho-hang/dat-hang`) : undefined}
      />
      {toastNode}
    </>
  )
}
