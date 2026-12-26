'use client'

import React, { useEffect, useState } from 'react'
import { Check, Loader2, Send, Save, ShieldAlert, MessageSquare, Droplets } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useDirtyState, useToast } from '@/ui'
import { normDirtyNumber, normDirtyText } from '@/lib/dirty-state'
import { DEFAULT_CR_TELEGRAM, type CrTelegramConfig } from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'

function normalizeTelegramConfig(c: CrTelegramConfig) {
  return {
    enabled: Boolean(c.enabled),
    chatId: normDirtyText(c.chatId),
    alertOfflineHours: normDirtyNumber(c.alertOfflineHours, 48, { min: 6, max: 168, integer: true }),
    sendOnScheduleClose: Boolean(c.sendOnScheduleClose),
    alertCounterDrop: Boolean(c.alertCounterDrop),
    tonerAlertThreshold: normDirtyNumber(c.tonerAlertThreshold, 15, { min: 5, max: 50, integer: true }),
  }
}

function SystemTelegramContent() {
  const { me, loadDashboard, refreshMe } = useCrSession()
  const { notify, toastNode } = useToast()

  const [cfg, setCfg] = useState<CrTelegramConfig>(DEFAULT_CR_TELEGRAM)
  const [defaultGroupId, setDefaultGroupId] = useState('')
  const [botReady, setBotReady] = useState(false)
  const [loading, setLoading] = useState(true)
  const [testing, setTesting] = useState(false)

  const dirty = useDirtyState(cfg, { normalize: normalizeTelegramConfig })
  const { setSaving } = dirty

  useEffect(() => {
    if (me?.user.role !== 'admin') {
      setLoading(false)
      return
    }
    fetch('/api/counter/settings', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j.data) {
          dirty.syncFromServer(j.data.telegram as CrTelegramConfig, (next) => setCfg(next))
          setDefaultGroupId(j.data.defaultGroupId || '')
          setBotReady(Boolean(j.data.botConfigured))
        }
      })
      .finally(() => setLoading(false))
  }, [me?.user.role]) // eslint-disable-line react-hooks/exhaustive-deps

  if (me?.user.role !== 'admin') {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2 max-w-lg mx-auto mt-8">
        <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
        <h2 className="text-sm font-semibold text-slate-900">Chỉ dành cho Quản trị viên (Admin)</h2>
      </div>
    )
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dirty.canSave) return
    setSaving(true)
    try {
      const cleanCfg: CrTelegramConfig = normalizeTelegramConfig(cfg)
      const res = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegram: cleanCfg }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu cấu hình')
      setCfg(cleanCfg)
      dirty.markSaved(cleanCfg)
      notify('success', 'Đã lưu cấu hình Telegram & ngưỡng cảnh báo mực.')
      void loadDashboard({ silent: true })
      void refreshMe()
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    try {
      const res = await fetch('/api/counter/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'test', chatId: cfg.chatId.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Gửi test thất bại')
      const target = cfg.chatId.trim() ? `Chat ID ${cfg.chatId.trim()}` : 'nhóm mặc định'
      notify('success', `Đã gửi tin kiểm tra tới ${target} qua @HAST_Report_bot.`)
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi gửi test')
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      {toastNode}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2 items-stretch">
        <form onSubmit={handleSave} className="xl:col-span-7 h-full flex flex-col bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Thông báo Telegram (@HAST_Report_bot)</h2>
                <Badge tone={botReady ? 'emerald' : 'amber'}>{botReady ? 'Bot đã nối sẵn' : 'Thiếu BOT_TOKEN'}</Badge>
              </div>
              <p className="t2 text-slate-500 mt-0.5">
                Dùng chung Bot Telegram sẵn có của App Sổ công tác — chỉ gửi tin tổng hợp &amp; cảnh báo thật (không spam).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCfg((c) => ({ ...c, enabled: !c.enabled }))}
              className={[
                'relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer shrink-0',
                cfg.enabled ? 'bg-blue-600' : 'bg-slate-300',
              ].join(' ')}
              aria-label="Bật tắt Telegram"
            >
              <span
                className={[
                  'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
                  cfg.enabled ? 'translate-x-4' : 'translate-x-0.5',
                ].join(' ')}
              />
            </button>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400">Đang tải cấu hình…</p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Chat ID / Group ID riêng (để trống = dùng nhóm mặc định)
                  </label>
                  <input
                    value={cfg.chatId}
                    onChange={(e) => setCfg((c) => ({ ...c, chatId: e.target.value }))}
                    placeholder={defaultGroupId || 'VD: -100xxxxxxxxxx'}
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Cảnh báo Telegram khi Agent Offline quá (giờ)
                  </label>
                  <input
                    type="number"
                    min={6}
                    max={168}
                    value={cfg.alertOfflineHours}
                    onChange={(e) => setCfg((c) => ({ ...c, alertOfflineHours: Number(e.target.value) || 48 }))}
                    className="h-9 w-full px-2.5 rounded-md border border-slate-300 text-xs outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-lg bg-slate-50/70 border border-slate-200 p-3.5">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.sendOnScheduleClose}
                    onChange={(e) => setCfg((c) => ({ ...c, sendOnScheduleClose: e.target.checked }))}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>Cho phép gửi báo cáo tổng hợp counter qua Telegram</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.alertCounterDrop}
                    onChange={(e) => setCfg((c) => ({ ...c, alertCounterDrop: e.target.checked }))}
                    className="accent-blue-600 w-3.5 h-3.5"
                  />
                  <span>Báo ngay lập tức khi phát hiện counter giảm bất thường</span>
                </label>
              </div>

              <div className="rounded-lg bg-blue-50/40 border border-blue-100 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="text-xs font-semibold text-slate-800">
                      Cảnh báo mực &amp; vật tư tiêu hao (chỉ tab Cảnh báo PC)
                    </span>
                  </div>
                  <Badge tone="slate">Không gửi Telegram</Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-5">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Ngưỡng báo sắp hết mực (%)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={50}
                      value={cfg.tonerAlertThreshold}
                      onChange={(e) =>
                        setCfg((c) => ({
                          ...c,
                          tonerAlertThreshold: Math.max(5, Math.min(50, Number(e.target.value) || 15)),
                        }))
                      }
                      className="h-9 w-full px-2.5 rounded-md border border-slate-300 bg-white text-xs outline-none focus:border-blue-500"
                    />
                  </div>
                  <p className="sm:col-span-7 t2 text-slate-500 leading-relaxed sm:pt-4">
                    Chỉ tạo cảnh báo cho máy đã ghép Sổ công tác (mực ≤ {cfg.tonerAlertThreshold}%, hộp mực thải đầy/gần đầy hoặc vật tư báo hết 0%). Tự đóng khi máy nạp mực mới.
                  </p>
                </div>
              </div>

              <div className="mt-auto pt-3 border-t border-slate-100 flex justify-end gap-2">
                <Button type="button" variant="outline" className="gap-1.5" disabled={testing} onClick={handleTest}>
                  <Send className="w-3.5 h-3.5" />
                  <span>{testing ? 'Đang gửi…' : 'Gửi tin test'}</span>
                </Button>
                <Button
                  type="submit"
                  className={`gap-1.5 ${
                    dirty.saveState === 'saved'
                      ? 'bg-emerald-600 hover:bg-emerald-600 text-white disabled:opacity-95'
                      : ''
                  }`}
                  disabled={!dirty.canSave}
                >
                  {dirty.saveState === 'saving' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : dirty.saveState === 'saved' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {dirty.saveState === 'saving'
                      ? 'Đang lưu…'
                      : dirty.saveState === 'saved'
                        ? 'Đã lưu'
                        : 'Lưu cấu hình'}
                  </span>
                </Button>
              </div>
            </>
          )}
        </form>

        <div className="xl:col-span-5 h-full flex flex-col bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">Xem trước tin nhắn</h3>
            </div>
            <Badge tone="sky">@HAST_Report_bot</Badge>
          </div>
          <div className="flex-1 rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 t1 text-slate-700 leading-relaxed">
            <div className="font-semibold text-slate-900">📊 BÁO CÁO COUNTER TỰ ĐỘNG — KỲ 12/2026</div>
            <div>• Tổng số máy: Online / Offline theo thời gian thực</div>
            <div>• Sản lượng Đen trắng &amp; Màu kỳ chốt</div>
            <div className="pt-1 border-t border-slate-200/80 text-amber-800">
              ⚠ Tự cảnh báo khi có máy tụt counter hoặc Agent offline quá {cfg.alertOfflineHours}h.
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 t2 text-slate-400">
            Online/Offline cập nhật sau 40p không Heartbeat · Cron kiểm tra &amp; báo Telegram lúc 09:00 (T2–T7) · Cảnh báo mực (≤ {cfg.tonerAlertThreshold}%) chỉ hiển thị ở tab Cảnh báo PC cho Office.
          </div>
        </div>
      </div>
    </>
  )
}

export function SystemTelegramView() {
  return <SystemTelegramContent />
}
