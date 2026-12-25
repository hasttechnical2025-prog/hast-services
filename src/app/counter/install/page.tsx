'use client'

import React, { useEffect, useState } from 'react'
import {
  ShieldCheck,
  Download,
  CheckCircle2,
  Lock,
  KeyRound,
  AlertCircle,
  AlertTriangle,
  Loader2,
  RotateCcw,
  Copy,
  Check,
  Terminal,
} from 'lucide-react'

type VerifiedSite = {
  installCodeId: string
  mode: 'existing' | 'new_site'
  customerCode: string
  customerName: string
  model?: string
  viTriDatMay?: string
  scheduleLabel: string
  alreadyInstalled?: boolean
}

type PreparedInstall = {
  downloadToken: string
  sealedKey: string
  psCommand: string
  filename: string
  expiresAt: string
}

/**
 * PUBLIC isolated 2-step installer portal for customer PCs (/counter/install).
 * - Requires ZERO soct_session login on the customer's computer.
 * - NEVER lists other customers and NEVER allows unauthenticated site creation.
 * - Step 1: KTV enters 6-digit OTP generated on KTV's authenticated phone (/counter/m, 10-min expiry).
 * - Step 2: Customer representative enters Department/Unit (>= 3 chars, NO personal PII) + agrees.
 * - Step 3: Provides 1-line PowerShell command (Win 11 Smart App Control safe, 1-time 5-min token)
 *           + backup .cmd download (Win 10 fallback).
 */
export default function CounterInstallPortalPage() {
  const [otpCode, setOtpCode] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [verified, setVerified] = useState<VerifiedSite | null>(null)

  const [consentDept, setConsentDept] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [consentError, setConsentError] = useState<string | null>(null)

  const [prepared, setPrepared] = useState<PreparedInstall | null>(null)
  const [copiedPs, setCopiedPs] = useState(false)
  const [downloadingCmd, setDownloadingCmd] = useState(false)
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null)
  const [cmdError, setCmdError] = useState<string | null>(null)

  // Lớp bảo vệ thứ 2: chặn mọi lời mời cài PWA trên trình duyệt khách hàng (Edge/Chrome)
  useEffect(() => {
    const blockInstallPrompt = (e: Event) => {
      e.preventDefault()
    }
    window.addEventListener('beforeinstallprompt', blockInstallPrompt)
    return () => window.removeEventListener('beforeinstallprompt', blockInstallPrompt)
  }, [])

  const canVerify = otpCode.replace(/\D/g, '').length === 6
  const canConsent =
    Boolean(verified) && consentDept.trim().length >= 2 && agreed && !submitting

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canVerify || verifying) return
    setVerifying(true)
    setVerifyError(null)
    try {
      const res = await fetch('/api/counter/install/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: otpCode.replace(/\D/g, '') }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.data) {
        setVerifyError(json.error || 'Không xác thực được mã cài đặt.')
        return
      }
      setVerified(json.data as VerifiedSite)
    } catch {
      setVerifyError('Lỗi kết nối máy chủ. Vui lòng kiểm tra mạng Internet.')
    } finally {
      setVerifying(false)
    }
  }

  const handleConsentAndPrepare = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canConsent || !verified) return
    setSubmitting(true)
    setConsentError(null)
    try {
      const res = await fetch('/api/counter/install/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          installCodeId: verified.installCodeId,
          consentDepartment: consentDept.trim(),
          agreed: true,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.data?.downloadToken || !json.data?.sealedKey || !json.data?.psCommand) {
        setConsentError(json.error || 'Không thể tạo bộ cài đặt.')
        return
      }

      setPrepared({
        downloadToken: String(json.data.downloadToken),
        sealedKey: String(json.data.sealedKey),
        psCommand: String(json.data.psCommand),
        filename: String(json.data.filename || 'CaiDat-Counter.cmd'),
        expiresAt: String(json.data.expiresAt || ''),
      })
    } catch {
      setConsentError('Lỗi kết nối máy chủ khi lưu xác nhận.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleCopyPsCommand = async () => {
    if (!prepared) return
    try {
      await navigator.clipboard.writeText(prepared.psCommand)
      setCopiedPs(true)
      setTimeout(() => setCopiedPs(false), 3000)
    } catch {
      // Fallback select + copy
      const ta = document.createElement('textarea')
      ta.value = prepared.psCommand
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

  const handleDownloadCmd = async () => {
    if (!prepared || downloadingCmd) return
    setDownloadingCmd(true)
    setCmdError(null)
    try {
      const dlRes = await fetch('/api/counter/install/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: prepared.downloadToken,
          sealedKey: prepared.sealedKey,
        }),
      })
      if (!dlRes.ok) {
        const msg = await dlRes.text().catch(() => '')
        setCmdError(msg || 'Không thể tải file .cmd (mã 1 lần có thể đã dùng hoặc hết hạn 5 phút).')
        return
      }
      const blob = await dlRes.blob()
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = prepared.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000)
      setDownloadedFile(prepared.filename)
    } catch {
      setCmdError('Lỗi kết nối khi tải file .cmd.')
    } finally {
      setDownloadingCmd(false)
    }
  }

  const resetAll = () => {
    setVerified(null)
    setOtpCode('')
    setConsentDept('')
    setAgreed(false)
    setVerifyError(null)
    setConsentError(null)
    setPrepared(null)
    setCopiedPs(false)
    setDownloadedFile(null)
    setCmdError(null)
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
                Cài đặt Agent đọc Counter tự động
              </h1>
              <p className="text-xs text-slate-500">
                Cổng cài đặt công cụ đọc số Counter máy photocopy
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
            <Lock className="w-3 h-3" /> Cách ly
          </span>
        </div>

        <div className="p-6 space-y-5">
          {/* STEP 1 */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs font-semibold inline-flex items-center justify-center">
                  1
                </span>
                Xác thực bằng mã OTP 6 số (KTV cấp)
              </h2>
              {verified && !prepared && (
                <button
                  type="button"
                  onClick={resetAll}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Nhập lại mã khác
                </button>
              )}
            </div>

            {!verified ? (
              <form onSubmit={handleVerify} data-allow-enter className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-blue-600" />
                    Nhập mã 6 số do KTV tạo trên điện thoại (hiệu lực 10 phút, dùng 1 lần)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="VD: 842916"
                      className="flex-1 h-10 px-3 rounded-lg border border-slate-300 font-mono text-base tracking-[0.25em] text-slate-800 outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="submit"
                      disabled={!canVerify || verifying}
                      className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                    >
                      {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Xác thực'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Mã 6 số do kỹ thuật viên cung cấp trực tiếp (hiệu lực 10 phút, dùng 1 lần).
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
              <div className="space-y-2">
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-200">
                        {verified.customerCode}
                      </span>
                      <span className="text-sm font-semibold text-slate-800 truncate">
                        {verified.customerName}
                      </span>
                      {verified.model && (
                        <span className="text-xs font-medium text-slate-500">· {verified.model}</span>
                      )}
                    </div>
                    {verified.viTriDatMay && (
                      <div className="text-xs text-slate-700 mt-1">
                        Vị trí đặt máy: <b>{verified.viTriDatMay}</b>
                      </div>
                    )}
                    <div className="text-xs text-slate-600 mt-0.5">
                      Lịch đọc dự kiến: <b>{verified.scheduleLabel}</b>
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-blue-600 shrink-0" />
                </div>

                {verified.alreadyInstalled && !prepared && (
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Điểm khách hàng này <b>đang có Agent hoạt động</b>. Bấm tiếp tục sẽ thay thế khóa kết nối (Agent cũ sẽ ngừng gửi số).
                    </span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* STEP 2: MANDATORY CUSTOMER CONSENT */}
          <section
            className={`rounded-xl border p-4 space-y-3 transition ${
              verified
                ? 'border-emerald-200 bg-emerald-50/40'
                : 'border-slate-200 bg-slate-50 opacity-60 pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              2. Cam kết minh bạch &amp; Xác nhận đồng ý của Khách hàng
            </div>

            <ul className="text-xs text-slate-700 space-y-1.5 list-disc pl-5 leading-relaxed">
              <li>
                Công cụ <b>chỉ đọc tự động số bản in/copy (Counter)</b> của máy photocopy (Konica Minolta, Fujifilm, Epson) qua mạng nội bộ (SNMP) để đối chiếu sản lượng thuê máy.
              </li>
              <li>
                <b>Tuyệt đối KHÔNG</b> đọc nội dung tài liệu in/scan, không truy cập dữ liệu máy tính, không chụp màn hình hay theo dõi người dùng.
              </li>
              <li>
                Chỉ gửi số liệu đúng theo lịch chốt đã thỏa thuận. Khách hàng có thể <b>gỡ cài đặt bất kỳ lúc nào</b> trong Control Panel.
              </li>
            </ul>

            {!prepared ? (
              <form onSubmit={handleConsentAndPrepare} data-allow-enter className="space-y-3 pt-1">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Phòng ban / Bộ phận xác nhận <span className="text-rose-500">*</span>
                    <span className="font-normal text-slate-500 ml-1">(tối thiểu 2 ký tự, VD: IT, Hành chính)</span>
                  </label>
                  <input
                    type="text"
                    disabled={!verified || submitting}
                    value={consentDept}
                    onChange={(e) => setConsentDept(e.target.value)}
                    placeholder="VD: Phòng Hành chính / Bộ phận IT"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    disabled={!verified || submitting}
                    checked={agreed}
                    onChange={(e) => setAgreed(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    Tôi (đại diện đơn vị sử dụng máy photocopy) đồng ý cho phép cài đặt công cụ đọc Counter tự động trên máy tính này.
                  </span>
                </label>

                {consentError && (
                  <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{consentError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!canConsent}
                  className="w-full h-11 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Đang tạo lệnh cài đặt 1 lần...
                    </>
                  ) : (
                    <>
                      <Terminal className="w-4 h-4" /> Đồng ý &amp; Tạo lệnh cài đặt
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="rounded-xl border border-emerald-300 bg-white p-4 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  Đã lưu xác nhận! Chọn cách cài đặt bên dưới:
                </div>

                {/* CÁCH 1: Lệnh 1 dòng PowerShell (Khuyên dùng cho Win 11 & Win 10) */}
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                      <Terminal className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span>Cách 1: Lệnh cài nhanh 1 dòng (Khuyên dùng — Win 11 &amp; Win 10)</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[11px] font-medium">
                      Hiệu lực 5 phút · 1 lần
                    </span>
                  </div>

                  <div className="rounded-lg bg-slate-900 text-slate-100 p-2.5 font-mono text-[11px] leading-relaxed break-all select-all">
                    {prepared.psCommand}
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyPsCommand}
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
                    <li>
                      Bấm nút <b>Copy lệnh cài đặt</b> ở trên.
                    </li>
                    <li>
                      Mở <b>PowerShell</b> (bấm phím Windows, gõ <b>PowerShell</b> rồi bấm mở).
                    </li>
                    <li>
                      Dán (
                      <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[11px]">
                        Ctrl + V
                      </kbd>{' '}
                      hoặc chuột phải) rồi nhấn{' '}
                      <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-300 font-mono text-[11px]">
                        Enter
                      </kbd>{' '}
                      → chờ hiện <b>[DONE] Cai dat thanh cong!</b>.
                    </li>
                  </ol>
                </div>

                {/* Lưu ý kiểm tra SNMP trên máy photocopy (MFP) */}
                <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <b>Lưu ý kiểm tra máy photocopy (MFP):</b> Hãy kiểm tra cấu hình trên máy MFP và đảm bảo rằng{' '}
                    <code className="font-mono bg-white/80 px-1 py-0.5 rounded border border-amber-200 text-amber-950">
                      Network SNMP = ON
                    </code>
                    ,{' '}
                    <code className="font-mono bg-white/80 px-1 py-0.5 rounded border border-amber-200 text-amber-950">
                      SNMP v1/v2c = ON
                    </code>
                    ,{' '}
                    <code className="font-mono bg-white/80 px-1 py-0.5 rounded border border-amber-200 text-amber-950">
                      Read Community Name = public
                    </code>
                    .
                  </div>
                </div>

                {/* CÁCH 2: Tải file .cmd (Dự phòng cho Windows 10) */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-medium text-slate-700">
                      Cách 2 (Dự phòng Windows 10): Tải file cài đặt <code>.cmd</code>
                    </span>
                    <button
                      type="button"
                      disabled={downloadingCmd || Boolean(downloadedFile)}
                      onClick={handleDownloadCmd}
                      className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      {downloadingCmd ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Đang tải...
                        </>
                      ) : downloadedFile ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Đã tải {downloadedFile}
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" /> Tải file .cmd
                        </>
                      )}
                    </button>
                  </div>

                  {cmdError && (
                    <div className="flex items-start gap-2 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-xs text-rose-700">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{cmdError}</span>
                    </div>
                  )}

                  {downloadedFile && (
                    <p className="text-[11px] text-slate-600">
                      Mở file <code className="font-mono bg-white px-1 py-0.5 rounded border border-slate-200">{downloadedFile}</code> vừa tải về và bấm đúp để cài đặt.
                    </p>
                  )}
                </div>

                <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-100">
                  <span className="text-[11px] text-slate-400">
                    Dùng Cách 1 hoặc Cách 2 xong mã 1 lần sẽ tự hủy.
                  </span>
                  <button
                    type="button"
                    onClick={resetAll}
                    className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Cài cho điểm khác
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Footer security note */}
          <div className="pt-1 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
            <Lock className="w-3.5 h-3.5" />
            Kết nối HTTPS mã hóa · Không mở port mạng nội bộ · Không lưu phiên đăng nhập
          </div>
        </div>
      </div>
    </div>
  )
}
