'use client'
import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { normVi, useComboboxKeys } from '@/ui'

// Combobox CHỌN KHÁCH CỤM dùng chung (thay <select> ~900 cụm không tìm được).
// Gõ mã cụm / tên cụm để lọc; gợi ý qua portal (position:fixed) chống overflow cắt.
// Bàn phím theo useComboboxKeys (↓/↑ chọn, Tab chốt, KHÔNG Enter). Focus = prefill mã
// hiện tại + select-all để sửa trực tiếp (không phải gõ lại từ đầu).
export interface ClusterOpt {
  ma_khach_hang: string
  ten_khach_hang?: string | null
  so_may?: number | null
}

export function ClusterCombobox({
  clusters,
  value,
  onChange,
  allowEmpty = true,
  emptyLabel = '— Chưa gán cụm (khách lẻ) —',
  placeholder = 'Gõ mã / tên khách cụm để tìm…',
  heightClass = 'h-9',
  invalid = false,
}: {
  clusters: ClusterOpt[]
  value: string
  onChange: (ma_khach_cum: string) => void
  allowEmpty?: boolean
  emptyLabel?: string
  placeholder?: string
  heightClass?: string
  invalid?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [rect, setRect] = useState<DOMRect | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const updateRect = useCallback(() => { if (inputRef.current) setRect(inputRef.current.getBoundingClientRect()) }, [])
  useEffect(() => {
    if (!open) return
    updateRect()
    window.addEventListener('scroll', updateRect, true)
    window.addEventListener('resize', updateRect)
    return () => { window.removeEventListener('scroll', updateRect, true); window.removeEventListener('resize', updateRect) }
  }, [open, updateRect])

  const selected = clusters.find(c => c.ma_khach_hang === value)
  const selectedLabel = selected
    ? `${selected.ma_khach_hang} — ${selected.ten_khach_hang || ''}`
    : (value || (allowEmpty ? emptyLabel : ''))

  const q = normVi(query.trim())
  const tokens = q.split(/\s+/).filter(Boolean)
  const results = (tokens.length === 0
    ? clusters.slice(0, 50)
    : clusters.filter(c => {
        const hay = normVi(`${c.ma_khach_hang} ${c.ten_khach_hang || ''}`)
        return tokens.every(t => hay.includes(t))
      }).slice(0, 50)
  )

  const pick = (c: ClusterOpt) => { onChange(c.ma_khach_hang); setQuery(''); setOpen(false) }
  const { activeIndex, setActiveIndex, onKeyDown, listRef } = useComboboxKeys({ open, results, onSelect: pick })

  return (
    <>
      <input
        ref={inputRef}
        className={`flex ${heightClass} w-full px-2.5 py-1 rounded-md border text-xs focus:ring-2 focus:ring-blue-500 outline-none bg-white ${invalid ? 'border-red-300' : 'border-slate-300'} ${!selected && value === '' && allowEmpty && !open ? 'text-slate-500' : 'text-slate-800'}`}
        placeholder={placeholder}
        value={open ? query : selectedLabel}
        onFocus={() => { setOpen(true); setQuery(selected ? String(selected.ma_khach_hang) : ''); requestAnimationFrame(() => inputRef.current?.select()) }}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
        onKeyDown={onKeyDown}
      />
      {open && rect && createPortal(
        <div ref={listRef} style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, width: rect.width, zIndex: 100 }} className="max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg">
          {allowEmpty && (
            <button type="button" onMouseDown={(e) => { e.preventDefault(); onChange(''); setQuery(''); setOpen(false) }} className="w-full text-left px-3 py-2 text-sm text-slate-500 italic hover:bg-slate-50 border-b border-slate-100">
              {emptyLabel}
            </button>
          )}
          {results.length === 0 ? (
            <div className="px-3 py-2 text-sm text-slate-400">Không tìm thấy khách cụm khớp.</div>
          ) : results.map((c, idx) => (
            <button type="button" key={c.ma_khach_hang} data-cbi={idx} onMouseEnter={() => setActiveIndex(idx)} onMouseDown={(e) => { e.preventDefault(); onChange(c.ma_khach_hang); setQuery(''); setOpen(false) }}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-blue-50 flex items-center gap-2 border-b border-slate-50 last:border-0 ${idx === activeIndex ? 'bg-blue-100' : c.ma_khach_hang === value ? 'bg-blue-50' : ''}`}>
              <span className="font-mono font-medium text-slate-700 shrink-0">{c.ma_khach_hang}</span>
              <span className="text-slate-600 truncate flex-1">{c.ten_khach_hang}</span>
              {c.so_may != null && <span className="t3 text-slate-400 shrink-0">{c.so_may} máy</span>}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  )
}
