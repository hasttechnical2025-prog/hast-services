import type { Metadata } from 'next'
import { MobileCounterView } from '@/features/counter-reader/MobileCounterView'

export const metadata: Metadata = {
  title: 'Quản lý dịch vụ · Counter Reader',
}

export const dynamic = 'force-dynamic'

export default function CounterMobilePage() {
  return <MobileCounterView />
}
