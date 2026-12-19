'use client'
import { useEffect } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function RouteErrorFallback({
  error,
  reset,
  title = 'Đã xảy ra lỗi hiển thị',
}: {
  error: Error & { digest?: string }
  reset: () => void
  title?: string
}) {
  useEffect(() => {
    console.error('Route error boundary:', error)
  }, [error])

  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4 bg-slate-50">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm text-center space-y-4">
        <div className="mx-auto w-11 h-11 rounded-full bg-red-50 text-red-500 flex items-center justify-center">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500">
            Màn hình này vừa gặp sự cố tạm thời. Dữ liệu đã lưu không bị ảnh hưởng — bạn hãy bấm Thử lại hoặc tải lại trang.
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-slate-400">Mã lỗi: {error.digest}</p>
          )}
        </div>
        <div className="flex items-center justify-center gap-2 pt-1">
          <Button type="button" onClick={() => reset()} className="gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Thử lại
          </Button>
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            Tải lại trang
          </Button>
        </div>
      </div>
    </div>
  )
}
