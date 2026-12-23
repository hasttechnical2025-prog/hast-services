'use client'

import { useState, useEffect, useMemo } from 'react'
import { Users, X, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, BoxLoading, SearchInput, normVi } from '@/ui'
import { roleLabel } from '@/lib/users-validate'

type ApproverItem = {
  id: string
  full_name: string
  username: string | null
  role: string
}

type StaffItem = {
  id: string
  full_name: string
  username: string | null
  role: string
  nguoi_duyet_phep_id: string | null
}

export function PhanCongDuyetModal({
  open,
  onClose,
  onSaved,
  notify,
}: {
  open: boolean
  onClose: () => void
  onSaved: () => void
  notify?: (type: 'success' | 'error', msg: string) => void
}) {
  if (!open) return null
  return <PhanCongDuyetInner onClose={onClose} onSaved={onSaved} notify={notify} />
}

function PhanCongDuyetInner({
  onClose,
  onSaved,
  notify,
}: {
  onClose: () => void
  onSaved: () => void
  notify?: (type: 'success' | 'error', msg: string) => void
}) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [approvers, setApprovers] = useState<ApproverItem[]>([])
  const [staff, setStaff] = useState<StaffItem[]>([])
  const [initialMap, setInitialMap] = useState<Record<string, string | null>>({})
  const [assignMap, setAssignMap] = useState<Record<string, string | null>>({})
  const [selectedId, setSelectedId] = useState<string>('')
  const [search, setSearch] = useState('')
  const [showOthers, setShowOthers] = useState(false)

  useEffect(() => {
    let alive = true
    fetch('/api/admin/nghi-phep/phan-cong')
      .then(async res => {
        const j = (await res.json().catch(() => ({}))) as {
          approvers?: ApproverItem[]
          staff?: StaffItem[]
          error?: string
        }
        if (!alive) return
        if (!res.ok) {
          notify?.('error', j.error || 'Không tải được danh sách phân công duyệt.')
          return
        }
        const appList = j.approvers || []
        const staffList = j.staff || []
        const map: Record<string, string | null> = {}
        for (const s of staffList) map[s.id] = s.nguoi_duyet_phep_id || null
        setApprovers(appList)
        setStaff(staffList)
        setInitialMap(map)
        setAssignMap(map)
        // Mặc định chọn tech_admin đầu tiên (nếu có), không thì chọn admin đầu tiên
        const firstTa = appList.find(a => a.role === 'tech_admin') || appList[0]
        setSelectedId(firstTa?.id || '')
      })
      .catch(() => {
        if (alive) notify?.('error', 'Lỗi kết nối khi tải danh sách phân công.')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [notify])

  const approverById = useMemo(() => new Map(approvers.map(a => [a.id, a])), [approvers])
  const selectedApprover = approverById.get(selectedId) || null

  const countByApprover = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of staff) {
      const aid = assignMap[s.id]
      if (aid) counts.set(aid, (counts.get(aid) || 0) + 1)
    }
    return counts
  }, [staff, assignMap])

  const unassignedCount = useMemo(
    () => staff.filter(s => !assignMap[s.id]).length,
    [staff, assignMap],
  )

  const othersCount = useMemo(
    () => staff.filter(s => assignMap[s.id] && assignMap[s.id] !== selectedId).length,
    [staff, assignMap, selectedId],
  )

  const dirtyCount = useMemo(
    () => staff.filter(s => (assignMap[s.id] ?? null) !== (initialMap[s.id] ?? null)).length,
    [staff, assignMap, initialMap],
  )

  const visibleStaff = useMemo(() => {
    const q = normVi(search.trim())
    return staff.filter(s => {
      const owner = assignMap[s.id]
      const belongsOther = Boolean(owner && owner !== selectedId)
      if (belongsOther && !showOthers) return false
      if (q) {
        const hay = normVi(`${s.full_name} ${s.username || ''}`)
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [staff, assignMap, selectedId, showOthers, search])

  const toggleStaff = (staffId: string, checked: boolean) => {
    if (!selectedId) return
    setAssignMap(prev => ({
      ...prev,
      [staffId]: checked ? selectedId : null,
    }))
  }

  const selectAllAvailable = () => {
    if (!selectedId) return
    setAssignMap(prev => {
      const next = { ...prev }
      for (const s of visibleStaff) {
        if (!next[s.id]) next[s.id] = selectedId
      }
      return next
    })
  }

  const clearSelectedApprover = () => {
    if (!selectedId) return
    setAssignMap(prev => {
      const next = { ...prev }
      for (const s of staff) {
        if (next[s.id] === selectedId) next[s.id] = null
      }
      return next
    })
  }

  const handleSave = async () => {
    if (dirtyCount === 0) {
      onClose()
      return
    }
    setSaving(true)
    try {
      const assignments = staff
        .filter(s => (assignMap[s.id] ?? null) !== (initialMap[s.id] ?? null))
        .map(s => ({ user_id: s.id, nguoi_duyet_phep_id: assignMap[s.id] ?? null }))
      const res = await fetch('/api/admin/nghi-phep/phan-cong', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignments }),
      })
      const j = (await res.json().catch(() => ({}))) as { updated?: number; error?: string }
      if (!res.ok) {
        notify?.('error', j.error || 'Không lưu được phân công duyệt.')
        return
      }
      notify?.('success', `Đã lưu phân công duyệt nghỉ phép (${j.updated ?? assignments.length} thay đổi).`)
      onSaved()
      onClose()
    } catch {
      notify?.('error', 'Lỗi kết nối khi lưu phân công.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[80] flex items-center justify-center p-4">
      <div
        className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600 shrink-0" />
              Phân công duyệt nghỉ phép
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Chọn <b>Người duyệt</b> bên trái rồi tick nhân sự họ phụ trách bên phải. Mỗi nhân sự chỉ thuộc tối đa 1 người duyệt (tự loại trừ người đã gán cho quản lý khác). <b>Admin</b> luôn duyệt được tất cả.
            </p>
          </div>
          <button
            type="button"
            onClick={() => !saving && onClose()}
            disabled={saving}
            aria-label="Đóng"
            className="text-slate-400 hover:text-slate-600 p-0.5 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div className="p-8">
            <BoxLoading label="Đang tải danh sách nhân sự…" />
          </div>
        ) : approvers.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-400">
            Chưa có tài khoản Admin hoặc Tech Admin nào đang hoạt động.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 flex-1 min-h-0 overflow-hidden">
            {/* Cột trái: Người duyệt */}
            <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/70 p-4 overflow-y-auto space-y-2.5">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Người duyệt</span>
                <Badge tone={unassignedCount > 0 ? 'amber' : 'emerald'}>
                  {unassignedCount > 0 ? `${unassignedCount} chưa gán` : 'Đã gán hết'}
                </Badge>
              </div>

              <div className="space-y-1.5">
                {approvers.map(a => {
                  const cnt = countByApprover.get(a.id) || 0
                  const active = a.id === selectedId
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setSelectedId(a.id)}
                      className={`w-full text-left p-3 rounded-lg border transition space-y-1.5 ${
                        active
                          ? 'bg-blue-50/60 border-blue-500 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-800 truncate">{a.full_name}</span>
                        <Badge tone={cnt > 0 ? 'blue' : 'slate'}>{cnt} người</Badge>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge tone={a.role === 'admin' ? 'rose' : 'amber'}>{roleLabel(a.role)}</Badge>
                        {a.username && <span className="text-[11px] font-mono text-slate-400">@{a.username}</span>}
                      </div>
                    </button>
                  )
                })}
              </div>

              <p className="text-[11px] text-slate-500 px-0.5 pt-1 leading-relaxed">
                Nhân sự <b>chưa gán</b> (hoặc gắn vào tài khoản Admin) chỉ <b>Admin</b> mới có quyền duyệt.
              </p>
            </div>

            {/* Cột phải: Danh sách nhân sự để tick */}
            <div className="md:col-span-7 p-4 flex flex-col gap-3 min-h-0 overflow-hidden">
              {selectedApprover && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2 shrink-0">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-800 truncate">
                        Nhân sự do {selectedApprover.full_name} duyệt ({countByApprover.get(selectedApprover.id) || 0})
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {selectedApprover.role === 'admin'
                          ? 'Admin mặc định duyệt được mọi đơn — danh sách dưới đây chỉ để đánh dấu nhân sự thuộc trực tiếp Admin.'
                          : othersCount > 0
                            ? `Đã tự loại trừ ${othersCount} người đang thuộc danh sách người duyệt khác.`
                            : 'Tick chọn các nhân sự mà quản lý này phụ trách duyệt nghỉ phép.'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={selectAllAvailable}
                        disabled={saving}
                      >
                        Chọn hết khả dụng
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={clearSelectedApprover}
                        disabled={saving || (countByApprover.get(selectedApprover.id) || 0) === 0}
                      >
                        Bỏ chọn
                      </Button>
                    </div>
                  </div>

                  {/* Tìm nhanh + công tắc hiện người đang thuộc QL khác */}
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      placeholder="Tìm tên hoặc username nhân sự…"
                      className="flex-1 min-w-[180px]"
                    />
                    {othersCount > 0 && (
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={showOthers}
                          onChange={e => setShowOthers(e.target.checked)}
                          className="w-3.5 h-3.5 accent-blue-600"
                        />
                        <span>Hiện {othersCount} người thuộc QL khác</span>
                      </label>
                    )}
                  </div>

                  {/* Danh sách tick */}
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-y-auto flex-1 min-h-[180px]">
                    {visibleStaff.length === 0 ? (
                      <div className="p-6 text-center text-sm text-slate-400">
                        {search.trim()
                          ? 'Không tìm thấy nhân sự khớp từ khóa.'
                          : 'Không còn nhân sự khả dụng (bật "Hiện người thuộc QL khác" nếu muốn chuyển người duyệt).'}
                      </div>
                    ) : (
                      visibleStaff.map(s => {
                        const ownerId = assignMap[s.id]
                        const checked = ownerId === selectedId
                        const belongsOther = Boolean(ownerId && ownerId !== selectedId)
                        const otherObj = belongsOther && ownerId ? approverById.get(ownerId) : null
                        return (
                          <label
                            key={s.id}
                            className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-slate-50 transition ${
                              belongsOther ? 'opacity-70' : ''
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={e => toggleStaff(s.id, e.target.checked)}
                                disabled={saving}
                                className="w-4 h-4 accent-blue-600 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-800 truncate">{s.full_name}</div>
                                {s.username && (
                                  <div className="text-[11px] font-mono text-slate-400 truncate">@{s.username}</div>
                                )}
                              </div>
                            </div>
                            <div className="shrink-0">
                              {checked ? (
                                <Badge tone="blue">Đang chọn</Badge>
                              ) : belongsOther ? (
                                <Badge tone="slate">Thuộc: {otherObj?.full_name || 'QL khác'}</Badge>
                              ) : (
                                <Badge tone="amber">Chưa gán</Badge>
                              )}
                            </div>
                          </label>
                        )
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-xs text-slate-500">
            {dirtyCount > 0 ? (
              <span className="text-amber-700 font-medium">Có {dirtyCount} thay đổi chưa lưu</span>
            ) : (
              <span>Tất cả phân công đã đồng bộ.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="h-9 text-xs">
              Hủy
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || loading || dirtyCount === 0}
              className="h-9 text-xs gap-1.5"
            >
              {saving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
              {saving ? 'Đang lưu…' : 'Lưu phân công'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
