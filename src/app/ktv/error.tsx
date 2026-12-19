'use client'
import { RouteErrorFallback } from '@/components/RouteErrorFallback'

export default function KtvError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteErrorFallback error={error} reset={reset} title="Ứng dụng KTV gặp sự cố" />
}
