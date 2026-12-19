'use client'
import { RouteErrorFallback } from '@/components/RouteErrorFallback'

export default function QlktError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteErrorFallback error={error} reset={reset} title="Màn hình văn phòng gặp sự cố" />
}
