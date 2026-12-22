'use client'
import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { KHO_TOPIC, KHACH_TOPIC, JOBS_TOPIC, DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { useSession } from './SessionProvider'

// Dữ liệu dùng NHIỀU nơi — fetch 1 lần ở vỏ /v2, cung cấp qua context + refetch.
// Bóc khỏi admin/page.tsx (mỗi màn tự fetch lại). Tự đồng bộ realtime: KHO/KHACH đổi → refetch.
// Best-effort theo role: endpoint nào 401 (role không có quyền) thì bỏ qua, giữ mảng rỗng.

export type DanhMucItem = { id: string; nhom: string; gia_tri: string; thu_tu: number; active: boolean }

type Ctx = {
  customers: any[]
  inventory: any[]
  users: any[]
  danhMuc: DanhMucItem[]
  /** "Đang giữ": SL vật tư của phiếu CHƯA hoàn thành, gom theo mã hàng (tồn khả dụng = tồn − giữ). */
  committed: Record<string, number>
  /** "Chờ về": SL đã đặt nhà cung cấp nhưng chưa nhận đủ, gom theo mã hàng (dùng chung cho Chuông). */
  choVe: Record<string, number>
  loading: boolean
  refetchAll: () => void
  refetchInventory: () => void
  refetchCustomers: () => void
  refetchUsers: () => void
  refetchDanhMuc: () => void
  /** Giá trị danh mục đang dùng theo nhóm (fallback nếu bảng trống). */
  dmOptions: (nhom: string, fallback?: string[]) => string[]
}

const SharedCtx = createContext<Ctx | null>(null)

export function useShared(): Ctx {
  const ctx = useContext(SharedCtx)
  if (!ctx) throw new Error('useShared phải nằm trong <SharedDataProvider>')
  return ctx
}

async function getJson(url: string): Promise<any[]> {
  try {
    const res = await fetch(url)
    if (!res.ok) return []
    const j = await res.json()
    return j.data || []
  } catch { return [] }
}

export function SharedDataProvider({ children }: { children: React.ReactNode }) {
  const { user } = useSession()
  const [customers, setCustomers] = useState<any[]>([])
  const [inventory, setInventory] = useState<any[]>([])
  const [users, setUsers] = useState<any[]>([])
  const [danhMuc, setDanhMuc] = useState<DanhMucItem[]>([])
  const [committed, setCommitted] = useState<Record<string, number>>({})
  const [choVe, setChoVe] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)

  // "Đang giữ" + "Chờ về" lấy chung trong 1 request /dang-giu (tránh AlertsProvider gọi trùng).
  // Kế toán (kthc) không dùng tồn khả dụng / chuông kho → bỏ qua để tiết kiệm egress.
  const isKthc = user?.role === 'kthc'
  const refetchCommitted = useCallback(() => {
    if (isKthc) { setCommitted({}); setChoVe({}); return }
    fetch('/api/admin/kho-hang/dang-giu')
      .then(r => r.ok ? r.json() : { data: {}, choVe: {} })
      .then(j => { setCommitted(j.data || {}); setChoVe(j.choVe || {}) })
      .catch(() => {})
  }, [isKthc])
  // Tồn kho = bảng kho (payload LỚN) — chỉ cần refetch khi KHO đổi thật (nhập/hàng về/phiếu→Hoàn thành).
  const refetchInventory = useCallback(() => {
    getJson('/api/admin/kho-hang').then(setInventory)
    refetchCommitted()
  }, [refetchCommitted])
  const refetchCustomers = useCallback(() => { getJson('/api/admin/khach-hang').then(setCustomers) }, [])
  const refetchUsers = useCallback(() => { getJson('/api/admin/users').then(setUsers) }, [])
  const refetchDanhMuc = useCallback(() => { getJson('/api/admin/danh-muc').then((d) => setDanhMuc(d as DanhMucItem[])) }, [])

  const refetchAll = useCallback(() => {
    refetchInventory()
    Promise.all([
      getJson('/api/admin/khach-hang'),
      getJson('/api/admin/users'),
      getJson('/api/admin/danh-muc'),
    ]).then(([c, u, dm]) => {
      setCustomers(c); setUsers(u); setDanhMuc(dm as DanhMucItem[])
    }).finally(() => setLoading(false))
  }, [refetchInventory])

  // Chỉ fetch khi đã biết user (sau khi SessionProvider xác thực xong) — tránh gọi lúc chưa login.
  useEffect(() => { if (user) refetchAll() }, [user, refetchAll])

  // GIẢM EGRESS (gói Free): TỒN KHO (payload lớn) chỉ refetch khi KHO đổi — server bắn KHO khi
  // nhập/hàng về/sửa mã VÀ khi phiếu → Hoàn thành (trigger trừ kho). ĐỔI PHIẾU THƯỜNG / ĐẶT HÀNG
  // chỉ refetch "đang giữ + chờ về" (nhẹ), KHÔNG kéo cả bảng kho. Poll dự phòng 5 phút (300s) +
  // cooldown Alt+Tab 60s để tránh tải thừa toàn bảng khi không có thay đổi.
  useRealtimeRefetch(KHO_TOPIC, DATA_EVENT, refetchInventory, !!user, 300000, undefined, 60000)
  useRealtimeRefetch([JOBS_TOPIC, DATHANG_TOPIC], DATA_EVENT, refetchCommitted, !!user && !isKthc, 0, undefined, 45000)
  useRealtimeRefetch(KHACH_TOPIC, DATA_EVENT, refetchCustomers, !!user, 0, undefined, 60000)

  const dmOptions = useCallback((nhom: string, fallback: string[] = []) => {
    const items = danhMuc.filter(d => d.nhom === nhom && d.active).map(d => d.gia_tri)
    return items.length > 0 ? items : fallback
  }, [danhMuc])

  return (
    <SharedCtx.Provider value={{ customers, inventory, users, danhMuc, committed, choVe, loading, refetchAll, refetchInventory, refetchCustomers, refetchUsers, refetchDanhMuc, dmOptions }}>
      {children}
    </SharedCtx.Provider>
  )
}
