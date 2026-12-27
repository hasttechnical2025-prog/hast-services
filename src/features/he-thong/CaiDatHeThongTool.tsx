'use client'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Plus, Trash2, RotateCcw, RefreshCw, AlertTriangle, Check, Loader2, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import { useConfirm } from '@/components/ConfirmDialog'
import { TAB_ROLES, DEFAULT_TAB_VIS } from '@/lib/tabs'
import { V2_PERM_ROWS } from '@/lib/v2-nav'
import { SAVED_FLASH_MS, getSaveButtonState } from '@/lib/dirty-state'
import { parsePhuongTienList, PHUONG_TIEN_CFG_KEY, type PhuongTien } from '@/lib/km-rule'
import {
  INT_CFG_RULES,
  validateIntField,
  validateCoordField,
  validatePhuongTienList,
  diffCauHinh,
} from '@/lib/cau-hinh-validate'
import {
  resolveDefaultVat,
  validateVatConfigFields,
  vnTodayIso,
} from '@/lib/vat-config'

const SETTING_TABS = [
  ['chung', 'Chung'],
  ['so_cong_tac', 'Sổ công tác'],
  ['kho', 'Kho & Máy thuê'],
  ['ke_toan', 'Kế toán — Hóa đơn'],
  ['kinh_doanh', 'Kinh doanh'],
  ['bao_mat', 'Bảo mật & Truy cập'],
] as const

type SettingTab = typeof SETTING_TABS[number][0]

type CfgForm = {
  app_ten: string
  vp_lat: string
  vp_lng: string
  repeat_ngay: string
  hdbt_canh_bao_thang: string
  nguong_ton_thap: string
  phieu_cung_canh_bao_ngay: string
  counter_bao_truoc_ngay: string
  counter_chuyen_ky_ngay: string
  muc_canh_bao_con_trang: string
  gsheet_thue_id: string
  gsheet_thue_tab: string
  bao_cao_khach_loai: string
  bao_cao_cho_phep_ngay: string
  cskh_nguong_nguyco: string
  cskh_nguong_mat: string
  phien_van_phong_ngay: string
  phien_ktv_ngay: string
  mac_dinh_hom_nay: boolean
  thong_bao_cap_nhat: boolean
  auto_bao_tri: boolean
  geocode_import: boolean
  tele_board_bat: boolean
  bao_tri: boolean
  bao_tri_key: string
  hd_ban_ten: string
  hd_ban_mst: string
  hd_ban_dia_chi: string
  hd_ban_dien_thoai: string
  hd_ban_email: string
  hd_ban_stk1: string
  hd_ban_stk2: string
  vat_mac_dinh: string
  vat_moi: string
  vat_ap_dung_tu: string
  kd_khach_pham_vi: string
  kd_khach_quyen_sua: string
}

type NumKey =
  | 'repeat_ngay' | 'hdbt_canh_bao_thang' | 'nguong_ton_thap' | 'vp_lat' | 'vp_lng'
  | 'phien_van_phong_ngay' | 'phien_ktv_ngay' | 'phieu_cung_canh_bao_ngay'
  | 'counter_bao_truoc_ngay' | 'counter_chuyen_ky_ngay' | 'muc_canh_bao_con_trang'
  | 'bao_cao_cho_phep_ngay' | 'cskh_nguong_nguyco' | 'cskh_nguong_mat'

const TAB_KEYS: Record<SettingTab, string[]> = {
  chung: ['app_ten', 'vp_lat', 'vp_lng', 'thong_bao_cap_nhat'],
  so_cong_tac: [
    'repeat_ngay', 'hdbt_canh_bao_thang', 'phieu_cung_canh_bao_ngay', 'bao_cao_cho_phep_ngay',
    'cskh_nguong_nguyco', 'cskh_nguong_mat', 'bao_cao_khach_loai',
    'mac_dinh_hom_nay', 'auto_bao_tri', 'geocode_import', 'tele_board_bat', PHUONG_TIEN_CFG_KEY,
  ],
  kho: [
    'nguong_ton_thap', 'counter_bao_truoc_ngay', 'muc_canh_bao_con_trang',
    'counter_chuyen_ky_ngay', 'gsheet_thue_id', 'gsheet_thue_tab',
  ],
  ke_toan: [
    'vat_mac_dinh', 'vat_moi', 'vat_ap_dung_tu',
    'hd_ban_ten', 'hd_ban_mst', 'hd_ban_dia_chi', 'hd_ban_dien_thoai',
    'hd_ban_email', 'hd_ban_stk1', 'hd_ban_stk2',
  ],
  kinh_doanh: ['kd_khach_pham_vi', 'kd_khach_quyen_sua'],
  bao_mat: ['phien_van_phong_ngay', 'phien_ktv_ngay', 'v2_roles', 'bao_tri', 'bao_tri_key', 'tab_visibility'],
}

function buildDefaultTabVis(): Record<string, Record<string, boolean>> {
  const merged: Record<string, Record<string, boolean>> = {}
  for (const [role] of TAB_ROLES) merged[role] = { ...DEFAULT_TAB_VIS[role] }
  return merged
}

function parseTabVis(raw: string | undefined): Record<string, Record<string, boolean>> {
  let parsed: Record<string, Record<string, boolean>> = {}
  try {
    const obj = JSON.parse(raw || '{}') as unknown
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      parsed = obj as Record<string, Record<string, boolean>>
    }
  } catch { /* dùng mặc định */ }
  const merged: Record<string, Record<string, boolean>> = {}
  for (const [role] of TAB_ROLES) merged[role] = { ...DEFAULT_TAB_VIS[role], ...(parsed[role] || {}) }
  return merged
}

function buildFormFromConfig(cauHinh: Record<string, string>) {
  const cfg: CfgForm = {
    app_ten: cauHinh.app_ten || '',
    vp_lat: cauHinh.vp_lat || '',
    vp_lng: cauHinh.vp_lng || '',
    repeat_ngay: cauHinh.repeat_ngay || '30',
    hdbt_canh_bao_thang: cauHinh.hdbt_canh_bao_thang || '2',
    nguong_ton_thap: cauHinh.nguong_ton_thap || '0',
    phieu_cung_canh_bao_ngay: cauHinh.phieu_cung_canh_bao_ngay || '3',
    counter_bao_truoc_ngay: cauHinh.counter_bao_truoc_ngay || '3',
    counter_chuyen_ky_ngay: cauHinh.counter_chuyen_ky_ngay || '20',
    muc_canh_bao_con_trang: cauHinh.muc_canh_bao_con_trang || '2000',
    gsheet_thue_id: cauHinh.gsheet_thue_id || '',
    gsheet_thue_tab: cauHinh.gsheet_thue_tab || 'Danh sách',
    bao_cao_khach_loai: cauHinh.bao_cao_khach_loai || 'Sửa máy',
    bao_cao_cho_phep_ngay: cauHinh.bao_cao_cho_phep_ngay || '7',
    cskh_nguong_nguyco: cauHinh.cskh_nguong_nguyco || '6',
    cskh_nguong_mat: cauHinh.cskh_nguong_mat || '12',
    phien_van_phong_ngay: cauHinh.phien_van_phong_ngay || '7',
    phien_ktv_ngay: cauHinh.phien_ktv_ngay || '30',
    mac_dinh_hom_nay: (cauHinh.mac_dinh_hom_nay ?? '1') !== '0',
    thong_bao_cap_nhat: (cauHinh.thong_bao_cap_nhat ?? '1') !== '0',
    auto_bao_tri: (cauHinh.auto_bao_tri ?? '1') !== '0',
    geocode_import: (cauHinh.geocode_import ?? '1') !== '0',
    tele_board_bat: (cauHinh.tele_board_bat ?? '0') === '1',
    bao_tri: (cauHinh.bao_tri ?? '0') === '1',
    bao_tri_key: cauHinh.bao_tri_key || '',
    hd_ban_ten: cauHinh.hd_ban_ten || '',
    hd_ban_mst: cauHinh.hd_ban_mst || '',
    hd_ban_dia_chi: cauHinh.hd_ban_dia_chi || '',
    hd_ban_dien_thoai: cauHinh.hd_ban_dien_thoai || '',
    hd_ban_email: cauHinh.hd_ban_email || '',
    hd_ban_stk1: cauHinh.hd_ban_stk1 || '',
    hd_ban_stk2: cauHinh.hd_ban_stk2 || '',
    vat_mac_dinh: cauHinh.vat_mac_dinh || '8',
    vat_moi: cauHinh.vat_moi || '',
    vat_ap_dung_tu: cauHinh.vat_ap_dung_tu || '',
    kd_khach_pham_vi: cauHinh.kd_khach_pham_vi || 'rieng',
    kd_khach_quyen_sua: cauHinh.kd_khach_quyen_sua || 'chu_so_huu',
  }
  const v2Roles = new Set(String(cauHinh.v2_roles || '').split(',').map(s => s.trim()).filter(Boolean))
  const tabVis = parseTabVis(cauHinh.tab_visibility)
  const phuongTien = parsePhuongTienList(cauHinh[PHUONG_TIEN_CFG_KEY])
  return { cfg, v2Roles, tabVis, phuongTien }
}

function serializeRaw(
  cfg: CfgForm,
  v2Roles: Set<string>,
  tabVis: Record<string, Record<string, boolean>>,
  phuongTien: PhuongTien[],
): Record<string, string> {
  return {
    app_ten: cfg.app_ten.trim(),
    vp_lat: cfg.vp_lat.trim(),
    vp_lng: cfg.vp_lng.trim(),
    repeat_ngay: cfg.repeat_ngay.trim(),
    hdbt_canh_bao_thang: cfg.hdbt_canh_bao_thang.trim(),
    nguong_ton_thap: cfg.nguong_ton_thap.trim(),
    phieu_cung_canh_bao_ngay: cfg.phieu_cung_canh_bao_ngay.trim(),
    counter_bao_truoc_ngay: cfg.counter_bao_truoc_ngay.trim(),
    counter_chuyen_ky_ngay: cfg.counter_chuyen_ky_ngay.trim(),
    muc_canh_bao_con_trang: cfg.muc_canh_bao_con_trang.trim(),
    gsheet_thue_id: cfg.gsheet_thue_id.trim(),
    gsheet_thue_tab: cfg.gsheet_thue_tab.trim() || 'Danh sách',
    bao_cao_khach_loai: cfg.bao_cao_khach_loai.trim() || 'Sửa máy',
    bao_cao_cho_phep_ngay: cfg.bao_cao_cho_phep_ngay.trim(),
    cskh_nguong_nguyco: cfg.cskh_nguong_nguyco.trim(),
    cskh_nguong_mat: cfg.cskh_nguong_mat.trim(),
    phien_van_phong_ngay: cfg.phien_van_phong_ngay.trim(),
    phien_ktv_ngay: cfg.phien_ktv_ngay.trim(),
    mac_dinh_hom_nay: cfg.mac_dinh_hom_nay ? '1' : '0',
    thong_bao_cap_nhat: cfg.thong_bao_cap_nhat ? '1' : '0',
    auto_bao_tri: cfg.auto_bao_tri ? '1' : '0',
    geocode_import: cfg.geocode_import ? '1' : '0',
    tele_board_bat: cfg.tele_board_bat ? '1' : '0',
    bao_tri: cfg.bao_tri ? '1' : '0',
    bao_tri_key: cfg.bao_tri_key.trim(),
    hd_ban_ten: cfg.hd_ban_ten.trim(),
    hd_ban_mst: cfg.hd_ban_mst.trim(),
    hd_ban_dia_chi: cfg.hd_ban_dia_chi.trim(),
    hd_ban_dien_thoai: cfg.hd_ban_dien_thoai.trim(),
    hd_ban_email: cfg.hd_ban_email.trim(),
    hd_ban_stk1: cfg.hd_ban_stk1.trim(),
    hd_ban_stk2: cfg.hd_ban_stk2.trim(),
    vat_mac_dinh: cfg.vat_mac_dinh.trim() || '8',
    vat_moi: cfg.vat_moi.trim(),
    vat_ap_dung_tu: cfg.vat_ap_dung_tu.trim(),
    kd_khach_pham_vi: cfg.kd_khach_pham_vi,
    kd_khach_quyen_sua: cfg.kd_khach_quyen_sua,
    v2_roles: Array.from(v2Roles).sort().join(','),
    tab_visibility: JSON.stringify(tabVis),
    [PHUONG_TIEN_CFG_KEY]: JSON.stringify(phuongTien),
  }
}

export function CaiDatHeThongTool(props: {
  cauHinh: Record<string, string>
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const hasConfig = Object.keys(props.cauHinh).length > 0
  return <CaiDatHeThongInner key={hasConfig ? 'loaded' : 'empty'} {...props} />
}

function CaiDatHeThongInner({
  cauHinh,
  onUpdateSuccess,
  showNotification,
}: {
  cauHinh: Record<string, string>
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const configEmpty = Object.keys(cauHinh).length === 0

  const [tab, setTab] = useState<SettingTab>('chung')
  const [init] = useState(() => buildFormFromConfig(cauHinh))
  const [cfg, setCfg] = useState<CfgForm>(init.cfg)
  const [v2Roles, setV2Roles] = useState<Set<string>>(init.v2Roles)
  const [tabVis, setTabVis] = useState<Record<string, Record<string, boolean>>>(init.tabVis)
  const [phuongTien, setPhuongTien] = useState<PhuongTien[]>(init.phuongTien)
  const [baseSnapshot, setBaseSnapshot] = useState<Record<string, string>>(() =>
    serializeRaw(init.cfg, init.v2Roles, init.tabVis, init.phuongTien),
  )
  const [saving, setSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const currentSnapshot = useMemo(
    () => serializeRaw(cfg, v2Roles, tabVis, phuongTien),
    [cfg, v2Roles, tabVis, phuongTien],
  )
  const dirtyMap = useMemo(
    () => diffCauHinh(baseSnapshot, currentSnapshot),
    [baseSnapshot, currentSnapshot],
  )
  const dirtyCount = Object.keys(dirtyMap).length

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (dirtyCount > 0 && justSaved) {
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current)
        flashTimerRef.current = null
      }
      setJustSaved(false)
    }
  }, [dirtyCount, justSaved])

  const saveState = getSaveButtonState({ isDirty: dirtyCount > 0, saving, justSaved })

  const tabDirty = useMemo(() => {
    const res = {} as Record<SettingTab, boolean>
    for (const [k] of SETTING_TABS) {
      res[k] = TAB_KEYS[k].some(key => key in dirtyMap)
    }
    return res
  }, [dirtyMap])

  const toggleV2Role = (r: string) =>
    setV2Roles(p => { const n = new Set(p); if (n.has(r)) n.delete(r); else n.add(r); return n })
  const eff = (role: string, key: string) => tabVis[role]?.[key] ?? true
  const rowEnabled = (role: string, deps?: string[]) => (deps || []).every(d => eff(role, d))
  const setKey = (role: string, key: string, val: boolean) =>
    setTabVis(p => ({ ...p, [role]: { ...p[role], [key]: val } }))

  // Phương tiện (gộp chung vào nút Lưu cài đặt)
  const setPtRow = (i: number, patch: Partial<PhuongTien>) =>
    setPhuongTien(prev => prev.map((p, idx) => (idx === i ? { ...p, ...patch } : p)))
  const setPtDefault = (i: number) =>
    setPhuongTien(prev => prev.map((p, idx) => ({ ...p, mac_dinh: idx === i })))
  const addPtRow = () => setPhuongTien(prev => [...prev, { ten: '', km0: true }])
  const delPtRow = (i: number) => {
    if (phuongTien.length <= 1) return
    setPhuongTien(prev => prev.filter((_, idx) => idx !== i))
  }

  // Thống kê VAT Thuê/CPC đang cố định 8% (lazy-load chỉ khi Admin mở tab Kế toán — Hóa đơn)
  const [vatSyncStats, setVatSyncStats] = useState<{
    fromVat: number
    machines: { total: number; atTarget: number; followingDefault: number; otherCustom: number }
    khung: { total: number; atTarget: number; followingDefault: number; otherCustom: number }
  } | null>(null)
  const [vatSyncLoading, setVatSyncLoading] = useState(false)
  const [vatSyncing, setVatSyncing] = useState(false)

  const loadVatSyncStats = useCallback(async (fromVatNum?: number) => {
    setVatSyncLoading(true)
    try {
      const q = fromVatNum != null && Number.isFinite(fromVatNum) ? `?fromVat=${encodeURIComponent(String(fromVatNum))}` : ''
      const res = await fetch(`/api/admin/thue-cpc/vat-sync${q}`)
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.data) setVatSyncStats(j.data)
    } catch { /* bỏ qua */ }
    finally { setVatSyncLoading(false) }
  }, [])

  useEffect(() => {
    if (tab !== 'ke_toan' || vatSyncStats !== null || vatSyncLoading) return
    const curVat = Number(cfg.vat_mac_dinh.trim().replace(',', '.'))
    void loadVatSyncStats(Number.isFinite(curVat) ? curVat : 8)
  }, [tab, vatSyncStats, vatSyncLoading, cfg.vat_mac_dinh, loadVatSyncStats])

  const handleSyncThueCpcVat = async () => {
    const fromVat = vatSyncStats?.fromVat ?? (Number(cfg.vat_mac_dinh.trim().replace(',', '.')) || 8)
    const mCount = vatSyncStats?.machines.atTarget ?? 0
    const kCount = vatSyncStats?.khung.atTarget ?? 0
    const ok = await confirm(
      `Chuyển ${mCount} máy Thuê/CPC và ${kCount} Hợp đồng khung đang cố định ${fromVat}% sang chế độ "Theo mặc định hệ thống"?\n\n• Các máy đang đặt mức riêng khác (0%, 5%...) sẽ được giữ nguyên.\n• Toàn bộ bảng kê & hóa đơn lịch sử không bị thay đổi.\n• Từ nay, khi lập bảng kê kỳ nào hệ thống sẽ tự áp đúng mức VAT theo ngày hiệu lực.`,
      { confirmLabel: 'Chuyển sang mặc định', danger: false },
    )
    if (!ok) return
    setVatSyncing(true)
    try {
      const res = await fetch('/api/admin/thue-cpc/vat-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromVat }),
      })
      const j = (await res.json().catch(() => ({}))) as { updatedMachines?: number; updatedKhung?: number; error?: string }
      if (!res.ok) throw new Error(j.error || 'Lỗi chuyển đổi VAT Thuê/CPC')
      showNotification(
        'success',
        `Đã chuyển ${j.updatedMachines ?? 0} máy Thuê/CPC và ${j.updatedKhung ?? 0} HĐ khung sang theo VAT mặc định hệ thống.`,
      )
      await loadVatSyncStats(fromVat)
    } catch (e) {
      showNotification('error', e instanceof Error ? e.message : 'Lỗi kết nối')
    } finally {
      setVatSyncing(false)
    }
  }

  // Ngày nghỉ Lễ / Tết: lazy-load chỉ khi Admin mở tab Sổ công tác (tiết kiệm egress).
  const [ngayNghiList, setNgayNghiList] = useState<{ ngay: string; ghi_chu: string | null }[]>([])
  const [newNgayNghi, setNewNgayNghi] = useState('')
  const [newGhiChuNghi, setNewGhiChuNghi] = useState('')
  const [nghiStatus, setNghiStatus] = useState<'idle' | 'loading' | 'loaded'>('idle')
  const [addingNghi, setAddingNghi] = useState(false)

  const reloadNgayNghi = useCallback(async () => {
    setNghiStatus('loading')
    try {
      const res = await fetch('/api/admin/ngay-nghi')
      const j = (await res.json()) as { data?: { ngay: string; ghi_chu: string | null }[]; error?: string }
      if (res.ok) setNgayNghiList(j.data || [])
      else showNotification('error', j.error || 'Lỗi tải ngày nghỉ lễ')
    } catch {
      showNotification('error', 'Lỗi kết nối khi tải ngày nghỉ lễ')
    } finally {
      setNghiStatus('loaded')
    }
  }, [showNotification])

  useEffect(() => {
    if (tab !== 'so_cong_tac' || nghiStatus !== 'idle') return
    let alive = true
    fetch('/api/admin/ngay-nghi')
      .then(async res => {
        const j = (await res.json()) as { data?: { ngay: string; ghi_chu: string | null }[]; error?: string }
        if (!alive) return
        if (res.ok) setNgayNghiList(j.data || [])
        else showNotification('error', j.error || 'Lỗi tải ngày nghỉ lễ')
      })
      .catch(() => { if (alive) showNotification('error', 'Lỗi kết nối khi tải ngày nghỉ lễ') })
      .finally(() => { if (alive) setNghiStatus('loaded') })
    return () => { alive = false }
  }, [tab, nghiStatus, showNotification])

  const handleAddNgayNghi = async () => {
    if (!newNgayNghi) return showNotification('error', 'Vui lòng chọn ngày')
    setAddingNghi(true)
    try {
      const res = await fetch('/api/admin/ngay-nghi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ngay: newNgayNghi, ghi_chu: newGhiChuNghi }),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) {
        showNotification('success', 'Đã thêm ngày nghỉ lễ')
        setNewNgayNghi('')
        setNewGhiChuNghi('')
        await reloadNgayNghi()
      } else {
        showNotification('error', j.error || 'Lỗi thêm ngày nghỉ')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setAddingNghi(false)
    }
  }

  const handleDeleteNgayNghi = async (ngay: string) => {
    const vn = ngay.split('-').reverse().join('/')
    if (!(await confirm(`Xóa ngày nghỉ lễ ${vn}?`, { confirmLabel: 'Xóa', danger: true }))) return
    try {
      const res = await fetch(`/api/admin/ngay-nghi?ngay=${encodeURIComponent(ngay)}`, { method: 'DELETE' })
      const j = (await res.json()) as { error?: string }
      if (res.ok) {
        showNotification('success', 'Đã xóa ngày nghỉ lễ')
        await reloadNgayNghi()
      } else {
        showNotification('error', j.error || 'Lỗi xóa ngày nghỉ')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối')
    }
  }

  const resetUnsaved = async () => {
    if (dirtyCount > 0) {
      const ok = await confirm(
        `Hủy ${dirtyCount} mục thay đổi chưa lưu ở Cài đặt hệ thống?\n\nToàn bộ thông số sẽ quay về bản đang lưu trên máy chủ.`,
        { confirmLabel: 'Hủy thay đổi', danger: true },
      )
      if (!ok) return
    }
    const fresh = buildFormFromConfig(cauHinh)
    setCfg(fresh.cfg)
    setV2Roles(fresh.v2Roles)
    setTabVis(fresh.tabVis)
    setPhuongTien(fresh.phuongTien)
    setBaseSnapshot(serializeRaw(fresh.cfg, fresh.v2Roles, fresh.tabVis, fresh.phuongTien))
  }

  const resetTabVisDefault = async () => {
    if (!(await confirm('Khôi phục bảng Phân quyền hiển thị tab về mặc định hệ thống?\n(Bạn vẫn cần bấm "Lưu cài đặt" để áp dụng.)', { confirmLabel: 'Khôi phục', danger: false }))) return
    setTabVis(buildDefaultTabVis())
  }

  const save = async () => {
    if (configEmpty) {
      showNotification('error', 'Cấu hình chưa tải được — hãy bấm "Tải lại cấu hình" trước khi lưu.')
      return
    }
    if (dirtyCount === 0) return

    // 1) Validate số nguyên & biên
    const validated: Record<string, string> = { ...currentSnapshot }
    for (const [key, rule] of Object.entries(INT_CFG_RULES)) {
      const check = validateIntField(currentSnapshot[key] ?? '', rule)
      if (check.error) { showNotification('error', check.error); return }
      validated[key] = check.value!
    }
    if (parseInt(validated.cskh_nguong_mat, 10) <= parseInt(validated.cskh_nguong_nguyco, 10)) {
      showNotification('error', 'CSKH — ngưỡng Đã mất phải lớn hơn ngưỡng Nguy cơ.')
      return
    }

    // 2) Validate tọa độ VP
    const latCheck = validateCoordField(cfg.vp_lat, 'lat')
    if (latCheck.error) { showNotification('error', latCheck.error); return }
    const lngCheck = validateCoordField(cfg.vp_lng, 'lng')
    if (lngCheck.error) { showNotification('error', lngCheck.error); return }
    validated.vp_lat = latCheck.value!
    validated.vp_lng = lngCheck.value!

    // 3) Validate thuế suất VAT mặc định & ngày áp dụng
    const vatCheck = validateVatConfigFields({
      vat_mac_dinh: cfg.vat_mac_dinh,
      vat_moi: cfg.vat_moi,
      vat_ap_dung_tu: cfg.vat_ap_dung_tu,
    })
    if (vatCheck.error || !vatCheck.values) {
      showNotification('error', vatCheck.error || 'Cấu hình thuế VAT không hợp lệ')
      return
    }
    validated.vat_mac_dinh = vatCheck.values.vat_mac_dinh
    validated.vat_moi = vatCheck.values.vat_moi
    validated.vat_ap_dung_tu = vatCheck.values.vat_ap_dung_tu

    // 4) Validate phương tiện
    const ptCheck = validatePhuongTienList(phuongTien)
    if (ptCheck.error || !ptCheck.clean) { showNotification('error', ptCheck.error || 'Danh sách phương tiện không hợp lệ'); return }
    validated[PHUONG_TIEN_CFG_KEY] = JSON.stringify(ptCheck.clean)

    const items = diffCauHinh(baseSnapshot, validated)
    if (Object.keys(items).length === 0) {
      showNotification('success', 'Không có thay đổi nào cần lưu.')
      return
    }

    // 4) Xác nhận riêng khi Admin BẬT chế độ bảo trì (tránh tự khóa ngoài ý muốn)
    const turningOnBaoTri = items.bao_tri === '1' && baseSnapshot.bao_tri !== '1'
    if (turningOnBaoTri) {
      const keyBlank = !validated.bao_tri_key
      const warn = keyBlank
        ? 'Bạn sắp KHÓA APP (chế độ bảo trì) khi chưa đặt "Khóa vào app"!\n\nMọi tài khoản ngoài Admin sẽ bị ngắt ngay lập tức; nếu Admin lỡ đăng xuất sẽ chỉ mở lại được bằng SQL.\n\nBạn chắc chắn muốn bật chế độ bảo trì?'
        : 'Bạn sắp KHÓA APP (chế độ bảo trì) — chỉ tài khoản Admin dùng được, mọi tài khoản khác sẽ thấy thông báo lỗi máy chủ.\n\nXác nhận lưu?'
      if (!(await confirm(warn, { confirmLabel: 'Bật bảo trì', danger: true }))) return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/admin/cau-hinh', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const j = (await res.json()) as { error?: string }
      if (res.ok) {
        setPhuongTien(ptCheck.clean)
        setCfg(prev => ({
          ...prev,
          vp_lat: validated.vp_lat,
          vp_lng: validated.vp_lng,
          repeat_ngay: validated.repeat_ngay,
          hdbt_canh_bao_thang: validated.hdbt_canh_bao_thang,
          nguong_ton_thap: validated.nguong_ton_thap,
          phieu_cung_canh_bao_ngay: validated.phieu_cung_canh_bao_ngay,
          counter_bao_truoc_ngay: validated.counter_bao_truoc_ngay,
          counter_chuyen_ky_ngay: validated.counter_chuyen_ky_ngay,
          muc_canh_bao_con_trang: validated.muc_canh_bao_con_trang,
          bao_cao_cho_phep_ngay: validated.bao_cao_cho_phep_ngay,
          cskh_nguong_nguyco: validated.cskh_nguong_nguyco,
          cskh_nguong_mat: validated.cskh_nguong_mat,
          phien_van_phong_ngay: validated.phien_van_phong_ngay,
          phien_ktv_ngay: validated.phien_ktv_ngay,
          vat_mac_dinh: validated.vat_mac_dinh,
          vat_moi: validated.vat_moi,
          vat_ap_dung_tu: validated.vat_ap_dung_tu,
        }))
        setBaseSnapshot(validated)
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
        setJustSaved(true)
        flashTimerRef.current = setTimeout(() => {
          flashTimerRef.current = null
          setJustSaved(false)
        }, SAVED_FLASH_MS)
        showNotification('success', `Đã lưu ${Object.keys(items).length} mục cài đặt hệ thống.`)
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Lỗi lưu cài đặt')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSaving(false)
    }
  }

  const numField = (label: string, key: NumKey, hint?: string, step?: string) => (
    <div className="space-y-1">
      <label className="text-xs font-semibold text-slate-600">{label}</label>
      <Input
        value={cfg[key]}
        onChange={e => setCfg(prev => ({ ...prev, [key]: e.target.value }))}
        className="bg-white"
        inputMode="decimal"
        {...(step ? { step } : {})}
      />
      {hint && <p className="text-xs text-slate-400">{hint}</p>}
    </div>
  )

  return (
    <div className="space-y-4">
      {/* Thanh tab con STICKY kiểu UNDERLINE trên NỀN XÁM — đồng nhất toàn bộ /qlkt. */}
      <div className="sticky top-0 z-20 -mx-2 px-2 pt-1 bg-slate-200/95 backdrop-blur">
        <div className="bg-slate-200 -mx-2 px-2 flex gap-1 border-b border-slate-200 overflow-x-auto">
          {SETTING_TABS.map(([k, label]) => {
            const on = tab === k
            return (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 transition inline-flex items-center gap-1.5 ${
                  on ? 'border-blue-600 text-blue-700 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <span>{label}</span>
                {tabDirty[k] && <span title="Có thay đổi chưa lưu" className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />}
              </button>
            )
          })}
        </div>
      </div>

      {configEmpty && (
        <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-300 rounded-lg px-4 py-3 text-sm text-amber-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Chưa tải được cấu hình hiện tại từ máy chủ. Đã khóa nút Lưu để tránh ghi đè trống.</span>
          </div>
          <Button variant="outline" onClick={onUpdateSuccess} className="h-8 text-xs shrink-0 bg-white">
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Tải lại cấu hình
          </Button>
        </div>
      )}

      {/* ===== CHUNG ===== */}
      {tab === 'chung' && (
        <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
          <h3 className="text-lg font-semibold text-slate-700">Chung</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1 md:col-span-1">
              <label className="text-xs font-semibold text-slate-600">Tên ứng dụng (tiêu đề)</label>
              <Input value={cfg.app_ten} onChange={e => setCfg(prev => ({ ...prev, app_ten: e.target.value }))} placeholder="VD: HAST Dashboard" className="bg-white" />
            </div>
            {numField('Vĩ độ VP (lat)', 'vp_lat', undefined, 'any')}
            {numField('Kinh độ VP (lng)', 'vp_lng', undefined, 'any')}
          </div>
          <div className="pt-1 border-t border-slate-100">
            <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer select-none">
              <input type="checkbox" checked={cfg.thong_bao_cap_nhat} onChange={e => setCfg(prev => ({ ...prev, thong_bao_cap_nhat: e.target.checked }))} className="w-4 h-4 accent-blue-600 mt-0.5" />
              <span>Hiện thông báo &quot;Đã có bản cập nhật mới — Tải lại&quot; cho người dùng
                <span className="block text-xs text-slate-400 font-normal">Tắt khi đang deploy liên tục để người dùng khỏi bị nhắc tải lại nhiều lần. Bật lại khi cần.</span>
              </span>
            </label>
          </div>
        </div>
      )}

      {/* ===== SỔ CÔNG TÁC (KỸ THUẬT) ===== */}
      {tab === 'so_cong_tac' && (
        <>
          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Nghiệp vụ Sổ công tác</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-3 items-start">
              {numField('Cửa sổ "đã sửa gần đây" (ngày)', 'repeat_ngay', 'Nhập 0 để tắt cảnh báo')}
              {numField('Cảnh báo HĐBT trước (tháng)', 'hdbt_canh_bao_thang')}
              {numField('Cảnh báo trễ nộp phiếu (ngày)', 'phieu_cung_canh_bao_ngay')}
              {numField('KTV nộp báo cáo trễ tối đa (ngày)', 'bao_cao_cho_phep_ngay')}
              {numField('CSKH — ngưỡng Nguy cơ (tháng)', 'cskh_nguong_nguyco', 'Lấy vật tư gần nhất ≥ số tháng này → Nguy cơ. Mặc định 6')}
              {numField('CSKH — ngưỡng Đã mất (tháng)', 'cskh_nguong_mat', 'Lấy gần nhất ≥ số tháng này → Đã mất (phải > Nguy cơ). Mặc định 12')}
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Loại việc cần báo cáo khách</label>
                <Input value={cfg.bao_cao_khach_loai} onChange={e => setCfg(prev => ({ ...prev, bao_cao_khach_loai: e.target.value }))} placeholder="Sửa máy" className="bg-white" />
              </div>
            </div>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={cfg.mac_dinh_hom_nay} onChange={e => setCfg(prev => ({ ...prev, mac_dinh_hom_nay: e.target.checked }))} className="w-4 h-4 accent-blue-600" />
                Sổ công tác mặc định lọc việc hôm nay
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={cfg.auto_bao_tri} onChange={e => setCfg(prev => ({ ...prev, auto_bao_tri: e.target.checked }))} className="w-4 h-4 accent-blue-600" />
                Tự đánh dấu bảo trì khi việc &quot;Bảo trì&quot; hoàn thành
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={cfg.geocode_import} onChange={e => setCfg(prev => ({ ...prev, geocode_import: e.target.checked }))} className="w-4 h-4 accent-blue-600" />
                Tự tính tọa độ &amp; KM khi import CSV khách hàng (dòng thiếu Km)
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                <input type="checkbox" checked={cfg.tele_board_bat} onChange={e => setCfg(prev => ({ ...prev, tele_board_bat: e.target.checked }))} className="w-4 h-4 accent-blue-600" />
                Bảng việc hôm nay trên nhóm Telegram (ghim, tự cập nhật, im lặng)
              </label>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <div>
              <h3 className="text-lg font-semibold text-slate-700">Phương tiện (công tác phí KTV)</h3>
              <p className="text-xs text-slate-400 mt-1">Chọn ở form giao việc; nhãn <span className="font-mono">[Tên]</span> ghép vào đầu ghi chú (KTV đọc trên Telegram). Bật <b>km=0</b> cho phương tiện không tính công tác phí (vd xe công ty, gửi hàng). Lưu chung bằng nút <b>Lưu cài đặt</b> bên dưới.</p>
            </div>
            <div className="space-y-2">
              <div className="grid grid-cols-[1fr_auto_auto_auto] gap-3 items-center text-xs font-semibold text-slate-500 px-1">
                <span>Tên phương tiện</span><span className="text-center w-16">km = 0</span><span className="text-center w-20">Mặc định</span><span className="w-8"></span>
              </div>
              {phuongTien.map((p, i) => (
                <div key={i} className="grid grid-cols-[1fr_auto_auto_auto] gap-3 items-center">
                  <Input value={p.ten} onChange={e => setPtRow(i, { ten: e.target.value })} placeholder="VD: Xe công ty" className="bg-white h-9" />
                  <label className="w-16 flex justify-center"><input type="checkbox" checked={!!p.km0} onChange={e => setPtRow(i, { km0: e.target.checked })} className="w-4 h-4 accent-blue-600" /></label>
                  <label className="w-20 flex justify-center"><input type="radio" name="pt_default" checked={!!p.mac_dinh} onChange={() => setPtDefault(i)} className="w-4 h-4 accent-blue-600" /></label>
                  <button
                    onClick={() => delPtRow(i)}
                    disabled={phuongTien.length <= 1}
                    className="w-8 flex justify-center text-slate-400 hover:text-red-500 disabled:opacity-30 disabled:cursor-not-allowed"
                    title={phuongTien.length <= 1 ? 'Phải giữ ít nhất 1 phương tiện' : 'Xóa'}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <div>
              <Button onClick={addPtRow} variant="outline" className="h-9 text-sm"><Plus className="w-4 h-4 mr-1" /> Thêm phương tiện</Button>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Ngày nghỉ Lễ / Tết</h3>
            <div className="flex flex-wrap gap-2 items-end">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Ngày nghỉ</label>
                <DateField value={newNgayNghi} onChange={setNewNgayNghi} heightClass="h-10" className="w-36" />
              </div>
              <div className="space-y-1 flex-1 min-w-[200px] max-w-sm">
                <label className="text-xs font-semibold text-slate-600">Lý do nghỉ (Tùy chọn)</label>
                <Input placeholder="VD: Nghỉ lễ 30/4" value={newGhiChuNghi} onChange={e => setNewGhiChuNghi(e.target.value)} className="bg-white h-10" />
              </div>
              <Button onClick={handleAddNgayNghi} disabled={addingNghi} className="h-10 bg-emerald-600 hover:bg-emerald-700">
                <Plus className="w-4 h-4 mr-1" /> {addingNghi ? 'Đang thêm…' : 'Thêm ngày'}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              {nghiStatus !== 'loaded' ? (
                <span className="text-sm text-slate-400">Đang tải…</span>
              ) : ngayNghiList.length === 0 ? (
                <span className="text-sm text-slate-400">Chưa khai báo ngày nghỉ nào.</span>
              ) : (
                ngayNghiList.map(n => (
                  <div key={n.ngay} className="flex items-center gap-1 bg-white border border-slate-200 px-2.5 py-1 rounded-md text-sm shadow-sm">
                    <span className="font-semibold text-slate-700">{n.ngay.split('-').reverse().join('/')}</span>
                    {n.ghi_chu && <span className="text-slate-400 text-xs">— {n.ghi_chu}</span>}
                    <button onClick={() => handleDeleteNgayNghi(n.ngay)} className="ml-1 text-slate-400 hover:text-red-500" title="Xóa">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {/* ===== KHO & MÁY THUÊ/CPC ===== */}
      {tab === 'kho' && (
        <>
          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Kho &amp; Máy thuê/CPC</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {numField('Ngưỡng tồn thấp (đỏ khi ≤)', 'nguong_ton_thap')}
              {numField('Báo trước hạn lấy counter (ngày)', 'counter_bao_truoc_ngay')}
              {numField('Cảnh báo sắp hết mực (còn ≤ trang)', 'muc_canh_bao_con_trang')}
              {numField('Ngày chuyển kỳ counter', 'counter_chuyen_ky_ngay', 'Máy chốt số ngày ≤ N thuộc kỳ THÁNG TRƯỚC (đọc vào ngày D tháng sau); chốt > N thuộc kỳ THÁNG NÀY. Cũng là mốc dropdown mặc định nhảy kỳ. Mặc định 20')}
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Google Sheet — đồng bộ counter máy thuê</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1 md:col-span-2">
                <label className="text-xs font-semibold text-slate-600">Spreadsheet ID</label>
                <Input value={cfg.gsheet_thue_id} onChange={e => setCfg(prev => ({ ...prev, gsheet_thue_id: e.target.value }))} placeholder="Lấy từ URL: docs.google.com/spreadsheets/d/<ID>/edit" className="bg-white" />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Tên tab (sheet)</label>
                <Input value={cfg.gsheet_thue_tab} onChange={e => setCfg(prev => ({ ...prev, gsheet_thue_tab: e.target.value }))} placeholder="Danh sách" className="bg-white" />
              </div>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">Cần chia sẻ sheet (quyền Xem) cho email <b>service account</b> đã cấu hình ở máy chủ (env <code>GOOGLE_SA_EMAIL</code>). Cột tháng <code>MM/YYYY</code> = kỳ tương ứng; ô counter dạng <code>đen/màu</code>. Nút đồng bộ nằm ở tab <b>Thuê/CPC › Chốt counter</b>.</p>
          </div>
        </>
      )}

      {/* ===== KẾ TOÁN — HÓA ĐƠN ===== */}
      {tab === 'ke_toan' && (
        <>
          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <div>
              <h3 className="text-lg font-semibold text-slate-700">Thuế suất VAT mặc định</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tự động áp cho chứng từ tạo mới (Giao việc, Báo giá, Phí bảo trì, Lệnh xuất hàng, Thuê/CPC). Toàn bộ phiếu &amp; bảng kê đã tạo trong Công nợ / Kanban giữ nguyên mức VAT cũ.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">VAT hiện hành (%)</label>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  max={100}
                  value={cfg.vat_mac_dinh}
                  onChange={e => setCfg(prev => ({ ...prev, vat_mac_dinh: e.target.value }))}
                  placeholder="8"
                  className="bg-white h-9"
                />
                <p className="text-[11px] text-slate-400">Áp cho chứng từ có ngày trước mốc đổi mức mới (mặc định 8%).</p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">VAT mức mới (%) — tùy chọn</label>
                <Input
                  type="number"
                  step="any"
                  min={0}
                  max={100}
                  value={cfg.vat_moi}
                  onChange={e => setCfg(prev => ({ ...prev, vat_moi: e.target.value }))}
                  placeholder="VD: 10 (để trống nếu chưa đổi)"
                  className="bg-white h-9"
                />
                <p className="text-[11px] text-slate-400">Tự động có hiệu lực kể từ ngày chọn bên cạnh.</p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Áp dụng mức mới từ ngày</label>
                <DateField
                  value={cfg.vat_ap_dung_tu}
                  onChange={v => setCfg(prev => ({ ...prev, vat_ap_dung_tu: v }))}
                  heightClass="h-9"
                  className="w-full"
                />
                <p className="text-[11px] text-slate-400">VD: 01/01/2027. Phiếu ghi lùi ngày trước mốc này vẫn dùng VAT hiện hành.</p>
              </div>
            </div>

            {(() => {
              const today = vnTodayIso()
              const todayVn = today.split('-').reverse().join('/')
              const effToday = resolveDefaultVat(currentSnapshot, today)
              const hasSchedule = Boolean(cfg.vat_moi.trim() && cfg.vat_ap_dung_tu.trim())
              const effVn = cfg.vat_ap_dung_tu.trim().split('-').reverse().join('/')
              return (
                <div className="rounded-lg border border-blue-200/80 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-900 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    Hôm nay (<b>{todayVn}</b>) mặc định: <b>{effToday}%</b>
                  </span>
                  {hasSchedule && (
                    <span>
                      · Từ <b>{effVn}</b> tự động chuyển sang <b>{cfg.vat_moi.trim()}%</b>
                    </span>
                  )}
                  <span className="text-blue-700/80">· Vẫn sửa tay được trên từng phiếu/bảng kê.</span>
                </div>
              )
            })()}

            {/* Tiện ích Cách A cho danh mục đơn giá Thuê / CPC */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 space-y-0.5 min-w-0">
                <div className="font-semibold text-slate-700">Đồng bộ danh mục Đơn giá Thuê / CPC (Cách A)</div>
                {vatSyncLoading ? (
                  <div className="text-slate-400">Đang kiểm tra danh mục máy thuê &amp; hợp đồng khung…</div>
                ) : vatSyncStats ? (
                  <div className="text-slate-500">
                    Đang gắn cứng <b>{vatSyncStats.fromVat}%</b>:{' '}
                    <b>{vatSyncStats.machines.atTarget}</b> máy thuê/CPC · <b>{vatSyncStats.khung.atTarget}</b> HĐ khung{' '}
                    <span className="text-slate-400">
                      (đã theo mặc định: {vatSyncStats.machines.followingDefault} máy, {vatSyncStats.khung.followingDefault} HĐ khung)
                    </span>
                  </div>
                ) : (
                  <div className="text-slate-400">Chuyển các máy/HĐ khung đang gắn cứng 8% sang tự động theo VAT mặc định hệ thống.</div>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  vatSyncing ||
                  vatSyncLoading ||
                  !vatSyncStats ||
                  (vatSyncStats.machines.atTarget === 0 && vatSyncStats.khung.atTarget === 0)
                }
                onClick={handleSyncThueCpcVat}
                className="h-8 text-xs shrink-0 gap-1.5"
              >
                {vatSyncing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {vatSyncStats && vatSyncStats.machines.atTarget === 0 && vatSyncStats.khung.atTarget === 0
                    ? 'Đã theo mặc định hệ thống'
                    : `Chuyển máy/khung ${vatSyncStats?.fromVat ?? 8}% → Mặc định`}
                </span>
              </Button>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Người bán trên hóa đơn</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1 md:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Đơn vị bán hàng</label>
              <Input value={cfg.hd_ban_ten} onChange={e => setCfg(prev => ({ ...prev, hd_ban_ten: e.target.value }))} placeholder="CÔNG TY CỔ PHẦN SIÊU THANH HÀ NỘI" className="bg-white" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Mã số thuế</label>
              <Input value={cfg.hd_ban_mst} onChange={e => setCfg(prev => ({ ...prev, hd_ban_mst: e.target.value }))} placeholder="0100233103" className="bg-white" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Điện thoại</label>
              <Input value={cfg.hd_ban_dien_thoai} onChange={e => setCfg(prev => ({ ...prev, hd_ban_dien_thoai: e.target.value }))} placeholder="02438223888" className="bg-white" />
            </div>
            <div className="space-y-1 md:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Địa chỉ</label>
              <Input value={cfg.hd_ban_dia_chi} onChange={e => setCfg(prev => ({ ...prev, hd_ban_dia_chi: e.target.value }))} placeholder="Số 5, phố Nguyễn Ngọc Vũ, Phường Thanh Xuân, Thành phố Hà Nội, Việt Nam" className="bg-white" />
            </div>
            <div className="space-y-1 md:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Email</label>
              <Input value={cfg.hd_ban_email} onChange={e => setCfg(prev => ({ ...prev, hd_ban_email: e.target.value }))} placeholder="sieuthanh@sieuthanh.com.vn" className="bg-white" />
            </div>
            <div className="space-y-1 md:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Số tài khoản 1</label>
              <Input value={cfg.hd_ban_stk1} onChange={e => setCfg(prev => ({ ...prev, hd_ban_stk1: e.target.value }))} placeholder="0671100009007 - Ngân hàng TMCP Quân Đội - Chi nhánh Hoàn Kiếm" className="bg-white" />
            </div>
            <div className="space-y-1 md:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Số tài khoản 2</label>
              <Input value={cfg.hd_ban_stk2} onChange={e => setCfg(prev => ({ ...prev, hd_ban_stk2: e.target.value }))} placeholder="0011000025298 - Ngân hàng TMCP Ngoại thương Việt Nam – Chi nhánh SGD" className="bg-white" />
            </div>
          </div>
        </div>
        </>
      )}

      {/* ===== KINH DOANH ===== */}
      {tab === 'kinh_doanh' && (
        <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
          <h3 className="text-lg font-semibold text-slate-700">Danh mục khách — Kinh doanh (Lệnh xuất hàng)</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Phạm vi xem danh sách khách</label>
              <select value={cfg.kd_khach_pham_vi} onChange={e => setCfg(prev => ({ ...prev, kd_khach_pham_vi: e.target.value }))} className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200">
                <option value="rieng">Riêng — mỗi người chỉ thấy khách mình tạo</option>
                <option value="saleadmin_all">Quản lý xem toàn bộ — NV thấy của mình</option>
                <option value="chung">Chung — cả phòng thấy chung</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600">Quyền thêm/sửa/khóa khách</label>
              <select value={cfg.kd_khach_quyen_sua} onChange={e => setCfg(prev => ({ ...prev, kd_khach_quyen_sua: e.target.value }))} className="h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-200">
                <option value="chu_so_huu">Chủ sở hữu tự sửa — mỗi NV quản khách của mình</option>
                <option value="chi_sale_admin">Chỉ quản lý KD (sale_admin) — NV chỉ chọn</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ===== BẢO MẬT & TRUY CẬP ===== */}
      {tab === 'bao_mat' && (
        <>
          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-4">
            <h3 className="text-lg font-semibold text-slate-700">Phiên đăng nhập</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {numField('Văn phòng — giữ đăng nhập (ngày)', 'phien_van_phong_ngay', 'Từ 1 đến 3650 ngày')}
              {numField('KTV (mật khẩu) — giữ đăng nhập (ngày)', 'phien_ktv_ngay', 'Từ 1 đến 3650 ngày')}
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
            <h3 className="text-lg font-semibold text-slate-700">Giao diện mới (v2)</h3>
            <p className="text-sm text-slate-500">Cho phép role nào vào <b>Giao diện mới</b> (đường dẫn <b className="font-mono">/qlkt</b>). <b>Admin</b> luôn dùng được. Role không được cấp sẽ quay về trang gốc (<b className="font-mono">/</b>).</p>
            <div className="flex flex-wrap gap-5 pt-1">
              <label className="flex items-center gap-1.5 text-sm text-slate-400 select-none">
                <input type="checkbox" checked disabled className="w-4 h-4 accent-blue-600" /> Admin <span className="text-xs">(luôn bật)</span>
              </label>
              {TAB_ROLES.map(([role, label]) => (
                <label key={role} className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={v2Roles.has(role)} onChange={() => toggleV2Role(role)} className="w-4 h-4 accent-blue-600" /> {label}
                </label>
              ))}
            </div>
          </div>

          <div className={`border rounded-lg p-6 space-y-3 ${cfg.bao_tri ? 'border-red-300 bg-red-50/60' : 'border-slate-200 bg-white'}`}>
            <h3 className="text-lg font-semibold text-slate-700">Chế độ bảo trì</h3>
            <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer select-none">
              <input type="checkbox" checked={cfg.bao_tri} onChange={e => setCfg(prev => ({ ...prev, bao_tri: e.target.checked }))} className="w-4 h-4 accent-red-600 mt-0.5" />
              <span><b>Khóa app — chỉ Admin vào được</b></span>
            </label>
            {cfg.bao_tri && (
              <p className="text-xs text-red-700 bg-red-100 border border-red-200 rounded px-2 py-1.5">
                ⚠️ Đang chọn khóa app. Sau khi Lưu, chỉ tài khoản <b>Admin</b> dùng được — bỏ tick rồi Lưu để mở lại.
              </p>
            )}
            <div className="space-y-1 max-w-md pt-1 border-t border-slate-200">
              <label className="text-xs font-semibold text-slate-600">Khóa vào app khi đang bảo trì</label>
              <Input value={cfg.bao_tri_key} onChange={e => setCfg(prev => ({ ...prev, bao_tri_key: e.target.value }))} placeholder="VD: mokhoa2026" className="bg-white" />
              <p className="text-xs text-slate-400">
                Nếu Admin lỡ đăng xuất, mở lại app bằng link kín{' '}
                <b className="text-slate-600 font-mono">…/?qt={cfg.bao_tri_key.trim() || 'khóa'}</b>. Để trống = chỉ vào lại được bằng SQL.
              </p>
            </div>
          </div>

          <div className="border border-slate-200 rounded-lg p-6 bg-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-semibold text-slate-700">Phân quyền hiển thị &amp; truy cập tab</h3>
                <p className="text-sm text-slate-500">Bật/tắt mục cho từng role — áp dụng cho cả <b>giao diện</b> lẫn <b>quyền API server</b> (<code>requireTab</code>). Tắt tab cha sẽ khóa toàn bộ tab con/cháu.</p>
              </div>
              <Button variant="outline" onClick={resetTabVisDefault} className="h-8 text-xs">
                <RotateCcw className="w-3.5 h-3.5 mr-1" /> Khôi phục mặc định
              </Button>
            </div>
            <div className="overflow-x-auto max-w-full">
              <div className="bg-white rounded-lg border border-slate-200 overflow-hidden inline-block min-w-full md:min-w-0">
                <table className="text-sm text-slate-600">
                  <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2 text-left font-semibold whitespace-nowrap">Tab</th>
                      {TAB_ROLES.map(([role, label]) => <th key={role} className="px-6 py-2 text-center font-semibold whitespace-nowrap">{label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {V2_PERM_ROWS.map((row, i) => {
                      const indent = row.level === 1 ? 'px-4 font-semibold text-slate-800' : row.level === 2 ? 'pl-10 pr-4 text-slate-600' : 'pl-16 pr-4 text-slate-500 text-xs'
                      const rowBg = row.level === 1 ? '' : row.level === 2 ? 'bg-slate-50/40' : 'bg-slate-50/70'
                      const isGroupHeader = !row.key && !row.alwaysOn
                      return (
                        <tr key={row.key || `h-${i}`} className={rowBg}>
                          <td className={`py-2 whitespace-nowrap ${indent}`}>
                            {row.level >= 2 ? '↳ ' : ''}{row.label}
                            {row.alwaysOn && <span className="ml-1 text-[10px] font-normal text-slate-400">(luôn hiện)</span>}
                          </td>
                          {TAB_ROLES.map(([role]) => {
                            if (isGroupHeader) return <td key={role} className="px-6 py-2" />
                            const enabled = row.alwaysOn ? true : rowEnabled(role, row.deps)
                            const checked = row.alwaysOn ? true : (enabled && eff(role, row.key!))
                            return (
                              <td key={role} className="px-6 py-2 text-center">
                                <input
                                  type="checkbox"
                                  disabled={row.alwaysOn || !enabled}
                                  checked={checked}
                                  onChange={() => setKey(role, row.key!, !eff(role, row.key!))}
                                  className="w-4 h-4 accent-blue-600 disabled:opacity-40 disabled:cursor-not-allowed"
                                />
                              </td>
                            )
                          })}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Thanh hành động Lưu cài đặt chung cho tất cả 6 tab (kể cả Phương tiện) */}
      <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 bg-white/95 backdrop-blur border border-slate-200 rounded-lg px-4 py-3 shadow-sm">
        <div className="text-xs text-slate-500">
          {dirtyCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Có <b>{dirtyCount}</b> mục thay đổi chưa lưu
            </span>
          ) : (
            <span>Tất cả cài đặt đã đồng bộ.</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {dirtyCount > 0 && (
            <Button variant="outline" onClick={resetUnsaved} disabled={saving} className="h-9 text-sm">
              Hủy thay đổi
            </Button>
          )}
          <Button
            onClick={save}
            disabled={configEmpty || saveState !== 'dirty'}
            className={`h-9 gap-1.5 ${
              saveState === 'saved'
                ? 'bg-emerald-600 hover:bg-emerald-600 text-white disabled:opacity-95'
                : ''
            }`}
          >
            {saveState === 'saving' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : saveState === 'saved' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>
              {saveState === 'saving' ? 'Đang lưu…' : saveState === 'saved' ? 'Đã lưu' : 'Lưu cài đặt'}
            </span>
          </Button>
        </div>
      </div>

      {confirmNode}
    </div>
  )
}
