'use client'
import { useMemo, useState } from 'react'
import QRCodeLib from 'qrcode'
import {
  Users,
  QrCode,
  Power,
  PenSquare,
  Trash2,
  Plus,
  Eye,
  EyeOff,
  Copy,
  Unlink,
  ShieldOff,
  RefreshCw,
  Printer,
  ChevronUp,
  ChevronDown,
  Check,
  Loader2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ConfirmDialog'
import { useSession } from '@/features/_shell/SessionProvider'
import { usePaged, ListFrame, SearchInput, compareVi, useDirtyState } from '@/ui'
import { normDirtyText } from '@/lib/dirty-state'
import {
  ROLE_LABELS,
  TELEGRAM_CAPABLE_ROLES,
  escapeHtml,
  roleLabel,
  validatePassword,
  validateUsername,
} from '@/lib/users-validate'
import type { Role } from '@/lib/session'

export type UserRow = {
  id: string
  full_name: string
  username?: string | null
  role: string
  telegram_id?: string | null
  is_active?: boolean | null
  kd_quan_ly?: boolean | null
  ma_cham_cong?: string | null
  can_tra_kho?: boolean | null
  can_bbgd_thue?: boolean | null
  can_quet_bao_tri?: boolean | null
  can_counter_reader?: boolean | null
  can_print_deploy?: boolean | null
}

type FormState = {
  id: string
  full_name: string
  username: string
  password: string
  role: Role
  telegram_id: string
  kd_quan_ly: boolean
  ma_cham_cong: string
  can_tra_kho: boolean
  can_bbgd_thue: boolean
  can_quet_bao_tri: boolean
  can_counter_reader: boolean
  can_print_deploy: boolean
}

type QrModalState = {
  id: string
  name: string
  url: string
  dataUrl: string
}

const EMPTY_FORM: FormState = {
  id: '',
  full_name: '',
  username: '',
  password: '',
  role: 'ktv',
  telegram_id: '',
  kd_quan_ly: false,
  ma_cham_cong: '',
  can_tra_kho: false,
  can_bbgd_thue: false,
  can_quet_bao_tri: true,
  can_counter_reader: false,
  can_print_deploy: false,
}

type UserSortCol =
  | 'full_name'
  | 'username'
  | 'role'
  | 'ma_cham_cong'
  | 'can_quet_bao_tri'
  | 'can_bbgd_thue'
  | 'can_tra_kho'
  | 'can_counter_reader'
  | 'can_print_deploy'
  | 'telegram'
  | 'active'

function roleBadgeClass(role: string): string {
  switch (role) {
    case 'admin':
      return 'bg-red-50 text-red-700 border border-red-200'
    case 'tech_admin':
      return 'bg-amber-50 text-amber-700 border border-amber-200'
    case 'ktv':
      return 'bg-blue-50 text-blue-700 border border-blue-200'
    case 'kthc':
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200'
    case 'kinh_doanh':
      return 'bg-violet-50 text-violet-700 border border-violet-200'
    default:
      return 'bg-slate-100 text-slate-700 border border-slate-200'
  }
}

function canUseTelegram(u: UserRow): boolean {
  return (TELEGRAM_CAPABLE_ROLES as readonly string[]).includes(u.role) || Boolean(u.telegram_id)
}

function normalizeUserFormForDirty(f: FormState) {
  return {
    full_name: normDirtyText(f.full_name),
    username: normDirtyText(f.username),
    password: f.password.trim(),
    role: f.role,
    kd_quan_ly: f.role === 'kinh_doanh' ? Boolean(f.kd_quan_ly) : false,
    ma_cham_cong: f.role === 'ktv' ? normDirtyText(f.ma_cham_cong).toUpperCase() : '',
    can_tra_kho: f.role === 'ktv' ? Boolean(f.can_tra_kho) : false,
    can_bbgd_thue: f.role === 'ktv' ? Boolean(f.can_bbgd_thue) : false,
    can_quet_bao_tri: f.role === 'ktv' ? Boolean(f.can_quet_bao_tri) : true,
    can_counter_reader: f.role === 'ktv' ? Boolean(f.can_counter_reader) : false,
    can_print_deploy: f.role === 'ktv' ? Boolean(f.can_print_deploy) : false,
  }
}

export function UserManagementTool({
  users,
  onUpdateSuccess,
  showNotification,
}: {
  users: UserRow[]
  onUpdateSuccess: () => void
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const { user: currentUser } = useSession()
  const { confirm, confirmNode } = useConfirm()

  // Bộ lọc & tìm kiếm
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [telegramFilter, setTelegramFilter] = useState<'all' | 'linked' | 'unlinked'>('all')
  const [sortCol, setSortCol] = useState<UserSortCol>('full_name')
  const [sortAsc, setSortAsc] = useState(true)

  // Form tạo / sửa
  const [formData, setFormData] = useState<FormState>(EMPTY_FORM)
  const [isEditing, setIsEditing] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const editDirty = useDirtyState(formData, { normalize: normalizeUserFormForDirty })

  // Modal QR & hành động bất đồng bộ
  const [qrModal, setQrModal] = useState<QrModalState | null>(null)
  const [qrLoadingId, setQrLoadingId] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return users.filter((u) => {
      const active = u.is_active !== false
      if (roleFilter !== 'all' && u.role !== roleFilter) return false
      if (statusFilter === 'active' && !active) return false
      if (statusFilter === 'inactive' && active) return false
      if (telegramFilter === 'linked' && !u.telegram_id) return false
      if (telegramFilter === 'unlinked' && (!canUseTelegram(u) || Boolean(u.telegram_id))) return false
      if (q) {
        const hay = `${u.full_name || ''} ${u.username || ''} ${u.ma_cham_cong || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [users, search, roleFilter, statusFilter, telegramFilter])

  const toggleSort = (c: UserSortCol) => {
    if (sortCol === c) setSortAsc(a => !a)
    else { setSortCol(c); setSortAsc(true) }
  }

  const sortedUsers = useMemo(() => {
    const list = [...filtered]
    const ktvFlag = (u: UserRow, ok: boolean) => (u.role === 'ktv' ? (ok ? 2 : 1) : 0)
    list.sort((a, b) => {
      let cmp = 0
      if (sortCol === 'full_name') cmp = compareVi(a.full_name || '', b.full_name || '')
      else if (sortCol === 'username') cmp = compareVi(a.username || '', b.username || '')
      else if (sortCol === 'role') cmp = compareVi(roleLabel(a.role), roleLabel(b.role))
      else if (sortCol === 'ma_cham_cong') cmp = compareVi(a.ma_cham_cong || '', b.ma_cham_cong || '')
      else if (sortCol === 'can_quet_bao_tri')
        cmp = ktvFlag(a, a.can_quet_bao_tri !== false) - ktvFlag(b, b.can_quet_bao_tri !== false)
      else if (sortCol === 'can_bbgd_thue')
        cmp = ktvFlag(a, Boolean(a.can_bbgd_thue)) - ktvFlag(b, Boolean(b.can_bbgd_thue))
      else if (sortCol === 'can_tra_kho')
        cmp = ktvFlag(a, Boolean(a.can_tra_kho)) - ktvFlag(b, Boolean(b.can_tra_kho))
      else if (sortCol === 'can_counter_reader')
        cmp = ktvFlag(a, Boolean(a.can_counter_reader)) - ktvFlag(b, Boolean(b.can_counter_reader))
      else if (sortCol === 'can_print_deploy')
        cmp = ktvFlag(a, Boolean(a.can_print_deploy)) - ktvFlag(b, Boolean(b.can_print_deploy))
      else if (sortCol === 'telegram') cmp = (a.telegram_id ? 1 : 0) - (b.telegram_id ? 1 : 0)
      else cmp = (a.is_active !== false ? 1 : 0) - (b.is_active !== false ? 1 : 0)
      if (cmp === 0) cmp = compareVi(a.full_name || '', b.full_name || '')
      return sortAsc ? cmp : -cmp
    })
    return list
  }, [filtered, sortCol, sortAsc])

  const paged = usePaged(sortedUsers, 'users')
  const hasFilters = Boolean(
    search.trim() || roleFilter !== 'all' || statusFilter !== 'all' || telegramFilter !== 'all'
  )

  const resetFilters = () => {
    setSearch('')
    setRoleFilter('all')
    setStatusFilter('all')
    setTelegramFilter('all')
  }

  const resetForm = () => {
    setFormData(EMPTY_FORM)
    setIsEditing(false)
    setShowPw(false)
    editDirty.setBaseline(null)
  }
  const openAdd = () => {
    resetForm()
    setFormOpen(true)
  }
  const closeForm = () => {
    resetForm()
    setFormOpen(false)
  }

  const handleToggleActive = async (u: UserRow) => {
    if (u.id === currentUser?.id) return
    const active = u.is_active !== false
    const ok = await confirm(
      active
        ? `Ngừng hoạt động tài khoản "${u.full_name}"? Người dùng sẽ bị đăng xuất và chặn truy cập ngay lập tức (dữ liệu lịch sử vẫn được giữ nguyên).`
        : `Kích hoạt lại tài khoản "${u.full_name}"?`,
      { confirmLabel: active ? 'Ngừng hoạt động' : 'Kích hoạt lại', danger: active }
    )
    if (!ok) return

    setBusyId(u.id)
    try {
      const res = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: u.id, is_active: !active }),
      })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', active ? 'Đã ngừng hoạt động tài khoản.' : 'Đã kích hoạt lại tài khoản.')
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Không thể cập nhật trạng thái tài khoản.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const handleUnlinkTelegram = async (u: { id: string; full_name: string }, insideModal = false) => {
    const ok = await confirm(
      `Gỡ liên kết Telegram của "${u.full_name}"? Nhân viên sẽ cần bấm "Liên kết Telegram" lại trên thiết bị mới để tiếp tục nhận thông báo.`,
      { confirmLabel: 'Gỡ liên kết', danger: true }
    )
    if (!ok) return

    setBusyId(u.id)
    try {
      const res = await fetch('/api/admin/users', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: u.id, telegram_id: null }),
      })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', `Đã gỡ liên kết Telegram cho ${u.full_name}.`)
        if (insideModal) {
          setFormData((prev) => ({ ...prev, telegram_id: '' }))
        }
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Không thể gỡ liên kết Telegram.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const handleGenerateQr = async (u: { id: string; full_name: string }, regenerate: boolean) => {
    if (regenerate) {
      const ok = await confirm(
        `Tạo mã QR mới cho "${u.full_name}"? Mã QR cũ sẽ bị thu hồi ngay lập tức và không thể quét nữa.`,
        { confirmLabel: 'Tạo QR mới', danger: true }
      )
      if (!ok) return
    }

    setQrLoadingId(u.id)
    try {
      const res = await fetch('/api/admin/ktv-qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: u.id, regenerate }),
      })
      const j = (await res.json().catch(() => ({}))) as { data?: { enrollUrl: string }; error?: string }
      if (res.ok && j.data?.enrollUrl) {
        const dataUrl = await QRCodeLib.toDataURL(j.data.enrollUrl, { width: 320, margin: 2 })
        setQrModal({ id: u.id, name: u.full_name, url: j.data.enrollUrl, dataUrl })
        if (regenerate) showNotification('success', 'Đã tạo QR mới, QR cũ đã bị thu hồi.')
      } else {
        showNotification('error', j.error || 'Không thể tạo mã QR.')
      }
    } catch {
      showNotification('error', 'Lỗi khi tạo QR!')
    } finally {
      setQrLoadingId(null)
    }
  }

  const handleRevokeQr = async () => {
    if (!qrModal) return
    const ok = await confirm(
      `Thu hồi mã QR của "${qrModal.name}"? Mã QR hiện tại sẽ mất hiệu lực ngay (không cấp mã mới).`,
      { confirmLabel: 'Thu hồi QR', danger: true }
    )
    if (!ok) return

    setQrLoadingId(qrModal.id)
    try {
      const res = await fetch(`/api/admin/ktv-qr?id=${encodeURIComponent(qrModal.id)}`, { method: 'DELETE' })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', `Đã thu hồi mã QR của ${qrModal.name}.`)
        setQrModal(null)
      } else {
        showNotification('error', j.error || 'Không thể thu hồi mã QR.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setQrLoadingId(null)
    }
  }

  const handleCopyQrLink = async () => {
    if (!qrModal) return
    try {
      await navigator.clipboard.writeText(qrModal.url)
      showNotification('success', 'Đã sao chép đường link đăng nhập KTV.')
    } catch {
      showNotification('error', 'Trình duyệt chặn sao chép — hãy chọn và copy thủ công.')
    }
  }

  const handlePrintQr = () => {
    if (!qrModal) return
    const w = window.open('', '_blank', 'width=420,height=560')
    if (!w) {
      showNotification('error', 'Trình duyệt đã chặn cửa sổ in popup.')
      return
    }
    const safeName = escapeHtml(qrModal.name)
    const safeUrl = escapeHtml(qrModal.url)
    const safeImg = escapeHtml(qrModal.dataUrl)
    w.document.write(`<!doctype html>
      <html lang="vi"><head><meta charset="utf-8" /><title>QR đăng nhập - ${safeName}</title></head>
      <body style="font-family:sans-serif;text-align:center;padding:24px;">
        <h2 style="margin-bottom:4px;">QR đăng nhập KTV</h2>
        <p style="margin-top:0;color:#475569;">${safeName}</p>
        <img src="${safeImg}" style="width:320px;height:320px;" />
        <p style="font-size:11px;color:#94a3b8;word-break:break-all;">${safeUrl}</p>
      </body></html>
    `)
    w.document.close()
    w.focus()
    w.print()
  }

  const handleEdit = (u: UserRow) => {
    const validRole = (Object.keys(ROLE_LABELS).includes(u.role) ? u.role : 'ktv') as Role
    const initial: FormState = {
      id: u.id,
      full_name: u.full_name,
      username: u.username || '',
      password: '',
      role: validRole,
      telegram_id: u.telegram_id || '',
      kd_quan_ly: Boolean(u.kd_quan_ly),
      ma_cham_cong: u.ma_cham_cong || '',
      can_tra_kho: Boolean(u.can_tra_kho),
      can_bbgd_thue: Boolean(u.can_bbgd_thue),
      can_quet_bao_tri: u.can_quet_bao_tri !== false,
      can_counter_reader: Boolean(u.can_counter_reader),
      can_print_deploy: Boolean(u.can_print_deploy),
    }
    setFormData(initial)
    editDirty.setBaseline(initial)
    setIsEditing(true)
    setShowPw(false)
    setFormOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isEditing && !editDirty.isDirty) return
    const cleanName = formData.full_name.trim()
    if (!cleanName) {
      showNotification('error', 'Vui lòng nhập họ và tên.')
      return
    }
    const uCheck = validateUsername(formData.username)
    if (!uCheck.ok) {
      showNotification('error', uCheck.error)
      return
    }
    const pCheck = validatePassword(formData.password, !isEditing)
    if (!pCheck.ok) {
      showNotification('error', pCheck.error)
      return
    }

    setLoading(true)
    const method = isEditing ? 'PUT' : 'POST'
    try {
      const payload = {
        ...formData,
        full_name: cleanName,
        username: uCheck.value,
        password: pCheck.value ?? '',
      }
      const res = await fetch('/api/admin/users', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', isEditing ? 'Cập nhật nhân viên thành công!' : 'Tạo nhân viên thành công!')
        resetForm()
        setFormOpen(false)
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Lưu tài khoản không thành công.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setLoading(false)
    }
  }

  const onDeleteUser = async (u: UserRow) => {
    if (u.id === currentUser?.id) return
    const ok = await confirm(
      `Xóa vĩnh viễn tài khoản "${u.full_name}" (@${u.username || '—'})? Hệ thống chỉ cho phép xóa tài khoản mới tạo chưa có dữ liệu phát sinh; nếu đã có lịch sử công việc/nghỉ phép/OT, hãy dùng "Ngừng hoạt động".`,
      { confirmLabel: 'Xóa tài khoản', danger: true }
    )
    if (!ok) return

    setBusyId(u.id)
    try {
      const res = await fetch(`/api/admin/users?id=${encodeURIComponent(u.id)}`, { method: 'DELETE' })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', 'Đã xóa tài khoản.')
        onUpdateSuccess()
      } else {
        showNotification('error', j.error || 'Xóa không thành công.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setBusyId(null)
    }
  }

  const editingSelf = isEditing && formData.id === currentUser?.id

  return (
    <div className="space-y-4">
      <ListFrame
        paged={paged}
        unit="tài khoản"
        toolbar={
          <div className="flex items-center justify-between gap-2 flex-wrap w-full">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[240px]">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Tìm họ tên, username, mã CC…"
                className="flex-1 min-w-[200px] max-w-xs"
              />

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                aria-label="Lọc theo vai trò"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700 focus-visible:outline-none focus-visible:border-blue-500"
              >
                <option value="all">Tất cả vai trò</option>
                {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                aria-label="Lọc theo trạng thái"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700 focus-visible:outline-none focus-visible:border-blue-500"
              >
                <option value="all">Tất cả trạng thái</option>
                <option value="active">Đang hoạt động</option>
                <option value="inactive">Ngừng hoạt động</option>
              </select>

              <select
                value={telegramFilter}
                onChange={(e) => setTelegramFilter(e.target.value as 'all' | 'linked' | 'unlinked')}
                aria-label="Lọc theo Telegram"
                className="h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-700 focus-visible:outline-none focus-visible:border-blue-500"
              >
                <option value="all">Telegram: Tất cả</option>
                <option value="linked">Đã liên kết Telegram</option>
                <option value="unlinked">Chưa liên kết Telegram</option>
              </select>

              {hasFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs text-blue-600 hover:text-blue-800 font-medium px-1.5"
                >
                  Xóa lọc
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button onClick={openAdd} className="h-9 gap-1.5 text-xs">
                <Plus className="w-4 h-4" /> Tạo tài khoản mới
              </Button>
            </div>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600 border-collapse">
            <thead className="bg-slate-50 text-slate-500 text-xs font-semibold uppercase tracking-wide select-none">
              <tr className="border-b border-slate-200">
                {(
                  [
                    ['full_name', 'Họ Tên', 'text-left'],
                    ['username', 'Tên đăng nhập', 'text-left'],
                    ['role', 'Vai trò', 'text-left'],
                    ['ma_cham_cong', 'Mã CC', 'text-center'],
                  ] as const
                ).map(([k, lbl, align]) => (
                  <th
                    key={k}
                    rowSpan={2}
                    onClick={() => toggleSort(k)}
                    className={`px-3 py-2 align-middle whitespace-nowrap cursor-pointer hover:bg-slate-100 ${align} ${sortCol === k ? 'text-blue-600 bg-blue-50/60' : ''}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {lbl}
                      {sortCol === k && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                    </span>
                  </th>
                ))}
                <th
                  colSpan={5}
                  className="px-3 py-1.5 text-center font-semibold text-blue-700 bg-blue-50/55 border-x border-slate-200 whitespace-nowrap"
                >
                  Quyền KTV
                </th>
                {(
                  [
                    ['telegram', 'Telegram', 'text-center'],
                    ['active', 'Trạng thái', 'text-center'],
                  ] as const
                ).map(([k, lbl, align]) => (
                  <th
                    key={k}
                    rowSpan={2}
                    onClick={() => toggleSort(k)}
                    className={`px-3 py-2 align-middle whitespace-nowrap cursor-pointer hover:bg-slate-100 ${align} ${sortCol === k ? 'text-blue-600 bg-blue-50/60' : ''}`}
                  >
                    <span className="inline-flex items-center gap-1">
                      {lbl}
                      {sortCol === k && (sortAsc ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />)}
                    </span>
                  </th>
                ))}
                <th rowSpan={2} className="px-3 py-2 align-middle text-right whitespace-nowrap">
                  Thao tác
                </th>
              </tr>
              <tr className="border-b border-slate-200">
                {(
                  [
                    ['can_quet_bao_tri', 'Quét BT', 'border-l border-slate-200'],
                    ['can_bbgd_thue', 'BBGĐ thuê', ''],
                    ['can_tra_kho', 'Tra kho', ''],
                    ['can_counter_reader', 'Counter', ''],
                    ['can_print_deploy', 'In & Scan', 'border-r border-slate-200'],
                  ] as const
                ).map(([k, lbl, borderCls]) => (
                  <th
                    key={k}
                    onClick={() => toggleSort(k)}
                    className={`px-2.5 py-1.5 text-center whitespace-nowrap cursor-pointer hover:bg-blue-50/70 bg-blue-50/30 text-slate-600 ${borderCls} ${sortCol === k ? 'text-blue-700 bg-blue-100/60' : ''}`}
                  >
                    <span className="inline-flex items-center justify-center gap-0.5">
                      {lbl}
                      {sortCol === k && (sortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.pageItems.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-sm text-slate-400">
                    {hasFilters ? 'Không tìm thấy tài khoản khớp bộ lọc.' : 'Chưa có tài khoản nào.'}
                  </td>
                </tr>
              ) : (
                paged.pageItems.map((u) => {
                  const active = u.is_active !== false
                  const isSelf = u.id === currentUser?.id
                  const rowBusy = busyId === u.id
                  const showTelegram = canUseTelegram(u)
                  const isKtv = u.role === 'ktv'

                  const renderPermCell = (allowed: boolean, title: string, extraCls = '') => (
                    <td className={`px-2.5 py-2 text-center bg-blue-50/10 ${extraCls}`}>
                      {isKtv ? (
                        allowed ? (
                          <span title={title} className="inline-flex items-center justify-center">
                            <Check className="w-4 h-4 text-emerald-600" strokeWidth={2.5} aria-label={title} />
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )
                      ) : (
                        <span className="text-slate-200">—</span>
                      )}
                    </td>
                  )

                  return (
                    <tr key={u.id} className={`hover:bg-slate-50 ${!active ? 'opacity-65' : ''}`}>
                      <td className="px-3 py-2 font-medium text-slate-800 whitespace-nowrap">
                        <span>{u.full_name}</span>
                        {isSelf && (
                          <span className="ml-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                            Bạn
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
                        {u.username || <span className="text-slate-400 italic">N/A</span>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${roleBadgeClass(u.role)}`}>
                            {roleLabel(u.role)}
                          </span>
                          {u.role === 'kinh_doanh' && u.kd_quan_ly && (
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-violet-50 text-violet-700 border border-violet-200"
                              title="Quản lý kinh doanh"
                            >
                              QL
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        {isKtv ? (
                          u.ma_cham_cong ? (
                            <span className="font-medium text-slate-700" title="Mã chấm công">
                              {u.ma_cham_cong}
                            </span>
                          ) : (
                            <span
                              className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200"
                              title="Chưa gắn mã chấm công"
                            >
                              Chưa có
                            </span>
                          )
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      {renderPermCell(u.can_quet_bao_tri !== false, 'Quét sổ bảo trì trên /ktv', 'border-l border-slate-100')}
                      {renderPermCell(Boolean(u.can_bbgd_thue), 'Lập biên bản giám định máy thuê trên /ktv')}
                      {renderPermCell(Boolean(u.can_tra_kho), 'Tra cứu hàng hóa trên /ktv')}
                      {renderPermCell(Boolean(u.can_counter_reader), 'Cài Agent & Đọc Counter trên /ktv')}
                      {renderPermCell(Boolean(u.can_print_deploy), 'Triển khai In & Scan SMB (/deploy)', 'border-r border-slate-100')}
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        {showTelegram ? (
                          u.telegram_id ? (
                            <div className="inline-flex items-center gap-1">
                              <span
                                className="inline-block whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                                title={`Telegram ID: ${u.telegram_id}`}
                              >
                                Đã liên kết
                              </span>
                              <button
                                type="button"
                                onClick={() => handleUnlinkTelegram(u)}
                                disabled={rowBusy}
                                title="Gỡ liên kết Telegram"
                                className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition disabled:opacity-40"
                              >
                                <Unlink className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="inline-block whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                              Chưa liên kết
                            </span>
                          )
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-center whitespace-nowrap">
                        <span
                          className={`inline-block whitespace-nowrap px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                            active
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border border-slate-200'
                          }`}
                        >
                          {active ? 'Hoạt động' : 'Ngừng'}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        {u.role === 'ktv' && (
                          <button
                            type="button"
                            onClick={() => handleGenerateQr(u, false)}
                            disabled={qrLoadingId === u.id || !active}
                            title={active ? 'Xem / Tạo QR đăng nhập' : 'Kích hoạt tài khoản trước khi xem QR'}
                            className="text-violet-600 hover:text-violet-800 p-1 bg-violet-50 hover:bg-violet-100 rounded transition mr-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <QrCode className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleActive(u)}
                          disabled={isSelf || rowBusy}
                          title={
                            isSelf
                              ? 'Không thể tự ngừng tài khoản đang đăng nhập'
                              : active
                                ? 'Ngừng hoạt động'
                                : 'Kích hoạt lại'
                          }
                          className={`p-1 rounded transition mr-1.5 disabled:opacity-35 disabled:cursor-not-allowed ${
                            active
                              ? 'text-amber-600 hover:text-amber-800 bg-amber-50 hover:bg-amber-100'
                              : 'text-emerald-600 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                          }`}
                        >
                          <Power className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEdit(u)}
                          title="Sửa tài khoản"
                          className="text-blue-600 hover:text-blue-800 p-1 rounded hover:bg-blue-50 transition"
                        >
                          <PenSquare className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteUser(u)}
                          disabled={isSelf || rowBusy}
                          title={isSelf ? 'Không thể tự xóa tài khoản đang đăng nhập' : 'Xóa tài khoản (chỉ tài khoản chưa có dữ liệu)'}
                          className="text-red-500 hover:text-red-700 p-1 ml-1 rounded hover:bg-red-50 transition disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </ListFrame>

      {/* MODAL QR ĐĂNG NHẬP KTV (không đóng khi bấm backdrop) */}
      {qrModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                <QrCode className="w-5 h-5 text-violet-600" /> QR đăng nhập KTV
              </h3>
              <button
                type="button"
                onClick={() => setQrModal(null)}
                aria-label="Đóng"
                className="text-slate-400 hover:text-slate-600 text-xl leading-none"
              >
                ✕
              </button>
            </div>
            <div className="p-6 text-center space-y-3">
              <p className="text-sm text-slate-600">
                Kỹ thuật viên: <span className="font-semibold text-slate-800">{qrModal.name}</span>
              </p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrModal.dataUrl}
                alt="QR đăng nhập"
                className="w-56 h-56 mx-auto border border-slate-200 rounded-lg"
              />
              <p className="text-xs text-slate-500">
                KTV quét mã này (hoặc mở link) để đăng nhập tự động. Có thể tạo lại hoặc thu hồi bất cứ lúc nào.
              </p>
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-2 text-left">
                <span className="text-[11px] font-mono text-slate-600 truncate flex-1 select-all">
                  {qrModal.url}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyQrLink}
                  className="h-7 px-2 text-xs gap-1 shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" /> Sao chép
                </Button>
              </div>
            </div>
            <div className="bg-slate-50 p-4 flex items-center justify-between gap-2 flex-wrap border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={handleRevokeQr}
                disabled={qrLoadingId === qrModal.id}
                className="h-9 text-xs text-red-600 border-red-200 hover:bg-red-50 gap-1"
              >
                <ShieldOff className="w-3.5 h-3.5" /> Thu hồi QR
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleGenerateQr({ id: qrModal.id, full_name: qrModal.name }, true)}
                  disabled={qrLoadingId === qrModal.id}
                  className="h-9 text-xs gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Tạo QR mới
                </Button>
                <Button type="button" onClick={handlePrintQr} className="h-9 text-xs gap-1">
                  <Printer className="w-3.5 h-3.5" /> In QR
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TẠO / SỬA TÀI KHOẢN (không đóng khi bấm backdrop) */}
      {formOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70]">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
                <Users className="w-5 h-5 text-blue-600" />{' '}
                {isEditing ? 'Sửa tài khoản' : 'Tạo tài khoản mới'}
                {editingSelf && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                    Tài khoản của bạn
                  </span>
                )}
              </h3>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Đóng"
                className="text-slate-400 hover:text-slate-600 text-xl leading-none"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSave} className="overflow-y-auto p-5 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Họ và Tên *</label>
                <Input
                  required
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  placeholder="VD: Nguyễn Văn A"
                  className="bg-white h-9"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">Tên đăng nhập *</label>
                  <Input
                    required
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    placeholder="VD: nguyenva"
                    autoComplete="off"
                    className="bg-white h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600">
                    {isEditing ? 'Mật khẩu mới' : 'Mật khẩu *'}
                  </label>
                  <div className="relative">
                    <Input
                      required={!isEditing}
                      type={showPw ? 'text' : 'password'}
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      placeholder={isEditing ? 'Bỏ trống nếu giữ nguyên' : 'Tối thiểu 6 ký tự'}
                      autoComplete="new-password"
                      className="bg-white h-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600">Quyền hạn *</label>
                <select
                  disabled={editingSelf}
                  className="w-full h-9 px-2.5 rounded-md border border-slate-200 bg-white text-xs text-slate-800 focus-visible:outline-none focus-visible:border-blue-500 focus-visible:ring-1 focus-visible:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                  value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value as Role })}
                >
                  <option value="ktv">Kỹ thuật viên (KTV)</option>
                  <option value="kthc">Kế toán (KTHC)</option>
                  <option value="kinh_doanh">Kinh doanh (Kho thuê, Lệnh xuất hàng)</option>
                  <option value="staff">Nhân viên (Staff)</option>
                  <option value="tech_admin">Tech Admin</option>
                  <option value="admin">Admin</option>
                </select>
                {editingSelf && (
                  <p className="text-[11px] text-slate-400">
                    Không thể tự thay đổi quyền hạn của tài khoản đang đăng nhập.
                  </p>
                )}
                {formData.role === 'kinh_doanh' && (
                  <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                    <input
                      type="checkbox"
                      checked={formData.kd_quan_ly}
                      onChange={(e) => setFormData({ ...formData, kd_quan_ly: e.target.checked })}
                      className="w-4 h-4 accent-blue-600 shrink-0"
                    />
                    <span className="text-sm text-slate-700">Quản lý kinh doanh</span>
                  </label>
                )}
              </div>

              {isEditing && (formData.telegram_id || (TELEGRAM_CAPABLE_ROLES as readonly string[]).includes(formData.role)) && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-700">Liên kết Telegram Bot</div>
                    {formData.telegram_id ? (
                      <div className="text-[11px] text-emerald-700 mt-0.5">
                        Đã liên kết (ID: <span className="font-mono">{formData.telegram_id}</span>)
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Chưa liên kết — nhân viên tự kết nối qua nút Telegram trên ứng dụng.
                      </div>
                    )}
                  </div>
                  {formData.telegram_id && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId === formData.id}
                      onClick={() => handleUnlinkTelegram({ id: formData.id, full_name: formData.full_name }, true)}
                      className="h-8 text-xs text-red-600 border-red-200 hover:bg-red-50 gap-1 shrink-0"
                    >
                      <Unlink className="w-3.5 h-3.5" /> Gỡ liên kết
                    </Button>
                  )}
                </div>
              )}

              {formData.role === 'ktv' && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-600">Mã chấm công</label>
                    <Input
                      value={formData.ma_cham_cong}
                      onChange={(e) => setFormData({ ...formData, ma_cham_cong: e.target.value })}
                      placeholder="VD: ST001"
                      className="bg-white h-9 font-mono uppercase"
                    />
                    <p className="text-[11px] text-slate-400">
                      Mã nhân viên bên app Chấm công (ST001…) để tự chấm P khi nghỉ phép được duyệt. Bỏ trống nếu chưa có.
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="text-xs font-semibold text-slate-600">
                      Chức năng mở rộng trên /ktv (mục &quot;Của tôi&quot;)
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.can_quet_bao_tri}
                        onChange={(e) => setFormData({ ...formData, can_quet_bao_tri: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 shrink-0"
                      />
                      <span className="text-sm text-slate-700">Quét sổ bảo trì</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.can_bbgd_thue}
                        onChange={(e) => setFormData({ ...formData, can_bbgd_thue: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 shrink-0"
                      />
                      <span className="text-sm text-slate-700">Lập biên bản giám định máy thuê</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.can_tra_kho}
                        onChange={(e) => setFormData({ ...formData, can_tra_kho: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 shrink-0"
                      />
                      <span className="text-sm text-slate-700">Tra cứu hàng hóa</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.can_counter_reader}
                        onChange={(e) => setFormData({ ...formData, can_counter_reader: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 shrink-0"
                      />
                      <span className="text-sm text-slate-700">Cài Agent &amp; Đọc Counter</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={formData.can_print_deploy}
                        onChange={(e) => setFormData({ ...formData, can_print_deploy: e.target.checked })}
                        className="w-4 h-4 accent-blue-600 shrink-0"
                      />
                      <span className="text-sm text-slate-700">Triển khai In &amp; Scan SMB</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={closeForm} className="h-9 text-xs">
                  Hủy
                </Button>
                <Button type="submit" disabled={loading || (isEditing && !editDirty.isDirty)} className="h-9 text-xs gap-1.5">
                  {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loading ? 'Đang lưu…' : isEditing ? 'Cập nhật tài khoản' : 'Tạo tài khoản mới'}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}
