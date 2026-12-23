'use client'

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  Printer,
  Building2,
  Bell,
  Cpu,
  Settings,
  Smartphone,
  LogOut,
  ChevronDown,
  ChevronRight,
  Download,
  GripVertical,
  RotateCcw,
  ArrowLeft,
} from 'lucide-react'
import { roleLabel } from '@/lib/users-validate'
import type { CrMeData } from './types'

const DEFAULT_W = 240
const MIN_W = 180
const MAX_W = 340
const STORAGE_KEY = 'cr:sidebar-w'

const CrSessionCtx = createContext<{
  me: CrMeData | null
  loading: boolean
  refreshMe: () => Promise<void>
} | null>(null)

export function useCrSession() {
  const ctx = useContext(CrSessionCtx)
  if (!ctx) throw new Error('useCrSession must be used inside CounterShell')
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

export function CounterShell({
  sectionLabel = 'Counter Reader',
  breadcrumb,
  children,
}: {
  sectionLabel?: string
  breadcrumb: string
  children: React.ReactNode
}) {
  const pathname = usePathname() || ''
  const router = useRouter()
  const [me, setMe] = useState<CrMeData | null>(null)
  const [loading, setLoading] = useState(true)
  const [sysOpen, setSysOpen] = useState(true)

  const [sideW, setSideW] = useState(DEFAULT_W)
  const sideWRef = useRef(DEFAULT_W)
  const dragRef = useRef<{ sx: number; sw: number } | null>(null)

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
    try {
      const res = await fetch('/api/counter/me', { cache: 'no-store' })
      if (res.status === 401) {
        router.replace('/login')
        return
      }
      const json = await res.json()
      if (json.data) setMe(json.data)
    } catch {
      /* ignore */
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    refreshMe()
  }, [refreshMe])

  const logout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      /* ignore */
    }
    router.replace('/login')
  }

  if (loading || !me) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-slate-200 text-slate-500 text-sm">
        Đang tải Counter Reader…
      </div>
    )
  }

  const isAdmin = me.user.role === 'admin'
  if (!isAdmin && !me.permissions.viewCounters) {
    const fallbackHref = me.user.role === 'ktv' ? '/ktv' : '/qlkt'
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

  const navItems = [
    {
      href: '/counter/counters',
      label: 'Chốt counter',
      icon: Printer,
      active: pathname.startsWith('/counter/counters') || pathname.startsWith('/counter/printers'),
      badge: 0,
    },
    {
      href: '/counter/customers',
      label: 'Khách hàng',
      icon: Building2,
      active: pathname.startsWith('/counter/customers'),
      badge: 0,
    },
    {
      href: '/counter/agents',
      label: 'Agent từ xa',
      icon: Cpu,
      active: pathname.startsWith('/counter/agents'),
      badge: me.pendingSites,
    },
    {
      href: '/counter/alerts',
      label: 'Cảnh báo',
      icon: Bell,
      active: pathname.startsWith('/counter/alerts'),
      badge: me.unresolvedAlerts,
    },
  ]

  const systemSubNav = [
    { href: '/counter/system/telegram', label: 'Telegram & Cảnh báo' },
    { href: '/counter/system/permissions', label: 'Phân quyền' },
  ]

  return (
    <CrSessionCtx.Provider value={{ me, loading, refreshMe }}>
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
              <div className="text-xs font-bold text-slate-800 truncate">Counter Reader</div>
              <div className="t3 text-slate-400">Phiên bản 2027</div>
            </div>
          </Link>

          <div className="px-2 pt-2 flex items-center justify-between">
            <Link
              href="/qlkt"
              className="t3 text-slate-500 hover:text-blue-600 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Về Sổ công tác</span>
            </Link>
            {sideW !== DEFAULT_W && (
              <button
                type="button"
                onClick={() => setSideW(DEFAULT_W)}
                className="t3 text-slate-400 hover:text-blue-600 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Mặc định</span>
              </button>
            )}
          </div>

          <nav className="flex-1 overflow-y-auto px-2 pt-1.5 pb-2 space-y-0.5">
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

            {me.permissions.downloadAgentConfig && (
              <Link
                href="/counter/install"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-md t1 text-slate-600 font-medium hover:bg-slate-100"
              >
                <Download className="w-4 h-4 shrink-0 text-slate-400" />
                <span className="flex-1 truncate">Cổng cài KTV (/install)</span>
              </Link>
            )}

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
                    <Link
                      href="/qlkt/he-thong/tai-khoan"
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-md t1 text-slate-600 hover:bg-slate-100"
                    >
                      <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-slate-300" />
                      <span className="truncate">Tài khoản (Sổ CT)</span>
                    </Link>
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Bottom User Footer matching App Sổ công tác */}
          <div className="px-3 py-2 border-t border-slate-200 flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-600 flex items-center justify-center text-xs font-semibold shrink-0">
              {initials}
            </div>
            <div className="leading-tight flex-1 min-w-0">
              <div className="text-xs font-semibold text-slate-700 truncate">{me.user.full_name}</div>
              <div className="t3 text-slate-400">{roleLabel(me.user.role)}</div>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Đăng xuất"
              className="text-slate-400 hover:text-rose-600 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </aside>

        {/* Right Full-Width Workspace */}
        <section className="flex-1 min-w-0 flex flex-col bg-white min-h-0">
          <header className="h-12 shrink-0 border-b border-slate-200 flex items-center gap-2 px-3 bg-white">
            <div className="flex items-center gap-1.5 text-sm min-w-0 shrink-0">
              <span className="text-slate-400 text-xs">{sectionLabel}</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
              <span className="font-semibold text-slate-800 truncate text-xs">{breadcrumb}</span>
            </div>

            <Link
              href="/counter/alerts"
              className="relative ml-2 h-8 w-8 rounded-full bg-rose-50/70 hover:bg-rose-50 border border-rose-100 inline-flex items-center justify-center text-rose-500"
              title="Xem cảnh báo"
            >
              <Bell className="w-4 h-4" />
              {me.unresolvedAlerts > 0 && (
                <span className="absolute -top-1 -right-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold">
                  {me.unresolvedAlerts}
                </span>
              )}
            </Link>

            <div className="flex-1" />

            <Link
              href="/counter/m"
              className="h-8 px-2.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
            >
              <Smartphone className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Bản Mobile</span>
            </Link>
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
