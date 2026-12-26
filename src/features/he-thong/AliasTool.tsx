'use client'
import { useState, useEffect, useMemo } from 'react'
import { Plus, PenSquare, Trash2, Info, ChevronUp, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ConfirmDialog'
import { SearchInput, compareVi } from '@/ui'
import { validateAliasInput } from '@/lib/tro-ly-validate'

export type AliasRow = {
  tu_khoa: string
  mo_rong: string
}

export function AliasTool({
  showNotification,
  initialKeyword = '',
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
  initialKeyword?: string
}) {
  const { confirm, confirmNode } = useConfirm()
  const [items, setItems] = useState<AliasRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshTick, setRefreshTick] = useState(0)

  const [tu, setTu] = useState(initialKeyword)
  const [mo, setMo] = useState('')
  const [working, setWorking] = useState(false)

  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState<'tu_khoa' | 'mo_rong'>('tu_khoa')
  const [sortAsc, setSortAsc] = useState(true)
  const [editKey, setEditKey] = useState<string | null>(null)
  const [editVal, setEditVal] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/admin/alias')
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { data?: AliasRow[]; error?: string }
        if (!alive) return
        if (r.ok) setItems(j.data || [])
        else showNotification('error', j.error || 'Không tải được danh sách biệt danh.')
      })
      .catch(() => {
        if (alive) showNotification('error', 'Lỗi kết nối!')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [refreshTick, showNotification])

  const toggleSort = (c: 'tu_khoa' | 'mo_rong') => {
    if (sortCol === c) setSortAsc((a) => !a)
    else { setSortCol(c); setSortAsc(true) }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = !q
      ? items
      : items.filter(
          (it) => it.tu_khoa.toLowerCase().includes(q) || it.mo_rong.toLowerCase().includes(q)
        )
    return [...base].sort((a, b) => {
      const cmp = compareVi(a[sortCol], b[sortCol])
      return sortAsc ? cmp : -cmp
    })
  }, [items, search, sortCol, sortAsc])

  const add = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const check = validateAliasInput(tu, mo)
    if (!check.ok) {
      showNotification('error', check.error)
      return
    }
    setWorking(true)
    try {
      const r = await fetch('/api/admin/alias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tu_khoa: check.tu_khoa, mo_rong: check.mo_rong }),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (r.ok) {
        setTu('')
        setMo('')
        showNotification('success', 'Đã thêm biệt danh (áp dụng ngay cho Trợ lý AI).')
        setRefreshTick((t) => t + 1)
      } else {
        showNotification('error', j.error || 'Không thể thêm biệt danh.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setWorking(false)
    }
  }

  const saveEdit = async () => {
    if (!editKey || busyKey) return
    const check = validateAliasInput(editKey, editVal)
    if (!check.ok) {
      showNotification('error', check.error)
      return
    }
    setBusyKey(editKey)
    try {
      const r = await fetch('/api/admin/alias', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tu_khoa: editKey, mo_rong: check.mo_rong }),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (r.ok) {
        setEditKey(null)
        showNotification('success', 'Đã cập nhật biệt danh.')
        setRefreshTick((t) => t + 1)
      } else {
        showNotification('error', j.error || 'Không thể cập nhật biệt danh.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyKey(null)
    }
  }

  const del = async (it: AliasRow) => {
    if (busyKey) return
    const ok = await confirm(`Xóa biệt danh "${it.tu_khoa}" → "${it.mo_rong}"?`, {
      confirmLabel: 'Xóa',
      danger: true,
    })
    if (!ok) return

    setBusyKey(it.tu_khoa)
    try {
      const r = await fetch('/api/admin/alias?tu_khoa=' + encodeURIComponent(it.tu_khoa), {
        method: 'DELETE',
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (r.ok) {
        if (editKey === it.tu_khoa) setEditKey(null)
        showNotification('success', `Đã xóa biệt danh "${it.tu_khoa}".`)
        setRefreshTick((t) => t + 1)
      } else {
        showNotification('error', j.error || 'Không thể xóa biệt danh.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="border border-slate-200 rounded-lg p-5 bg-white space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-base font-semibold text-slate-800">
            Biệt danh cho Trợ lý AI ({items.length.toLocaleString('vi-VN')})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Giúp trợ lý hiểu viết tắt / tên gọi nội bộ khi tra cứu khách hàng. VD: <b>tccb</b> →{' '}
            <b>Tổ chức cán bộ</b>, <b>pv06</b> → <b>Cục Hồ sơ nghiệp vụ</b>.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-md px-2.5 py-1.5">
          <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />
          <span>Chiều bắt buộc: viết tắt ngắn → cụm từ mở rộng dài hơn.</span>
        </div>
      </div>

      <form onSubmit={add} className="flex flex-col sm:flex-row gap-2">
        <Input
          placeholder="Từ khóa viết tắt (VD: tccb)"
          className="bg-white h-9 text-xs sm:w-52 font-mono"
          value={tu}
          onChange={(e) => setTu(e.target.value)}
          disabled={working}
        />
        <Input
          placeholder="Cụm từ đầy đủ (VD: Tổ chức cán bộ)"
          className="bg-white h-9 text-xs flex-1"
          value={mo}
          onChange={(e) => setMo(e.target.value)}
          disabled={working}
        />
        <Button type="submit" disabled={working || !tu.trim() || !mo.trim()} className="h-9 text-xs gap-1 shrink-0">
          <Plus className="w-4 h-4" /> {working ? 'Đang thêm…' : 'Thêm'}
        </Button>
      </form>

      {items.length > 0 && (
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Tìm từ khóa hoặc cụm từ mở rộng…"
          className="max-w-xs"
        />
      )}

      <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
        <div className="max-h-[480px] overflow-y-auto overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide sticky top-0 border-b border-slate-200 select-none">
              <tr>
                <th
                  onClick={() => toggleSort('tu_khoa')}
                  className={`px-4 py-2 whitespace-nowrap w-48 cursor-pointer hover:bg-slate-100 ${sortCol === 'tu_khoa' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Từ khóa
                    {sortCol === 'tu_khoa' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
                <th
                  onClick={() => toggleSort('mo_rong')}
                  className={`px-4 py-2 cursor-pointer hover:bg-slate-100 ${sortCol === 'mo_rong' ? 'text-blue-600 bg-blue-50/60' : ''}`}
                >
                  <span className="inline-flex items-center gap-1">
                    Mở rộng thành
                    {sortCol === 'mo_rong' && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                  </span>
                </th>
                <th className="px-4 py-2 w-28 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && items.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-8 text-center text-slate-400 text-xs">
                    Đang tải biệt danh…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={3} className="px-4 py-8 text-center text-slate-400 text-sm">
                    {search.trim()
                      ? 'Không tìm thấy biệt danh khớp từ khóa.'
                      : 'Chưa có biệt danh. Thêm ở ô phía trên.'}
                  </td>
                </tr>
              ) : (
                filtered.map((it) => {
                  const rowBusy = busyKey === it.tu_khoa
                  return (
                    <tr key={it.tu_khoa} className="hover:bg-slate-50">
                      <td className="px-4 py-2 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        {it.tu_khoa}
                      </td>
                      <td className="px-4 py-2 text-slate-700">
                        {editKey === it.tu_khoa ? (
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
                              disabled={rowBusy || !editVal.trim() || editVal.trim() === it.mo_rong.trim()}
                              className="h-8 text-xs px-3"
                            >
                              Lưu
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => setEditKey(null)}
                              disabled={rowBusy}
                              className="h-8 text-xs px-3"
                            >
                              Hủy
                            </Button>
                          </div>
                        ) : (
                          it.mo_rong
                        )}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setEditKey(it.tu_khoa)
                            setEditVal(it.mo_rong)
                          }}
                          disabled={rowBusy}
                          title="Sửa cụm từ mở rộng"
                          className="text-blue-600 hover:text-blue-800 p-1 rounded hover:bg-blue-50 transition disabled:opacity-40"
                        >
                          <PenSquare className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => del(it)}
                          disabled={rowBusy}
                          title="Xóa biệt danh"
                          className="text-red-500 hover:text-red-700 p-1 ml-1 rounded hover:bg-red-50 transition disabled:opacity-40"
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
      {confirmNode}
    </div>
  )
}
