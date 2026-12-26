'use client'
import { useMemo, useState, useRef, useEffect } from 'react'
import { Plus, PenSquare, Trash2, ChevronUp, ChevronDown, Lock, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ConfirmDialog'
import { SearchInput, compareVi } from '@/ui'
import type { DanhMucItem } from '@/features/_shell/SharedDataProvider'
import { DANH_MUC_NHOMS, isSystemDanhMucValue } from '@/lib/danh-muc-validate'

export function DanhMucTool({
  danhMuc,
  onUpdateSuccess,
  showNotification,
}: {
  danhMuc: DanhMucItem[]
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const [nhom, setNhom] = useState<string>('loai_cong_viec')
  const [newVal, setNewVal] = useState('')
  const [editId, setEditId] = useState<string | null>(null)
  const [editVal, setEditVal] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'hidden'>('all')
  const [sortCol, setSortCol] = useState<'thu_tu' | 'gia_tri' | 'active'>('thu_tu')
  const [sortAsc, setSortAsc] = useState(true)
  const [adding, setAdding] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Lưu thứ tự lạc quan theo từng nhóm để đổi tab không ghi đè hoặc làm rớt debounce nhóm cũ.
  const [orderOverrides, setOrderOverrides] = useState<Record<string, string[]>>({})
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const pendingRef = useRef<Map<string, string[]>>(new Map())

  // Flush mọi thay đổi thứ tự còn pending khi rời trang (unmount)
  useEffect(() => {
    const timers = timersRef.current
    const pending = pendingRef.current
    return () => {
      timers.forEach((t) => clearTimeout(t))
      timers.clear()
      pending.forEach((ids) => {
        if (ids.length > 0) {
          fetch('/api/admin/danh-muc', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids }),
            keepalive: true,
          }).catch(() => {})
        }
      })
      pending.clear()
    }
  }, [])

  const countByNhom = useMemo(() => {
    const map: Record<string, { active: number; total: number }> = {}
    for (const d of danhMuc) {
      const cur = map[d.nhom] || { active: 0, total: 0 }
      cur.total += 1
      if (d.active) cur.active += 1
      map[d.nhom] = cur
    }
    return map
  }, [danhMuc])

  const activeDef = useMemo(
    () => DANH_MUC_NHOMS.find((n) => n.key === nhom) || DANH_MUC_NHOMS[0],
    [nhom]
  )

  const groupItems = useMemo(() => {
    const base = danhMuc.filter((d) => d.nhom === nhom)
    const override = orderOverrides[nhom]
    if (override && override.length > 0) {
      const pos = new Map(override.map((id, i) => [id, i]))
      return [...base].sort((a, b) => {
        const pa = pos.get(a.id) ?? 999999
        const pb = pos.get(b.id) ?? 999999
        return pa !== pb ? pa - pb : a.thu_tu - b.thu_tu
      })
    }
    return [...base].sort((a, b) => a.thu_tu - b.thu_tu || a.gia_tri.localeCompare(b.gia_tri, 'vi'))
  }, [danhMuc, nhom, orderOverrides])

  const hasFilter = Boolean(search.trim() || statusFilter !== 'all' || sortCol !== 'thu_tu')

  const toggleSort = (c: 'gia_tri' | 'active') => {
    if (sortCol !== c) { setSortCol(c); setSortAsc(true) }
    else if (sortAsc) { setSortAsc(false) }
    else { setSortCol('thu_tu'); setSortAsc(true) }
  }

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = groupItems.filter((it) => {
      if (statusFilter === 'active' && !it.active) return false
      if (statusFilter === 'hidden' && it.active) return false
      if (q && !it.gia_tri.toLowerCase().includes(q)) return false
      return true
    })
    if (sortCol === 'thu_tu') return base
    return [...base].sort((a, b) => {
      const cmp = sortCol === 'gia_tri'
        ? compareVi(a.gia_tri, b.gia_tri)
        : (a.active ? 1 : 0) - (b.active ? 1 : 0)
      return sortAsc ? cmp : -cmp
    })
  }, [groupItems, search, statusFilter, sortCol, sortAsc])

  const call = async (method: string, body?: Record<string, unknown>, qs = ''): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/danh-muc' + qs, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        onUpdateSuccess()
        return true
      }
      showNotification('error', j.error || 'Thao tác không thành công.')
      return false
    } catch {
      showNotification('error', 'Lỗi kết nối!')
      return false
    }
  }

  const addVal = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const clean = newVal.trim()
    if (!clean || adding) return
    setAdding(true)
    try {
      if (await call('POST', { nhom, gia_tri: clean })) {
        setNewVal('')
        showNotification('success', 'Đã thêm giá trị.')
      }
    } finally {
      setAdding(false)
    }
  }

  const saveEdit = async () => {
    const clean = editVal.trim()
    if (!editId || !clean || busyId) return
    setBusyId(editId)
    try {
      if (await call('PUT', { id: editId, gia_tri: clean })) {
        setEditId(null)
        showNotification('success', 'Đã cập nhật giá trị.')
      }
    } finally {
      setBusyId(null)
    }
  }

  const toggleActive = async (it: DanhMucItem) => {
    if (busyId) return
    setBusyId(it.id)
    try {
      if (await call('PUT', { id: it.id, active: !it.active })) {
        showNotification('success', it.active ? `Đã ẩn "${it.gia_tri}".` : `Đã bật lại "${it.gia_tri}".`)
      }
    } finally {
      setBusyId(null)
    }
  }

  const deleteItem = async (it: DanhMucItem) => {
    if (busyId || isSystemDanhMucValue(it.nhom, it.gia_tri)) return
    const ok = await confirm(
      `Xóa giá trị "${it.gia_tri}" khỏi nhóm "${activeDef.label}"? Các bản ghi cũ đã lưu giá trị này không bị sửa, nhưng giá trị sẽ biến mất khỏi dropdown. Nếu chỉ muốn tạm ngưng chọn mới, nên dùng nút "Đã ẩn".`,
      { confirmLabel: 'Xóa', danger: true }
    )
    if (!ok) return
    setBusyId(it.id)
    try {
      if (await call('DELETE', undefined, `?id=${encodeURIComponent(it.id)}`)) {
        if (editId === it.id) setEditId(null)
        showNotification('success', `Đã xóa "${it.gia_tri}".`)
      }
    } finally {
      setBusyId(null)
    }
  }

  const moveItem = (index: number, dir: -1 | 1) => {
    if (hasFilter) return
    const target = index + dir
    if (target < 0 || target >= groupItems.length) return

    const groupKey = nhom
    const ids = groupItems.map((i) => i.id)
    ;[ids[index], ids[target]] = [ids[target], ids[index]]

    setOrderOverrides((prev) => ({ ...prev, [groupKey]: ids }))
    pendingRef.current.set(groupKey, ids)

    const existingTimer = timersRef.current.get(groupKey)
    if (existingTimer) clearTimeout(existingTimer)

    const timer = setTimeout(async () => {
      timersRef.current.delete(groupKey)
      const toSave = pendingRef.current.get(groupKey)
      pendingRef.current.delete(groupKey)
      if (!toSave) return
      try {
        const res = await fetch('/api/admin/danh-muc', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: toSave }),
        })
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string }
          showNotification('error', j.error || 'Lỗi lưu thứ tự.')
          setOrderOverrides((prev) => {
            const next = { ...prev }
            delete next[groupKey]
            return next
          })
          onUpdateSuccess()
        } else {
          onUpdateSuccess()
          setOrderOverrides((prev) => {
            if (prev[groupKey] !== toSave) return prev
            const next = { ...prev }
            delete next[groupKey]
            return next
          })
        }
      } catch {
        showNotification('error', 'Lỗi kết nối!')
        setOrderOverrides((prev) => {
          const next = { ...prev }
          delete next[groupKey]
          return next
        })
        onUpdateSuccess()
      }
    }, 450)

    timersRef.current.set(groupKey, timer)
  }

  const switchGroup = (nextKey: string) => {
    setNhom(nextKey)
    setEditId(null)
    setSearch('')
    setStatusFilter('all')
    setSortCol('thu_tu')
    setSortAsc(true)
  }

  return (
    <div className="space-y-4">
      {/* Thanh tab gạch chân dính đầu trang — đồng nhất chuẩn v2 */}
      <div className="sticky top-0 z-10 -mx-1 px-1 bg-slate-100/95 backdrop-blur border-b border-slate-200">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {DANH_MUC_NHOMS.map((n) => {
            const c = countByNhom[n.key] || { active: 0, total: 0 }
            const isSel = nhom === n.key
            return (
              <button
                key={n.key}
                type="button"
                onClick={() => switchGroup(n.key)}
                className={`px-3 py-2.5 text-xs whitespace-nowrap border-b-2 transition flex items-center gap-1.5 ${
                  isSel
                    ? 'border-blue-600 text-blue-700 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300 font-medium'
                }`}
              >
                <span>{n.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold tabular-nums ${
                    isSel ? 'bg-blue-100 text-blue-700' : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  {c.total}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="border border-slate-200 rounded-lg p-5 bg-white space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-base font-semibold text-slate-800">{activeDef.label}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{activeDef.desc}</p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-md px-2.5 py-1.5">
            <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span>
              Chọn <b>Đã ẩn</b> để giữ lịch sử bản ghi cũ; đổi tên chỉ áp dụng cho bản ghi tạo mới.
            </span>
          </div>
        </div>

        {/* Hàng Thêm mới + Tìm kiếm & Lọc */}
        <div className="flex flex-col sm:flex-row gap-2">
          <form onSubmit={addVal} className="flex gap-2 flex-1">
            <Input
              placeholder={`Thêm vào "${activeDef.label}"…`}
              className="bg-white h-9 text-xs"
              value={newVal}
              onChange={(e) => setNewVal(e.target.value)}
              disabled={adding}
            />
            <Button type="submit" disabled={adding || !newVal.trim()} className="h-9 text-xs gap-1 shrink-0">
              <Plus className="w-4 h-4" /> {adding ? 'Đang thêm…' : 'Thêm'}
            </Button>
          </form>

          <div className="flex items-center gap-2 shrink-0">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Lọc nhanh…"
              className="w-44"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'hidden')}
              aria-label="Lọc theo trạng thái"
              className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700 focus-visible:outline-none focus-visible:border-blue-500"
            >
              <option value="all">Tất cả ({groupItems.length})</option>
              <option value="active">Đang dùng ({groupItems.filter((i) => i.active).length})</option>
              <option value="hidden">Đã ẩn ({groupItems.filter((i) => !i.active).length})</option>
            </select>
          </div>
        </div>

        <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
          <div className="max-h-[520px] overflow-y-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide sticky top-0 border-b border-slate-200 z-[1] select-none">
                <tr>
                  <th
                    onClick={() => toggleSort('gia_tri')}
                    className={`px-4 py-2 font-semibold cursor-pointer hover:bg-slate-100 ${sortCol === 'gia_tri' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      Giá trị
                      {sortCol === 'gia_tri' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                    </span>
                  </th>
                  <th
                    onClick={() => toggleSort('active')}
                    className={`px-4 py-2 font-semibold text-center w-32 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${sortCol === 'active' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      Trạng thái
                      {sortCol === 'active' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                    </span>
                  </th>
                  <th className="px-4 py-2 font-semibold text-right w-44 whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleItems.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-10 text-center text-slate-400 text-sm">
                      {hasFilter
                        ? 'Không tìm thấy giá trị khớp bộ lọc.'
                        : 'Nhóm này chưa có giá trị. Thêm ở ô phía trên.'}
                    </td>
                  </tr>
                ) : (
                  visibleItems.map((it, idx) => {
                    const isSys = isSystemDanhMucValue(it.nhom, it.gia_tri)
                    const rowBusy = busyId === it.id
                    return (
                      <tr key={it.id} className={`hover:bg-slate-50 ${it.active ? '' : 'opacity-55'}`}>
                        <td className="px-4 py-2">
                          {editId === it.id ? (
                            <div className="flex gap-2 items-center">
                              <Input
                                autoFocus
                                value={editVal}
                                onChange={(e) => setEditVal(e.target.value)}
                                disabled={rowBusy}
                                className="h-8 bg-white text-xs"
                              />
                              <Button
                                type="button"
                                onClick={saveEdit}
                                disabled={rowBusy || !editVal.trim() || editVal.trim() === it.gia_tri.trim()}
                                className="h-8 text-xs px-3"
                              >
                                Lưu
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setEditId(null)}
                                disabled={rowBusy}
                                className="h-8 text-xs px-3"
                              >
                                Hủy
                              </Button>
                            </div>
                          ) : (
                            <span className="flex items-center gap-2">
                              <span className="text-slate-300 text-xs tabular-nums w-5 shrink-0 text-right">
                                {idx + 1}
                              </span>
                              <span className="font-medium text-slate-800">{it.gia_tri}</span>
                              {isSys && (
                                <span
                                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200"
                                  title="Giá trị hệ thống gắn với logic tự động — khóa đổi tên và xóa"
                                >
                                  <Lock className="w-2.5 h-2.5" /> Hệ thống
                                </span>
                              )}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => toggleActive(it)}
                            disabled={rowBusy}
                            title={it.active ? 'Bấm để ẩn khỏi dropdown' : 'Bấm để bật lại trên dropdown'}
                            className={`inline-block whitespace-nowrap px-2.5 py-0.5 rounded-full text-xs font-semibold border transition disabled:opacity-40 ${
                              it.active
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                            }`}
                          >
                            {it.active ? 'Đang dùng' : 'Đã ẩn'}
                          </button>
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => moveItem(idx, -1)}
                            disabled={hasFilter || idx === 0}
                            title={hasFilter ? 'Xóa bộ lọc để sắp xếp thứ tự' : 'Đưa lên'}
                            className="text-slate-400 hover:text-slate-700 disabled:opacity-25 disabled:cursor-not-allowed p-1"
                          >
                            <ChevronUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveItem(idx, 1)}
                            disabled={hasFilter || idx === visibleItems.length - 1}
                            title={hasFilter ? 'Xóa bộ lọc để sắp xếp thứ tự' : 'Đưa xuống'}
                            className="text-slate-400 hover:text-slate-700 disabled:opacity-25 disabled:cursor-not-allowed p-1"
                          >
                            <ChevronDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditId(it.id)
                              setEditVal(it.gia_tri)
                            }}
                            disabled={isSys || rowBusy}
                            title={isSys ? 'Giá trị hệ thống — không thể đổi tên' : 'Sửa tên'}
                            className="text-blue-600 hover:text-blue-800 p-1 ml-1 rounded hover:bg-blue-50 transition disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <PenSquare className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteItem(it)}
                            disabled={isSys || rowBusy}
                            title={isSys ? 'Giá trị hệ thống — không thể xóa' : 'Xóa giá trị'}
                            className="text-red-500 hover:text-red-700 p-1 ml-1 rounded hover:bg-red-50 transition disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {confirmNode}
    </div>
  )
}
