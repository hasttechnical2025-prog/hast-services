'use client'

import React, { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useDirtyState } from '@/ui'
import {
  DEFAULT_PD_ROLE_PERMISSIONS,
  PD_PERM_META,
  type PdPermKey,
  type PdRolePermissionConfig,
} from '@/lib/print-deploy'

export function PermissionsPanel({
  initialConfig,
  onSaved,
  notify,
}: {
  initialConfig: PdRolePermissionConfig
  onSaved: (next: PdRolePermissionConfig) => void
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  const [draft, setDraft] = useState<PdRolePermissionConfig>(initialConfig || DEFAULT_PD_ROLE_PERMISSIONS)
  const dirty = useDirtyState(draft)

  useEffect(() => {
    dirty.syncFromServer(initialConfig, (v) => setDraft(v))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialConfig])

  const toggle = (role: 'tech_admin' | 'ktv', key: PdPermKey) => {
    setDraft((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        [key]: !prev[role][key],
      },
    }))
  }

  const handleSave = async () => {
    if (!dirty.canSave) return
    dirty.setSaving(true)
    try {
      const res = await fetch('/api/deploy/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rolePermissions: draft }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        data?: { rolePermissions: PdRolePermissionConfig }
        error?: string
      }
      if (!res.ok || !json.data?.rolePermissions) {
        notify('error', json.error || 'Không lưu được phân quyền.')
        return
      }
      const saved = json.data.rolePermissions
      setDraft(saved)
      dirty.markSaved(saved)
      onSaved(saved)
      notify('success', 'Đã lưu ma trận phân quyền In & Scan SMB.')
    } catch {
      notify('error', 'Lỗi kết nối khi lưu phân quyền.')
    } finally {
      dirty.setSaving(false)
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">
            Ma trận phân quyền Triển khai In &amp; Scan SMB
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Riêng <strong>KTV</strong> chỉ có hiệu lực với nhân sự đã bật công tắc <em>In &amp; Scan</em> trong <strong>Hệ thống › Tài khoản</strong>. Vai trò <strong>Staff</strong> luôn ẩn hoàn toàn.
          </p>
        </div>
        <Button
          type="button"
          disabled={!dirty.canSave && dirty.saveState !== 'saved'}
          onClick={handleSave}
          className={
            dirty.saveState === 'saved'
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-100'
              : ''
          }
        >
          {dirty.saveState === 'saving' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Đang lưu…
            </>
          ) : dirty.saveState === 'saved' ? (
            <>
              <Check className="w-3.5 h-3.5" /> Đã lưu
            </>
          ) : (
            'Lưu phân quyền'
          )}
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-semibold uppercase text-slate-500">
            <tr>
              <th className="px-4 py-2.5">Quyền thao tác</th>
              <th className="px-3 py-2.5 text-center whitespace-nowrap">Admin</th>
              <th className="px-3 py-2.5 text-center whitespace-nowrap">Tech Admin</th>
              <th className="px-3 py-2.5 text-center whitespace-nowrap text-slate-400">Staff (ẩn)</th>
              <th className="px-3 py-2.5 text-center whitespace-nowrap">KTV (đã bật)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {PD_PERM_META.map((row) => {
              const ktvLocked = row.adminOnly || row.key === 'viewAllSessions'
              return (
                <tr key={row.key} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-slate-800">{row.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{row.desc}</div>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <input type="checkbox" checked disabled className="w-4 h-4 accent-blue-600 opacity-60" />
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {row.adminOnly ? (
                      <span className="text-slate-300">—</span>
                    ) : (
                      <input
                        type="checkbox"
                        checked={draft.tech_admin[row.key]}
                        onChange={() => toggle('tech_admin', row.key)}
                        className="w-4 h-4 accent-blue-600 cursor-pointer"
                      />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <Badge tone="slate">Khóa</Badge>
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    {row.adminOnly ? (
                      <span className="text-slate-300">—</span>
                    ) : ktvLocked ? (
                      <Badge tone="slate" title="Bảo vệ riêng tư giữa các KTV">
                        Của mình
                      </Badge>
                    ) : (
                      <input
                        type="checkbox"
                        checked={draft.ktv[row.key]}
                        onChange={() => toggle('ktv', row.key)}
                        className="w-4 h-4 accent-blue-600 cursor-pointer"
                      />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
