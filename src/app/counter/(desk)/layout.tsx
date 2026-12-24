import type { Metadata } from 'next'
import { CounterDeskLayout } from '@/features/counter-reader/CounterShell'

export const metadata: Metadata = {
  title: 'Quản lý dịch vụ · Counter Reader',
}

export default function CounterDeskGroupLayout({ children }: { children: React.ReactNode }) {
  return <CounterDeskLayout>{children}</CounterDeskLayout>
}
