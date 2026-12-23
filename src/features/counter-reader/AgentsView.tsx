'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { KeyRound, Play, ExternalLink, ShieldCheck, CheckCheck, CheckCircle2, WifiOff, X, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useToast } from '@/ui'
import { CounterShell, useCrSession } from './CounterShell'
import { fmtCrDate, fmtCrDateTime, type CrAgentRow, type CrDashboardData } from './types'

function AgentsContent() {
  const { me, refreshMe } = useCrSession()
  const { notify, toastNode } = useToast()

  const [data, setData] = useState<CrDashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'active' | 'pending'>('active')
  const [approving, setApproving] = useState<CrAgentRow | null>(null)
  const [assignCode, setAssignCode] = useState('')
  const [otpModal, setOtpModal] = useState<{ code: string; name: string; customerCode: string; alreadyInstalled?: boolean } | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/counter/dashboard', { cache: 'no-store' })
      const json = await res.json()
      if (res.ok) setData(json.data)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const activeAgents = (data?.agents || []).filter((a) => a.status === 'active')
  const pendingAgents = (data?.agents || []).filter((a) => a.status === 'pending_approval')

  const handleOnDemand = async (a: CrAgentRow) => {
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'on_demand', agentId: a.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi gửi lệnh đọc ngay')
      notify('success', `Đã gửi lệnh đọc đột xuất tới Agent ${a.lastHost || a.customerCode}.`)
      await loadData()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi gửi lệnh')
    }
  }

  const handlePairing = async (a: CrAgentRow) => {
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pairing', agentId: a.id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi tạo mã')
      setOtpModal({
        code: json.data.code,
        name: a.name,
        customerCode: a.customerCode,
        alreadyInstalled: Boolean(json.data.alreadyInstalled),
      })
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi tạo mã 6 số')
    }
  }

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!approving || !assignCode.trim()) return
    try {
      const res = await fetch('/api/counter/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', agentId: approving.id, customerCode: assignCode.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi duyệt điểm')
      notify('success', `Đã duyệt & gán mã ${assignCode.trim()} cho "${approving.name}".`)
      setApproving(null)
      setAssignCode('')
      await loadData()
      await refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi duyệt điểm')
    }
  }

  const perms = me?.permissions

  return (
    <>
      {toastNode}

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300/80">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={[
              'px-3 py-1.5 text-[12px] border-b-2 cursor-pointer',
              tab === 'active'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 font-medium hover:text-slate-900',
            ].join(' ')}
          >
            Danh sách Agent ({activeAgents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={[
              'px-3 py-1.5 text-[12px] border-b-2 cursor-pointer inline-flex items-center gap-1.5',
              tab === 'pending'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 font-medium hover:text-slate-900',
            ].join(' ')}
          >
            <span>Điểm mới chờ gán mã KH</span>
            {pendingAgents.length > 0 && (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold">
                {pendingAgents.length}
              </span>
            )}
          </button>
        </div>

        <div className="pb-1">
          <Link href="/counter/install" target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm">
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Mở cổng cài KTV (/counter/install)</span>
            </Button>
          </Link>
        </div>
      </div>

      {tab === 'active' ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã KH</th>
                  <th className="px-3 py-2 text-left font-semibold">Khách hàng</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Máy tính Agent</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Lịch đọc</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Xác nhận KH</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Số máy</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Đồng bộ cuối</th>
                  <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Trạng thái</th>
                  <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 t1">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-400">
                      Đang tải…
                    </td>
                  </tr>
                ) : activeAgents.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-400">
                      Chưa có Agent nào được tạo.
                    </td>
                  </tr>
                ) : (
                  activeAgents.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2 font-medium text-slate-700 whitespace-nowrap">{a.customerCode}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{a.name}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="text-slate-700">{a.lastHost || '—'}</div>
                        <div className="t3 text-slate-400">{a.agentVersion || 'Chưa cài'}</div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge tone="sky">{a.scheduleLabel}</Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {a.consentSigned ? (
                          <div>
                            <Badge tone="emerald">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Đã đồng ý
                            </Badge>
                            <div className="t3 text-slate-400 mt-0.5">{fmtCrDate(a.consentAt)}</div>
                          </div>
                        ) : (
                          <Badge tone="amber">Chờ xác nhận</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium">{a.printerCount}</td>
                      <td className="px-3 py-2 whitespace-nowrap t2 text-slate-600">
                        {fmtCrDateTime(a.lastSyncAt || a.lastHeartbeatAt)}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {a.agentStatus === 'online' ? (
                          <Badge tone="emerald">
                            <CheckCircle2 className="w-3 h-3 mr-1" />
                            Online
                          </Badge>
                        ) : a.agentStatus === 'offline' ? (
                          <Badge tone="rose">
                            <WifiOff className="w-3 h-3 mr-1" />
                            Mất kết nối
                          </Badge>
                        ) : (
                          <Badge tone="slate">Chưa cài</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {perms?.downloadAgentConfig && a.agentStatus === 'online' && (
                            <Button variant="outline" size="sm" onClick={() => handleOnDemand(a)}>
                              <Play className="w-3 h-3" />
                              <span>Đọc ngay</span>
                            </Button>
                          )}
                          {perms?.downloadAgentConfig && (
                            <Button variant="outline" size="sm" onClick={() => handlePairing(a)}>
                              <KeyRound className="w-3 h-3" />
                              <span>Mã 6 số</span>
                            </Button>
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
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden divide-y divide-slate-100">
          {pendingAgents.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">Không có điểm mới nào đang chờ gán mã KH.</div>
          ) : (
            pendingAgents.map((a) => (
              <div key={a.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone="amber">Chờ gán mã KH</Badge>
                    <span className="text-sm font-semibold text-slate-900">{a.name}</span>
                    {a.consentSigned && <Badge tone="emerald">Khách đã đồng ý ({a.consentDepartment})</Badge>}
                  </div>
                  <div className="t2 text-slate-500">
                    KTV: {a.consentKtv || '—'} · Máy: {a.lastHost || 'Chưa kết nối'} · Số máy: {a.printerCount} · {fmtCrDateTime(a.createdAt)}
                  </div>
                </div>
                {perms?.manageCustomers && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setApproving(a)
                      setAssignCode('')
                    }}
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Duyệt &amp; Gán mã KH</span>
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {approving && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Gán Mã KH Sổ công tác</h3>
              <button type="button" onClick={() => setApproving(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleApprove} className="p-5 space-y-3">
              <div className="t1 font-medium text-slate-800">{approving.name}</div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Chọn Khách cụm từ Sổ công tác</label>
                <select
                  value={assignCode}
                  onChange={(e) => setAssignCode(e.target.value)}
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
                >
                  <option value="">-- Chọn hoặc nhập mã bên dưới --</option>
                  {(data?.sctClusters || []).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Hoặc nhập Mã KH *</label>
                <input
                  required
                  value={assignCode}
                  onChange={(e) => setAssignCode(e.target.value)}
                  placeholder="VD: KH36050"
                  className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setApproving(null)}>
                  Hủy
                </Button>
                <Button type="submit">Xác nhận gán mã</Button>
              </div>
            </form>
          </div>
        </div>
      )}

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
              {otpModal.customerCode} · {otpModal.name}
            </div>
            {otpModal.alreadyInstalled && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 text-left">
                <b>Lưu ý:</b> Điểm này đang có Agent chạy. Tải bộ cài mới sẽ thay thế khóa cũ (Agent cũ ngừng gửi).
              </div>
            )}
            <div className="py-3 px-4 rounded-xl bg-blue-50 border border-blue-200 text-3xl font-bold tracking-[0.25em] text-blue-700 tabular-nums">
              {otpModal.code}
            </div>
            <div className="flex justify-center gap-2">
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

export function AgentsView() {
  return (
    <CounterShell sectionLabel="Counter Reader" breadcrumb="Agent từ xa">
      <AgentsContent />
    </CounterShell>
  )
}
