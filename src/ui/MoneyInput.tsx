'use client'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { fmtMoneyDec, parseDecMoney } from './format'

// Ô nhập TIỀN cho phép THẬP PHÂN (đơn giá chưa VAT thường lẻ). Gõ được cả ',' lẫn '.':
//  • focus  -> hiện chuỗi thô đang gõ (không format, không chặn dấu thập phân)
//  • blur    -> format nhóm nghìn + thập phân ','
// Ra NGOÀI qua onChange là chuỗi CANONICAL ('' nếu trống, hoặc số dấu chấm thập phân vd "2166666.67")
// để parseFloat/Number ở nơi lưu dùng trực tiếp. Cập nhật onChange NGAY mỗi phím (thành tiền live +
// không mất giá trị nếu chưa blur), chỉ đổi cách HIỂN THỊ khi blur.
export function MoneyInput({ value, onChange, placeholder = '0', className, maxDecimals = 2 }: {
  value: string | number | null | undefined
  onChange: (v: string) => void
  placeholder?: string
  className?: string
  maxDecimals?: number
}) {
  const [focused, setFocused] = useState(false)
  const [raw, setRaw] = useState('')
  const canon = value === null || value === undefined ? '' : String(value)
  return (
    <input
      inputMode="decimal"
      placeholder={placeholder}
      className={cn('w-full h-9 px-2 text-sm rounded-md border border-slate-200 bg-white outline-none focus:border-blue-500 text-right', className)}
      value={focused ? raw : fmtMoneyDec(canon, maxDecimals)}
      onFocus={() => { setRaw(canon === '' ? '' : fmtMoneyDec(canon, maxDecimals)); setFocused(true) }}
      onChange={e => {
        const r = e.target.value.replace(/[^\d.,]/g, '')
        setRaw(r)
        const n = parseDecMoney(r)
        onChange(n === null ? '' : String(n))
      }}
      onBlur={() => setFocused(false)}
    />
  )
}
