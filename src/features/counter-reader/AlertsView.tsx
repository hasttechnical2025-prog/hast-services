'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useToast } from '@/ui'
import { CounterShell, useCrSession } from './CounterShell'
import { fmtCrDateTime, type CrAlertRow } from './types'

function AlertsContent() {
  const { me, refreshMe } = useCrSession()
  const { notify, toastNode } = useToast()
  const [alerts, setAlerts] = useState<CrAlertRow[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<'open' | 'all'>('open')

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/counter/dashboard', { cache: 'no-store' })
      const json = await res.json()
      if (res.ok) setAlerts(json.data.alerts || [])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const handleResolve = async (id: string) => {
    try {
      const res = await fetch('/api/counter/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi xử lý cảnh báo')
      notify('success', 'Đã xác nhận xử lý cảnh báo.')
      await loadData()
      await refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi xử lý cảnh báo')
    }
  }

  const rows = filter === 'open' ? alerts.filter((a) => !a.resolved) : alerts

  return (
    <>
      {toastNode}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setFilter('open')}
              className={[
                'h-[26px] px-2.5 rounded-md text-xs cursor-pointer',
                filter === 'open'
                  ? 'bg-white text-blue-700 font-semibold border border-blue-200 shadow-xs'
                  : 'text-slate-500 font-medium',
              ].join(' ')}
            >
              Chưa xử lý ({alerts.filter((a) => !a.resolved).length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={[
                'h-[26px] px-2.5 rounded-md text-xs cursor-pointer',
                filter === 'all'
                  ? 'bg-white text-blue-700 font-semibold border border-blue-200 shadow-xs'
                  : 'text-slate-500 font-medium',
              ].join(' ')}
            >
              Tất cả ({alerts.length})
            </button>
          </div>
          <span className="t2 text-slate-400">Thiết lập Telegram nằm trong mục Hệ thống (chỉ Admin)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Loại</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã KH</th>
                <th className="px-3 py-2 text-left font-semibold">Khách hàng</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Máy / Mã máy</th>
                <th className="px-3 py-2 text-left font-semibold">Nội dung cảnh báo</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Thời điểm</th>
                <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    Đang tải…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    Không có cảnh báo nào chưa xử lý.
                  </td>
                </tr>
              ) : (
                rows.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <Badge tone={a.resolved ? 'emerald' : a.severity}>
                        {a.resolved ? 'Đã xử lý' : a.type === 'counter_drop' ? 'Tụt counter' : 'Offline quá hạn'}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-700 whitespace-nowrap">{a.customerCode}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">{a.customerName}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-medium text-slate-800">{a.model}</div>
                      <div className="t2 text-slate-400">{a.machineCode}</div>
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      <span className="inline-flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{a.message}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap t2 text-slate-500">{fmtCrDateTime(a.detectedAt)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {a.printerSerial && (
                          <Link
                            href={`/counter/printers/${encodeURIComponent(a.printerSerial)}`}
                            className="h-7 w-7 rounded-md border border-blue-200 bg-white hover:bg-blue-50 text-blue-600 inline-flex items-center justify-center"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Link>
                        )}
                        {!a.resolved && me?.permissions.resolveAlerts && (
                          <Button size="sm" onClick={() => handleResolve(a.id)}>
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Đã xử lý</span>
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
    </>
  )
}

export function AlertsView() {
  return (
    <CounterShell sectionLabel="Counter Reader" breadcrumb="Cảnh báo">
      <AlertsContent />
    </CounterShell>
  )
}
