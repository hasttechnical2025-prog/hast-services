'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  ChevronLeft,
  Loader2,
  Plus,
  PlusCircle,
  Printer,
  Radio,
  RefreshCw,
  Shield,
  ShieldAlert,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge, useToast } from '@/ui'
import { DEPLOY_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import {
  DEFAULT_PD_ROLE_PERMISSIONS,
  hasAnyPdAccess,
  type PdMeData,
  type PdRolePermissionConfig,
  type PdSessionView,
} from '@/lib/print-deploy'
import { CreateSessionPanel } from './CreateSessionPanel'
import { LiveSessionsPanel } from './LiveSessionsPanel'
import { PermissionsPanel } from './PermissionsPanel'

type DeployTab = 'create' | 'live' | 'perms'

export function PrintDeployView() {
  const router = useRouter()
  const { notify, toastNode } = useToast()

  const [me, setMe] = useState<PdMeData | null>(null)
  const [sessions, setSessions] = useState<PdSessionView[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tab, setTab] = useState<DeployTab>('create')
  const [openDetailSeq, setOpenDetailSeq] = useState(0)
  const [resetListSeq, setResetListSeq] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [deniedMsg, setDeniedMsg] = useState<string | null>(null)
  const rtTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const meRes = await fetch('/api/deploy/me', { cache: 'no-store' })
        if (meRes.status === 401) {
          router.replace('/login')
          return
        }
        const meJson = (await meRes.json().catch(() => ({}))) as { data?: PdMeData; error?: string }
        if (!meRes.ok || !meJson.data) {
          setDeniedMsg(meJson.error || 'Bạn không có quyền truy cập công cụ Triển khai In & Scan SMB.')
          return
        }
        setMe(meJson.data)
        setDeniedMsg(null)

        if (!hasAnyPdAccess(meJson.data.permissions)) {
          setSessions([])
          return
        }

        const sRes = await fetch('/api/deploy/sessions', { cache: 'no-store' })
        const sJson = (await sRes.json().catch(() => ({}))) as {
          data?: PdSessionView[]
          error?: string
        }
        if (sRes.ok && Array.isArray(sJson.data)) {
          setSessions(sJson.data)
          setSelectedId((prev) => {
            if (prev && sJson.data!.some((x) => x.id === prev)) return prev
            return sJson.data!.length > 0 ? sJson.data![0].id : null
          })
          if (!silent && sJson.data.length > 0) {
            setTab('live')
          } else if (!silent && !meJson.data.permissions.createSession && sJson.data.length > 0) {
            setTab('live')
          }
        }
      } finally {
        if (silent) setRefreshing(false)
        else setLoading(false)
      }
    },
    [router]
  )

  useEffect(() => {
    void loadAll(false)
  }, [loadAll])

  useRealtimeRefetch(
    DEPLOY_TOPIC,
    DATA_EVENT,
    () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
      rtTimerRef.current = setTimeout(() => {
        void loadAll(true)
      }, 350)
    },
    Boolean(me && hasAnyPdAccess(me.permissions))
  )

  useEffect(() => {
    return () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
    }
  }, [])

  const role = me?.user.role || ''
  const perms = me?.permissions
  const isKtv = role === 'ktv'
  const isAdmin = role === 'admin'
  // Mobile: KTV về /ktv, Admin/Tech về /m; Desktop: KTV về /ktv, Admin/Tech về /qlkt
  const desktopBackHref = isKtv ? '/ktv' : '/qlkt'
  const mobileBackHref = isKtv ? '/ktv' : '/m'

  const handleCreated = (created: PdSessionView) => {
    setSessions((prev) => [created, ...prev])
    setSelectedId(created.id)
    setOpenDetailSeq((n) => n + 1)
    setTab('live')
  }

  const handlePermsSaved = (next: PdRolePermissionConfig) => {
    setMe((prev) => (prev ? { ...prev, rolePermissions: next } : prev))
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 md:bg-slate-50 flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-[14px] md:text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Đang tải Triển khai In &amp; Scan SMB…
        </div>
      </div>
    )
  }

  if (deniedMsg || !me || !perms || !hasAnyPdAccess(perms)) {
    return (
      <div className="min-h-screen bg-slate-100 md:bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl md:rounded-xl p-6 text-center space-y-3 shadow-xs">
          <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
          <h1 className="text-[16px] md:text-base font-semibold text-slate-800">Chưa được cấp quyền truy cập</h1>
          <p className="text-[13.5px] md:text-xs text-slate-500 leading-relaxed">
            {deniedMsg ||
              'Admin chưa bật quyền Triển khai In & Scan SMB cho tài khoản của bạn. Vui lòng liên hệ Admin để bật trong Hệ thống › Tài khoản hoặc Phân quyền.'}
          </p>
          <Link
            href={mobileBackHref}
            className="md:hidden inline-flex items-center gap-1.5 px-4 h-[44px] rounded-xl border border-slate-300 bg-white text-[14px] font-medium text-slate-700"
          >
            <ArrowLeft className="w-4 h-4" /> Quay lại ứng dụng
          </Link>
          <Link
            href={desktopBackHref}
            className="hidden md:inline-flex items-center gap-1.5 px-4 h-9 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Quay lại ứng dụng
          </Link>
        </div>
      </div>
    )
  }

  const mobileTabs: Array<{ key: DeployTab; label: string; badge?: number }> = [
    ...(perms.createSession ? [{ key: 'create' as DeployTab, label: 'Tạo phiên' }] : []),
    { key: 'live', label: 'Đang chạy', badge: sessions.length },
    ...(isAdmin ? [{ key: 'perms' as DeployTab, label: 'Phân quyền' }] : []),
  ]
  const mobileActiveColor = isKtv ? 'text-emerald-600' : 'text-blue-600'

  return (
    <div className="min-h-screen bg-slate-100 md:bg-slate-50 flex flex-col">
      {toastNode}

      {/* MOBILE HEADER: 1 dòng gọn (~54px), xanh lá cho KTV / xanh dương cho Admin & Tech Admin */}
      <header
        className={`md:hidden sticky top-0 z-30 h-[54px] px-2.5 text-white flex items-center justify-between gap-2 shadow-sm ${
          isKtv ? 'bg-emerald-600' : 'bg-blue-600'
        }`}
      >
        <Link
          href={mobileBackHref}
          aria-label="Quay lại"
          className="w-10 h-10 rounded-xl bg-white/15 active:bg-white/25 flex items-center justify-center shrink-0"
        >
          <ChevronLeft className="w-5 h-5" />
        </Link>
        <h1 className="flex-1 text-center text-[16px] font-semibold truncate">
          Triển khai In &amp; Scan
        </h1>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadAll(true)}
          aria-label="Làm mới"
          className="w-10 h-10 rounded-xl bg-white/15 active:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </header>

      {/* DESKTOP HEADER: giữ nguyên bố cục gọn chuẩn PC */}
      <header className="hidden md:block sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Printer className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-800 truncate">
                Triển khai In UPD &amp; Scan SMB
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                Zero-Retention · Không cài dịch vụ chạy ngầm trên PC khách · Win 10 &amp; Win 11 SAC
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Badge tone="emerald">● {me.user.full_name}</Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void loadAll(true)}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Làm mới
            </Button>
            <Link
              href={desktopBackHref}
              className="h-7 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Quay lại
            </Link>
          </div>
        </div>

        <div className="bg-slate-50 border-t border-slate-200">
          <div className="max-w-6xl mx-auto px-4 flex items-center gap-5 overflow-x-auto">
            {perms.createSession && (
              <button
                type="button"
                onClick={() => setTab('create')}
                className={`py-2.5 text-xs border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                  tab === 'create'
                    ? 'border-blue-600 text-blue-700 font-semibold'
                    : 'border-transparent text-slate-500 font-medium hover:text-slate-800'
                }`}
              >
                <Plus className="w-3.5 h-3.5" /> Tạo phiên mới
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab('live')}
              className={`py-2.5 text-xs border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                tab === 'live'
                  ? 'border-blue-600 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-500 font-medium hover:text-slate-800'
              }`}
            >
              <Radio className="w-3.5 h-3.5" /> Phiên đang chạy
              {sessions.length > 0 && (
                <Badge tone="blue" className="px-1.5 py-0 text-[10px]">
                  {sessions.length}
                </Badge>
              )}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab('perms')}
                className={`py-2.5 text-xs border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                  tab === 'perms'
                    ? 'border-blue-600 text-blue-700 font-semibold'
                    : 'border-transparent text-slate-500 font-medium hover:text-slate-800'
                }`}
              >
                <Shield className="w-3.5 h-3.5" /> Phân quyền
                <Badge tone="slate" className="px-1.5 py-0 text-[10px]">
                  Admin
                </Badge>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-3 md:px-4 pt-3.5 md:pt-5 pb-24 md:pb-8">
        {tab === 'create' && perms.createSession && (
          <CreateSessionPanel onCreated={handleCreated} notify={notify} />
        )}
        {tab === 'live' && (
          <LiveSessionsPanel
            sessions={sessions}
            selectedId={selectedId}
            onSelectId={setSelectedId}
            installHost={me.installHost}
            permissions={perms}
            canViewAll={isAdmin || Boolean(perms.viewAllSessions)}
            openDetailSeq={openDetailSeq}
            resetListSeq={resetListSeq}
            onRefresh={() => loadAll(true)}
            notify={notify}
          />
        )}
        {tab === 'perms' && isAdmin && (
          <PermissionsPanel
            initialConfig={me.rolePermissions || DEFAULT_PD_ROLE_PERMISSIONS}
            onSaved={handlePermsSaved}
            notify={notify}
          />
        )}
      </main>

      {/* MOBILE BOTTOM NAV: vừa tầm ngón cái, đồng bộ /ktv & /counter/m */}
      <nav
        className={`md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 grid pb-[env(safe-area-inset-bottom)] ${
          mobileTabs.length === 3 ? 'grid-cols-3' : mobileTabs.length === 2 ? 'grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {mobileTabs.map((t) => {
          const active = tab === t.key
          const Icon = t.key === 'create' ? PlusCircle : t.key === 'live' ? Radio : Shield
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                if (t.key === 'live' && tab === 'live') setResetListSeq((n) => n + 1)
                setTab(t.key)
              }}
              className={`relative py-2.5 flex flex-col items-center justify-center gap-0.5 text-[12.5px] font-semibold cursor-pointer ${
                active ? mobileActiveColor : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              {t.badge && t.badge > 0 ? (
                <span className="absolute top-1 right-1/2 translate-x-6 min-w-[19px] h-[19px] px-1 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center">
                  {t.badge}
                </span>
              ) : null}
              <span>{t.label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
