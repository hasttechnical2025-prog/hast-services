'use client'
import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { KHO_TOPIC, KHACH_TOPIC, JOBS_TOPIC, DATHANG_TOPIC, DATA_EVENT } from '@/lib/realtime'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { useSession } from './SessionProvider'

// Dữ liệu dùng NHIỀU nơi — fetch 1 lần ở vỏ /v2, cung cấp qua context + refetch.
// Bóc khỏi admin/page.tsx (mỗi màn tự fetch lại). Tự đồng bộ realtime: KHO/KHACH đổi → refetch.
// Best-effort theo role: endpoint nào 401 (role không có quyền) thì bỏ qua, giữ mảng rỗng.

export type DanhMucItem = { id: string; nhom: string; gia_tri: string; thu_tu: number; active: boolean }

// Shape "đủ dùng" cho 3 danh sách chia sẻ — khai báo các field consumer đọc (đều optional/nullable
// vì nguồn API có thể thiếu). KHÔNG index-signature: tsc sẽ báo field thiếu để bồi vào đây.
export type SharedCustomer = {
  id: string
  ten_khach_hang?: string
  ma_may?: string
  ma_khach_cum?: string
  ten_cum?: string
  soct_khach_cum?: { ten_khach_hang?: string | null; ma_so_thue?: string | null; email_ke_toan?: string | null } | null
  model?: string
  dia_chi?: string
  serial?: string
  nguoi_lien_he?: string
  dien_thoai?: string
  email?: string
  ma_so_thue?: string
  ma_qhns?: string
  loai_hd?: string
  ngay_het_han_hdbt?: string
  vi_tri_dat_may?: string
}
export type SharedInventory = {
  ma_hang: string
  ten_hang: string
  ton_kho?: number
  nguong_dat?: number | null
  ngung_su_dung?: boolean
  ma_thay_the?: string
  model?: string
  hang?: string
}
export type SharedUser = {
  id: string
  full_name: string
  role: string
  is_active?: boolean | null
  username?: string | null
  telegram_id?: string | null
  ma_cham_cong?: string | null
}

type Ctx = {
  customers: SharedCustomer[]
  inventory: SharedInventory[]
  users: SharedUser[]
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

async function getJson<T>(url: string): Promise<T[]> {
  try {
    const res = await fetch(url)
    if (!res.ok) return []
    const j = await res.json()
    return (j.data || []) as T[]
  } catch { return [] }
}

export function SharedDataProvider({ children }: { children: React.ReactNode }) {
  const { user } = useSession()
  const [customers, setCustomers] = useState<SharedCustomer[]>([])
  const [inventory, setInventory] = useState<SharedInventory[]>([])
  const [users, setUsers] = useState<SharedUser[]>([])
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
    getJson<SharedInventory>('/api/admin/kho-hang').then(setInventory)
    refetchCommitted()
  }, [refetchCommitted])
  const refetchCustomers = useCallback(() => { getJson<SharedCustomer>('/api/admin/khach-hang').then(setCustomers) }, [])
  const refetchUsers = useCallback(() => { getJson<SharedUser>('/api/admin/users').then(setUsers) }, [])
  const refetchDanhMuc = useCallback(() => { getJson<DanhMucItem>('/api/admin/danh-muc').then(setDanhMuc) }, [])

  const refetchAll = useCallback(() => {
    refetchInventory()
    Promise.all([
      getJson<SharedCustomer>('/api/admin/khach-hang'),
      getJson<SharedUser>('/api/admin/users'),
      getJson<DanhMucItem>('/api/admin/danh-muc'),
    ]).then(([c, u, dm]) => {
      setCustomers(c); setUsers(u); setDanhMuc(dm)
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
