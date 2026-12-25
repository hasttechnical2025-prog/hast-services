'use client'

import React from 'react'
import { Droplets, Wrench } from 'lucide-react'
import { Badge } from '@/ui'
import type {
  CrPrinterDetails,
  CrSupplyCategory,
  CrSupplyColor,
  CrSupplyItem,
  CrSupplyStatus,
  CrTonerChannel,
} from './types'

const COLOR_META: Record<
  CrSupplyColor,
  {
    code: string
    label: string
    barCls: string
    dotCls: string
    textCls: string
    trackCls: string
  }
> = {
  k: {
    code: 'K',
    label: 'Đen (K)',
    barCls: 'bg-slate-800',
    dotCls: 'bg-slate-800',
    textCls: 'text-slate-700',
    trackCls: 'bg-slate-200/80',
  },
  c: {
    code: 'C',
    label: 'Xanh (C)',
    barCls: 'bg-cyan-500',
    dotCls: 'bg-cyan-500',
    textCls: 'text-cyan-700',
    trackCls: 'bg-cyan-100',
  },
  m: {
    code: 'M',
    label: 'Đỏ (M)',
    barCls: 'bg-pink-500',
    dotCls: 'bg-pink-500',
    textCls: 'text-pink-700',
    trackCls: 'bg-pink-100',
  },
  y: {
    code: 'Y',
    label: 'Vàng (Y)',
    barCls: 'bg-amber-400',
    dotCls: 'bg-amber-400',
    textCls: 'text-amber-700',
    trackCls: 'bg-amber-100',
  },
}

const CATEGORY_LABEL: Record<CrSupplyCategory, string> = {
  toner: 'Mực in',
  drum: 'Trống (Drum)',
  developer: 'Cụm từ',
  fuser: 'Cụm sấy',
  waste: 'Hộp mực thải',
  other: 'Vật tư khác',
}

const CATEGORY_SHORT: Record<CrSupplyCategory, string> = {
  toner: 'Mực',
  drum: 'Trống',
  developer: 'Cụm từ',
  fuser: 'Cụm sấy',
  waste: 'Hộp thải',
  other: 'Vật tư',
}

function statusRank(s: CrSupplyStatus): number {
  if (s === 'empty') return 0
  if (s === 'low') return 1
  if (s === 'ok') return 2
  return 3
}

function formatStatusLabel(status: CrSupplyStatus, category: CrSupplyCategory): string {
  if (category === 'waste') {
    if (status === 'empty') return 'Đầy hộp thải'
    if (status === 'low') return 'Gần đầy'
    if (status === 'ok') return 'Bình thường'
    return 'Không rõ'
  }
  if (status === 'empty') return category === 'toner' ? 'Hết mực' : 'Cần thay'
  if (status === 'low') return 'Sắp hết'
  if (status === 'ok') return 'OK'
  return 'Không rõ'
}

export interface ConsumableAlertSummary {
  hasIssue: boolean
  severity: 'rose' | 'amber' | null
  label: string
  issueCount: number
}

/**
 * Quét mực (toner) và vật tư tiêu hao khác (supplies) để tìm các mục sắp hết (low) hoặc hết (empty).
 */
export function getConsumableAlert(
  details?: CrPrinterDetails | null,
  tonerThreshold = 15
): ConsumableAlertSummary {
  if (!details) return { hasIssue: false, severity: null, label: '', issueCount: 0 }

  const issues: Array<{ rank: number; label: string }> = []
  const toner = details.toner
  const tonerOrder: CrSupplyColor[] = ['k', 'c', 'm', 'y']

  if (toner && typeof toner === 'object') {
    for (const c of tonerOrder) {
      const ch = toner[c]
      if (!ch) continue
      const pctNum = typeof ch.percent === 'number' ? ch.percent : null
      if (ch.status === 'empty' || (pctNum !== null && pctNum <= 0)) {
        issues.push({ rank: 0, label: `Hết mực ${COLOR_META[c].code}` })
      } else if (ch.status === 'low' || (pctNum !== null && pctNum <= tonerThreshold)) {
        const pct = pctNum !== null ? ` ${pctNum}%` : ''
        issues.push({ rank: 1, label: `Mực ${COLOR_META[c].code}${pct}` })
      }
    }
  }

  const otherSupplies = Array.isArray(details.supplies)
    ? details.supplies.filter((s) => s && s.category !== 'toner')
    : []

  for (const s of otherSupplies) {
    if (s.status === 'empty') {
      const lbl = s.category === 'waste' ? 'Hộp thải đầy' : `${CATEGORY_SHORT[s.category]} hết`
      issues.push({ rank: 0, label: lbl })
    } else if (s.status === 'low') {
      const pct = typeof s.percent === 'number' ? ` ${s.percent}%` : ''
      const lbl = s.category === 'waste' ? `Hộp thải gần đầy` : `${CATEGORY_SHORT[s.category]}${pct}`
      issues.push({ rank: 1, label: lbl })
    }
  }

  if (issues.length === 0) {
    return { hasIssue: false, severity: null, label: '', issueCount: 0 }
  }

  issues.sort((a, b) => a.rank - b.rank)
  const top = issues[0]
  const extra = issues.length > 1 ? ` +${issues.length - 1}` : ''
  return {
    hasIssue: true,
    severity: top.rank === 0 ? 'rose' : 'amber',
    label: `${top.label}${extra}`,
    issueCount: issues.length,
  }
}

export function hasLowConsumable(
  details?: CrPrinterDetails | null,
  tonerThreshold = 15
): boolean {
  return getConsumableAlert(details, tonerThreshold).hasIssue
}

/**
 * Cách 1 — Dải mini-bar mực K/C/M/Y siêu gọn nằm ngay dưới tên Model trong bảng Chốt counter.
 * Không làm tăng chiều rộng cột, giữ 0px tràn ngang trên màn hình 1440px.
 */
export function TonerMiniStrip({
  details,
  isColor,
  tonerThreshold = 15,
}: {
  details?: CrPrinterDetails | null
  isColor: boolean
  tonerThreshold?: number
}) {
  const toner = details?.toner
  const alert = getConsumableAlert(details, tonerThreshold)

  const channels: Array<{ color: CrSupplyColor; ch: CrTonerChannel }> = []
  if (toner && typeof toner === 'object') {
    const order: CrSupplyColor[] =
      isColor || toner.c || toner.m || toner.y ? ['k', 'c', 'm', 'y'] : ['k']
    for (const c of order) {
      if (toner[c]) channels.push({ color: c, ch: toner[c]! })
    }
  }

  if (channels.length === 0 && !alert.hasIssue) return null

  const tooltipLines: string[] = []
  for (const { color, ch } of channels) {
    const val =
      typeof ch.percent === 'number'
        ? `${ch.percent}%`
        : formatStatusLabel(ch.status, 'toner')
    tooltipLines.push(`${COLOR_META[color].label}: ${val}${ch.name ? ` (${ch.name})` : ''}`)
  }
  const otherLow = (details?.supplies || []).filter(
    (s) => s && s.category !== 'toner' && (s.status === 'low' || s.status === 'empty')
  )
  for (const s of otherLow) {
    const val =
      typeof s.percent === 'number'
        ? `${s.percent}%`
        : formatStatusLabel(s.status, s.category)
    tooltipLines.push(`${s.name}: ${val}`)
  }

  return (
    <div
      className="mt-1 pl-3.5 flex items-center flex-wrap gap-x-2 gap-y-1"
      title={tooltipLines.join('\n')}
    >
      {channels.length > 0 && (
        <div className="inline-flex items-center gap-1.5">
          {channels.map(({ color, ch }) => {
            const meta = COLOR_META[color]
            const hasPct = typeof ch.percent === 'number'
            const pct = hasPct ? Math.max(0, Math.min(100, ch.percent!)) : null
            const isEmpty = ch.status === 'empty' || (pct !== null && pct <= 0)
            const isLow = !isEmpty && (ch.status === 'low' || (pct !== null && pct <= tonerThreshold))
            const isWarn = isLow || isEmpty
            return (
              <span key={color} className="inline-flex items-center gap-1">
                <span
                  className={`text-[10px] font-semibold leading-none ${
                    isEmpty
                      ? 'text-rose-600'
                      : isLow
                        ? 'text-amber-600'
                        : meta.textCls
                  }`}
                >
                  {meta.code}
                </span>
                {pct !== null ? (
                  <>
                    <span
                      className={`inline-block w-6 h-1.5 rounded-full overflow-hidden ${meta.trackCls} ${
                        isWarn ? 'ring-1 ring-amber-400/80' : ''
                      }`}
                    >
                      <span
                        className={`block h-full rounded-full ${
                          isEmpty ? 'bg-rose-500' : meta.barCls
                        }`}
                        style={{ width: `${Math.max(pct > 0 ? 8 : 0, pct)}%` }}
                      />
                    </span>
                    {channels.length === 1 && (
                      <span className="text-[10px] text-slate-500 tabular-nums leading-none">
                        {pct}%
                      </span>
                    )}
                  </>
                ) : (
                  <span
                    className={`inline-block w-2 h-2 rounded-full ${
                      ch.status === 'empty'
                        ? 'bg-rose-500'
                        : ch.status === 'low'
                          ? 'bg-amber-500'
                          : ch.status === 'ok'
                            ? 'bg-emerald-500'
                            : 'bg-slate-300'
                    }`}
                  />
                )}
              </span>
            )
          })}
        </div>
      )}

      {alert.hasIssue && (
        <Badge
          tone={alert.severity === 'rose' ? 'rose' : 'amber'}
          className="text-[10px] px-1.5 py-[1px]"
        >
          {alert.label}
        </Badge>
      )}
    </div>
  )
}

function getSupplyBarColor(status: CrSupplyStatus, color: CrSupplyColor | null): string {
  if (status === 'empty') return 'bg-rose-500'
  if (status === 'low') return 'bg-amber-500'
  if (color) return COLOR_META[color].barCls
  return 'bg-emerald-500'
}

function getStatusBadgeTone(status: CrSupplyStatus): 'emerald' | 'amber' | 'rose' | 'slate' {
  if (status === 'empty') return 'rose'
  if (status === 'low') return 'amber'
  if (status === 'ok') return 'emerald'
  return 'slate'
}

/**
 * Card đầy đủ "Vật tư tiêu hao (Consumables)" cho trang Chi tiết máy (PrinterDetailView).
 */
export function ConsumablesCard({
  details,
  isColor,
  tonerThreshold = 15,
}: {
  details?: CrPrinterDetails | null
  isColor: boolean
  tonerThreshold?: number
}) {
  const toner = details?.toner
  const allSupplies = Array.isArray(details?.supplies) ? details!.supplies! : []
  const otherSupplies = allSupplies
    .filter((s) => s && s.category !== 'toner')
    .sort((a, b) => statusRank(a.status) - statusRank(b.status))

  const tonerOrder: CrSupplyColor[] =
    isColor || toner?.c || toner?.m || toner?.y ? ['k', 'c', 'm', 'y'] : ['k']
  const tonerEntries: Array<{ color: CrSupplyColor; ch: CrTonerChannel }> = []
  if (toner && typeof toner === 'object') {
    for (const c of tonerOrder) {
      if (toner[c]) tonerEntries.push({ color: c, ch: toner[c]! })
    }
  }

  const hasData = tonerEntries.length > 0 || otherSupplies.length > 0
  const alert = getConsumableAlert(details, tonerThreshold)

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Droplets className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-semibold text-slate-900">Vật tư tiêu hao (Consumables)</h2>
        </div>
        {!hasData ? (
          <Badge tone="slate">Chưa có dữ liệu</Badge>
        ) : alert.hasIssue ? (
          <Badge tone={alert.severity === 'rose' ? 'rose' : 'amber'}>
            Cần kiểm tra ({alert.issueCount} mục)
          </Badge>
        ) : (
          <Badge tone="emerald">Đủ mực &amp; vật tư</Badge>
        )}
      </div>

      {!hasData ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3.5 py-3 text-xs text-slate-500">
          Chưa có dữ liệu mực / vật tư tiêu hao. Thông tin sẽ tự hiển thị sau khi trạm cập nhật{' '}
          <span className="font-medium text-slate-700">Agent v2.2.0</span> và thực hiện lần quét mới.
        </div>
      ) : (
        <>
          {/* Phần 1: Mực in (Toner / Ink) */}
          {tonerEntries.length > 0 && (
            <div className="space-y-2">
              <div className="t2 font-medium text-slate-500 uppercase tracking-wider">Mực in (Toner / Ink)</div>
              <div
                className={`grid gap-2.5 ${
                  tonerEntries.length > 1
                    ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                    : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {tonerEntries.map(({ color, ch }) => {
                  const meta = COLOR_META[color]
                  const hasPct = typeof ch.percent === 'number'
                  const pct = hasPct ? Math.max(0, Math.min(100, ch.percent!)) : null
                  const effStatus: CrSupplyStatus =
                    ch.status === 'empty' || (pct !== null && pct <= 0)
                      ? 'empty'
                      : ch.status === 'low' || (pct !== null && pct <= tonerThreshold)
                        ? 'low'
                        : ch.status
                  const borderTone =
                    effStatus === 'empty'
                      ? 'border-rose-200 bg-rose-50/40'
                      : effStatus === 'low'
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-slate-200 bg-slate-50/40'
                  return (
                    <div key={color} className={`rounded-lg border p-3 space-y-2 ${borderTone}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dotCls}`} />
                          <span className="text-xs font-semibold text-slate-800 truncate">{meta.label}</span>
                        </div>
                        {pct !== null ? (
                          <span
                            className={`text-sm font-semibold tabular-nums ${
                              effStatus === 'empty'
                                ? 'text-rose-600'
                                : effStatus === 'low'
                                  ? 'text-amber-700'
                                  : 'text-slate-900'
                            }`}
                          >
                            {pct}%
                          </span>
                        ) : (
                          <Badge tone={getStatusBadgeTone(effStatus)} className="text-[10px] px-2 py-[1px]">
                            {formatStatusLabel(effStatus, 'toner')}
                          </Badge>
                        )}
                      </div>

                      <div className={`w-full h-2 rounded-full overflow-hidden ${meta.trackCls}`}>
                        {pct !== null ? (
                          <div
                            className={`h-full rounded-full transition-all ${
                              effStatus === 'empty' ? 'bg-rose-500' : meta.barCls
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        ) : (
                          <div
                            className={`h-full rounded-full ${
                              effStatus === 'empty'
                                ? 'bg-rose-500 w-0'
                                : effStatus === 'low'
                                  ? 'bg-amber-400 w-1/6'
                                  : effStatus === 'ok'
                                    ? `${meta.barCls} opacity-50 w-full`
                                    : 'bg-slate-300 w-0'
                            }`}
                          />
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="t3 text-slate-500 truncate" title={ch.name || meta.label}>
                          {ch.name || meta.label}
                        </span>
                        {pct !== null && (effStatus === 'low' || effStatus === 'empty') && (
                          <Badge tone={getStatusBadgeTone(effStatus)} className="text-[10px] px-1.5 py-[1px] shrink-0">
                            {formatStatusLabel(effStatus, 'toner')}
                          </Badge>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Phần 2: Trống, Cụm từ, Sấy, Hộp mực thải & linh kiện khác */}
          {otherSupplies.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-1.5 t2 font-medium text-slate-500 uppercase tracking-wider">
                <Wrench className="w-3.5 h-3.5 text-slate-400" />
                <span>Linh kiện &amp; vật tư khác ({otherSupplies.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {otherSupplies.map((s: CrSupplyItem, idx: number) => {
                  const hasPct = typeof s.percent === 'number'
                  const pct = hasPct ? Math.max(0, Math.min(100, s.percent!)) : null
                  const borderTone =
                    s.status === 'empty'
                      ? 'border-rose-200 bg-rose-50/40'
                      : s.status === 'low'
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-slate-200 bg-white'
                  return (
                    <div key={`${s.category}-${s.name}-${idx}`} className={`rounded-lg border p-2.5 space-y-1.5 ${borderTone}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {s.color && (
                              <span className={`w-2 h-2 rounded-full shrink-0 ${COLOR_META[s.color].dotCls}`} />
                            )}
                            <span className="t3 font-medium text-slate-500">
                              {CATEGORY_LABEL[s.category] || 'Vật tư khác'}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-800 truncate mt-0.5" title={s.name}>
                            {s.name}
                          </div>
                        </div>
                        {pct !== null ? (
                          <span
                            className={`text-xs font-semibold tabular-nums shrink-0 ${
                              s.status === 'empty'
                                ? 'text-rose-600'
                                : s.status === 'low'
                                  ? 'text-amber-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {pct}%
                          </span>
                        ) : (
                          <Badge tone={getStatusBadgeTone(s.status)} className="text-[10px] px-1.5 py-[1px] shrink-0">
                            {formatStatusLabel(s.status, s.category)}
                          </Badge>
                        )}
                      </div>
                      {pct !== null && (
                        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${getSupplyBarColor(s.status, s.color)}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
