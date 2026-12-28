'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { Printer, ShieldCheck, RefreshCw } from 'lucide-react'
import { fmtCrDateTime, fmtCrNum } from './types'

type TriggerType = 'scheduled' | 'on_demand' | 'install'
type LogFilter = 'all' | 'scheduled' | 'on_demand'

interface PortalPrinter {
  serial: string
  brand: string
  model: string
  location: string
  isColor: boolean
  online: boolean
  lastSeenAt: string | null
  total: number
  bw: number
  color: number
  toner: Record<string, { percent: number | null; status: string }> | null
}

interface PortalLog {
  id: string
  syncedAt: string
  triggerType: TriggerType
  model: string
  serial: string
  total: number
  bw: number
  color: number
}

interface PortalPayload {
  site: {
    code: string
    name: string
    address: string
    scheduleLabel: string
    online: boolean
    lastReadAt: string | null
  }
  options: {
    showToner: boolean
    showLogs: boolean
  }
  printers: PortalPrinter[]
  logs: PortalLog[]
}

const TONER_META: Record<string, { label: string; short: string; dot: string }> = {
  k: { label: 'Đen (K)', short: 'K', dot: 'bg-slate-800' },
  c: { label: 'Xanh (C)', short: 'C', dot: 'bg-cyan-500' },
  m: { label: 'Đỏ (M)', short: 'M', dot: 'bg-pink-500' },
  y: { label: 'Vàng (Y)', short: 'Y', dot: 'bg-amber-400' },
}

function triggerLabel(t: TriggerType): string {
  if (t === 'on_demand') return 'Đọc theo yêu cầu'
  if (t === 'install') return 'Kiểm tra lúc cài đặt'
  return 'Đọc định kỳ theo lịch'
}

function triggerBadgeCls(t: TriggerType): string {
  if (t === 'scheduled') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (t === 'on_demand') return 'border-blue-200 bg-blue-50 text-blue-700'
  return 'border-slate-200 bg-slate-100 text-slate-600'
}

function formatTonerStatus(status: string): string {
  if (status === 'empty') return 'Hết mực'
  if (status === 'low') return 'Sắp hết'
  if (status === 'ok') return 'OK'
  return '—'
}

export function CustomerPortalView({ token }: { token: string }) {
  const [data, setData] = useState<PortalPayload | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'not_found' | 'rate_limited' | 'error'>('loading')
  const [logFilter, setLogFilter] = useState<LogFilter>('all')
  const [refreshing, setRefreshing] = useState(false)

  const load = async (silent = false) => {
    if (!silent) setStatus('loading')
    else setRefreshing(true)
    try {
      const res = await fetch(`/api/counter/portal/${encodeURIComponent(token)}`, { cache: 'no-store' })
      if (res.status === 404) {
        setStatus('not_found')
        return
      }
      if (res.status === 429) {
        setStatus('rate_limited')
        return
      }
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.data) {
        setStatus('error')
        return
      }
      setData(json.data as PortalPayload)
      setStatus('ok')
    } catch {
      setStatus('error')
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    // Chặn trình duyệt bung thông báo cài PWA trên máy khách hàng
    const onBeforeInstall = (e: Event) => e.preventDefault()
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    void load(false)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const filteredLogs = useMemo(() => {
    if (!data?.logs) return []
    if (logFilter === 'all') return data.logs
    return data.logs.filter((l) => l.triggerType === logFilter)
  }, [data?.logs, logFilter])

  if (status === 'not_found') {
    return (
      <div className="min-h-[100dvh] bg-white text-slate-900 flex flex-col items-center justify-center p-6 text-center">
        <div className="flex items-center">
          <h1 className="text-2xl font-medium pr-5 mr-5 border-r border-slate-300 leading-[48px]">404</h1>
          <p className="text-sm text-slate-600">This page could not be found.</p>
        </div>
      </div>
    )
  }

  if (status === 'rate_limited') {
    return (
      <div className="min-h-[100dvh] bg-slate-100 flex items-center justify-center p-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-2 shadow-xs">
          <div className="text-sm font-semibold text-slate-900">Tạm thời giới hạn truy cập</div>
          <p className="text-xs text-slate-500">
            Có quá nhiều yêu cầu không hợp lệ từ mạng của bạn. Vui lòng thử lại sau 15 phút.
          </p>
        </div>
      </div>
    )
  }

  if (status === 'loading') {
    return (
      <div className="min-h-[100dvh] bg-slate-100 py-6 px-3 sm:px-6 flex justify-center">
        <div className="w-full max-w-4xl space-y-3 animate-pulse">
          <div className="bg-white rounded-xl border border-slate-200 h-20" />
          <div className="bg-white rounded-xl border border-slate-200 h-32" />
          <div className="bg-white rounded-xl border border-slate-200 h-44" />
        </div>
      </div>
    )
  }

  if (status === 'error' || !data) {
    return (
      <div className="min-h-[100dvh] bg-slate-100 flex items-center justify-center p-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-3 shadow-xs">
          <div className="text-sm font-semibold text-slate-900">Không tải được dữ liệu tra cứu</div>
          <p className="text-xs text-slate-500">Vui lòng kiểm tra kết nối mạng rồi bấm thử lại.</p>
          <button
            type="button"
            onClick={() => void load(false)}
            className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      </div>
    )
  }

  const { site, options, printers } = data

  return (
    <div className="min-h-[100dvh] bg-slate-100 text-slate-900 py-4 sm:py-6 px-3 sm:px-6 flex justify-center">
      <div className="w-full max-w-4xl">
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          {/* Header cô lập — không có nút đăng nhập, không liên kết nội bộ */}
          <header className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Printer className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">Cổng Tra cứu Chỉ số Counter</div>
                <div className="text-xs text-slate-500 truncate">Minh bạch lịch sử thời điểm đọc số máy photocopy</div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-medium">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Chỉ đọc · Đã xác thực
              </span>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void load(true)}
                title="Làm mới số liệu"
                aria-label="Làm mới số liệu"
                className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </header>

          <div className="p-4 sm:p-5 space-y-4">
            {/* Thông tin điểm máy & Lịch đọc đã thống nhất */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {site.code && (
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-700 font-mono text-xs font-bold">
                        {site.code}
                      </span>
                    )}
                    <h1 className="text-sm sm:text-base font-bold text-slate-900">{site.name}</h1>
                  </div>
                  {site.address && <p className="text-xs text-slate-500 mt-1">{site.address}</p>}
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium shrink-0 ${
                    site.online
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-700'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${site.online ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                  {site.online ? 'Kết nối ổn định' : 'Đang tạm ngắt kết nối'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/80 text-xs">
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-slate-500">Lịch đọc định kỳ đã thống nhất</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{site.scheduleLabel}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                  <div className="text-slate-500">Lần đọc máy photo gần nhất</div>
                  <div className="font-semibold text-blue-700 tabular-nums mt-0.5">
                    {site.lastReadAt ? fmtCrDateTime(site.lastReadAt) : 'Chưa có lần đọc nào'}
                  </div>
                </div>
              </div>
            </div>

            {/* Chỉ số Counter hiện tại (chỉ 3 con số khách quan Tổng / Đen trắng / Màu + Mực tùy chọn) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Chỉ số Counter{options.showToner ? ' & Mực' : ''} hiện tại
                </h2>
                <span className="text-xs text-slate-500">{printers.length} thiết bị</span>
              </div>

              {printers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-6 text-center text-xs text-slate-500">
                  Chưa ghi nhận thiết bị máy photocopy nào tại điểm này.
                </div>
              ) : (
                <div className="space-y-3">
                  {printers.map((m) => {
                    const tonerKeys = m.toner
                      ? (m.isColor ? ['k', 'c', 'm', 'y'] : ['k']).filter((c) => Boolean(m.toner?.[c]))
                      : []
                    return (
                      <div key={m.serial} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-slate-900">{m.model}</span>
                              <span className="px-2 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700 text-[11px] font-medium">
                                {m.brand}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {m.location ? `${m.location} · ` : ''}
                              Serial: <code className="font-mono text-slate-700">{m.serial}</code>
                              {m.lastSeenAt ? ` · Cập nhật: ${fmtCrDateTime(m.lastSeenAt)}` : ''}
                            </div>
                          </div>

                          {options.showToner && tonerKeys.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {tonerKeys.map((c) => {
                                const ch = m.toner![c]
                                const meta = TONER_META[c]
                                const isLow =
                                  ch.status === 'empty' ||
                                  ch.status === 'low' ||
                                  (ch.percent !== null && ch.percent <= 15)
                                return (
                                  <span
                                    key={c}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-medium ${
                                      isLow
                                        ? 'border-amber-200 bg-amber-50 text-amber-700'
                                        : 'border-slate-200 bg-slate-50 text-slate-700'
                                    }`}
                                  >
                                    <span className={`w-2 h-2 rounded-full ${meta.dot}`} />
                                    <span>
                                      {tonerKeys.length === 1 ? `Mực ${meta.label}` : meta.short}:{' '}
                                      <strong>
                                        {ch.percent !== null ? `${ch.percent}%` : formatTonerStatus(ch.status)}
                                      </strong>
                                    </span>
                                  </span>
                                )
                              })}
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-3 divide-x divide-slate-100">
                          <div className="p-3">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                              Tổng Counter
                            </div>
                            <div className="text-base font-bold text-blue-700 tabular-nums mt-0.5">
                              {fmtCrNum(m.total)}
                            </div>
                          </div>
                          <div className="p-3">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                              Đen trắng
                            </div>
                            <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                              {fmtCrNum(m.bw)}
                            </div>
                          </div>
                          <div className="p-3">
                            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                              Màu (Color)
                            </div>
                            <div className="text-base font-bold text-indigo-700 tabular-nums mt-0.5">
                              {fmtCrNum(m.color)}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Nhật ký thời điểm đọc Counter */}
            {options.showLogs && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Nhật ký thời điểm đọc Counter</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Ghi nhận đầy đủ mọi thời điểm hệ thống thực sự đọc chỉ số từ máy photocopy.
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    {(
                      [
                        ['all', 'Tất cả'],
                        ['scheduled', 'Đọc định kỳ'],
                        ['on_demand', 'Theo yêu cầu'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setLogFilter(k)}
                        className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                          logFilter === k ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] uppercase tracking-wider">
                      <tr>
                        <th className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap">Thời điểm đọc</th>
                        <th className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap">Hình thức đọc</th>
                        <th className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap">Thiết bị</th>
                        <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap">Tổng</th>
                        <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap">Đen trắng</th>
                        <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap">Màu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredLogs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                            Chưa có bản ghi nhật ký phù hợp.
                          </td>
                        </tr>
                      ) : (
                        filteredLogs.map((l) => (
                          <tr key={l.id} className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5 font-medium text-slate-800 tabular-nums whitespace-nowrap">
                              {fmtCrDateTime(l.syncedAt)}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-medium ${triggerBadgeCls(l.triggerType)}`}
                              >
                                {triggerLabel(l.triggerType)}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                              <span>{l.model}</span>
                              {l.serial && <span className="text-slate-400 font-mono ml-1.5">({l.serial})</span>}
                            </td>
                            <td className="px-3.5 py-2.5 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {fmtCrNum(l.total)}
                            </td>
                            <td className="px-3.5 py-2.5 text-right text-slate-700 tabular-nums whitespace-nowrap">
                              {fmtCrNum(l.bw)}
                            </td>
                            <td className="px-3.5 py-2.5 text-right text-indigo-700 tabular-nums whitespace-nowrap">
                              {fmtCrNum(l.color)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Cam kết minh bạch cho bộ phận IT & Kế toán khách hàng */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Cam kết minh bạch &amp; An toàn thông tin</span>
              </div>
              <ul className="space-y-1 text-slate-600 list-disc pl-5 leading-relaxed">
                <li>
                  Hệ thống <strong>chỉ đọc chỉ số bản in (Counter) và trạng thái mực</strong> của máy photocopy qua chuẩn
                  SNMP nội bộ — tuyệt đối không đọc tài liệu in/scan hay dữ liệu máy tính.
                </li>
                <li>
                  Tín hiệu kiểm tra kết nối định kỳ <strong>không quét mạng LAN hay máy photocopy</strong>; mọi lần thực
                  sự đọc máy đều hiển thị đầy đủ ngày giờ tại bảng Nhật ký phía trên.
                </li>
                <li>
                  Đường dẫn tra cứu này là <strong>duy nhất cho đơn vị của bạn</strong> (chỉ xem, không chỉnh sửa) và có
                  thể đổi mã mới hoặc thu hồi bất cứ lúc nào khi liên hệ bộ phận hỗ trợ kỹ thuật.
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
