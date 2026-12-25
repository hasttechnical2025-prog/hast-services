'use client'

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  Printer,
  Bell,
  Cpu,
  Settings,
  ChevronDown,
  ChevronRight,
  GripVertical,
  RotateCcw,
  ArrowLeft,
  AlertCircle,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { roleLabel } from '@/lib/users-validate'
import { COUNTER_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import type { CrDashboardData, CrMeData } from './types'

const DEFAULT_W = 208
const MIN_W = 176
const MAX_W = 320
const STORAGE_KEY = 'cr:sidebar-w'

function getCurrentVnMonth() {
  const vn = new Date(Date.now() + 7 * 3600 * 1000)
  return vn.toISOString().slice(0, 7)
}

interface CrSessionContextValue {
  me: CrMeData | null
  loading: boolean
  refreshMe: () => Promise<void>
  dashboard: CrDashboardData | null
  dashLoading: boolean
  dashMonth: string
  dashAllMachines: boolean
  loadDashboard: (opts?: { month?: string; allMachines?: boolean; silent?: boolean }) => Promise<CrDashboardData | null>
  patchDashboard: (updater: (prev: CrDashboardData) => CrDashboardData) => void
}

const CrSessionCtx = createContext<CrSessionContextValue | null>(null)

export function useCrSession() {
  const ctx = useContext(CrSessionCtx)
  if (!ctx) throw new Error('useCrSession must be used inside CounterDeskLayout')
  return ctx
}

function CountPill({ n }: { n: number }) {
  if (!n || n <= 0) return null
  return (
    <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold leading-none shrink-0">
      {n > 99 ? '99+' : n}
    </span>
  )
}

function resolveBreadcrumb(pathname: string): string {
  if (pathname.startsWith('/counter/printers/')) {
    const raw = pathname.slice('/counter/printers/'.length)
    try {
      return `Chi tiết máy ${decodeURIComponent(raw)}`
    } catch {
      return 'Chi tiết máy'
    }
  }
  if (pathname.startsWith('/counter/agents') || pathname.startsWith('/counter/customers')) {
    return 'Danh sách trạm Agent'
  }
  if (pathname.startsWith('/counter/alerts')) return 'Cảnh báo'
  if (pathname.startsWith('/counter/system/telegram')) return 'Hệ thống › Telegram & Cảnh báo'
  if (pathname.startsWith('/counter/system/agent-update')) return 'Hệ thống › Cập nhật Agent'
  if (pathname.startsWith('/counter/system/permissions')) return 'Hệ thống › Phân quyền'
  return 'Danh sách máy'
}

/**
 * Persistent Desktop Layout Shell for /counter/(desk)/*
 * - Stays mounted across ALL route transitions -> ZERO white/blank screen flicker!
 * - Caches `me` + `dashboard` across pages so switching tabs is instantaneous.
 * - Clean 4-item Sidebar (zero duplication with App Sổ công tác).
 */
export function CounterDeskLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/counter/counters'
  const router = useRouter()

  const [me, setMe] = useState<CrMeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [sysOpen, setSysOpen] = useState(true)

  const [dashboard, setDashboard] = useState<CrDashboardData | null>(null)
  const [dashLoading, setDashLoading] = useState(false)
  const [dashMonth, setDashMonth] = useState(getCurrentVnMonth)
  const [dashAllMachines, setDashAllMachines] = useState(false)
  const dashMonthRef = useRef(dashMonth)
  const dashAllRef = useRef(dashAllMachines)
  dashMonthRef.current = dashMonth
  dashAllRef.current = dashAllMachines

  const [sideW, setSideW] = useState(DEFAULT_W)
  const sideWRef = useRef(DEFAULT_W)
  const dragRef = useRef<{ sx: number; sw: number } | null>(null)
  const rtTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const patchDashboard = useCallback((updater: (prev: CrDashboardData) => CrDashboardData) => {
    setDashboard((prev) => (prev ? updater(prev) : prev))
  }, [])

  useEffect(() => {
    sideWRef.current = sideW
  }, [sideW])

  useEffect(() => {
    try {
      const saved = parseInt(localStorage.getItem(STORAGE_KEY) || '', 10)
      if (saved >= MIN_W && saved <= MAX_W) setSideW(saved)
    } catch {
      /* ignore */
    }
  }, [])

  const onMove = (e: PointerEvent) => {
    const d = dragRef.current
    if (!d) return
    setSideW(Math.min(MAX_W, Math.max(MIN_W, d.sw + (e.clientX - d.sx))))
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    document.body.style.userSelect = ''
    try {
      localStorage.setItem(STORAGE_KEY, String(sideWRef.current))
    } catch {
      /* ignore */
    }
  }
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault()
    dragRef.current = { sx: e.clientX, sw: sideWRef.current }
    document.body.style.userSelect = 'none'
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const refreshMe = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch('/api/counter/me', { cache: 'no-store' })
      if (res.status === 401) {
        router.replace('/login')
        return
      }
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.data) {
        setLoadError(json.error || 'Không tải được phiên Counter Reader.')
        return
      }
      setMe(json.data)
    } catch {
      setLoadError('Lỗi kết nối máy chủ. Kiểm tra mạng rồi bấm Thử lại.')
    } finally {
      setLoading(false)
    }
  }, [router])

  const loadDashboard = useCallback(
    async (opts?: { month?: string; allMachines?: boolean; silent?: boolean }) => {
      const targetMonth = opts?.month ?? dashMonthRef.current
      const targetAll = opts?.allMachines ?? dashAllRef.current
      if (opts?.month !== undefined) setDashMonth(targetMonth)
      if (opts?.allMachines !== undefined) setDashAllMachines(targetAll)

      if (!opts?.silent) setDashLoading(true)
      try {
        const qs = new URLSearchParams({ month: targetMonth })
        if (targetAll) qs.set('allMachines', '1')
        const res = await fetch(`/api/counter/dashboard?${qs.toString()}`, { cache: 'no-store' })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json.data) return null
        setDashboard(json.data as CrDashboardData)
        return json.data as CrDashboardData
      } catch {
        return null
      } finally {
        setDashLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    refreshMe()
  }, [refreshMe])

  // KTV chỉ sử dụng giao diện Mobile (/counter/m); nếu gõ trực tiếp link PC thì tự chuyển về /counter/m
  useEffect(() => {
    if (me?.user.role === 'ktv') {
      router.replace('/counter/m')
    }
  }, [me, router])

  // Prefetch dashboard once user is authorized so every tab opens immediately
  useEffect(() => {
    if (me && me.user.role !== 'ktv' && (me.user.role === 'admin' || me.permissions.viewCounters) && !dashboard) {
      loadDashboard({ silent: false })
    }
  }, [me, dashboard, loadDashboard])

  // Realtime broadcast: tự cập nhật (debounce 350ms để tránh refetch đúp khi vừa thao tác)
  const canListenRealtime = Boolean(
    me && me.user.role !== 'ktv' && (me.user.role === 'admin' || me.permissions.viewCounters)
  )
  useRealtimeRefetch(
    COUNTER_TOPIC,
    DATA_EVENT,
    () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
      rtTimerRef.current = setTimeout(() => {
        loadDashboard({ silent: true })
        refreshMe()
      }, 350)
    },
    canListenRealtime
  )
  useEffect(() => {
    return () => {
      if (rtTimerRef.current) clearTimeout(rtTimerRef.current)
    }
  }, [])

  if (loading) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-slate-200 text-slate-500 text-sm">
        Đang tải Counter Reader…
      </div>
    )
  }

  if (loadError || !me) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-slate-200 p-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-3 shadow-sm">
          <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
          <div className="text-sm font-semibold text-slate-800">Không tải được Counter Reader</div>
          <p className="text-xs text-slate-500">{loadError || 'Phiên đăng nhập không hợp lệ.'}</p>
          <div className="flex justify-center gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => {
                setLoading(true)
                refreshMe()
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Thử lại</span>
            </Button>
            <Link
              href="/qlkt"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Về Sổ công tác
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (me.user.role === 'ktv') {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-slate-200 text-slate-500 text-sm">
        Đang chuyển sang giao diện Mobile…
      </div>
    )
  }

  const isAdmin = me.user.role === 'admin'
  if (!isAdmin && !me.permissions.viewCounters) {
    const fallbackHref = '/qlkt'
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-slate-200 p-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-slate-200 p-6 text-center space-y-3 shadow-sm">
          <div className="text-sm font-semibold text-slate-800">Chưa mở quyền Đọc Counter tự động</div>
          <p className="text-xs text-slate-500">
            Tính năng này hiện đang được Admin mở thử nghiệm. Liên hệ Admin khi cần cấp quyền sử dụng.
          </p>
          <Link
            href={fallbackHref}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Quay lại Sổ công tác
          </Link>
        </div>
      </div>
    )
  }

  const initials = (me.user.full_name || '?')
    .split(/\s+/)
    .slice(-2)
    .map((s) => s[0] || '')
    .join('')
    .toUpperCase()

  const alertsBadge = dashboard ? dashboard.summary.unresolvedAlerts : me.unresolvedAlerts

  const navItems = [
    {
      href: '/counter/counters',
      label: 'Danh sách máy',
      icon: Printer,
      active: pathname.startsWith('/counter/counters') || pathname.startsWith('/counter/printers'),
      badge: 0,
    },
    {
      href: '/counter/agents',
      label: 'Danh sách trạm Agent',
      icon: Cpu,
      active: pathname.startsWith('/counter/agents') || pathname.startsWith('/counter/customers'),
      badge: 0,
    },
    {
      href: '/counter/alerts',
      label: 'Cảnh báo',
      icon: Bell,
      active: pathname.startsWith('/counter/alerts'),
      badge: alertsBadge,
    },
  ]

  const systemSubNav = [
    { href: '/counter/system/telegram', label: 'Telegram & Cảnh báo' },
    { href: '/counter/system/agent-update', label: 'Cập nhật Agent' },
    { href: '/counter/system/permissions', label: 'Phân quyền' },
  ]

  const breadcrumb = resolveBreadcrumb(pathname)

  return (
    <CrSessionCtx.Provider
      value={{
        me,
        loading,
        refreshMe,
        dashboard,
        dashLoading,
        dashMonth,
        dashAllMachines,
        loadDashboard,
        patchDashboard,
      }}
    >
      <div className="v2-shell h-[100dvh] flex overflow-hidden">
        {/* Resizable Left Sidebar matching App Sổ công tác */}
        <aside
          style={{ width: sideW }}
          className="hidden lg:flex relative shrink-0 border-r border-slate-200 bg-slate-50/70 flex-col select-none"
        >
          <div
            onPointerDown={onDown}
            onDoubleClick={() => setSideW(DEFAULT_W)}
            title="Kéo để đổi độ rộng sidebar · Click đúp để về mặc định"
            className="group absolute top-0 right-0 h-full w-3 cursor-col-resize z-40 flex items-center justify-center hover:bg-blue-50"
          >
            <GripVertical className="w-4 h-4 text-slate-400 group-hover:text-blue-600 transition-colors" />
          </div>

          <Link
            href="/counter/counters"
            className="h-12 px-3 border-b border-slate-200 flex items-center gap-2 shrink-0 hover:bg-white/60"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Logo" className="h-7 w-auto max-w-[32px] object-contain rounded-md shrink-0" />
            <div className="leading-tight min-w-0">
              <div className="text-xs font-semibold text-slate-800 truncate">Counter Reader</div>
              <div className="t3 text-slate-400">Đọc counter tự động</div>
            </div>
          </Link>

          {sideW !== DEFAULT_W && (
            <div className="px-2 pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setSideW(DEFAULT_W)}
                className="t3 text-slate-400 hover:text-blue-600 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Mặc định</span>
              </button>
            </div>
          )}

          <nav className="flex-1 overflow-y-auto px-2 pt-2 pb-2 space-y-0.5">
            {navItems.map((item) => {
              const Ic = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={[
                    'flex items-center gap-2 px-2.5 py-1.5 rounded-md t1 transition-colors',
                    item.active
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : 'text-slate-600 font-medium hover:bg-slate-100',
                  ].join(' ')}
                >
                  <Ic className={`w-4 h-4 shrink-0 ${item.active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span className="flex-1 truncate">{item.label}</span>
                  <CountPill n={item.badge} />
                </Link>
              )
            })}

            {/* Hệ thống — Admin only */}
            {isAdmin && (
              <div className="pt-2 mt-2 border-t border-slate-200/80">
                <button
                  type="button"
                  onClick={() => setSysOpen((o) => !o)}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md t1 font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Settings className="w-4 h-4 shrink-0 text-slate-400" />
                  <span className="flex-1 text-left">Hệ thống</span>
                  {sysOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>
                {sysOpen && (
                  <div className="ml-3 pl-2 border-l border-slate-200 space-y-0.5 mt-0.5">
                    {systemSubNav.map((sub) => {
                      const active = pathname === sub.href
                      return (
                        <Link
                          key={sub.href}
                          href={sub.href}
                          className={[
                            'flex items-center gap-2 px-2.5 py-1.5 rounded-md t1',
                            active
                              ? 'bg-blue-50 text-blue-700 font-medium'
                              : 'text-slate-600 hover:bg-slate-100',
                          ].join(' ')}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-blue-500' : 'bg-slate-300'}`}
                          />
                          <span className="truncate">{sub.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Bottom User Footer (no Logout button to avoid logging out main Sổ công tác tab!) */}
          <div className="px-3 py-2 border-t border-slate-200 flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center text-xs font-semibold shrink-0">
              {initials}
            </div>
            <div className="leading-tight flex-1 min-w-0">
              <div className="text-xs font-semibold text-slate-700 truncate">{me.user.full_name}</div>
              <div className="t3 text-slate-400">{roleLabel(me.user.role)}</div>
            </div>
          </div>
        </aside>

        {/* Right Full-Width Workspace */}
        <section className="flex-1 min-w-0 flex flex-col bg-white min-h-0">
          <header className="h-12 shrink-0 border-b border-slate-200 flex items-center gap-2 px-3 bg-white">
            <div className="flex items-center gap-1.5 text-sm min-w-0 shrink-0">
              <span className="text-slate-400 text-xs">Counter Reader</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
              <span className="font-semibold text-slate-800 truncate text-xs">{breadcrumb}</span>
            </div>
          </header>

          {/* Scrollable Slate-200 Canvas matching App Sổ công tác (8px tight gutter!) */}
          <div className="flex-1 overflow-y-auto bg-slate-200">
            <div className="p-2 space-y-2">{children}</div>
          </div>
        </section>
      </div>
    </CrSessionCtx.Provider>
  )
}
