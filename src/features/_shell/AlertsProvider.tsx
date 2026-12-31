'use client'
import { createContext, useContext, useState, useCallback, useEffect, useMemo } from 'react'
import type { Buoi } from '@/lib/nghi-phep'
import { useSession } from './SessionProvider'
import { useShared } from './SharedDataProvider'
import { useRealtimeRefetch } from '@/lib/useRealtime'
import { JOBS_TOPIC, KHO_TOPIC, CSKH_TOPIC, THUECPC_TOPIC, DATHANG_TOPIC, CONGNO_TOPIC, LEAVE_TOPIC } from '@/lib/realtime'
import { chotSoDate, counterStatus, defaultBillingMonthVN } from '@/lib/thue-cpc'
import { splitAndGroupExpiringContracts, type ExpiringHdbtGroup, type ExpiringThueItem } from '@/lib/hd-status'

// Gom DỮ LIỆU cho chuông cảnh báo xuyên-module (như /admin). Chỉ fetch + tính; render ở NotificationCenter.
// Kiểu dòng cho từng loại cảnh báo — khai báo đủ field mà NotificationCenter đọc để render.
export type MucRow = { ma_hang: string; ten_hang: string; model: string; hang: string; ton: number; giu: number; kha_dung: number; cho_ve: number; models: string[]; so_may: number }
export type MucSapHetRow = { ten_khach_hang?: string; ma_may?: string; nhom?: string; is_group?: boolean; ma_muc?: string; con_lai?: number; trang_thai?: string }
export type TonRow = { ma_hang: string; ten_hang?: string; hang?: string; model?: string; ton_kho: number | string; nguong_dat: number | string; cho_ve?: number; members?: { ma_hang: string; ton_kho: number }[] }
export type JobRow = { id: string; ngay: string; ma_may?: string; ket_qua?: string; loai_cong_viec?: string; soct_khach_hang?: { ten_khach_hang?: string } | null; soct_users?: { full_name?: string } | null }
export type HenRow = { ma_may: string; ten?: string; ngay_hen?: string; qua_han?: boolean }
export type CounterRow = { id: string; ma_may?: string; ten_khach_hang?: string; loai_hd?: string; _st: { status: string; days: number } }
export type MayRow = { id: string; ma_may?: string; ten_khach_hang?: string }
export type VatTuRow = { model_may: string; ma_hang: string; ten_hang?: string; nhom?: string }
export type CongNoCumRow = { id_khach_hang: string; ten_khach_hang?: string; ma_may?: string; dia_chi?: string; so_phieu?: number }
export type LeaveRow = { id: string; trang_thai: string; loai: string; tu_ngay: string; den_ngay: string; buoi: Buoi; soct_users?: { full_name?: string } | null }

export type AlertsData = {
  mucCanhBao: MucRow[]; mucSapHet: MucSapHetRow[]; canhBaoTonList: TonRow[]; unfinishedPastJobs: JobRow[]; futureJobs: JobRow[]
  henCskh: HenRow[]; kanban: { col1: number; col2: number; col1_phieu: number; col2_phieu: number; col2_chua_minv: number }
  hdbtGroups: ExpiringHdbtGroup[]; hdbtTotalMachines: number; hdbtExpiredCount: number
  thueExpiring: ExpiringThueItem[]; thueExpiredCount: number
  counterDueList: CounterRow[]; leaveToday: LeaveRow[]; leavePending: LeaveRow[]; hdbtCanhBaoThang: number
  modelsChuaMapMuc: string[]; vatTuChuaDinhLuong: VatTuRow[]; mayChuaViTri: MayRow[]; congNoChuaCum: CongNoCumRow[]
  refetch: () => void
  refreshAll: () => void
  refreshing: boolean
}
const Ctx = createContext<AlertsData | null>(null)
export function useAlerts(): AlertsData {
  return useContext(Ctx) || {
    mucCanhBao: [], mucSapHet: [], canhBaoTonList: [], unfinishedPastJobs: [], futureJobs: [], henCskh: [],
    kanban: { col1: 0, col2: 0, col1_phieu: 0, col2_phieu: 0, col2_chua_minv: 0 },
    hdbtGroups: [], hdbtTotalMachines: 0, hdbtExpiredCount: 0, thueExpiring: [], thueExpiredCount: 0,
    counterDueList: [], leaveToday: [], leavePending: [], hdbtCanhBaoThang: 2,
    modelsChuaMapMuc: [], vatTuChuaDinhLuong: [], mayChuaViTri: [], congNoChuaCum: [],
    refetch: () => {}, refreshAll: () => {}, refreshing: false,
  }
}

const getJson = (u: string, fb: any) => fetch(u).then(r => r.ok ? r.json() : fb).catch(() => fb)
const normModel = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export function BellAlertsProvider({ children }: { children: React.ReactNode }) {
  const { user, config, subVisible, tabVisible } = useSession()
  const { customers, inventory, users, committed, choVe, refetchCustomers, refetchInventory } = useShared()
  const hdbtCanhBaoThang = parseInt(config?.hdbt_canh_bao_thang || '2') || 2
  const counterBaoTruocNgay = parseInt(config?.counter_bao_truoc_ngay || '3') || 3
  const counterChuyenKyNgay = parseInt(config?.counter_chuyen_ky_ngay || '20') || 20
  const [refreshing, setRefreshing] = useState(false)

  const [mucMap, setMucMap] = useState<any[]>([])
  const [mucSapHet, setMucSapHet] = useState<MucSapHetRow[]>([])
  const [canhBaoTon, setCanhBaoTon] = useState<any[]>([])
  const [henCskh, setHenCskh] = useState<HenRow[]>([])
  const [kanban, setKanban] = useState({ col1: 0, col2: 0, col1_phieu: 0, col2_phieu: 0, col2_chua_minv: 0 })
  const [counterDueList, setCounterDueList] = useState<CounterRow[]>([])
  const [leaveToday, setLeaveToday] = useState<LeaveRow[]>([])
  const [leavePending, setLeavePending] = useState<LeaveRow[]>([])
  const [rawUnfinished, setUnfinished] = useState<any[]>([])
  const [rawFuture, setFuture] = useState<any[]>([])
  const [congNoChuaCum, setCongNoChuaCum] = useState<CongNoCumRow[]>([])

  // Tách refetch theo ĐÚNG topic để 1 thay đổi nhỏ ở phiếu (JOBS) KHÔNG kéo lại danh sách nặng
  // không liên quan (thue-cpc/counter, canh-bao-ton, cskh/hen, cong-no/chua-cum...).
  // Mỗi mục vẫn realtime <1s theo đúng topic của nó. `choVe` dùng chung từ SharedDataProvider.
  const fetchJobsAlerts = useCallback(() => {
    if (!user) return
    const seeKanban = subVisible('tai_chinh', 'kanban')
    const seeJobs = tabVisible('cong_viec')

    if (seeKanban) {
      getJson('/api/admin/kanban-hd?count=1', {}).then(j => {
        if (j && typeof j.col1 === 'number') {
          setKanban({ col1: j.col1, col2: j.col2, col1_phieu: j.col1_phieu ?? j.col1, col2_phieu: j.col2_phieu ?? j.col2, col2_chua_minv: j.col2_chua_minv ?? j.col2 })
        }
      })
    } else setKanban({ col1: 0, col2: 0, col1_phieu: 0, col2_phieu: 0, col2_chua_minv: 0 })

    if (seeJobs) {
      const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
      const today = vnNow.toISOString().slice(0, 10)
      const yesterday = new Date(Date.parse(today + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
      const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
      const kq = 'Chờ nhận,Đã nhận,Đang làm,Chưa hoàn thành'
      getJson(`/api/admin/cong-viec?denNgay=${yesterday}&ket_qua=${encodeURIComponent(kq)}&compact=1&light=1`, { data: [] }).then(j => setUnfinished(j.data || []))
      getJson(`/api/admin/cong-viec?tuNgay=${tomorrow}&ket_qua=${encodeURIComponent(kq)}&compact=1&light=1`, { data: [] }).then(j => setFuture(j.data || []))
    } else { setUnfinished([]); setFuture([]) }
  }, [user, subVisible, tabVisible])

  const fetchKhoAlerts = useCallback(() => {
    if (!user) return
    const seeMucMap = subVisible('kho_hang', 'may_thue')
    const seeTon = subVisible('kho_hang', 'thong_ke')
    if (seeMucMap) getJson('/api/admin/muc-may-thue', { data: [] }).then(j => setMucMap(j.data || [])); else setMucMap([])
    if (seeTon) getJson('/api/admin/canh-bao-ton', { items: [] }).then(j => setCanhBaoTon(j.items || [])); else setCanhBaoTon([])
  }, [user, subVisible])

  const fetchThueCpcAlerts = useCallback(() => {
    if (!user) return
    const seeMayThue = subVisible('kho_hang', 'may_thue')
    const seeThue = subVisible('tai_chinh', 'thue_cpc')
    // Chỉ giữ các dòng đang ở trạng thái cảnh báo → Chuông và Badge sidebar đếm CÙNG 1 danh sách.
    if (seeMayThue) getJson('/api/admin/muc-sap-het', { data: [] }).then(j => setMucSapHet(((j.data || []) as MucSapHetRow[]).filter(r => !r.trang_thai || r.trang_thai === 'canh_bao')))
    else setMucSapHet([])
    if (!seeThue) { setCounterDueList([]); return }
    const vnNow = new Date(Date.now() + 7 * 3600 * 1000)
    const today = vnNow.toISOString().slice(0, 10)
    const thang = defaultBillingMonthVN(counterChuyenKyNgay)
    getJson(`/api/admin/thue-cpc/counter?thang_nam=${thang}`, { data: { rows: [] } }).then(j => {
      const due = (j.data?.rows || [])
        .map((m: any) => {
          const daNhap = m.so_bw != null || m.so_mau != null
          const st = counterStatus(chotSoDate(thang, m.chot_so_ngay, m.chot_so_cuoi_thang, counterChuyenKyNgay), daNhap, today, counterBaoTruocNgay)
          return { ...m, _st: st }
        })
        .filter((m: any) => m._st.status === 'overdue' || m._st.status === 'due_soon')
        .sort((a: any, b: any) => (a._st.status === 'overdue' ? 0 : 1) - (b._st.status === 'overdue' ? 0 : 1) || a._st.days - b._st.days)
      setCounterDueList(due)
    })
  }, [user, subVisible, counterBaoTruocNgay, counterChuyenKyNgay])

  const fetchCskhAlerts = useCallback(() => {
    if (!user) return
    if (subVisible('cong_viec', 'cham_soc_kh')) getJson('/api/admin/cskh/hen', { data: [] }).then(j => setHenCskh(j.data || []))
    else setHenCskh([])
  }, [user, subVisible])

  const fetchCongNoAlerts = useCallback(() => {
    if (!user) return
    if (user.role === 'admin') getJson('/api/admin/cong-no/chua-cum', { items: [] }).then(j => setCongNoChuaCum(j.items || []))
    else setCongNoChuaCum([])
  }, [user])

  const fetchLeaveAlerts = useCallback(() => {
    if (!user) return
    // 1 request gộp: người nghỉ HÔM NAY + toàn bộ đơn CHỜ DUYỆT (kể cả ngày tới).
    if (subVisible('quan_ly', 'nghi_phep')) {
      getJson('/api/admin/nghi-phep?bell=1', { today: [], pending: [] }).then(j => {
        setLeaveToday((j.today || []) as LeaveRow[])
        setLeavePending((j.pending || []) as LeaveRow[])
      })
    } else { setLeaveToday([]); setLeavePending([]) }
  }, [user, subVisible])

  const refetch = useCallback(() => {
    fetchJobsAlerts()
    fetchKhoAlerts()
    fetchThueCpcAlerts()
    fetchCskhAlerts()
    fetchCongNoAlerts()
    fetchLeaveAlerts()
  }, [fetchJobsAlerts, fetchKhoAlerts, fetchThueCpcAlerts, fetchCskhAlerts, fetchCongNoAlerts, fetchLeaveAlerts])

  // Làm mới thủ công từ nút 🔄 trên chuông: kéo lại cả customers + inventory của SharedDataProvider
  // để HĐBT/thuê sắp hết hạn và Mực hết cập nhật thật, kèm trạng thái xoay phản hồi.
  const refreshAll = useCallback(() => {
    setRefreshing(true)
    refetch()
    refetchCustomers()
    refetchInventory()
    setTimeout(() => setRefreshing(false), 700)
  }, [refetch, refetchCustomers, refetchInventory])

  useEffect(() => { refetch() }, [refetch])
  useRealtimeRefetch(JOBS_TOPIC, 'changed', fetchJobsAlerts, !!user, 180000, undefined, 60000)
  useRealtimeRefetch([KHO_TOPIC, DATHANG_TOPIC], 'changed', fetchKhoAlerts, !!user, 300000, undefined, 60000)
  useRealtimeRefetch(THUECPC_TOPIC, 'changed', fetchThueCpcAlerts, !!user, 0, undefined, 60000)
  useRealtimeRefetch(CSKH_TOPIC, 'changed', fetchCskhAlerts, !!user, 0, undefined, 60000)
  useRealtimeRefetch(CONGNO_TOPIC, 'changed', fetchCongNoAlerts, !!user, 0, undefined, 60000)
  useRealtimeRefetch(LEAVE_TOPIC, 'changed', fetchLeaveAlerts, !!user, 0, undefined, 60000)

  // Ghép tên khách + KTV lúc render cho unfinishedPastJobs & futureJobs (tải với ?compact=1&light=1).
  const { unfinishedPastJobs, futureJobs } = useMemo(() => {
    const khMap = new Map<string, any>()
    for (const c of customers) if (c?.id) khMap.set(c.id, c)
    const uMap = new Map<string, any>()
    for (const u of users) if (u?.id) uMap.set(u.id, u)
    const hydrate = (list: any[]) => list.map(j => {
      const kh = j.soct_khach_hang ?? (j.id_khach_hang ? khMap.get(j.id_khach_hang) : null)
      const u1 = j.soct_users ?? (j.ktv_id ? uMap.get(j.ktv_id) : null)
      return {
        ...j,
        soct_khach_hang: kh ? { ten_khach_hang: kh.ten_khach_hang, dia_chi: kh.dia_chi, model: kh.model, vi_tri_dat_may: kh.vi_tri_dat_may } : null,
        soct_users: u1 ? { full_name: u1.full_name } : null,
      }
    })
    return { unfinishedPastJobs: hydrate(rawUnfinished), futureJobs: hydrate(rawFuture) }
  }, [rawUnfinished, rawFuture, customers, users])

  // Tách riêng HĐBT/MF (gom theo Cụm + Loại HĐ + Ngày hết hạn) và Máy thuê/CPC (từng máy),
  // tính theo chuẩn ngày VN (UTC+7) qua hdExpiryBucket để khớp 100% với bộ lọc trang Khách hàng.
  const { hdbtGroups, hdbtTotalMachines, hdbtExpiredCount, thueExpiring, thueExpiredCount } = useMemo(() => {
    const split = splitAndGroupExpiringContracts(customers, hdbtCanhBaoThang)
    return {
      hdbtGroups: split.hdbtGroups,
      hdbtTotalMachines: split.hdbtTotalMachines,
      hdbtExpiredCount: split.hdbtExpiredCount,
      thueExpiring: split.thueItems,
      thueExpiredCount: split.thueExpiredCount,
    }
  }, [customers, hdbtCanhBaoThang])

  // Mực máy thuê đã HẾT (khả dụng ≤ 0) + còn máy thuê phụ thuộc model
  const mucCanhBao = useMemo(() => {
    if (!mucMap.length) return [] as any[]
    const modelsByMa = new Map<string, Set<string>>()
    for (const r of mucMap) { if (!modelsByMa.has(r.ma_hang)) modelsByMa.set(r.ma_hang, new Set()); modelsByMa.get(r.ma_hang)!.add(r.model_may) }
    const rentalCount = new Map<string, number>()
    for (const c of customers as any[]) {
      if (['Máy thuê', 'Máy CPC'].includes(String(c.loai_hd || '').trim()) && c.model) {
        const k = normModel(c.model); rentalCount.set(k, (rentalCount.get(k) || 0) + 1)
      }
    }
    const out: any[] = []
    for (const [ma, models] of modelsByMa) {
      const inv = inventory.find((i: any) => i.ma_hang === ma)
      const ton = Number(inv?.ton_kho) || 0
      const giu = committed[ma] || 0
      const khaDung = ton - giu
      if (khaDung > 0) continue
      const modelArr = [...models]
      const soMay = modelArr.reduce((s, m) => s + (rentalCount.get(normModel(m)) || 0), 0)
      if (soMay === 0) continue
      // model/hãng lấy từ KHO HÀNG (chuỗi gộp sẵn) cho gọn — giống chuông "Hàng dưới ngưỡng tồn kho";
      // modelArr (từ danh sách máy thuê) chỉ dùng đếm số máy phụ thuộc.
      out.push({ ma_hang: ma, ten_hang: inv?.ten_hang || ma, model: inv?.model || '', hang: inv?.hang || '', ton, giu, kha_dung: khaDung, cho_ve: choVe[ma] || 0, models: modelArr, so_may: soMay })
    }
    return out.sort((a, b) => a.kha_dung - b.kha_dung)
  }, [mucMap, customers, inventory, committed, choVe])

  const canhBaoTonList = useMemo(() => canhBaoTon
    .filter((x: any) => Number(x.nguong_dat) > 0 && Number(x.ton_kho) < Number(x.nguong_dat))
    .sort((a: any, b: any) => (Number(b.nguong_dat) - Number(b.ton_kho)) - (Number(a.nguong_dat) - Number(a.ton_kho))), [canhBaoTon])

  // Dữ liệu máy thuê còn THIẾU (CHỈ admin — người gán). Chỉ xét máy loai_hd ∈ {Máy thuê, Máy CPC}.
  // (1) Model máy thuê CHƯA gán vật tư (Mực/Trống) → không cảnh báo được tồn.
  // (2) Vật tư đã gán nhưng CHƯA nhập định lượng → không cảnh báo được sắp cần thay.
  // (3) Máy thuê/CPC CHƯA có Nơi đặt máy (vi_tri_dat_may trống) → KTV dễ đi nhầm địa chỉ hóa đơn.
  const { modelsChuaMapMuc, vatTuChuaDinhLuong, mayChuaViTri } = useMemo(() => {
    if (user?.role !== 'admin') return { modelsChuaMapMuc: [] as string[], vatTuChuaDinhLuong: [] as any[], mayChuaViTri: [] as any[] }
    const rentalMays = (customers as any[]).filter(c => ['Máy thuê', 'Máy CPC'].includes(String(c.loai_hd || '').trim()))
    const mappedModelSet = new Set(mucMap.map((r: any) => normModel(r.model_may)))
    const chuaMap = [...new Set(rentalMays.filter(c => c.model && String(c.model).trim()).map(c => String(c.model).trim()))]
      .filter(m => !mappedModelSet.has(normModel(m)))
      .sort((a, b) => a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' }))
    const rentalModelSet = new Set(rentalMays.filter(c => c.model && String(c.model).trim()).map(c => normModel(c.model)))
    const chuaDinhLuong = mucMap
      .filter((r: any) => (!r.dinh_luong || Number(r.dinh_luong) <= 0) && rentalModelSet.has(normModel(r.model_may)))
      .map((r: any) => ({ ...r, ten_hang: inventory.find((i: any) => i.ma_hang === r.ma_hang)?.ten_hang || '' }))
    const chuaViTri = rentalMays.filter(c => !String(c.vi_tri_dat_may || '').trim())
    return { modelsChuaMapMuc: chuaMap, vatTuChuaDinhLuong: chuaDinhLuong, mayChuaViTri: chuaViTri }
  }, [user, customers, mucMap, inventory])

  const value: AlertsData = {
    mucCanhBao, mucSapHet, canhBaoTonList, unfinishedPastJobs, futureJobs, henCskh, kanban,
    hdbtGroups, hdbtTotalMachines, hdbtExpiredCount, thueExpiring, thueExpiredCount,
    counterDueList, leaveToday, leavePending, hdbtCanhBaoThang,
    modelsChuaMapMuc, vatTuChuaDinhLuong, mayChuaViTri, congNoChuaCum,
    refetch, refreshAll, refreshing,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
