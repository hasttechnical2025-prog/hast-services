'use client'

import React, { Suspense, useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  ShieldCheck,
  Download,
  CheckCircle2,
  Lock,
  KeyRound,
  AlertCircle,
  Loader2,
  RotateCcw,
  Copy,
  Check,
  Terminal,
  Printer,
} from 'lucide-react'
import { buildShortPsCommand } from '@/lib/print-deploy-script'
import { formatVnDateTime } from '@/lib/print-deploy'

type VerifiedDeploySession = {
  shortCode: string
  siteLabel: string
  expiresAt: string
  printers: Array<{
    brand: 'konica' | 'fujifilm'
    label: string
    printerName: string
    ip: string
    isColor: boolean
    defaultA4: boolean
    defaultDuplex: boolean
    defaultMonoOnColor: boolean
    setAsDefault: boolean
  }>
  scanEnabled: boolean
  scanLocationLabel: string
}

function DeployInstallPortalInner() {
  const searchParams = useSearchParams()
  const initialCode = (searchParams.get('c') || '').replace(/\D/g, '').slice(0, 6)

  const [codeInput, setCodeInput] = useState(initialCode)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [verified, setVerified] = useState<VerifiedDeploySession | null>(null)
  const [copiedPs, setCopiedPs] = useState(false)
  const [hostLabel, setHostLabel] = useState('setup.hasttech.app')

  useEffect(() => {
    const h = window.location.hostname.toLowerCase()
    if (h && h !== 'localhost' && h !== '127.0.0.1') {
      setHostLabel(h)
    }
    const blockInstallPrompt = (e: Event) => {
      e.preventDefault()
    }
    window.addEventListener('beforeinstallprompt', blockInstallPrompt)
    return () => window.removeEventListener('beforeinstallprompt', blockInstallPrompt)
  }, [])

  const verifyCode = useCallback(async (raw: string) => {
    const clean = raw.replace(/\D/g, '').trim()
    if (clean.length < 4 || clean.length > 6) {
      setVerifyError('Vui lòng nhập mã phiên gồm 4–6 chữ số.')
      return
    }
    setVerifying(true)
    setVerifyError(null)
    try {
      const res = await fetch('/api/deploy/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: clean }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        data?: VerifiedDeploySession
        error?: string
      }
      if (!res.ok || !json.data) {
        setVerified(null)
        setVerifyError(json.error || 'Mã phiên không đúng hoặc đã hết hạn.')
        return
      }
      setVerified(json.data)
    } catch {
      setVerifyError('Lỗi kết nối máy chủ. Vui lòng kiểm tra mạng Internet.')
    } finally {
      setVerifying(false)
    }
  }, [])

  useEffect(() => {
    if (initialCode.length >= 4 && initialCode.length <= 6) {
      void verifyCode(initialCode)
    }
  }, [initialCode, verifyCode])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void verifyCode(codeInput)
  }

  const shortCmd = verified ? buildShortPsCommand(hostLabel, verified.shortCode) : ''

  const handleCopyPs = async () => {
    if (!shortCmd) return
    try {
      await navigator.clipboard.writeText(shortCmd)
      setCopiedPs(true)
      setTimeout(() => setCopiedPs(false), 3000)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = shortCmd
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      try {
        document.execCommand('copy')
        setCopiedPs(true)
        setTimeout(() => setCopiedPs(false), 3000)
      } finally {
        ta.remove()
      }
    }
  }

  const resetPortal = () => {
    setVerified(null)
    setVerifyError(null)
    setCopiedPs(false)
    setCodeInput('')
  }

  return (
    <div className="min-h-screen bg-slate-200 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Logo"
              className="w-9 h-9 object-contain rounded-lg border border-slate-200 bg-white p-1 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-slate-800 truncate">
                Cài đặt In &amp; Scan SMB
              </h1>
              <p className="text-xs text-slate-500">
                Cổng cài đặt nhanh máy in &amp; thư mục Scan (Win 10 / 11)
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
            <Lock className="w-3 h-3" /> Cách ly
          </span>
        </div>

        <div className="p-6 space-y-5">
          {!verified ? (
            <form onSubmit={handleSubmit} data-allow-enter className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                  Nhập mã phiên 4 số do kỹ thuật viên cung cấp
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="VD: 8429"
                    className="flex-1 h-10 px-3 rounded-lg border border-slate-300 font-mono text-base tracking-[0.25em] text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={codeInput.length < 4 || verifying}
                    className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                  >
                    {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Xác thực'}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Mã chỉ có hiệu lực trong buổi cài đặt. Không yêu cầu đăng nhập tài khoản nội bộ.
                </p>
              </div>

              {verifyError && (
                <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{verifyError}</span>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              {/* Session Summary (never exposes scanPass or other PCs) */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="font-mono text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200">
                      Mã: {verified.shortCode}
                    </span>
                    <span className="text-sm font-semibold text-slate-800 truncate">
                      {verified.siteLabel || 'Phiên cài đặt In & Scan SMB'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={resetPortal}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600 shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Mã khác
                  </button>
                </div>

                <ul className="space-y-1 text-xs text-slate-700">
                  {verified.printers.map((p, idx) => (
                    <li key={`${p.ip}-${idx}`} className="flex items-start gap-1.5">
                      <Printer className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                      <span>
                        <span className="font-medium">{p.printerName || p.label}</span>{' '}
                        <span className="font-mono text-slate-500">({p.ip})</span>
                        <span className="text-slate-500">
                          {' '}
                          · {p.defaultA4 ? 'A4' : 'Mặc định'}
                          {p.defaultDuplex ? ' · 2 mặt' : ''}
                          {p.defaultMonoOnColor ? ' · Mặc định Đen trắng' : ''}
                          {p.setAsDefault ? ' · Máy in chính' : ''}
                        </span>
                      </span>
                    </li>
                  ))}
                  {verified.scanEnabled && (
                    <li className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>
                        <span className="font-medium">Scan SMB:</span> {verified.scanLocationLabel}
                      </span>
                    </li>
                  )}
                </ul>

                <div className="text-[11px] text-slate-500">
                  Hiệu lực đến: {formatVnDateTime(verified.expiresAt)} · Không hiển thị mật khẩu Scan hay danh sách máy tính khác.
                </div>
              </div>

              {/* Transparent commitment */}
              <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  Cam kết minh bạch &amp; bảo mật
                </div>
                <ul className="text-xs text-slate-700 space-y-1.5 list-disc pl-5 leading-relaxed">
                  <li>Chỉ cài đúng driver in chính hãng (xác thực SHA-256) và cấu hình thư mục Scan SMB.</li>
                  <li>
                    <strong>Không cài phần mềm hay dịch vụ chạy ngầm</strong> trên máy tính của bạn.
                  </li>
                  <li>Firewall cổng TCP 445 chỉ mở trên mạng Private/Domain và đúng IP máy photocopy.</li>
                  <li>
                    Tự xóa sạch file tạm (<code>%TEMP%</code>) khi xong; dữ liệu phiên xóa vĩnh viễn ngay khi KTV đóng phiên.
                  </li>
                </ul>
              </section>

              {/* Way 1: 1-line PowerShell */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                    <Terminal className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Cách 1: Lệnh cài nhanh (Khuyên dùng — Win 10 &amp; Win 11 SAC)</span>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-medium border border-blue-200">
                    Pure PowerShell
                  </span>
                </div>

                <div className="rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-xs leading-relaxed break-all select-all">
                  {shortCmd}
                </div>

                <button
                  type="button"
                  onClick={handleCopyPs}
                  className={`w-full h-10 rounded-lg text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    copiedPs ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {copiedPs ? (
                    <>
                      <Check className="w-4 h-4" /> Đã copy! Mở PowerShell → Ctrl + V → Enter
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" /> Copy lệnh cài đặt
                    </>
                  )}
                </button>

                <ol className="text-xs text-slate-700 space-y-1 list-decimal pl-4 leading-relaxed">
                  <li>Bấm <strong>Copy lệnh cài đặt</strong> ở trên.</li>
                  <li>Mở <strong>PowerShell</strong> (nhấn phím Windows, gõ <strong>PowerShell</strong> rồi mở).</li>
                  <li>
                    Dán (<kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[11px]">Ctrl + V</kbd> hoặc chuột phải) → nhấn <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[11px]">Enter</kbd> → bấm <strong>Yes</strong> khi Windows hỏi quyền Admin.
                  </li>
                  <li>Cửa sổ tự thu nhỏ chạy ngầm ~20 giây và tự đóng khi hoàn tất.</li>
                </ol>
              </div>

              {/* Way 2: Backup .cmd for Windows 10 */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-medium text-slate-700">
                  Cách 2 (Dự phòng Windows 10 cũ): Tải file cài đặt <code>.cmd</code>
                </span>
                <a
                  href={`/api/deploy/cmd?c=${encodeURIComponent(verified.shortCode)}`}
                  className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition"
                >
                  <Download className="w-3.5 h-3.5" /> Tải file .cmd
                </a>
              </div>
            </div>
          )}

          {/* Footer security note */}
          <div className="pt-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <Lock className="w-3.5 h-3.5" />
            Kết nối HTTPS mã hóa · Không lưu phiên đăng nhập · Tự hủy khi đóng phiên
          </div>
        </div>
      </div>
    </div>
  )
}

export default function DeployInstallPortalPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-200 flex items-center justify-center p-4">
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin" /> Đang tải cổng cài đặt…
          </div>
        </div>
      }
    >
      <DeployInstallPortalInner />
    </Suspense>
  )
}
