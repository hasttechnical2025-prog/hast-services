'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { Check, Loader2, ShieldAlert, Save, RotateCcw, Lock, Timer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge, useDirtyState, useToast } from '@/ui'
import { isSameDirtyValue, normDirtyNumber } from '@/lib/dirty-state'
import {
  CR_CONFIGURABLE_ROLES,
  CR_PERMISSION_ROWS,
  DEFAULT_CR_ON_DEMAND_LIMITS,
  DEFAULT_CR_PERMISSIONS,
  KTV_ENABLED_CR_DEFAULTS,
  KTV_MOBILE_ALLOWED_PERMS,
  type CrConfigurableRole,
  type CrOnDemandLimits,
  type CrPermKey,
  type CrPermMap,
} from '@/lib/counter-reader'
import { useCrSession } from './CounterShell'

type PermissionsDraft = {
  perms: Record<'admin' | CrConfigurableRole, CrPermMap>
  limits: CrOnDemandLimits
}

function normalizePermissionsDraft(d: PermissionsDraft) {
  const normRole = (m: CrPermMap, ktvOnly = false) => {
    const out: Record<string, boolean> = {}
    for (const row of CR_PERMISSION_ROWS) {
      if (row.adminOnly) continue
      out[row.key] = ktvOnly && !KTV_MOBILE_ALLOWED_PERMS.has(row.key) ? false : Boolean(m?.[row.key])
    }
    return out
  }
  return {
    tech_admin: normRole(d.perms.tech_admin),
    staff: normRole(d.perms.staff),
    ktv: normRole(d.perms.ktv, true),
    limits: {
      cooldownMinutes: normDirtyNumber(d.limits.cooldownMinutes, 30, { min: 0, max: 1440, integer: true }),
      ktvDailyLimit: normDirtyNumber(d.limits.ktvDailyLimit, 10, { min: 0, max: 500, integer: true }),
    },
  }
}

function SystemPermissionsContent() {
  const { me } = useCrSession()
  const { notify, toastNode } = useToast()
  const { confirm, confirmNode } = useConfirm()

  const [perms, setPerms] = useState<Record<'admin' | CrConfigurableRole, CrPermMap>>(DEFAULT_CR_PERMISSIONS)
  const [limits, setLimits] = useState<CrOnDemandLimits>(DEFAULT_CR_ON_DEMAND_LIMITS)
  const [loading, setLoading] = useState(true)

  const draft = useMemo<PermissionsDraft>(() => ({ perms, limits }), [perms, limits])
  const dirty = useDirtyState(draft, { normalize: normalizePermissionsDraft })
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
          const loadedPerms = (j.data.permissions || DEFAULT_CR_PERMISSIONS) as Record<
            'admin' | CrConfigurableRole,
            CrPermMap
          >
          const loadedLimits = (j.data.onDemandLimits || DEFAULT_CR_ON_DEMAND_LIMITS) as CrOnDemandLimits
          dirty.syncFromServer({ perms: loadedPerms, limits: loadedLimits }, (next) => {
            setPerms(next.perms)
            setLimits(next.limits)
          })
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

  const toggle = (r: CrConfigurableRole, key: CrPermKey) => {
    if (key === 'configSystem') return
    if (r === 'ktv' && !KTV_MOBILE_ALLOWED_PERMS.has(key)) return
    setPerms((prev) => ({
      ...prev,
      [r]: { ...prev[r], [key]: !prev[r][key] },
    }))
  }

  const handleSave = async () => {
    if (!dirty.canSave) return
    setSaving(true)
    try {
      // Hướng A: cột KTV chỉ lưu đúng 3 quyền có trên giao diện Mobile /counter/m
      const sanitizedKtv = { ...perms.ktv }
      for (const row of CR_PERMISSION_ROWS) {
        if (!KTV_MOBILE_ALLOWED_PERMS.has(row.key)) sanitizedKtv[row.key] = false
      }
      const cleanLimits: CrOnDemandLimits = {
        cooldownMinutes: normDirtyNumber(limits.cooldownMinutes, 0, { min: 0, max: 1440, integer: true }),
        ktvDailyLimit: normDirtyNumber(limits.ktvDailyLimit, 0, { min: 0, max: 500, integer: true }),
      }
      const res = await fetch('/api/counter/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          permissions: {
            tech_admin: perms.tech_admin,
            staff: perms.staff,
            ktv: sanitizedKtv,
          },
          onDemandLimits: cleanLimits,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Lỗi lưu cấu hình')
      const savedPerms: Record<'admin' | CrConfigurableRole, CrPermMap> = {
        ...perms,
        ktv: sanitizedKtv,
      }
      setPerms(savedPerms)
      setLimits(cleanLimits)
      dirty.markSaved({ perms: savedPerms, limits: cleanLimits })
      notify('success', 'Đã lưu phân quyền & giới hạn Gửi lệnh đọc (áp dụng tức thì trên cả PC và Mobile).')
    } catch (e: unknown) {
      notify('error', e instanceof Error ? e.message : 'Lỗi lưu')
    } finally {
      setSaving(false)
    }
  }

  const handleReset = async () => {
    const ok = await confirm(
      'Khôi phục phân quyền & giới hạn mặc định?\n\nĐưa quyền của Tech Admin, Staff, KTV và giới hạn Gửi lệnh đọc (30 phút · 10 lượt/ngày) về mặc định.',
      { confirmLabel: 'Khôi phục', danger: false }
    )
    if (!ok) return
    const nextPerms: Record<'admin' | CrConfigurableRole, CrPermMap> = {
      admin: { ...DEFAULT_CR_PERMISSIONS.admin },
      tech_admin: { ...DEFAULT_CR_PERMISSIONS.tech_admin },
      staff: { ...DEFAULT_CR_PERMISSIONS.staff },
      ktv: { ...KTV_ENABLED_CR_DEFAULTS },
    }
    const nextLimits: CrOnDemandLimits = { ...DEFAULT_CR_ON_DEMAND_LIMITS }
    setPerms(nextPerms)
    setLimits(nextLimits)
    const alreadyDefault =
      dirty.baseline !== null &&
      isSameDirtyValue(dirty.baseline, { perms: nextPerms, limits: nextLimits }, normalizePermissionsDraft)
    notify(
      'success',
      alreadyDefault
        ? 'Cấu hình đã khớp đúng giá trị mặc định đang lưu.'
        : 'Đã đặt lại mặc định — bấm Lưu cấu hình để ghi xuống DB.'
    )
  }

  return (
    <>
      {toastNode}
      {confirmNode}

      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Ma trận phân quyền Counter Reader (Tùy chỉnh)</h2>
            <p className="t2 text-slate-500">
              Admin tick bật/tắt trực tiếp quyền cho <strong>Tech Admin</strong>, <strong>Staff</strong> và <strong>KTV</strong> — áp dụng cho cả API server, PC và Mobile. Riêng cột <strong>KTV</strong> chỉ áp dụng cho 3 chức năng trên Mobile (<code className="font-mono">/counter/m</code>) của KTV đã bật công tắc trong <strong>Hệ thống › Tài khoản</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="gap-1.5" onClick={handleReset}>
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Mặc định</span>
            </Button>
            <Button
              size="sm"
              className={`gap-1.5 ${
                dirty.saveState === 'saved'
                  ? 'bg-emerald-600 hover:bg-emerald-600 text-white disabled:opacity-95'
                  : ''
              }`}
              disabled={loading || !dirty.canSave}
              onClick={handleSave}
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
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold w-28">Nhóm</th>
                <th className="px-3 py-2 text-left font-semibold">Chức năng</th>
                <th className="px-3 py-2 text-center font-semibold w-28">
                  <span className="inline-flex items-center gap-1">
                    <Lock className="w-3 h-3 text-slate-400" /> Admin
                  </span>
                </th>
                {CR_CONFIGURABLE_ROLES.map((r) => (
                  <th key={r.key} className="px-3 py-2 text-center font-semibold w-28 border-l border-slate-200">
                    {r.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 t1">
              {CR_PERMISSION_ROWS.map((row) => (
                <tr key={row.key} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2">
                    <Badge tone={row.adminOnly ? 'blue' : 'slate'}>{row.group}</Badge>
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-800">{row.label}</td>
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" checked disabled className="accent-blue-600 w-4 h-4 opacity-60 cursor-not-allowed" />
                  </td>
                  {CR_CONFIGURABLE_ROLES.map((r) => {
                    const ktvDesktopOnly = r.key === 'ktv' && !KTV_MOBILE_ALLOWED_PERMS.has(row.key)
                    if (ktvDesktopOnly) {
                      return (
                        <td
                          key={r.key}
                          className="px-3 py-2 text-center border-l border-slate-100 text-slate-300 select-none"
                          title="Chỉ áp dụng trên giao diện PC Office (KTV chỉ dùng Mobile /counter/m)"
                        >
                          —
                        </td>
                      )
                    }
                    return (
                      <td key={r.key} className="px-3 py-2 text-center border-l border-slate-100">
                        <input
                          type="checkbox"
                          checked={Boolean(perms[r.key]?.[row.key])}
                          disabled={Boolean(row.adminOnly)}
                          onChange={() => toggle(r.key, row.key)}
                          className={[
                            'accent-blue-600 w-4 h-4',
                            row.adminOnly ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer',
                          ].join(' ')}
                        />
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Giới hạn nút Gửi lệnh đọc cho KTV & vai trò ngoài Admin */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex items-center gap-2">
          <Timer className="w-4 h-4 text-blue-600 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Giới hạn nút &ldquo;Gửi lệnh đọc&rdquo; (chống bấm liên tục)</h2>
            <p className="t2 text-slate-500">
              Áp dụng cho <strong>KTV</strong> và các vai trò ngoài Admin. Quản trị viên (Admin) luôn bỏ qua giới hạn này để test bất kỳ lúc nào.
            </p>
          </div>
        </div>
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">
              Thời gian chờ giữa 2 lần Gửi lệnh đọc / trạm (phút)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={1440}
                value={limits.cooldownMinutes}
                onChange={(e) =>
                  setLimits((prev) => ({
                    ...prev,
                    cooldownMinutes: Math.max(0, Math.min(1440, Math.trunc(Number(e.target.value) || 0))),
                  }))
                }
                className="h-9 w-28 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800 tabular-nums outline-none focus:border-blue-500"
              />
              <span className="t2 text-slate-500">phút · đặt <strong>0</strong> để tắt thời gian chờ (mặc định 30)</span>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-slate-700">
              Số lượt Gửi lệnh đọc tối đa / ngày / KTV
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={500}
                value={limits.ktvDailyLimit}
                onChange={(e) =>
                  setLimits((prev) => ({
                    ...prev,
                    ktvDailyLimit: Math.max(0, Math.min(500, Math.trunc(Number(e.target.value) || 0))),
                  }))
                }
                className="h-9 w-28 px-2.5 rounded-md border border-slate-300 bg-white text-xs text-slate-800 tabular-nums outline-none focus:border-blue-500"
              />
              <span className="t2 text-slate-500">lượt/ngày · đặt <strong>0</strong> để không giới hạn (mặc định 10)</span>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export function SystemPermissionsView() {
  return <SystemPermissionsContent />
}
