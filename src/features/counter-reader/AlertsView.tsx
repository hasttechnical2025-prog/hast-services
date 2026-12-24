'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, CheckCircle2, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useToast } from '@/ui'
import { useCrSession } from './CounterShell'
import { fmtCrDateTime } from './types'

function AlertsContent() {
  const { me, refreshMe, dashboard, dashLoading, loadDashboard, patchDashboard } = useCrSession()
  const { notify, toastNode } = useToast()
  const [filter, setFilter] = useState<'open' | 'all'>('open')

  const alerts = dashboard?.alerts || []
  const loading = dashLoading && !dashboard

  useEffect(() => {
    loadDashboard({ silent: Boolean(dashboard) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleResolve = async (id: string) => {
    const snapshot = dashboard
    // Optimistic UI: đánh dấu đã xử lý tức thì (0ms)
    patchDashboard((prev) => {
      const nextAlerts = prev.alerts.map((a) => (a.id === id ? { ...a, resolved: true } : a))
      return {
        ...prev,
        alerts: nextAlerts,
        summary: {
          ...prev.summary,
          unresolvedAlerts: nextAlerts.filter((a) => !a.resolved).length,
        },
      }
    })
    try {
      const res = await fetch('/api/counter/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi xử lý cảnh báo')
      notify('success', 'Đã xác nhận xử lý cảnh báo.')
      void refreshMe()
    } catch (e: unknown) {
      if (snapshot) patchDashboard(() => snapshot)
      notify('error', e instanceof Error ? e.message : 'Lỗi xử lý cảnh báo')
    }
  }

  const openCount = alerts.filter((a) => !a.resolved).length
  const rows = filter === 'open' ? alerts.filter((a) => !a.resolved) : alerts

  return (
    <>
      {toastNode}

      {/* Underline module tabs (chuẩn v2: nền xám, ngoài thẻ trắng, px-4 py-2 text-sm) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300/80">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFilter('open')}
            className={[
              'px-4 py-2 text-sm border-b-2 transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5',
              filter === 'open'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-500 font-medium hover:text-slate-800',
            ].join(' ')}
          >
            <span>Chưa xử lý</span>
            {openCount > 0 ? (
              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white t3 font-bold">
                {openCount}
              </span>
            ) : (
              <span className="text-xs text-slate-400 font-normal">(0)</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={[
              'px-4 py-2 text-sm border-b-2 transition whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5',
              filter === 'all'
                ? 'border-blue-600 text-blue-700 font-semibold'
                : 'border-transparent text-slate-500 font-medium hover:text-slate-800',
            ].join(' ')}
          >
            <span>Tất cả</span>
            <span className="text-xs text-slate-400 font-normal">({alerts.length})</span>
          </button>
        </div>
        <span className="ml-auto t2 text-slate-500 pb-1.5">
          Thiết lập Telegram nằm trong mục Hệ thống (chỉ Admin)
        </span>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Loại</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Mã máy</th>
                <th className="px-3 py-2 text-left font-semibold">Khách hàng</th>
                <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Máy</th>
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
                          <Button size="sm" className="gap-1.5" onClick={() => handleResolve(a.id)}>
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
  return <AlertsContent />
}
