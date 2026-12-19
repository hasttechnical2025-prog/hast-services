'use client'
import { RouteErrorFallback } from '@/components/RouteErrorFallback'

export default function OfficeMobileError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteErrorFallback error={error} reset={reset} title="Ứng dụng quản lý gặp sự cố" />
}
