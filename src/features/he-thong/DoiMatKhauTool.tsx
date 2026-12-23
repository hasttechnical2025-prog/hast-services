'use client'
import { useState } from 'react'
import { KeyRound, Eye, EyeOff, CheckCircle2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSession } from '@/features/_shell/SessionProvider'
import { roleLabel, validatePassword } from '@/lib/users-validate'

// Người dùng tự đổi mật khẩu (MỌI role văn phòng đều dùng được).
// Sau khi đổi, cookie phiên hiện tại bị xóa → điều hướng về '/' (màn đăng nhập).
export function DoiMatKhauTool({
  showNotification,
}: {
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const { user } = useSession()
  const [oldPw, setOldPw] = useState('')
  const [np, setNp] = useState('')
  const [np2, setNp2] = useState('')
  const [showOld, setShowOld] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [saving, setSaving] = useState(false)

  const trimmedNew = np.trim()
  const newPwCheck = np.length > 0 ? validatePassword(np, true) : null
  const isSameAsOld = Boolean(trimmedNew && (trimmedNew === oldPw || trimmedNew === oldPw.trim()))
  const confirmMismatch = np2.length > 0 && np !== np2
  const confirmMatched = np2.length > 0 && np === np2 && Boolean(newPwCheck?.ok) && !isSameAsOld

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!oldPw) {
      showNotification('error', 'Vui lòng nhập mật khẩu cũ.')
      return
    }
    const check = validatePassword(np, true)
    if (!check.ok || !check.value) {
      showNotification('error', check.ok ? 'Vui lòng nhập mật khẩu mới.' : check.error)
      return
    }
    if (check.value === oldPw || check.value === oldPw.trim()) {
      showNotification('error', 'Mật khẩu mới phải khác mật khẩu hiện tại.')
      return
    }
    if (np !== np2) {
      showNotification('error', 'Xác nhận mật khẩu mới không khớp.')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPw, new_password: check.value }),
      })
      const j = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) {
        showNotification('success', 'Đã đổi mật khẩu. Đang chuyển về màn hình đăng nhập…')
        setOldPw('')
        setNp('')
        setNp2('')
        setTimeout(() => {
          window.location.href = '/'
        }, 1400)
      } else {
        showNotification('error', j.error || 'Đổi mật khẩu không thành công.')
      }
    } catch {
      showNotification('error', 'Lỗi kết nối!')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="border border-slate-200 rounded-xl p-6 bg-white max-w-md space-y-5 shadow-xs">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
          <KeyRound className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-800">Đổi mật khẩu</h3>
          {user ? (
            <p className="text-xs text-slate-500 mt-0.5">
              Tài khoản: <b className="text-slate-700">{user.full_name}</b>{' '}
              <span className="ml-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                {roleLabel(user.role)}
              </span>
            </p>
          ) : (
            <p className="text-xs text-slate-500 mt-0.5">
              Nhập mật khẩu hiện tại và mật khẩu mới (tối thiểu 6 ký tự).
            </p>
          )}
        </div>
      </div>

      <form onSubmit={save} className="space-y-4">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Mật khẩu hiện tại *</label>
          <div className="relative">
            <Input
              required
              type={showOld ? 'text' : 'password'}
              value={oldPw}
              onChange={(e) => setOldPw(e.target.value)}
              autoComplete="current-password"
              placeholder="Nhập mật khẩu đang dùng"
              disabled={saving}
              className="bg-white h-9 pr-9"
            />
            <button
              type="button"
              onClick={() => setShowOld((v) => !v)}
              aria-label={showOld ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              {showOld ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Mật khẩu mới *</label>
          <div className="relative">
            <Input
              required
              type={showNew ? 'text' : 'password'}
              value={np}
              onChange={(e) => setNp(e.target.value)}
              autoComplete="new-password"
              placeholder="Tối thiểu 6 ký tự"
              disabled={saving}
              className="bg-white h-9 pr-9"
            />
            <button
              type="button"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {newPwCheck && !newPwCheck.ok && (
            <p className="text-[11px] text-rose-600 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" /> {newPwCheck.error}
            </p>
          )}
          {newPwCheck?.ok && isSameAsOld && (
            <p className="text-[11px] text-rose-600 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" /> Mật khẩu mới phải khác mật khẩu hiện tại.
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Xác nhận mật khẩu mới *</label>
          <div className="relative">
            <Input
              required
              type={showConfirm ? 'text' : 'password'}
              value={np2}
              onChange={(e) => setNp2(e.target.value)}
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu mới"
              disabled={saving}
              className="bg-white h-9 pr-9"
            />
            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? 'Ẩn xác nhận mật khẩu' : 'Hiện xác nhận mật khẩu'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {confirmMismatch && (
            <p className="text-[11px] text-rose-600 flex items-center gap-1">
              <AlertCircle className="w-3 h-3 shrink-0" /> Mật khẩu xác nhận chưa khớp.
            </p>
          )}
          {confirmMatched && (
            <p className="text-[11px] text-emerald-700 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 shrink-0" /> Mật khẩu mới hợp lệ và khớp.
            </p>
          )}
        </div>

        <div className="pt-1 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            Sau khi lưu, trình duyệt hiện tại sẽ đăng xuất để đăng nhập lại.
          </span>
          <Button type="submit" disabled={saving} className="h-9 px-4 text-xs shrink-0">
            {saving ? 'Đang lưu…' : 'Đổi mật khẩu'}
          </Button>
        </div>
      </form>
    </div>
  )
}
