'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ListFrame, SearchInput, ClearFilters } from '@/ui'
import { useConfirm } from '@/components/ConfirmDialog'
import { chotSoDate, counterStatus, CounterStatus, kyTruoc, tinhDongMay } from '@/lib/thue-cpc'
import { useSession } from '@/features/_shell/SessionProvider'
import { resolveThueCpcVat } from '@/lib/vat-config'
import { Save, FileText, RefreshCw, Send, Check, Download, MapPin, Mail, AlertTriangle } from 'lucide-react'
import {
  Notify,
  CounterRowItem,
  BangKeListItem,
  GsPreviewData,
  SortTh,
  NumInput,
  fmtInt,
  normStr,
  cmpStr,
  chotLabelShort,
  STATUS_BADGE,
  STATUS_RANK,
  vnTodayStr,
} from './types'

type EditDraft = { so_bw: string; so_mau: string; ghi_chu: string }
type SortField = 'trang_thai' | 'khach' | 'ma_may' | 'ngay_chot' | 'so_bw' | 'so_mau' | 'ghi_chu' | 'uoc_tinh'
type ModeFilter = 'all' | 'online' | 'onsite'
type KyStatusFilter = 'all' | 'chua_chot' | 'da_chot_chua_day' | 'da_day' | 'khung'

const parseOptInt = (v: string | number | null | undefined): number | null => {
  if (v === '' || v == null) return null
  const n = parseInt(String(v), 10)
  return Number.isFinite(n) ? n : null
}

export default function CounterTab({
  showNotification,
  thang,
  chuyenKyNgay = 20,
  baoTruocNgay = 3,
  onDueCount,
  refreshVer = 0,
}: {
  showNotification: Notify
  thang: string
  chuyenKyNgay?: number
  baoTruocNgay?: number
  onDueCount?: (n: number) => void
  refreshVer?: number
}) {
  const { confirm, confirmNode } = useConfirm()
  const { config } = useSession()
  const [rows, setRows] = useState<CounterRowItem[]>([])
  const [loading, setLoading] = useState(true)
  const [edits, setEdits] = useState<Record<string, EditDraft>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [exportingId, setExportingId] = useState<string | null>(null)
  const [pushingId, setPushingId] = useState<string | null>(null)
  const [pushModal, setPushModal] = useState<{ row: CounterRowItem; vatInput: string; estTruoc: number } | null>(null)
  const [bkByKhId, setBkByKhId] = useState<Record<string, BangKeListItem>>({})
  const [pending, setPending] = useState(false)
  const lastActionRef = useRef(0)
  const firstRefreshRef = useRef(true)

  const [search, setSearch] = useState('')
  const [onlyDue, setOnlyDue] = useState(false)
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all')
  const [kyFilter, setKyFilter] = useState<KyStatusFilter>('all')
  const [nvFilter, setNvFilter] = useState('all')
  const [showGhiChu, setShowGhiChu] = useState(false)
  const [sortField, setSortField] = useState<SortField>('trang_thai')
  const [sortAsc, setSortAsc] = useState<boolean>(true)

  const [gsPreview, setGsPreview] = useState<GsPreviewData | null>(null)
  const [gsBusy, setGsBusy] = useState(false)

  const laKyThuat = (r: CounterRowItem) => {
    const nv = String(r.nv_kinh_doanh || '').trim()
    return nv === '' || nv === 'Kỹ thuật'
  }

  const kyStatus = useCallback(
    (r: CounterRowItem): { key: string; label: string; cls: string } => {
      if (r.id_hop_dong_khung) return { key: 'khung', label: 'HĐ khung', cls: 'bg-violet-50 text-violet-700 border-violet-200' }
      const hasCounter = r.so_bw != null || r.so_mau != null
      const bk = bkByKhId[r.id]
      if (!bk) {
        return hasCounter
          ? { key: 'da_chot', label: 'Đã chốt số', cls: 'bg-blue-50 text-blue-700 border-blue-200' }
          : { key: 'chua_chot', label: 'Chưa chốt', cls: 'bg-slate-50 text-slate-500 border-slate-200' }
      }
      if (!bk.id_cong_viec) return { key: 'da_lap', label: 'Đã lập BK', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
      const p = bk.soct_cong_viec
      if (p?.so_hoa_don || p?.trang_thai_hd === 'Đã lên hóa đơn' || p?.trang_thai_hd === 'Đã thanh toán') {
        return { key: 'da_hd', label: 'Đã lên HĐ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
      }
      return { key: 'da_day', label: 'Đã đẩy kế toán', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
    },
    [bkByKhId]
  )

  const isRowDirty = useCallback(
    (r: CounterRowItem): boolean => {
      const e = edits[r.id]
      if (!e) return false
      const bw = parseOptInt(e.so_bw)
      const mau = r.may_mau === false ? null : parseOptInt(e.so_mau)
      const gc = (e.ghi_chu ?? '').trim()
      return bw !== (r.so_bw ?? null) || mau !== (r.so_mau ?? null) || gc !== (r.ghi_chu ?? '').trim()
    },
    [edits]
  )

  const getBackwardInfo = useCallback(
    (r: CounterRowItem): { bwDiff: number | null; mauDiff: number | null } => {
      const e = edits[r.id]
      const bwVal = e ? parseOptInt(e.so_bw) : r.so_bw
      const mauVal = r.may_mau === false ? null : e ? parseOptInt(e.so_mau) : r.so_mau
      const bwDiff = bwVal != null && r.so_bw_truoc != null && bwVal < r.so_bw_truoc ? bwVal - r.so_bw_truoc : null
      const mauDiff = mauVal != null && r.so_mau_truoc != null && mauVal < r.so_mau_truoc ? mauVal - r.so_mau_truoc : null
      return { bwDiff, mauDiff }
    },
    [edits]
  )

  const uocTinh = useCallback(
    (r: CounterRowItem) => {
      if (r.id_hop_dong_khung) return null
      const e = edits[r.id]
      const cThis = {
        so_bw: e ? parseOptInt(e.so_bw) : r.so_bw,
        so_mau: r.may_mau === false ? null : e ? parseOptInt(e.so_mau) : r.so_mau,
      }
      const cPrev = { so_bw: r.so_bw_truoc, so_mau: r.so_mau_truoc }
      return tinhDongMay(
        {
          id: r.id,
          don_gia_bw: r.don_gia_bw,
          don_gia_mau: r.don_gia_mau,
          dinh_muc_mien_phi_bw: r.dinh_muc_mien_phi_bw,
          dinh_muc_mien_phi_mau: r.dinh_muc_mien_phi_mau,
          cam_ket_toi_thieu_bw: r.cam_ket_toi_thieu_bw,
          cam_ket_toi_thieu_mau: r.cam_ket_toi_thieu_mau,
          phi_thue_thang: r.phi_thue_thang,
          vat_thue_cpc: r.vat_thue_cpc,
        },
        cThis,
        cPrev
      )
    },
    [edits]
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [cRes, bkRes] = await Promise.all([
        fetch(`/api/admin/thue-cpc/counter?thang_nam=${thang}`).then(r => r.json()),
        fetch(`/api/admin/thue-cpc/bang-ke?thang_nam=${thang}`)
          .then(r => (r.ok ? r.json() : { data: [] }))
          .catch(() => ({ data: [] })),
      ])
      const list: CounterRowItem[] = cRes.data?.rows || []
      setRows(list)
      const e: Record<string, EditDraft> = {}
      for (const r of list) {
        e[r.id] = {
          so_bw: r.so_bw == null ? '' : String(r.so_bw),
          so_mau: r.may_mau === false || r.so_mau == null ? '' : String(r.so_mau),
          ghi_chu: r.ghi_chu ?? '',
        }
      }
      setEdits(e)
      const m: Record<string, BangKeListItem> = {}
      for (const b of (bkRes.data || []) as BangKeListItem[]) {
        if (b.loai === 'rieng' && b.id_khach_hang) {
          // Ưu tiên bản đã đẩy Kanban nếu vô tình có nhiều bản cũ trong DB
          const cur = m[b.id_khach_hang]
          if (!cur || (!cur.id_cong_viec && b.id_cong_viec)) m[b.id_khach_hang] = b
        }
      }
      setBkByKhId(m)
      setPending(false)
    } catch {
      showNotification('error', 'Không tải được counter')
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thang])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void load()
    })
    return () => {
      active = false
    }
  }, [load])

  useEffect(() => {
    if (firstRefreshRef.current) {
      firstRefreshRef.current = false
      return
    }
    if (Date.now() - lastActionRef.current < 2500) return
    setPending(true)
  }, [refreshVer])

  const gsOpenPreview = async () => {
    setGsBusy(true)
    try {
      const res = await fetch(`/api/admin/thue-cpc/counter/gsheet-sync?thang_nam=${thang}`)
      const j = await res.json()
      if (res.ok) setGsPreview(j)
      else showNotification('error', j.error || 'Lỗi đọc Google Sheet')
    } catch {
      showNotification('error', 'Lỗi kết nối Google Sheet')
    } finally {
      setGsBusy(false)
    }
  }

  const gsConfirm = async () => {
    setGsBusy(true)
    lastActionRef.current = Date.now()
    try {
      const res = await fetch('/api/admin/thue-cpc/counter/gsheet-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thang_nam: thang }),
      })
      const j = await res.json()
      if (res.ok) {
        showNotification('success', `Đã điền ${j.count} máy từ Google Sheet (kỳ ${thang}).`)
        setGsPreview(null)
        load()
      } else showNotification('error', j.error || 'Lỗi ghi counter')
    } catch {
      showNotification('error', 'Lỗi kết nối')
    } finally {
      setGsBusy(false)
    }
  }

  // Option 2.A: Hỏi xác nhận khi counter cuối kỳ < đầu kỳ
  const confirmBackwardRows = async (targetRows: CounterRowItem[]): Promise<boolean> => {
    const bad: string[] = []
    for (const r of targetRows) {
      const { bwDiff, mauDiff } = getBackwardInfo(r)
      if (bwDiff != null || mauDiff != null) {
        const parts: string[] = []
        if (bwDiff != null) parts.push(`Đen giảm ${Math.abs(bwDiff).toLocaleString('vi-VN')}`)
        if (mauDiff != null) parts.push(`Màu giảm ${Math.abs(mauDiff).toLocaleString('vi-VN')}`)
        bad.push(`• ${r.ma_may || r.ten_khach_hang} (${parts.join(', ')})`)
      }
    }
    if (bad.length === 0) return true
    return confirm(
      `Phát hiện ${bad.length} máy có counter cuối kỳ NHỎ HƠN đầu kỳ:\n${bad.slice(0, 8).join('\n')}${bad.length > 8 ? `\n…và ${bad.length - 8} máy khác` : ''}\n\nBạn có chắc chắn muốn lưu (VD: máy mới reset counter)?`,
      { confirmLabel: 'Vẫn lưu', danger: true }
    )
  }

  const saveRow = async (r: CounterRowItem, skipBackwardConfirm = false): Promise<boolean> => {
    if (!skipBackwardConfirm) {
      const ok = await confirmBackwardRows([r])
      if (!ok) return false
    }
    setSavingId(r.id)
    lastActionRef.current = Date.now()
    try {
      const rawDraft = edits[r.id] || { so_bw: '', so_mau: '', ghi_chu: '' }
      const e = r.may_mau === false ? { ...rawDraft, so_mau: '' } : rawDraft
      const res = await fetch('/api/admin/thue-cpc/counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_khach_hang: r.id, thang_nam: thang, ...e }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu')
      const bw = parseOptInt(e.so_bw)
      const mau = r.may_mau === false ? null : parseOptInt(e.so_mau)
      const gc = e.ghi_chu ?? ''
      setRows(prev => prev.map(row => (row.id === r.id ? { ...row, so_bw: bw, so_mau: mau, ghi_chu: gc } : row)))
      showNotification('success', `Đã lưu counter ${r.ten_khach_hang}`)
      return true
    } catch (err) {
      showNotification('error', err instanceof Error ? err.message : 'Lỗi lưu counter')
      return false
    } finally {
      setSavingId(null)
    }
  }

  const dirtyRows = useMemo(() => rows.filter(isRowDirty), [rows, isRowDirty])

  const saveAllDirty = async () => {
    if (dirtyRows.length === 0) return
    const ok = await confirmBackwardRows(dirtyRows)
    if (!ok) return
    setSavingAll(true)
    lastActionRef.current = Date.now()
    try {
      const items = dirtyRows.map(r => {
        const e = edits[r.id] || { so_bw: '', so_mau: '', ghi_chu: '' }
        return {
          id_khach_hang: r.id,
          so_bw: e.so_bw,
          so_mau: r.may_mau === false ? '' : e.so_mau,
          ghi_chu: e.ghi_chu,
        }
      })
      const res = await fetch('/api/admin/thue-cpc/counter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thang_nam: thang, items }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Lỗi lưu hàng loạt')
      const updatedMap = new Map(
        dirtyRows.map(r => {
          const e = edits[r.id] || { so_bw: '', so_mau: '', ghi_chu: '' }
          return [
            r.id,
            {
              so_bw: parseOptInt(e.so_bw),
              so_mau: r.may_mau === false ? null : parseOptInt(e.so_mau),
              ghi_chu: e.ghi_chu ?? '',
            },
          ]
        })
      )
      setRows(prev => prev.map(row => (updatedMap.has(row.id) ? { ...row, ...updatedMap.get(row.id)! } : row)))
      showNotification('success', `Đã lưu ${dirtyRows.length} máy thay đổi.`)
    } catch (err) {
      showNotification('error', err instanceof Error ? err.message : 'Lỗi lưu hàng loạt')
    } finally {
      setSavingAll(false)
    }
  }

  // Tải Word nhanh (1 POST replace=true nếu chưa đẩy; không phá bản đã đẩy)
  const exportQuick = async (r: CounterRowItem) => {
    const existing = bkByKhId[r.id]
    if (existing?.id_cong_viec) {
      const a = document.createElement('a')
      a.href = `/api/admin/thue-cpc/bang-ke/export?id=${existing.id}&chan_trang=0`
      a.click()
      showNotification('success', 'Đã tải bảng kê (bản đã đẩy).')
      return
    }
    if (isRowDirty(r)) {
      const saved = await saveRow(r)
      if (!saved) return
    }
    setExportingId(r.id)
    lastActionRef.current = Date.now()
    try {
      const createRes = await fetch('/api/admin/thue-cpc/bang-ke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thang_nam: thang, loai: 'rieng', id_khach_hang: r.id, replace: true }),
      })
      const createData = await createRes.json()
      if (!createRes.ok) throw new Error(createData.error || 'Lỗi tạo bảng kê')
      const bkId: string = createData.data.id
      setBkByKhId(m => ({
        ...m,
        [r.id]: {
          id: bkId,
          thang_nam: thang,
          loai: 'rieng',
          id_khach_hang: r.id,
          tong_truoc_vat: createData.data.tong_truoc_vat,
          vat_rate: createData.data.vat_rate,
          tong_sau_vat: createData.data.tong_sau_vat,
          id_cong_viec: null,
        },
      }))
      const a = document.createElement('a')
      a.href = `/api/admin/thue-cpc/bang-ke/export?id=${bkId}&chan_trang=0`
      a.click()
      showNotification('success', 'Đã lập & tải bảng kê.')
    } catch (err) {
      showNotification('error', err instanceof Error ? err.message : 'Lỗi xuất bảng kê')
    } finally {
      setExportingId(null)
    }
  }

  // Đẩy Kanban: mở hộp xác nhận cho phép kiểm tra & sửa tay mức VAT riêng cho kỳ này trước khi đẩy
  const pushKanban = (r: CounterRowItem) => {
    const est = uocTinh(r)
    const vat = resolveThueCpcVat(r.vat_thue_cpc, config, thang)
    const estTruoc = Math.round(est?.thanh_tien || 0)
    setPushModal({ row: r, vatInput: String(vat), estTruoc })
  }

  const confirmPushKanban = async () => {
    if (!pushModal) return
    const { row: r, vatInput } = pushModal
    const vat = parseFloat(vatInput.trim().replace(',', '.'))
    if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
      showNotification('error', 'Thuế suất VAT phải trong khoảng 0–100%')
      return
    }
    setPushModal(null)

    if (isRowDirty(r)) {
      const saved = await saveRow(r)
      if (!saved) return
    }

    setPushingId(r.id)
    lastActionRef.current = Date.now()
    try {
      const createRes = await fetch('/api/admin/thue-cpc/bang-ke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ thang_nam: thang, loai: 'rieng', id_khach_hang: r.id, vat_rate: vat, replace: true }),
      })
      const createData = await createRes.json()
      if (!createRes.ok) throw new Error(createData.error || 'Lỗi tạo bảng kê')
      const bkId: string = createData.data.id

      const res = await fetch('/api/admin/thue-cpc/bang-ke/day-kanban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: bkId }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Lỗi đẩy Kanban')

      setBkByKhId(m => ({
        ...m,
        [r.id]: {
          id: bkId,
          thang_nam: thang,
          loai: 'rieng',
          id_khach_hang: r.id,
          tong_truoc_vat: createData.data.tong_truoc_vat,
          vat_rate: createData.data.vat_rate,
          tong_sau_vat: createData.data.tong_sau_vat,
          id_cong_viec: d.id_cong_viec,
          soct_cong_viec: { trang_thai_hd: 'Chờ xuất HĐ', so_hoa_don: null },
        },
      }))
      showNotification('success', `Đã đẩy ${r.ten_khach_hang} (VAT ${vat}%) sang Kanban cho kế toán.`)
    } catch (err) {
      showNotification('error', err instanceof Error ? err.message : 'Lỗi đẩy Kanban')
    } finally {
      setPushingId(null)
    }
  }

  const setEdit = (id: string, k: keyof EditDraft, v: string) =>
    setEdits(p => ({ ...p, [id]: { ...(p[id] || { so_bw: '', so_mau: '', ghi_chu: '' }), [k]: v } }))

  const today = vnTodayStr()
  const thangLabel = (ym: string) => {
    const m = parseInt((ym || '').split('-')[1], 10)
    return m ? `T${m}` : 'trước'
  }
  const tThis = thangLabel(thang)
  const tPrev = thangLabel(kyTruoc(thang))

  const withStatus = useMemo(
    () =>
      rows.map(r => {
        const daNhap = r.so_bw != null || r.so_mau != null
        const chot = chotSoDate(thang, r.chot_so_ngay, !!r.chot_so_cuoi_thang, chuyenKyNgay)
        const st = counterStatus(chot, daNhap, today, baoTruocNgay)
        return { r, st }
      }),
    [rows, thang, chuyenKyNgay, today, baoTruocNgay]
  )

  const counts = useMemo(() => {
    const acc: Partial<Record<CounterStatus, number>> = {}
    for (const x of withStatus) acc[x.st.status] = (acc[x.st.status] || 0) + 1
    return acc
  }, [withStatus])

  const canLay = (counts.overdue || 0) + (counts.due_soon || 0)

  useEffect(() => {
    if (!loading) onDueCount?.(canLay)
  }, [loading, canLay, onDueCount])

  const nvList = useMemo(() => {
    const set = new Set<string>()
    for (const r of rows) {
      const nv = String(r.nv_kinh_doanh || '').trim()
      if (nv && nv !== 'Kỹ thuật') set.add(nv)
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'vi'))
  }, [rows])

  const okNv = useCallback(
    (r: CounterRowItem) => nvFilter === 'all' || (nvFilter === 'ky_thuat' ? laKyThuat(r) : String(r.nv_kinh_doanh || '').trim() === nvFilter),
    [nvFilter]
  )

  const tongUocTinh = useMemo(
    () => rows.filter(r => okNv(r) && !r.id_hop_dong_khung).reduce((s, r) => s + (uocTinh(r)?.thanh_tien || 0), 0),
    [rows, okNv, uocTinh]
  )
  const soMayLoc = useMemo(() => rows.filter(okNv).length, [rows, okNv])

  const filtered = useMemo(() => {
    const q = normStr(search).trim()
    return withStatus.filter(({ r, st }) => {
      if (q && !normStr([r.ten_khach_hang, r.ma_may, r.serial, r.model, r.vi_tri_dat_may].join(' ')).includes(q)) return false
      if (onlyDue && st.status !== 'overdue' && st.status !== 'due_soon') return false
      if (!okNv(r)) return false
      if (modeFilter === 'online' && !r.counter_online) return false
      if (modeFilter === 'onsite' && r.counter_online) return false
      if (kyFilter !== 'all') {
        const ks = kyStatus(r).key
        if (kyFilter === 'chua_chot' && ks !== 'chua_chot') return false
        if (kyFilter === 'da_chot_chua_day' && ks !== 'da_chot' && ks !== 'da_lap') return false
        if (kyFilter === 'da_day' && ks !== 'da_day' && ks !== 'da_hd') return false
        if (kyFilter === 'khung' && ks !== 'khung') return false
      }
      return true
    })
  }, [withStatus, search, onlyDue, okNv, modeFilter, kyFilter, kyStatus])

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortAsc(prev => !prev)
    else {
      setSortField(field)
      setSortAsc(field === 'so_bw' || field === 'so_mau' || field === 'uoc_tinh' ? false : true)
    }
  }

  const sortedRows = useMemo(() => {
    const list = [...filtered]
    list.sort((a, b) => {
      let cmp = 0
      if (sortField === 'trang_thai') {
        cmp = STATUS_RANK[a.st.status] - STATUS_RANK[b.st.status] || (a.st.days ?? 0) - (b.st.days ?? 0)
      } else if (sortField === 'khach') {
        cmp = cmpStr(a.r.ten_khach_hang, b.r.ten_khach_hang)
      } else if (sortField === 'ma_may') {
        cmp = cmpStr(a.r.ma_may, b.r.ma_may)
      } else if (sortField === 'ngay_chot') {
        const ncA = a.r.chot_so_cuoi_thang ? 99 : Number(a.r.chot_so_ngay) || 0
        const ncB = b.r.chot_so_cuoi_thang ? 99 : Number(b.r.chot_so_ngay) || 0
        cmp = ncA - ncB
      } else if (sortField === 'so_bw') {
        cmp = (Number(edits[a.r.id]?.so_bw || a.r.so_bw) || 0) - (Number(edits[b.r.id]?.so_bw || b.r.so_bw) || 0)
      } else if (sortField === 'so_mau') {
        cmp = (Number(edits[a.r.id]?.so_mau || a.r.so_mau) || 0) - (Number(edits[b.r.id]?.so_mau || b.r.so_mau) || 0)
      } else if (sortField === 'ghi_chu') {
        cmp = cmpStr(edits[a.r.id]?.ghi_chu || a.r.ghi_chu, edits[b.r.id]?.ghi_chu || b.r.ghi_chu)
      } else if (sortField === 'uoc_tinh') {
        const utA = a.r.id_hop_dong_khung ? -1 : uocTinh(a.r)?.thanh_tien || 0
        const utB = b.r.id_hop_dong_khung ? -1 : uocTinh(b.r)?.thanh_tien || 0
        cmp = utA - utB
      }
      if (cmp === 0) cmp = cmpStr(a.r.ten_khach_hang, b.r.ten_khach_hang)
      if (cmp === 0) cmp = cmpStr(a.r.ma_may, b.r.ma_may)
      if (cmp === 0) cmp = cmpStr(a.r.id, b.r.id)
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filtered, sortField, sortAsc, edits, uocTinh])

  const hasFilters = search.trim() !== '' || onlyDue || modeFilter !== 'all' || kyFilter !== 'all' || nvFilter !== 'all'
  const clearFilters = () => {
    setSearch('')
    setOnlyDue(false)
    setModeFilter('all')
    setKyFilter('all')
    setNvFilter('all')
  }

  return (
    <div className="space-y-4">
      {pending && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-2 flex items-center gap-3 text-sm text-blue-800">
          <RefreshCw className="w-4 h-4" />
          <span className="flex-1">Có cập nhật mới từ nơi khác.</span>
          <button onClick={load} className="h-8 px-3 rounded-md bg-blue-600 text-white text-xs font-semibold">
            Tải lại
          </button>
          <button onClick={() => setPending(false)} className="text-blue-400 hover:text-blue-600 text-xs">
            Bỏ qua
          </button>
        </div>
      )}

      <ListFrame
        unit="máy"
        toolbar={
          <div className="flex items-center gap-2 flex-wrap">
            <SearchInput value={search} onChange={setSearch} placeholder="Tìm khách / mã máy / serial / vị trí…" className="w-56" />
            <select
              value={modeFilter}
              onChange={e => setModeFilter(e.target.value as ModeFilter)}
              className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
              title="Lọc cách lấy counter"
            >
              <option value="all">Lấy số: Tất cả</option>
              <option value="online">Online</option>
              <option value="onsite">Onsite</option>
            </select>
            <select
              value={kyFilter}
              onChange={e => setKyFilter(e.target.value as KyStatusFilter)}
              className="h-9 rounded-md border border-slate-200 text-xs px-2 bg-white text-slate-700"
              title="Lọc trạng thái kỳ"
            >
              <option value="all">Kỳ: Tất cả</option>
              <option value="chua_chot">Chưa chốt</option>
              <option value="da_chot_chua_day">Đã chốt chưa đẩy</option>
              <option value="da_day">Đã đẩy / Đã HĐ</option>
              <option value="khung">HĐ khung</option>
            </select>
            <ClearFilters show={hasFilters} onClear={clearFilters} />

            <div className="ml-auto flex items-center gap-2 flex-wrap">
              {dirtyRows.length > 0 && (
                <Button
                  type="button"
                  onClick={saveAllDirty}
                  disabled={savingAll}
                  className="h-9 px-3 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold gap-1.5"
                >
                  {savingAll ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  Lưu tất cả ({dirtyRows.length})
                </Button>
              )}
              <button
                type="button"
                onClick={gsOpenPreview}
                disabled={gsBusy}
                title="Đọc counter từ Google Sheet, điền vào các máy CHƯA có số ở kỳ này (xem trước rồi mới ghi)"
                className="h-9 px-3 rounded-md text-xs font-medium border border-slate-300 text-slate-700 bg-white shadow-2xs hover:bg-slate-50 hover:border-slate-400 whitespace-nowrap disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {gsBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                {gsBusy ? 'Đang đọc Sheet…' : 'Đồng bộ Google Sheet'}
              </button>
              <button
                type="button"
                onClick={() => setShowGhiChu(v => !v)}
                className={`h-9 px-3 rounded-md text-xs font-medium border whitespace-nowrap ${
                  showGhiChu ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-white text-slate-500 border-slate-200'
                }`}
                title="Bật/tắt cột Ghi chú"
              >
                Ghi chú
              </button>
              <Button variant="outline" onClick={load} className="h-9 w-9 p-0 shrink-0" title="Tải lại" aria-label="Tải lại">
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>
        }
        aboveTable={
          <>
            {!loading && canLay > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center gap-3 flex-wrap">
                <div className="text-sm text-amber-800 flex-1 min-w-0">
                  <b>{canLay} máy</b> cần lấy counter kỳ {thang}
                  {(counts.overdue || 0) > 0 && (
                    <span className="ml-1">
                      — <b className="text-red-600">{counts.overdue} quá hạn</b>
                    </span>
                  )}
                  {(counts.due_soon || 0) > 0 && <span className="ml-1 text-amber-700">· {counts.due_soon} sắp đến ngày</span>}
                  <span className="text-amber-600">
                    {' '}
                    · đã lấy {counts.done || 0}/{rows.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setOnlyDue(o => !o)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold border ${
                    onlyDue ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-700 border-amber-300'
                  }`}
                >
                  {onlyDue ? 'Đang lọc: chỉ máy cần lấy' : 'Chỉ hiện máy cần lấy'}
                </button>
              </div>
            )}

            {!loading && (
              <div className="flex items-center gap-3 flex-wrap bg-slate-50 border border-slate-100 rounded-lg px-4 py-2.5">
                <label className="text-xs text-slate-600 flex items-center gap-2">
                  Doanh số nhóm
                  <select
                    value={nvFilter}
                    onChange={e => setNvFilter(e.target.value)}
                    className="h-8 rounded-md border border-slate-200 text-xs px-2 bg-white"
                  >
                    <option value="all">Tất cả</option>
                    <option value="ky_thuat">Kỹ thuật</option>
                    {nvList.map(nv => (
                      <option key={nv} value={nv}>
                        {nv}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="ml-auto text-right">
                  <div className="t2 text-slate-500">
                    Tổng ước tính kỳ {thang} · {soMayLoc} máy (máy lẻ)
                  </div>
                  <div className="text-lg font-bold text-blue-700">{Math.round(tongUocTinh).toLocaleString('vi-VN')} đ</div>
                </div>
              </div>
            )}
          </>
        }
      >
        {loading ? (
          <div className="text-sm text-slate-400 py-8 text-center">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-blue-600" />
            Đang tải danh sách...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 t2 uppercase border-b border-slate-200">
                <tr>
                  <SortTh field="khach" label="Khách hàng" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} className="min-w-[180px]" />
                  <SortTh field="ma_may" label="Mã máy" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <SortTh field="ngay_chot" label="Ngày chốt" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="center" />
                  <SortTh field="trang_thai" label="Trạng thái" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <SortTh field="so_bw" label={`Đen kỳ ${tThis}`} sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  <SortTh field="so_mau" label={`Màu kỳ ${tThis}`} sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  {showGhiChu && (
                    <SortTh field="ghi_chu" label="Ghi chú" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} />
                  )}
                  <SortTh field="uoc_tinh" label="Ước tính kỳ" sortField={sortField} sortAsc={sortAsc} onSort={handleSort} align="right" />
                  <th className="px-3 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedRows.length === 0 && (
                  <tr>
                    <td colSpan={showGhiChu ? 9 : 8} className="px-3 py-6 text-center text-slate-400">
                      {rows.length === 0 ? 'Không có máy thuê/CPC.' : onlyDue ? 'Không có máy cần lấy.' : 'Không khớp bộ lọc.'}
                    </td>
                  </tr>
                )}
                {sortedRows.map(({ r, st }) => {
                  const dirty = isRowDirty(r)
                  const { bwDiff, mauDiff } = getBackwardInfo(r)
                  const stt = kyStatus(r)
                  const daDay = stt.key === 'da_day' || stt.key === 'da_hd'
                  const noCounter = r.so_bw === null && r.so_mau === null && !dirty
                  return (
                    <tr key={r.id} className={`hover:bg-slate-50 ${dirty ? 'bg-amber-50/40' : ''}`}>
                      <td className="px-3 py-2 font-normal">
                        <div className="t1 text-slate-800">
                          {r.ten_khach_hang}
                          {r.trach_nhiem_ky_thuat === 'Đối tác ngoài' && (
                            <span className="ml-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                              {r.ten_doi_tac_ky_thuat || 'Đối tác'}
                            </span>
                          )}
                        </div>
                        {r.vi_tri_dat_may && <div className="t3 text-slate-400">{r.vi_tri_dat_may}</div>}
                      </td>
                      <td className="px-3 py-2 font-normal whitespace-nowrap">
                        <div className="font-mono t2 font-medium text-slate-700">{r.ma_may || '—'}</div>
                        {r.model && (
                          <div
                            className={`t3 font-semibold ${r.may_mau === false ? 'text-slate-500' : 'text-fuchsia-600'}`}
                            title={r.may_mau === false ? 'Máy đen trắng' : 'Máy màu'}
                          >
                            {r.model}
                          </div>
                        )}
                        {r.serial && <div className="t3 font-mono text-slate-400">SN: {r.serial}</div>}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap font-normal text-slate-500">
                        <div className="t2">{chotLabelShort(r)}</div>
                        {r.counter_online ? (
                          <span
                            className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                            title="Khách gửi chỉ số qua email/Zalo — không cần đến đọc"
                          >
                            <Mail className="w-3 h-3" />
                            Online
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 mt-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200"
                            title="Lấy counter tại điểm máy — cần đến đọc chỉ số"
                          >
                            <MapPin className="w-3 h-3" />
                            Onsite
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-normal">
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${STATUS_BADGE[st.status].cls}`}>
                          {STATUS_BADGE[st.status].label(st.days)}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-normal">
                        <NumInput
                          value={edits[r.id]?.so_bw ?? ''}
                          onChange={v => setEdit(r.id, 'so_bw', v)}
                          className={`h-8 w-24 ${bwDiff != null ? 'border-rose-400 bg-rose-50/50 text-rose-700 focus-visible:ring-rose-300' : ''}`}
                        />
                        <div className="t3 text-slate-400 mt-0.5">
                          {tPrev}: {fmtInt(r.so_bw_truoc)}
                        </div>
                        {bwDiff != null && (
                          <div className="t3 text-rose-600 font-medium flex items-center gap-0.5 mt-0.5">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            Nhỏ hơn đầu kỳ ({bwDiff.toLocaleString('vi-VN')})
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-normal">
                        <NumInput
                          value={r.may_mau === false ? '' : edits[r.id]?.so_mau ?? ''}
                          onChange={v => setEdit(r.id, 'so_mau', v)}
                          disabled={r.may_mau === false}
                          title={r.may_mau === false ? 'Máy đen trắng — không có counter màu' : undefined}
                          className={`h-8 w-24 ${
                            r.may_mau === false
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : mauDiff != null
                                ? 'border-rose-400 bg-rose-50/50 text-rose-700 focus-visible:ring-rose-300'
                                : ''
                          }`}
                        />
                        <div className="t3 text-slate-400 mt-0.5">
                          {r.may_mau === false ? 'máy đen trắng' : `${tPrev}: ${fmtInt(r.so_mau_truoc)}`}
                        </div>
                        {mauDiff != null && (
                          <div className="t3 text-rose-600 font-medium flex items-center gap-0.5 mt-0.5">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            Nhỏ hơn đầu kỳ ({mauDiff.toLocaleString('vi-VN')})
                          </div>
                        )}
                      </td>
                      {showGhiChu && (
                        <td className="px-3 py-2 font-normal">
                          <Input value={edits[r.id]?.ghi_chu ?? ''} onChange={e => setEdit(r.id, 'ghi_chu', e.target.value)} className="h-8 w-40" />
                        </td>
                      )}
                      <td className="px-3 py-2 text-right whitespace-nowrap font-normal">
                        {r.id_hop_dong_khung ? (
                          <span className="t3 text-violet-600" title="Máy thuộc HĐ khung — tính gộp ở tab Bảng kê & Đẩy HĐ">
                            HĐ khung
                          </span>
                        ) : (() => {
                          const d = uocTinh(r)
                          if (!d) return <span className="text-slate-300">—</span>
                          const sb = (d.so_bw_tinh_phi || 0) + (d.so_mau_tinh_phi || 0)
                          return (
                            <div>
                              <div className="font-semibold text-slate-700">{Math.round(d.thanh_tien).toLocaleString('vi-VN')} đ</div>
                              <div className="t3 text-slate-400">{sb.toLocaleString('vi-VN')} bản tính phí</div>
                            </div>
                          )
                        })()}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="flex flex-col items-end gap-1">
                          <span className={`t3 font-normal px-1.5 py-0.5 rounded-full border whitespace-nowrap ${stt.cls}`}>{stt.label}</span>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => saveRow(r)}
                              disabled={savingId === r.id}
                              title="Lưu chỉ số counter"
                              aria-label="Lưu chỉ số counter"
                              className={`w-7 h-7 rounded-md border inline-flex items-center justify-center transition disabled:opacity-40 ${
                                dirty
                                  ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-700'
                                  : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'
                              }`}
                            >
                              {savingId === r.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                            </button>
                            {!r.id_hop_dong_khung && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => exportQuick(r)}
                                  disabled={exportingId === r.id || noCounter}
                                  title={noCounter ? 'Cần nhập counter trước' : daDay ? 'Tải bảng kê (bản đã đẩy)' : 'Lập & tải bảng kê (.docx)'}
                                  aria-label="Lập và tải bảng kê Word"
                                  className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 inline-flex items-center justify-center transition disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  {exportingId === r.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-600" /> : <FileText className="w-3.5 h-3.5" />}
                                </button>
                                {daDay ? (
                                  <span
                                    className="w-7 h-7 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-600 inline-flex items-center justify-center"
                                    title="Đã đẩy sang Kanban — sửa phải Thu hồi phiếu ở Kanban"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => pushKanban(r)}
                                    disabled={pushingId === r.id || noCounter}
                                    title={noCounter ? 'Cần nhập counter trước khi đẩy' : 'Đẩy sang Kanban cho kế toán lên hóa đơn'}
                                    aria-label="Đẩy sang Kanban"
                                    className="w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 inline-flex items-center justify-center transition disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    {pushingId === r.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Send className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </ListFrame>

      {/* MODAL XEM TRƯỚC ĐỒNG BỘ GOOGLE SHEET (không click nền đóng) */}
      {gsPreview && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col">
            <div className="p-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center rounded-t-xl">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-1.5">
                <Download className="w-4 h-4 text-emerald-600" /> Đồng bộ counter từ Google Sheet — kỳ {thang}
              </h3>
              <button type="button" onClick={() => setGsPreview(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">
                ✕
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 text-sm">
              <p className="text-xs text-slate-500 bg-emerald-50 border border-emerald-100 rounded px-3 py-2">
                Chỉ điền vào máy <b>CHƯA có</b> counter ở kỳ này. Máy đã có số trong app sẽ <b>giữ nguyên</b>.
              </p>
              {(
                [
                  { k: 'willFill', label: `Counter mới (${gsPreview.willFill.length})`, cls: 'text-emerald-700', show: true },
                  { k: 'skipHave', label: `Đã có counter — bỏ qua (${gsPreview.skipHave.length})`, cls: 'text-slate-500', show: gsPreview.skipHave.length > 0 },
                  { k: 'empty', label: `Sheet chưa nhập counter (${gsPreview.empty.length})`, cls: 'text-amber-600', show: gsPreview.empty.length > 0 },
                  { k: 'unmatched', label: `Mã không có trong danh sách máy thuê kỳ ${thang} (${gsPreview.unmatched.length})`, cls: 'text-rose-600', show: gsPreview.unmatched.length > 0 },
                ] as const
              )
                .filter(g => g.show)
                .map(g => (
                  <div key={g.k}>
                    <div className={`text-xs font-bold uppercase mb-1 ${g.cls}`}>{g.label}</div>
                    <div className="border border-slate-100 rounded max-h-44 overflow-y-auto divide-y divide-slate-50">
                      {gsPreview[g.k].length === 0 ? (
                        <div className="px-3 py-2 text-xs text-slate-400 italic">—</div>
                      ) : (
                        gsPreview[g.k].map((it, i) => (
                          <div key={i} className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono t2 font-bold text-slate-700 shrink-0">{it.ma}</span>
                            <span className="text-slate-600 flex-1 truncate">{it.ten || (it.cell ? `(sheet: ${it.cell})` : '')}</span>
                            {g.k === 'willFill' && (
                              <span className="font-semibold text-slate-800 shrink-0">
                                {it.so_bw ?? '—'}
                                {it.so_mau != null ? ` / ${it.so_mau}` : ''}
                              </span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ))}
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setGsPreview(null)} disabled={gsBusy} className="h-9">
                Hủy
              </Button>
              <Button onClick={gsConfirm} disabled={gsBusy || gsPreview.willFill.length === 0} className="h-9 bg-emerald-600 hover:bg-emerald-700">
                {gsBusy ? 'Đang ghi…' : `Điền ${gsPreview.willFill.length} máy`}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal xác nhận đẩy Kanban (cho phép chỉnh tay VAT riêng cho bảng kê kỳ này) */}
      {pushModal && (() => {
        const vatNum = parseFloat(pushModal.vatInput.trim().replace(',', '.'))
        const vatValid = Number.isFinite(vatNum) && vatNum >= 0 && vatNum <= 100
        const estSau = vatValid ? Math.round(pushModal.estTruoc * (1 + vatNum / 100)) : pushModal.estTruoc
        return (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <h3 className="font-semibold text-sm text-slate-800">Đẩy bảng kê sang Kanban — kỳ {thang}</h3>
                <button type="button" onClick={() => setPushModal(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">
                  ✕
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <div className="text-slate-700">
                  Máy <b className="font-mono">{pushModal.row.ma_may || '—'}</b> · <b>{pushModal.row.ten_khach_hang}</b>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Ước tính trước VAT:</span>
                    <span className="font-semibold text-slate-800 tabular-nums">{pushModal.estTruoc.toLocaleString('vi-VN')} đ</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-slate-600 font-medium">Thuế VAT (%) riêng kỳ này:</label>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      max={100}
                      value={pushModal.vatInput}
                      onChange={e => setPushModal(p => (p ? { ...p, vatInput: e.target.value } : p))}
                      className="h-8 w-24 bg-white text-center font-semibold"
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 text-sm">
                    <span className="font-medium text-slate-700">Ước tính sau VAT:</span>
                    <span className="font-bold text-blue-700 tabular-nums">{estSau.toLocaleString('vi-VN')} đ</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  Sửa VAT ở đây chỉ áp riêng cho bảng kê kỳ <b>{thang}</b>, không làm thay đổi cấu hình gốc của máy.
                </p>
              </div>
              <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setPushModal(null)}>
                  Hủy
                </Button>
                <Button type="button" size="sm" disabled={!vatValid} onClick={confirmPushKanban} className="gap-1.5">
                  <Send className="w-3.5 h-3.5" />
                  <span>Đẩy Kanban</span>
                </Button>
              </div>
            </div>
          </div>
        )
      })()}

      {confirmNode}
    </div>
  )
}
