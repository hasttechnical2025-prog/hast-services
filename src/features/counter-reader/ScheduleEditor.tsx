'use client'

import React, { useState } from 'react'
import { Plus, X, CalendarClock, Calendar, Network } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isValidCrTarget, type CrSchedule } from '@/lib/counter-reader'
import { fmtCrDate } from './types'

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const MINUTES = ['00', '15', '30', '45']

export function ScheduleEditor({
  value,
  onChange,
  disabled = false,
}: {
  value: CrSchedule
  onChange: (next: CrSchedule) => void
  disabled?: boolean
}) {
  const [recDay, setRecDay] = useState<string>('25')
  const [recHour, setRecHour] = useState('16')
  const [recMin, setRecMin] = useState('30')

  const [specDay, setSpecDay] = useState('29')
  const [specMonth, setSpecMonth] = useState('12')
  const [specYear, setSpecYear] = useState(String(new Date().getFullYear()))
  const [specHour, setSpecHour] = useState('10')
  const [specMin, setSpecMin] = useState('00')
  const [specError, setSpecError] = useState('')
  const [targetInput, setTargetInput] = useState('')
  const [targetError, setTargetError] = useState('')

  const targets = value.targets || []

  const addTargets = () => {
    setTargetError('')
    const parts = targetInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length === 0) return

    const invalid = parts.filter((p) => !isValidCrTarget(p))
    if (invalid.length > 0) {
      setTargetError(
        `Địa chỉ không hợp lệ: ${invalid.join(', ')}. Nhập IP (192.168.20.50), dải CIDR /24·/23·/22 (192.168.20.0/24) hoặc khoảng (192.168.20.10-50).`
      )
      return
    }

    const next = [...targets]
    for (const p of parts) {
      if (!next.includes(p) && next.length < 30) next.push(p)
    }
    onChange({ ...value, targets: next })
    setTargetInput('')
  }

  const removeTarget = (idx: number) => {
    const next = targets.filter((_, i) => i !== idx)
    onChange({
      ...value,
      targets: next,
      ...(next.length === 0 ? { onlyCustomTargets: false } : {}),
    })
  }

  const addRecurring = () => {
    const dayVal: number | 'last' =
      recDay === 'last' ? 'last' : Math.min(31, Math.max(1, Number(recDay) || 25))
    const timeVal = `${recHour}:${recMin}`
    if (value.recurring.some((r) => r.day === dayVal && r.time === timeVal)) return
    onChange({ ...value, recurring: [...value.recurring, { day: dayVal, time: timeVal }] })
  }

  const removeRecurring = (idx: number) => {
    onChange({ ...value, recurring: value.recurring.filter((_, i) => i !== idx) })
  }

  const addSpecific = () => {
    setSpecError('')
    const d = Number(specDay)
    const m = Number(specMonth)
    const y = Number(specYear)
    if (!d || d < 1 || d > 31 || !m || m < 1 || m > 12 || !y || y < 2025 || y > 2035) {
      setSpecError('Ngày không hợp lệ (nhập chuẩn DD / MM / YYYY).')
      return
    }
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const timeVal = `${specHour}:${specMin}`
    if (value.specificDates.some((s) => s.date === iso && s.time === timeVal)) return
    onChange({
      ...value,
      specificDates: [...value.specificDates, { date: iso, time: timeVal }].sort((a, b) =>
        `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)
      ),
    })
  }

  const removeSpecific = (idx: number) => {
    onChange({ ...value, specificDates: value.specificDates.filter((_, i) => i !== idx) })
  }

  return (
    <div className="space-y-3">
      {/* Lịch lặp hằng tháng */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <CalendarClock className="w-3.5 h-3.5 text-blue-600" />
          <span>Lịch lặp hằng tháng (ngày 1–31 &amp; giờ 24h)</span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {value.recurring.length === 0 ? (
            <span className="t2 text-slate-400">Chưa có mốc lặp hằng tháng</span>
          ) : (
            value.recurring.map((slot, idx) => (
              <span
                key={`${slot.day}-${slot.time}-${idx}`}
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full text-xs font-medium border border-blue-200 bg-blue-50 text-blue-700"
              >
                <span>
                  {slot.day === 'last' ? 'Cuối tháng' : `Ngày ${slot.day}`} · {slot.time}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => removeRecurring(idx)}
                    aria-label="Xóa mốc"
                    className="w-4 h-4 rounded-full bg-blue-600/15 hover:bg-blue-600/25 inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {!disabled && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <select
              value={recDay}
              onChange={(e) => setRecDay(e.target.value)}
              className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500"
            >
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={String(d)}>
                  Ngày {d}
                </option>
              ))}
              <option value="last">Ngày cuối tháng</option>
            </select>
            <span className="t2 text-slate-400">lúc</span>
            <div className="inline-flex items-center gap-1">
              <select
                value={recHour}
                onChange={(e) => setRecHour(e.target.value)}
                className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h}h
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">:</span>
              <select
                value={recMin}
                onChange={(e) => setRecMin(e.target.value)}
                className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500"
              >
                {MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={addRecurring}>
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm mốc lặp</span>
            </Button>
          </div>
        )}
      </div>

      {/* Hẹn ngày cụ thể đột xuất */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Calendar className="w-3.5 h-3.5 text-indigo-600" />
          <span>Hẹn ngày cụ thể + giờ cụ thể (chạy đúng 1 lần đột xuất)</span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {value.specificDates.length === 0 ? (
            <span className="t2 text-slate-400">Chưa có lịch hẹn riêng</span>
          ) : (
            value.specificDates.map((slot, idx) => (
              <span
                key={`${slot.date}-${slot.time}-${idx}`}
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-700"
              >
                <span>
                  {fmtCrDate(slot.date)} · {slot.time}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => removeSpecific(idx)}
                    aria-label="Xóa lịch hẹn"
                    className="w-4 h-4 rounded-full bg-indigo-600/15 hover:bg-indigo-600/25 inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {!disabled && (
          <div className="space-y-1.5 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={specDay}
                onChange={(e) => setSpecDay(e.target.value.replace(/\D/g, ''))}
                placeholder="DD"
                className="h-8 w-11 px-2 text-center rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
              />
              <span className="text-slate-400 text-xs">/</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                value={specMonth}
                onChange={(e) => setSpecMonth(e.target.value.replace(/\D/g, ''))}
                placeholder="MM"
                className="h-8 w-11 px-2 text-center rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
              />
              <span className="text-slate-400 text-xs">/</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={specYear}
                onChange={(e) => setSpecYear(e.target.value.replace(/\D/g, ''))}
                placeholder="YYYY"
                className="h-8 w-16 px-2 text-center rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
              />
              <span className="t2 text-slate-400 px-0.5">lúc</span>
              <select
                value={specHour}
                onChange={(e) => setSpecHour(e.target.value)}
                className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h}h
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">:</span>
              <select
                value={specMin}
                onChange={(e) => setSpecMin(e.target.value)}
                className="h-8 px-2 rounded-md border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500"
              >
                {MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <Button type="button" variant="outline" size="sm" onClick={addSpecific}>
                <Plus className="w-3.5 h-3.5" />
                <span>Hẹn ngày này</span>
              </Button>
            </div>
            {specError && <p className="t2 text-rose-600">{specError}</p>}
          </div>
        )}
      </div>

      {/* Chống lỡ ngày nghỉ */}
      <div className="space-y-1.5">
        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.catchUpMissed}
            onChange={(e) => onChange({ ...value, catchUpMissed: e.target.checked })}
            className="accent-blue-600 w-3.5 h-3.5"
          />
          <span>Tự động quét bù đúng 1 lần khi máy mở lại (nếu đúng giờ hẹn máy tắt)</span>
        </label>
        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value.shiftWeekendToFriday}
            onChange={(e) => onChange({ ...value, shiftWeekendToFriday: e.target.checked })}
            className="accent-blue-600 w-3.5 h-3.5"
          />
          <span>Nếu rơi vào Thứ 7 / Chủ Nhật thì tự đọc sớm vào Thứ 6 trước đó</span>
        </label>
      </div>

      {/* IP / Dải mạng đích & SNMP Community từ xa (dùng cho Agent v2.4.0+ khi khác VLAN hoặc đổi Community) */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Network className="w-3.5 h-3.5 text-teal-600" />
            <span>Cấu hình quét mạng từ xa (IP / Dải mạng đích &amp; SNMP Community)</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {targets.length === 0 ? (
            <span className="t2 text-slate-400">
              Để trống = Agent tự quét LAN &amp; cổng TCP/IP Printer Ports trên Windows
            </span>
          ) : (
            targets.map((t, idx) => (
              <span
                key={`${t}-${idx}`}
                className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full text-xs font-mono font-medium border border-teal-200 bg-teal-50 text-teal-700"
              >
                <span>{t}</span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => removeTarget(idx)}
                    aria-label="Xóa IP đích"
                    className="w-4 h-4 rounded-full bg-teal-600/15 hover:bg-teal-600/25 inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {!disabled && (
          <div className="space-y-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                value={targetInput}
                onChange={(e) => {
                  setTargetInput(e.target.value)
                  if (targetError) setTargetError('')
                }}
                placeholder="VD: 192.168.20.50 hoặc 192.168.20.0/24 (/23, /22)"
                className="h-8 flex-1 min-w-[200px] px-2.5 rounded-md border border-slate-300 bg-white font-mono text-xs text-slate-800 outline-none focus:border-blue-500"
              />
              <Button type="button" variant="outline" size="sm" onClick={addTargets}>
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm IP / dải</span>
              </Button>
            </div>
            {targetError && <p className="t2 text-rose-600">{targetError}</p>}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center pt-1 border-t border-slate-200/70">
              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  SNMP Read Community Name
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={value.community ?? ''}
                  onChange={(e) => {
                    const v = e.target.value.replace(/[\r\n\t]/g, '')
                    onChange({ ...value, community: v || undefined })
                  }}
                  placeholder="public (mặc định)"
                  className="h-8 w-full px-2.5 rounded-md border border-slate-300 bg-white font-mono text-xs text-slate-800 outline-none focus:border-blue-500"
                />
              </div>
              <div className="sm:col-span-7 sm:pt-4">
                <label
                  className={`flex items-center gap-2 text-xs ${
                    targets.length === 0 ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={disabled || targets.length === 0}
                    checked={Boolean(value.onlyCustomTargets && targets.length > 0)}
                    onChange={(e) => onChange({ ...value, onlyCustomTargets: e.target.checked })}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>Chỉ quét các IP / dải đã khai báo (không quét LAN)</span>
                </label>
              </div>
            </div>

            <p className="t3 text-slate-400">
              Agent v2.4.0+ tự nhận cấu hình này ở nhịp Heartbeat tiếp theo (≤15p) — không cần KTV quay lại máy khách.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
