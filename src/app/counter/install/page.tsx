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

/**
 * PUBLIC isolated 2-step installer portal for customer PCs (/counter/install).
 * - Requires ZERO soct_session login on the customer's computer.
 * - NEVER lists other customers and NEVER allows unauthenticated site creation.
 * - Step 1: KTV enters 6-digit OTP generated on KTV's authenticated phone (/counter/m, 10-min expiry).
 * - Step 2: Customer representative enters Department/Unit (>= 3 chars, NO personal PII) + agrees.
 * - Step 3: Downloads 1-click installer via POST -> Blob (zero key/token in URL or Browser History!).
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
  const [downloadedFile, setDownloadedFile] = useState<string | null>(null)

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
    Boolean(verified) && consentDept.trim().length >= 3 && agreed && !submitting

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
      if (!res.ok || !json.data?.downloadToken || !json.data?.sealedKey) {
        setConsentError(json.error || 'Không thể tạo bộ cài đặt.')
        return
      }

      const filename = String(json.data.filename || 'CaiDat-Counter.cmd')
      const dlRes = await fetch('/api/counter/install/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: json.data.downloadToken,
          sealedKey: json.data.sealedKey,
        }),
      })
      if (!dlRes.ok) {
        const msg = await dlRes.text().catch(() => '')
        setConsentError(msg || 'Không thể tải bộ cài đặt 1 lần.')
        return
      }

      const blob = await dlRes.blob()
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000)

      setDownloadedFile(filename)
    } catch {
      setConsentError('Lỗi kết nối máy chủ khi lưu xác nhận.')
    } finally {
      setSubmitting(false)
    }
  }

  const resetAll = () => {
    setVerified(null)
    setOtpCode('')
    setConsentDept('')
    setAgreed(false)
    setVerifyError(null)
    setConsentError(null)
    setDownloadedFile(null)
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
              alt="HAST"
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
              {verified && !downloadedFile && (
                <button
                  type="button"
                  onClick={resetAll}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600"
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
                      className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition"
                    >
                      {verifying ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Xác thực'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Mã 6 số do kỹ thuật viên HAST cung cấp trực tiếp (hiệu lực 10 phút, dùng 1 lần).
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

                {verified.alreadyInstalled && !downloadedFile && (
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      Điểm khách hàng này <b>đang có Agent hoạt động</b>. Bấm tải bộ cài mới sẽ thay thế khóa kết nối (Agent cũ sẽ ngừng gửi số).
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
                Chỉ gửi số liệu đúng theo lịch chốt đã thỏa thuận. Khách hàng có thể <b>gỡ cài đặt bất kỳ lúc nào</b>.
              </li>
            </ul>

            {!downloadedFile ? (
              <form onSubmit={handleConsentAndPrepare} data-allow-enter className="space-y-3 pt-1">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    Phòng ban / Bộ phận xác nhận <span className="text-rose-500">*</span>
                    <span className="font-normal text-slate-500 ml-1">(không ghi số điện thoại cá nhân)</span>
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
                  className="w-full h-11 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Đang tạo bộ cài 1 lần...
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" /> Đồng ý &amp; Tải bộ cài đặt 1-click
                    </>
                  )}
                </button>
              </form>
            ) : (
              <div className="rounded-lg border border-emerald-300 bg-white p-4 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  Đã lưu biên bản xác nhận &amp; tải bộ cài đặt!
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Mã tải 1 lần đã tự hủy (không lưu khóa trong lịch sử trình duyệt). KTV mở file{' '}
                  <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-800">
                    {downloadedFile}
                  </code>{' '}
                  vừa tải về, bấm đúp để cài đặt tự động (không cần copy-paste cấu hình).
                </p>
                <div className="pt-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Có thể đóng tab trình duyệt này sau khi cài xong.
                  </span>
                  <button
                    type="button"
                    onClick={resetAll}
                    className="text-xs font-semibold text-blue-600 hover:underline"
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
