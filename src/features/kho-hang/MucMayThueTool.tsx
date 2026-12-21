'use client'
// Vật tư tiêu hao máy thuê: gán Mực/Trống theo model + định lượng + counter.
// Tự fetch mucMap qua /api/admin/muc-may-thue; dữ liệu customers/inventory/committed lấy từ useShared.
import { useState, useEffect, useCallback, useMemo } from 'react'
import { Droplets, AlertTriangle, Save, Trash2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { SearchInput, ClearFilters, normVi } from '@/ui'
import { useConfirm } from '@/components/ConfirmDialog'
import { MaterialCombobox } from '@/features/giao-viec/MaterialCombobox'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { KHO_TOPIC, DATA_EVENT } from '@/lib/realtime'

interface CustomerLike {
  loai_hd?: string | null
  model?: string | null
}

interface InventoryLike {
  ma_hang: string
  ten_hang?: string | null
  ton_kho?: number | null
  ngung_su_dung?: boolean | null
  model?: string | null
}

interface MucMapRow {
  id: string
  model_may: string
  ma_hang: string
  dinh_luong: number | null
  dinh_luong_dau: number | null
  loai: string | null
  nhom: string | null
}

const LOAI_LABEL: Record<string, string> = { bw: 'BW', mau: 'Màu', tong: 'Tổng' }

function MucRow({
  r,
  inv,
  kd,
  busy,
  onSave,
  onRemove,
  readOnly,
}: {
  r: MucMapRow
  inv: InventoryLike | undefined
  kd: number
  busy: boolean
  readOnly?: boolean
  onSave: (id: string, dinh_luong: string, loai: string, nhom: string, dinh_luong_dau: string) => void
  onRemove: (r: MucMapRow) => void
}) {
  const [dl, setDl] = useState<string>(r.dinh_luong != null ? String(r.dinh_luong) : '')
  const [dlDau, setDlDau] = useState<string>(r.dinh_luong_dau != null ? String(r.dinh_luong_dau) : '')
  const [loai, setLoai] = useState<string>(r.loai || 'bw')
  const [nhom, setNhom] = useState<string>(r.nhom || 'muc')

  const origDl = r.dinh_luong != null ? String(r.dinh_luong) : ''
  const origDlDau = r.dinh_luong_dau != null ? String(r.dinh_luong_dau) : ''
  const origLoai = r.loai || 'bw'
  const origNhom = r.nhom || 'muc'
  const dirty = dl !== origDl || dlDau !== origDlDau || loai !== origLoai || nhom !== origNhom

  if (readOnly) {
    const groupTrong = origNhom === 'trong'
    return (
      <div
        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
          kd <= 0
            ? 'bg-red-50/60 border-red-200'
            : groupTrong
              ? 'bg-violet-50/70 border-violet-200'
              : 'bg-slate-50 border-slate-200'
        }`}
      >
        <span className="font-mono t2 font-bold text-slate-800 shrink-0">{r.ma_hang}</span>
        <span className="text-slate-600 truncate min-w-0 flex-1" title={inv?.ten_hang || ''}>
          {inv?.ten_hang || '—'}
        </span>
        <span className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          <span
            className={`t3 px-1.5 py-0.5 rounded-full border ${
              groupTrong ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-blue-50 text-blue-700 border-blue-200'
            }`}
          >
            {groupTrong ? 'Trống' : 'Mực'}
          </span>
          <span className="text-slate-600 whitespace-nowrap" title="Định lượng: số trang/hộp vật tư thay">
            {r.dinh_luong ? (
              `${Number(r.dinh_luong).toLocaleString('vi-VN')} tr/hộp`
            ) : (
              <span className="text-amber-600 italic">chưa có định lượng</span>
            )}
          </span>
          {r.dinh_luong_dau ? (
            <span className="t2 text-amber-700 whitespace-nowrap" title="Dung lượng hộp theo máy (factory) lắp lúc lắp máy">
              (hộp máy {Number(r.dinh_luong_dau).toLocaleString('vi-VN')})
            </span>
          ) : null}
          <span
            className="t3 px-1.5 py-0.5 rounded-full border bg-slate-100 text-slate-600 border-slate-200"
            title="Counter tính theo"
          >
            {LOAI_LABEL[origLoai] || 'BW'}
          </span>
          <span
            className={`inline-flex items-center gap-1 whitespace-nowrap t2 ${kd <= 0 ? 'text-red-600 font-medium' : 'text-slate-500'}`}
            title="Số lượng còn dùng được = tồn kho − đang giữ"
          >
            {kd <= 0 && <AlertTriangle className="w-3 h-3" />}
            Có sẵn {kd}
          </span>
        </span>
      </div>
    )
  }

  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs flex-wrap sm:flex-nowrap ${
        kd <= 0
          ? 'bg-red-50/60 border-red-200'
          : nhom === 'trong'
            ? 'bg-violet-50/70 border-violet-200'
            : 'bg-slate-50 border-slate-200'
      }`}
    >
      <span className="font-mono t2 font-bold text-slate-800 shrink-0">{r.ma_hang}</span>
      <span className="text-slate-600 truncate min-w-0 flex-1" title={inv?.ten_hang || ''}>
        {inv?.ten_hang || '—'}
      </span>
      <span
        className={`inline-flex items-center gap-1 shrink-0 whitespace-nowrap t2 ${kd <= 0 ? 'text-red-600 font-medium' : 'text-slate-400'}`}
        title="Số lượng còn dùng được = tồn kho − đang giữ"
      >
        {kd <= 0 && <AlertTriangle className="w-3 h-3" />}
        Có sẵn {kd}
      </span>
      <span className="flex items-center gap-1.5 shrink-0">
        <select
          value={nhom}
          onChange={e => setNhom(e.target.value)}
          title="Nhóm vật tư"
          className="h-7 rounded-md border border-slate-300 bg-white px-1.5 text-xs"
        >
          <option value="muc">Mực</option>
          <option value="trong">Trống</option>
        </select>
        <Input
          value={dl ? Number(dl).toLocaleString('vi-VN') : ''}
          onChange={e => setDl(e.target.value.replace(/\D/g, ''))}
          placeholder="Định lượng"
          title="Số trang/hộp mực thay (nhà SX)"
          className={`h-7 w-24 text-right text-xs bg-white ${!dl ? 'border-amber-300' : ''}`}
          inputMode="numeric"
        />
        <Input
          value={dlDau ? Number(dlDau).toLocaleString('vi-VN') : ''}
          onChange={e => setDlDau(e.target.value.replace(/\D/g, ''))}
          placeholder="Hộp theo máy"
          title="Dung lượng HỘP THEO MÁY lắp lúc lắp máy (factory) — để trống = dùng như Định lượng"
          className="h-7 w-24 text-right text-xs bg-amber-50/60 border-amber-200"
          inputMode="numeric"
        />
        <select
          value={loai}
          onChange={e => setLoai(e.target.value)}
          title="Counter tính theo"
          className="h-7 rounded-md border border-slate-300 bg-white px-1.5 text-xs"
        >
          <option value="bw">BW</option>
          <option value="mau">Màu</option>
          <option value="tong">Tổng</option>
        </select>
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={() => onSave(r.id, dl, loai, nhom, dlDau)}
          aria-label={`Lưu định lượng ${r.ma_hang}`}
          title={dirty ? 'Lưu định lượng dòng này' : 'Chưa có thay đổi'}
          className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition ${
            dirty
              ? 'border-blue-200 bg-blue-600 text-white hover:bg-blue-700'
              : 'border-slate-200 bg-white text-slate-300 cursor-not-allowed'
          }`}
        >
          <Save className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onRemove(r)}
          aria-label={`Xóa ${r.ma_hang} khỏi ${r.model_may}`}
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:bg-red-50 hover:border-red-200 transition disabled:opacity-50"
          title="Bỏ vật tư khỏi model này"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </span>
    </div>
  )
}

export default function MucMayThueTool({
  customers,
  inventory,
  committed,
  showNotification,
  readOnly,
}: {
  customers: CustomerLike[]
  inventory: InventoryLike[]
  committed: Record<string, number>
  showNotification: (t: 'success' | 'error', m: string) => void
  readOnly?: boolean
}) {
  const { confirm, confirmNode } = useConfirm()
  const [q, setQ] = useState('')
  const [fFilter, setFFilter] = useState<'all' | 'chua_gan' | 'chua_dl' | 'thieu_ton'>('all')
  const [busy, setBusy] = useState(false)
  const [mucMap, setMucMap] = useState<MucMapRow[]>([])

  const fetchMucMap = useCallback(() => {
    fetch('/api/admin/muc-may-thue')
      .then(r => (r.ok ? r.json() : { data: [] }))
      .then((d: { data?: MucMapRow[]; items?: MucMapRow[] } | MucMapRow[]) => {
        setMucMap(Array.isArray(d) ? d : (d.data || d.items || []))
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/muc-may-thue')
      .then(r => (r.ok ? r.json() : { data: [] }))
      .then((d: { data?: MucMapRow[]; items?: MucMapRow[] } | MucMapRow[]) => {
        if (!cancelled) setMucMap(Array.isArray(d) ? d : (d.data || d.items || []))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  useRealtimeRefetch(KHO_TOPIC, DATA_EVENT, fetchMucMap, true, 0, undefined, 45000)

  const invByMa = useMemo(() => {
    const map = new Map<string, InventoryLike>()
    for (const it of inventory) map.set(it.ma_hang, it)
    return map
  }, [inventory])

  // Model máy thuê/CPC (distinct) + số máy.
  const models = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of customers) {
      if (['Máy thuê', 'Máy CPC'].includes(String(c.loai_hd || '').trim()) && c.model && String(c.model).trim()) {
        const k = String(c.model).trim()
        m.set(k, (m.get(k) || 0) + 1)
      }
    }
    return [...m.entries()].map(([model, so]) => ({ model, so })).sort((a, b) => a.model.localeCompare(b.model, 'vi'))
  }, [customers])

  const rowsByModel = useMemo(() => {
    const map = new Map<string, MucMapRow[]>()
    for (const r of mucMap) {
      const arr = map.get(r.model_may)
      if (arr) arr.push(r)
      else map.set(r.model_may, [r])
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => String(a.nhom || 'muc').localeCompare(String(b.nhom || 'muc')) || String(a.ma_hang).localeCompare(String(b.ma_hang)))
    }
    return map
  }, [mucMap])

  const filterCounts = useMemo(() => {
    let chuaGan = 0
    let chuaDl = 0
    let thieuTon = 0
    for (const { model } of models) {
      const rows = rowsByModel.get(model) || []
      if (rows.length === 0) chuaGan++
      if (rows.some(r => !r.dinh_luong || r.dinh_luong <= 0)) chuaDl++
      if (rows.some(r => {
        const inv = invByMa.get(r.ma_hang)
        const kd = (Number(inv?.ton_kho) || 0) - (committed[r.ma_hang] || 0)
        return kd <= 0
      })) thieuTon++
    }
    return { chuaGan, chuaDl, thieuTon }
  }, [models, rowsByModel, invByMa, committed])

  const shown = useMemo(() => {
    const kw = normVi(q)
    return models.filter(({ model }) => {
      const rows = rowsByModel.get(model) || []
      if (fFilter === 'chua_gan' && rows.length > 0) return false
      if (fFilter === 'chua_dl' && !rows.some(r => !r.dinh_luong || r.dinh_luong <= 0)) return false
      if (fFilter === 'thieu_ton') {
        const hasLow = rows.some(r => {
          const inv = invByMa.get(r.ma_hang)
          const kd = (Number(inv?.ton_kho) || 0) - (committed[r.ma_hang] || 0)
          return kd <= 0
        })
        if (!hasLow) return false
      }
      if (!kw) return true
      if (normVi(model).includes(kw)) return true
      return rows.some(r => {
        const inv = invByMa.get(r.ma_hang)
        return normVi(`${r.ma_hang} ${inv?.ten_hang || ''}`).includes(kw)
      })
    })
  }, [models, rowsByModel, fFilter, q, invByMa, committed])

  const addMuc = async (model: string, ma_hang: string) => {
    if (!ma_hang) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/muc-may-thue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_may: model, ma_hang }),
      })
      if (res.ok) {
        showNotification('success', `Đã gán ${ma_hang} cho ${model}.`)
        fetchMucMap()
      } else {
        const j = (await res.json()) as { error?: string }
        showNotification('error', j.error || 'Không thêm được')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setBusy(false)
    }
  }

  const removeMuc = async (row: MucMapRow) => {
    const ok = await confirm(
      `Xóa mã ${row.ma_hang} khỏi model ${row.model_may}?\nHệ thống sẽ ngừng cảnh báo định lượng cho vật tư này.`,
      { confirmLabel: 'Xóa', danger: true },
    )
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/muc-may-thue?id=' + encodeURIComponent(row.id), { method: 'DELETE' })
      if (res.ok) {
        showNotification('success', `Đã bỏ ${row.ma_hang} khỏi ${row.model_may}.`)
        fetchMucMap()
      } else {
        showNotification('error', 'Không xóa được')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setBusy(false)
    }
  }

  const saveYield = async (id: string, dinh_luong: string, loai: string, nhom: string, dinh_luong_dau: string) => {
    setBusy(true)
    try {
      const res = await fetch('/api/admin/muc-may-thue', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, dinh_luong, loai, nhom, dinh_luong_dau }),
      })
      if (res.ok) {
        showNotification('success', 'Đã lưu định lượng vật tư.')
        fetchMucMap()
      } else {
        const j = (await res.json()) as { error?: string }
        showNotification('error', j.error || 'Lỗi lưu')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {confirmNode}

      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5 shadow-xs">
        <p className="t2 text-slate-500 flex items-start gap-1.5">
          <Droplets className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          {readOnly ? (
            <span>
              Định mức vật tư tiêu hao (<span className="font-medium text-slate-700">Mực/Trống</span>) theo từng model máy thuê — định lượng (trang/hộp), counter theo (BW/Màu/Tổng) và tồn khả dụng. <span className="italic">Chỉ xem.</span>
            </span>
          ) : (
            <span>
              Gán mã vật tư (<span className="font-medium text-slate-700">Mực/Trống</span>) cho từng model + định lượng (trang/hộp) &amp; counter theo (BW/Màu/Tổng) để cảnh báo sắp cần thay. Khả dụng ≤ 0 → chuông cảnh báo tồn. <span className="italic">Trống đen máy màu → Tổng; trống màu → Màu; máy đen trắng → BW.</span>
            </span>
          )}
        </p>

        <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-100">
          <SearchInput value={q} onChange={setQ} placeholder="Tìm model máy / mã / tên vật tư…" className="w-full sm:w-64" />
          <select
            value={fFilter}
            onChange={e => setFFilter(e.target.value as typeof fFilter)}
            className="h-9 rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="all">Tất cả model ({models.length})</option>
            <option value="chua_gan">Chưa gán vật tư ({filterCounts.chuaGan})</option>
            <option value="chua_dl">Chưa có định lượng ({filterCounts.chuaDl})</option>
            <option value="thieu_ton">Tồn khả dụng ≤ 0 ({filterCounts.thieuTon})</option>
          </select>
          <ClearFilters show={!!q || fFilter !== 'all'} onClear={() => { setQ(''); setFFilter('all') }} />
          <span className="ml-auto t2 text-slate-400">
            Hiển thị {shown.length} / {models.length} model
          </span>
        </div>
      </div>

      <div className="space-y-2">
        {shown.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-400">
            {models.length === 0 ? 'Chưa có model máy thuê/CPC nào.' : 'Không có model nào khớp bộ lọc.'}
          </div>
        ) : shown.map(({ model, so }) => {
          const rows = rowsByModel.get(model) || []
          return (
            <div key={model} className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-semibold text-slate-800">{model}</span>
                <span className="t2 text-slate-500">{so} máy</span>
              </div>
              <div className="space-y-1.5 mb-2">
                {rows.length === 0 ? (
                  <span className="text-xs text-slate-400 italic">Chưa gán vật tư</span>
                ) : rows.map(r => {
                  const inv = invByMa.get(r.ma_hang)
                  const kd = (Number(inv?.ton_kho) || 0) - (committed[r.ma_hang] || 0)
                  const rowKey = `${r.id}-${r.dinh_luong ?? ''}-${r.dinh_luong_dau ?? ''}-${r.loai ?? ''}-${r.nhom ?? ''}`
                  return (
                    <MucRow
                      key={rowKey}
                      r={r}
                      inv={inv}
                      kd={kd}
                      busy={busy}
                      onSave={saveYield}
                      onRemove={removeMuc}
                      readOnly={readOnly}
                    />
                  )
                })}
              </div>
              {!readOnly && (
                <div className="max-w-md">
                  <MaterialCombobox inventory={inventory} value="" onChange={ma => void addMuc(model, ma)} committed={committed} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
