'use client'
import { useState, useCallback } from 'react'
import { useToast } from '@/ui'
import { AdminGuard } from '@/features/he-thong/AdminGuard'
import { TroLyLogTool } from '@/features/he-thong/TroLyLogTool'
import { AliasTool } from '@/features/he-thong/AliasTool'

// Hệ thống › Trợ lý AI (chỉ admin) — gom 2 tab con: Nhật ký (log) + Biệt danh (cấu hình).
const TABS = [
  ['nhat_ky', 'Nhật ký'],
  ['biet_danh', 'Biệt danh'],
] as const

export default function TroLyAIPage() {
  const { notify, toastNode } = useToast()
  const [tab, setTab] = useState<'nhat_ky' | 'biet_danh'>('nhat_ky')
  const [aliasSeed, setAliasSeed] = useState<{ seq: number; keyword: string }>({ seq: 0, keyword: '' })

  const handleQuickAddAlias = useCallback((hint: string) => {
    setAliasSeed((prev) => ({ seq: prev.seq + 1, keyword: hint }))
    setTab('biet_danh')
  }, [])

  const switchTab = (next: 'nhat_ky' | 'biet_danh') => {
    if (next === 'biet_danh' && tab !== 'biet_danh') {
      setAliasSeed((prev) => ({ seq: prev.seq + 1, keyword: '' }))
    }
    setTab(next)
  }

  return (
    <AdminGuard>
      <div className="space-y-4">
        <div className="sticky top-0 z-20 bg-slate-200/95 backdrop-blur -mx-2 px-2 flex gap-1 border-b border-slate-200">
          {TABS.map(([k, label]) => {
            const on = tab === k
            return (
              <button
                key={k}
                type="button"
                onClick={() => switchTab(k)}
                className={`px-4 py-2 font-medium text-sm transition whitespace-nowrap border-b-2 ${
                  on
                    ? 'border-blue-600 text-blue-700 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            )
          })}
        </div>
        {tab === 'nhat_ky' && (
          <TroLyLogTool showNotification={notify} onQuickAddAlias={handleQuickAddAlias} />
        )}
        {tab === 'biet_danh' && (
          <AliasTool
            key={aliasSeed.seq}
            showNotification={notify}
            initialKeyword={aliasSeed.keyword}
          />
        )}
      </div>
      {toastNode}
    </AdminGuard>
  )
}
