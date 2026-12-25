'use client'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { fmtMoneyDec, parseDecMoney } from './format'

function roundTo(n: number, maxDecimals: number): number {
  const factor = Math.pow(10, Math.max(0, maxDecimals))
  return Math.round(n * factor) / factor
}

// Chuỗi dễ gõ khi focus (không chèn dấu '.' phân tách nghìn để tránh nhầm 400.000 -> 400, dùng ',' cho thập phân).
function toEditableDec(canon: string, maxDecimals: number): string {
  const n = Number(canon)
  if (!Number.isFinite(n)) return ''
  const r = roundTo(n, maxDecimals)
  return String(r).replace('.', ',')
}

// Ô nhập TIỀN cho phép THẬP PHÂN (đơn giá chưa VAT thường lẻ, chuẩn tối đa 3 chữ số thập phân). Gõ được cả ',' lẫn '.':
//  • focus  -> hiện số phẳng dùng ',' thập phân (không chèn '.' nghìn -> không bao giờ hiểu nhầm 400.000 thành 400)
//  • blur   -> format nhóm nghìn '.' + thập phân ','
// Ra NGOÀI qua onChange là chuỗi CANONICAL ('' nếu trống, hoặc số dấu chấm thập phân vd "2166666.667")
// đã làm tròn theo `maxDecimals` để parseFloat/Number ở nơi lưu dùng trực tiếp.
export function MoneyInput({ value, onChange, placeholder = '0', className, maxDecimals = 3, disabled = false }: {
  value: string | number | null | undefined
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  maxDecimals?: number
  disabled?: boolean
}) {
  const [focused, setFocused] = useState(false)
  const [raw, setRaw] = useState('')
  const canon = value === null || value === undefined ? '' : String(value)
  return (
    <input
      inputMode="decimal"
      placeholder={placeholder}
      disabled={disabled}
      className={cn(
        'w-full h-9 px-2 text-sm rounded-md border border-slate-200 bg-white outline-none focus:border-blue-500 text-right',
        disabled && 'bg-slate-100 text-slate-400 cursor-not-allowed',
        className
      )}
      value={focused ? raw : fmtMoneyDec(canon, maxDecimals)}
      onFocus={() => { if (disabled) return; setRaw(canon === '' ? '' : toEditableDec(canon, maxDecimals)); setFocused(true) }}
      onChange={e => {
        if (disabled) return
        const r = e.target.value.replace(/[^\d.,]/g, '')
        setRaw(r)
        const n = parseDecMoney(r)
        onChange(n === null ? '' : String(roundTo(n, maxDecimals)))
      }}
      onBlur={() => setFocused(false)}
    />
  )
}
