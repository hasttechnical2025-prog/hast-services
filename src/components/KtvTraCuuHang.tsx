'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Image as ImageIcon, Loader2, Package, Search, X, AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { compressImageForUpload } from '@/lib/image-resize'

type KhoRow = {
  ma_hang: string
  ten_hang: string
  model: string
  hang: string
  ton_kho: number
  dang_giu: number
  kha_dung: number
  ngung_su_dung: boolean
  ma_thay_the: string
}

export default function KtvTraCuuHang({
  notify,
}: {
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<KhoRow[]>([])
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)
  const notifyRef = useRef(notify)
  useEffect(() => { notifyRef.current = notify })

  const doSearch = useCallback(async (kw: string) => {
    const trimmed = kw.trim()
    if (!trimmed) {
      setRows([])
      setSearched(false)
      return
    }
    const my = ++seqRef.current
    setLoading(true)
    try {
      const res = await fetch(`/api/ktv/tra-cuu-hang?q=${encodeURIComponent(trimmed)}`)
      const j = await res.json().catch(() => ({}))
      if (my !== seqRef.current) return
      if (!res.ok) {
        notifyRef.current('error', j.error || 'Không tra cứu được hàng hóa')
        setRows([])
      } else {
        setRows(j.data || [])
      }
      setSearched(true)
    } catch {
      if (my === seqRef.current) notifyRef.current('error', 'Lỗi kết nối máy chủ')
    } finally {
      if (my === seqRef.current) setLoading(false)
    }
  }, [])

  const updateQuery = (next: string) => {
    setQuery(next)
    if (!next.trim()) {
      seqRef.current++
      setRows([])
      setSearched(false)
      setLoading(false)
    }
  }

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) return
    const t = setTimeout(() => { void doSearch(trimmed) }, 350)
    return () => clearTimeout(t)
  }, [query, doSearch])

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0]
    e.target.value = ''
    if (!rawFile) return
    setScanning(true)
    try {
      const file = await compressImageForUpload(rawFile)
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kind', 'part')
      const res = await fetch('/api/ktv/doc-tem', { method: 'POST', body: fd })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify('error', j.error || 'Không đọc được ảnh tem')
        return
      }
      const code = j.data?.code
      if (!code) {
        notify('error', j.data?.note || 'Chưa đọc rõ mã hàng trên tem. Thử chụp gần và rõ hơn.')
        return
      }
      setQuery(code)
      notify('success', `Đã đọc mã: ${code}`)
    } catch {
      notify('error', 'Lỗi kết nối khi đọc ảnh tem')
    } finally {
      setScanning(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5 shadow-2xs">
        <div>
          <h3 className="font-bold text-slate-800 text-sm">Tra cứu hàng hóa</h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Gõ mã hàng, tên, model (VD: <span className="font-mono">TN225</span>, <span className="font-mono">mực 368e</span>) hoặc chụp ảnh tem linh kiện.
          </p>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={query}
            onChange={(e) => updateQuery(e.target.value)}
            placeholder="Nhập mã, tên, model, mã tương đương..."
            className="h-10 pl-8 pr-8 text-sm bg-white"
          />
          {query && (
            <button
              type="button"
              onClick={() => updateQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
              aria-label="Xóa từ khóa"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => cameraRef.current?.click()}
            disabled={scanning}
            className="h-9 gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
            <span className="text-xs font-semibold">Chụp ảnh tem</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => galleryRef.current?.click()}
            disabled={scanning}
            className="h-9 gap-1.5 border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            <ImageIcon className="w-4 h-4 text-slate-600" />
            <span className="text-xs font-semibold">Chọn ảnh có sẵn</span>
          </Button>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhoto}
            className="hidden"
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            onChange={handlePhoto}
            className="hidden"
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {scanning
              ? 'Đang đọc mã từ ảnh tem...'
              : loading
                ? 'Đang tra cứu tồn kho...'
                : searched
                  ? `Tìm thấy ${rows.length} kết quả${rows.length >= 30 ? ' (hiển thị 30 đầu)' : ''}`
                  : 'Tồn kho đồng bộ trực tiếp theo thời gian thực'}
          </span>
          {query.trim() && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void doSearch(query)}
              disabled={loading}
              className="h-7 px-2.5 text-[11px] gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} /> Tìm lại
            </Button>
          )}
        </div>
      </div>

      {searched && !loading && rows.length === 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center space-y-1">
          <Package className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-600">Không tìm thấy vật tư phù hợp</p>
          <p className="text-xs text-slate-400">Thử gõ ngắn hơn (VD chỉ mã máy hoặc phần đầu mã hàng).</p>
        </div>
      )}

      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((r) => {
            const conHang = r.kha_dung > 0
            const altCodes = r.ma_thay_the
              ? r.ma_thay_the.split(',').map(s => s.trim()).filter(Boolean)
              : []
            return (
              <div
                key={r.ma_hang}
                className={`bg-white rounded-xl border p-3.5 space-y-2 shadow-2xs ${
                  r.ngung_su_dung ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-sm text-slate-900">{r.ma_hang}</span>
                      {r.ngung_su_dung && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">
                          <AlertTriangle className="w-2.5 h-2.5" /> Ngưng dùng
                        </span>
                      )}
                    </div>
                    <p className={`text-xs mt-0.5 leading-snug ${r.ngung_su_dung ? 'line-through text-slate-400' : 'text-slate-700 font-medium'}`}>
                      {r.ten_hang || '—'}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block text-xs font-bold px-2 py-0.5 rounded-full border ${
                        conHang
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-600 border-rose-200'
                      }`}
                    >
                      {conHang ? `Khả dụng: ${r.kha_dung.toLocaleString('vi-VN')}` : 'Hết hàng'}
                    </span>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Tồn: <b className="text-slate-700">{r.ton_kho.toLocaleString('vi-VN')}</b>
                      {r.dang_giu > 0 && (
                        <span> · Giữ: <b className="text-amber-600">{r.dang_giu.toLocaleString('vi-VN')}</b></span>
                      )}
                    </div>
                  </div>
                </div>

                {(r.hang || r.model) && (
                  <div className="text-[11px] text-slate-500 border-t border-slate-100 pt-1.5">
                    {[r.hang, r.model].filter(Boolean).join(' · ')}
                  </div>
                )}

                {altCodes.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="text-[11px] text-slate-400">Mã tương đương:</span>
                    {altCodes.map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setQuery(code)}
                        className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
