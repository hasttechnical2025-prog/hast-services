'use client'

import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  Building2,
  Wifi,
  WifiOff,
  Plus,
  CalendarClock,
  ShieldCheck,
  MapPin,
  KeyRound,
  Trash2,
  X,
  Copy,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, SearchInput, StatCard, StatRow, normVi, useToast } from '@/ui'
import { DEFAULT_CR_SCHEDULE, type CrSchedule } from '@/lib/counter-reader'
import { CounterShell, useCrSession } from './CounterShell'
import { ScheduleEditor } from './ScheduleEditor'
import { fmtCrDate, fmtCrDateTime, fmtCrNum, type CrAgentRow, type CrDashboardData } from './types'

function CustomersContent() {
  const { me, refreshMe } = useCrSession()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [data, setData] = useState<CrDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)

  // Add customer site modal (NO personal contact/phone PII!)
  const [addOpen, setAddOpen] = useState(false)
  const [selectedCluster, setSelectedCluster] = useState('')
  const [formCode, setFormCode] = useState('')
  const [formName, setFormName] = useState('')
  const [formAddress, setFormAddress] = useState('')
  const [formNotes, setFormNotes] = useState('')
  const [formSchedule, setFormSchedule] = useState<CrSchedule>(DEFAULT_CR_SCHEDULE)
  const [saving, setSaving] = useState(false)

  // Edit schedule modal
  const [schedTarget, setSchedTarget] = useState<CrAgentRow | null>(null)
  const [schedDraft, setSchedDraft] = useState<CrSchedule>(DEFAULT_CR_SCHEDULE)

  // Generated 6-digit OTP pairing code modal
  const [otpModal, setOtpModal] = useState<{ customerName: string; customerCode: string; code: string; expiresAt: string; alreadyInstalled?: boolean } | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/counter/dashboard', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi tải dữ liệu')
      setData(json.data)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tải dữ liệu')
    } finally {
      setLoading(false)
    }
  }, [notify])

  useEffect(() => {
    loadData()
  }, [loadData])

  const agents = useMemo(() => (data?.agents || []).filter((a) => a.status === 'active'), [data])

  const filtered = useMemo(() => {
    const q = normVi(deferredSearch)
    if (!q) return agents
    return agents.filter((a) => normVi(`${a.customerCode} ${a.name} ${a.address} ${a.scheduleLabel}`).includes(q))
  }, [agents, deferredSearch])

  const handlePickCluster = (code: string) => {
    setSelectedCluster(code)
    const found = (data?.sctClusters || []).find((c) => c.code === code)
    if (found) {
      setFormCode(found.code)
      setFormName(found.name)
      setFormAddress(found.address)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          customerCode: formCode,
          name: formName,
          address: formAddress,
          notes: formNotes,
          schedule: formSchedule,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không tạo được điểm khách hàng')
      notify('success', `Đã thêm điểm ${formCode} — ${formName}.`)
      setAddOpen(false)
      setSelectedCluster('')
      setFormCode('')
      setFormName('')
      setFormAddress('')
      setFormNotes('')
      setFormSchedule(DEFAULT_CR_SCHEDULE)
      await loadData()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo khách hàng')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveSchedule = async () => {
    if (!schedTarget) return
    setSaving(true)
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: schedTarget.id, schedule: schedDraft }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu lịch đọc')
      notify('success', `Đã lưu lịch đọc counter cho ${schedTarget.customerCode}.`)
      setSchedTarget(null)
      await loadData()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu lịch')
    } finally {
      setSaving(false)
    }
  }

  const handleGenerateOtp = async (a: CrAgentRow) => {
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pairing', agentId: a.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Không tạo được mã cài đặt')
      setOtpModal({
        customerCode: a.customerCode,
        customerName: a.name,
        code: json.data.code,
        expiresAt: json.data.expiresAt,
        alreadyInstalled: Boolean(json.data.alreadyInstalled),
      })
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo mã 6 số')
    }
  }

  const handleRevoke = async (a: CrAgentRow) => {
    const ok = await confirm(
      `Thu hồi Agent Key và ngừng theo dõi "${a.customerCode} — ${a.name}"? Agent tại máy khách sẽ lập tức mất quyền gửi dữ liệu.`,
      { confirmLabel: 'Thu hồi', danger: true }
    )
    if (!ok) return
    try {
      const res = await fetch(`/api/counter/agents?id=${encodeURIComponent(a.id)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Không thể thu hồi Agent')
      notify('success', `Đã thu hồi Agent ${a.customerCode}.`)
      await loadData()
      await refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi thu hồi')
    }
  }

  const perms = me?.permissions

  return (
    <>
      {toastNode}
      {confirmNode}

      <StatRow>
        <StatCard label="Tổng điểm khách hàng" value={fmtCrNum(agents.length)} icon={Building2} tone="blue" />
        <StatCard label="Agent Online" value={fmtCrNum(agents.filter((a) => a.agentStatus === 'online').length)} icon={Wifi} tone="emerald" />
        <StatCard label="Mất kết nối" value={fmtCrNum(agents.filter((a) => a.agentStatus === 'offline').length)} icon={WifiOff} tone="rose" />
        <StatCard
          label="Đã xác nhận cài đặt"
          value={`${agents.filter((a) => a.consentSigned).length} / ${agents.length}`}
          icon={ShieldCheck}
          tone="indigo"
        />
      </StatRow>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Tìm mã KH, tên đơn vị, địa chỉ…"
            className="w-full sm:w-64"
          />
          <div className="ml-auto">
            {perms?.manageCustomers && (
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm điểm khách hàng</span>
              </Button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã KH</th>
                <th className="px-3 py-2 text-left font-semibold">Khách hàng / Địa chỉ</th>
                <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Số máy</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Lịch đọc counter</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Xác nhận KH</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Agent</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Đồng bộ cuối</th>
                <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">
                    Đang tải danh sách khách hàng…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-400">
                    Chưa có điểm khách hàng nào. Bấm “Thêm điểm khách hàng” để chọn từ Sổ công tác.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-medium text-slate-700 whitespace-nowrap">{a.customerCode}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-900">{a.name}</div>
                      {a.address && (
                        <div className="t2 text-slate-400 flex items-center gap-1 mt-0.5">
                          <MapPin className="w-3 h-3 shrink-0 text-slate-300" />
                          <span>{a.address}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">{a.printerCount}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <Badge tone="sky">{a.scheduleLabel}</Badge>
                        {perms?.manageCustomers && (
                          <button
                            type="button"
                            onClick={() => {
                              setSchedTarget(a)
                              setSchedDraft(a.schedule)
                            }}
                            className="t2 text-blue-600 hover:underline font-medium cursor-pointer"
                          >
                            Sửa lịch
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {a.consentSigned ? (
                        <div>
                          <Badge tone="emerald">Đã đồng ý</Badge>
                          <div className="t3 text-slate-400 mt-0.5">
                            {a.consentDepartment} · {fmtCrDate(a.consentAt)}
                          </div>
                        </div>
                      ) : (
                        <Badge tone="amber">Chờ xác nhận</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {a.agentStatus === 'online' ? (
                        <Badge tone="emerald">Online</Badge>
                      ) : a.agentStatus === 'offline' ? (
                        <Badge tone="rose">Mất kết nối</Badge>
                      ) : (
                        <Badge tone="slate">Chưa cài</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="t2 text-slate-600">{fmtCrDateTime(a.lastSyncAt || a.lastHeartbeatAt)}</div>
                      <div className="t3 text-slate-400">{a.lastHost || '—'}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {perms?.manageCustomers && (
                          <button
                            type="button"
                            title="Sửa lịch đọc"
                            onClick={() => {
                              setSchedTarget(a)
                              setSchedDraft(a.schedule)
                            }}
                            className="h-7 w-7 rounded-md border border-sky-200 bg-white hover:bg-sky-50 text-sky-600 inline-flex items-center justify-center cursor-pointer"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {perms?.downloadAgentConfig && (
                          <button
                            type="button"
                            title="Tạo mã 6 số cài Agent (10 phút)"
                            onClick={() => handleGenerateOtp(a)}
                            className="h-7 w-7 rounded-md border border-blue-200 bg-white hover:bg-blue-50 text-blue-600 inline-flex items-center justify-center cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {perms?.deleteRecords && (
                          <button
                            type="button"
                            title="Thu hồi Agent"
                            onClick={() => handleRevoke(a)}
                            className="h-7 w-7 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-rose-500 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Add Customer Site (close ONLY via X / Hủy) */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Thêm điểm khách hàng theo dõi Counter</h3>
                <p className="t2 text-slate-400">Chọn trực tiếp từ Khách cụm Sổ công tác · Không lưu thông tin cá nhân</p>
              </div>
              <button type="button" onClick={() => setAddOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 max-h-[75vh] overflow-y-auto space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Chọn nhanh từ Khách cụm Sổ công tác</label>
                <select
                  value={selectedCluster}
                  onChange={(e) => handlePickCluster(e.target.value)}
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
                >
                  <option value="">-- Chọn hoặc nhập tay bên dưới --</option>
                  {(data?.sctClusters || []).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Mã KH *</label>
                  <input
                    required
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="VD: KH36050"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Tên đơn vị / Khách hàng *</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Tên công ty…"
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Địa chỉ</label>
                <input
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>

              <ScheduleEditor value={formSchedule} onChange={setFormSchedule} />

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                  Hủy
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? 'Đang lưu…' : 'Lưu điểm khách hàng'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Schedule */}
      {schedTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Lịch đọc Counter — {schedTarget.customerCode}</h3>
                <p className="t2 text-slate-500">{schedTarget.name}</p>
              </div>
              <button type="button" onClick={() => setSchedTarget(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[75vh] overflow-y-auto">
              <ScheduleEditor value={schedDraft} onChange={setSchedDraft} />
            </div>
            <div className="bg-slate-50 px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSchedTarget(null)}>
                Hủy
              </Button>
              <Button disabled={saving} onClick={handleSaveSchedule}>
                {saving ? 'Đang lưu…' : 'Lưu lịch đọc'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 1-Time 6-Digit Pairing Code (10 min expiry) */}
      {otpModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOtpModal(null)
          }}
        >
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-sm p-5 text-center space-y-3">
            <Badge tone="blue">Mã cài đặt 1 lần · Hạn 10 phút</Badge>
            <div className="text-sm font-semibold text-slate-900">
              {otpModal.customerCode} · {otpModal.customerName}
            </div>
            {otpModal.alreadyInstalled && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 text-left">
                <b>Lưu ý:</b> Điểm này đang có Agent chạy. Tải bộ cài mới sẽ thay thế khóa cũ (Agent cũ ngừng gửi).
              </div>
            )}
            <div className="py-3 px-4 rounded-xl bg-blue-50 border border-blue-200 text-3xl font-bold tracking-[0.25em] text-blue-700 tabular-nums">
              {otpModal.code}
            </div>
            <p className="t2 text-slate-500">
              Mở <strong>/counter/install</strong> trên máy tính khách → nhập đúng 6 số này → khách tick đồng ý → tải bộ cài 1-click.
            </p>
            <div className="flex justify-center gap-2 pt-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigator.clipboard?.writeText(otpModal.code)
                  notify('success', 'Đã copy mã 6 số.')
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy mã</span>
              </Button>
              <Button size="sm" onClick={() => setOtpModal(null)}>
                Đóng
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function CustomersView() {
  return (
    <CounterShell sectionLabel="Counter Reader" breadcrumb="Khách hàng">
      <CustomersContent />
    </CounterShell>
  )
}
