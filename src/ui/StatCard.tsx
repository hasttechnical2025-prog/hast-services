import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'

// Dải KPI ngang siêu gọn (Phương án A) — dùng chung toàn app (~42px, giảm >50% chiều cao so với card cũ)
// để dành tối đa không gian cho danh sách dữ liệu bên dưới.
export type StatTone = 'blue' | 'amber' | 'indigo' | 'emerald' | 'rose' | 'slate'

const TINT: Record<StatTone, { num: string; ic: string }> = {
  blue: { num: 'text-blue-600', ic: 'text-blue-600 bg-blue-50' },
  amber: { num: 'text-amber-600', ic: 'text-amber-600 bg-amber-50' },
  indigo: { num: 'text-indigo-600', ic: 'text-indigo-600 bg-indigo-50' },
  emerald: { num: 'text-emerald-700', ic: 'text-emerald-600 bg-emerald-50' },
  rose: { num: 'text-rose-600', ic: 'text-rose-600 bg-rose-50' },
  slate: { num: 'text-slate-700', ic: 'text-slate-500 bg-slate-100' },
}

export function StatCard({ label, value, sub, tone = 'blue', icon: Icon, onClick, active }: {
  label: string
  value: React.ReactNode
  sub?: string
  tone?: StatTone
  icon?: LucideIcon
  onClick?: () => void
  active?: boolean
}) {
  const t = TINT[tone]
  const cls = cn(
    'flex-1 min-w-[165px] px-3 py-2 flex items-center gap-2.5 text-left transition-colors',
    onClick && 'cursor-pointer hover:bg-slate-50',
    active && 'bg-blue-50/70 ring-1 ring-inset ring-blue-300'
  )
  const content = (
    <>
      {Icon && (
        <div className={cn('w-7 h-7 rounded-md flex items-center justify-center shrink-0', t.ic)}>
          <Icon className="w-3.5 h-3.5" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[10.5px] font-medium text-slate-500 uppercase tracking-wide truncate leading-tight">
          {label}
        </div>
        <div className="flex items-baseline gap-1.5 mt-0.5 min-w-0">
          <span className={cn('text-base font-bold tracking-tight leading-none whitespace-nowrap', t.num)}>
            {value}
          </span>
          {sub && (
            <span className="text-[11px] text-slate-400 truncate leading-tight" title={sub}>
              · {sub}
            </span>
          )}
        </div>
      </div>
    </>
  )
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {content}
      </button>
    )
  }
  return <div className={cls}>{content}</div>
}

export function StatRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-lg border border-slate-200/80 shadow-xs flex flex-wrap sm:flex-nowrap divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden">
      {children}
    </div>
  )
}
