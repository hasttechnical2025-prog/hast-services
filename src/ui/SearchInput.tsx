'use client'
import { useEffect, useRef, useState } from 'react'
import { Search, X, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

// Ô tìm kiếm CHUẨN CHUNG — debounce + để trang tự lọc không dấu (dùng normVi từ ui/format).
// Trả raw query; việc so khớp không dấu do nơi dùng (normVi) đảm nhiệm.
// `icon`: đổi icon dẫn (mặc định Search) khi cần phân biệt nhiều ô lọc cạnh nhau (vd Hash cho
// "số phiếu", Boxes cho "vật tư") — vẫn giữ 1 kiểu dáng chung.
export function SearchInput({ value, onChange, placeholder = 'Tìm…', debounceMs = 200, className, inputClassName, icon: Icon = Search }: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  debounceMs?: number
  className?: string
  inputClassName?: string
  icon?: LucideIcon
}) {
  const [local, setLocal] = useState(value)
  // Nhớ giá trị MÌNH vừa phát ra (onChange) để KHÔNG tự dội lại: khi debounce commit, cha đổi `value`
  // đúng bằng chuỗi này -> effect dưới BỎ QUA, không setLocal -> không kéo ô về, không nuốt ký tự
  // người dùng vừa gõ tiếp. Chỉ đồng bộ xuống khi `value` đổi THẬT từ ngoài (nút Xóa lọc, reset…).
  const lastEmitted = useRef(value)
  useEffect(() => { if (value !== lastEmitted.current) { lastEmitted.current = value; setLocal(value) } }, [value])
  useEffect(() => {
    const t = setTimeout(() => { if (local !== value) { lastEmitted.current = local; onChange(local) } }, debounceMs)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local])

  return (
    <div className={cn('relative', className)}>
      <Icon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={local}
        placeholder={placeholder}
        onChange={(e) => setLocal(e.target.value)}
        className={cn(
          'w-full h-9 pl-9 pr-7 text-xs rounded-md border border-slate-300 bg-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none',
          inputClassName
        )}
      />
      {local && (
        <button
          type="button"
          onClick={() => { lastEmitted.current = ''; setLocal(''); onChange('') }}
          aria-label="Xóa tìm kiếm"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}
