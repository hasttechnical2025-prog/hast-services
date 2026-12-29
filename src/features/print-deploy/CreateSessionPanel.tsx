'use client'

import React, { useMemo, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Badge, SearchInput, normVi } from '@/ui'
import {
  FUJIFILM_APEOS_MODELS,
  KONICA_PRESETS,
  type FujifilmModelSpec,
} from '@/lib/print-deploy-catalog'
import { PD_TTL_OPTIONS, type PdSessionView } from '@/lib/print-deploy'

type DraftPrinter = {
  uid: string
  brand: 'konica' | 'fujifilm'
  modelId: string
  label: string
  isColor: boolean
  ip: string
  printerName: string
  defaultA4: boolean
  defaultDuplex: boolean
  defaultMonoOnColor: boolean
  setAsDefault: boolean
}

function makeUid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function randomStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#'
  const buf = new Uint8Array(12)
  crypto.getRandomValues(buf)
  let out = ''
  for (let i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length]
  return out
}

async function copyQuick(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    try {
      return document.execCommand('copy')
    } finally {
      ta.remove()
    }
  }
}

export function CreateSessionPanel({
  onCreated,
  notify,
}: {
  onCreated: (session: PdSessionView) => void
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  // Khởi tạo 0 máy mặc định để KTV chọn đúng hãng máy tại hiện trường, tránh cài nhầm 2 hãng
  const [printers, setPrinters] = useState<DraftPrinter[]>([])
  const [ffPickerOpen, setFfPickerOpen] = useState(false)
  const [ffQuery, setFfQuery] = useState('')

  const [scanEnabled, setScanEnabled] = useState(false)
  const [locationMode, setLocationMode] = useState<'auto_data' | 'desktop' | 'custom'>('auto_data')
  const [customPath, setCustomPath] = useState('D:\\Data\\Scan')
  const [shareName, setShareName] = useState('Scan')
  const [scanUser, setScanUser] = useState('scanuser')
  const [scanPass, setScanPass] = useState(() => randomStrongPassword())
  // Hiện rõ mật khẩu ngẫu nhiên mặc định để KTV dễ nhìn/nhập tay khi cần
  const [showPass, setShowPass] = useState(true)
  const [hideUserFromLogin, setHideUserFromLogin] = useState(true)
  const [advOpen, setAdvOpen] = useState(false)

  const [siteLabel, setSiteLabel] = useState('')
  const [ttlHours, setTtlHours] = useState<number>(8)
  const [submitting, setSubmitting] = useState(false)

  const filteredModels = useMemo(() => {
    const q = normVi(ffQuery)
    if (!q) return FUJIFILM_APEOS_MODELS
    return FUJIFILM_APEOS_MODELS.filter((m) =>
      normVi(`${m.label} ${m.driverName} ${m.infFile}`).includes(q)
    )
  }, [ffQuery])

  const addKonica = (mode: 'color' | 'mono') => {
    const preset = mode === 'color' ? KONICA_PRESETS[0] : KONICA_PRESETS[1]
    setPrinters((prev) => [
      ...prev,
      {
        uid: makeUid(),
        brand: 'konica',
        modelId: preset.id,
        label: mode === 'color' ? 'Máy Màu (UPD)' : 'Máy Đen Trắng (UPD)',
        isColor: preset.isColor,
        ip: '',
        printerName: mode === 'color' ? 'Konica UPD (Mau)' : 'Konica UPD (BW)',
        defaultA4: true,
        defaultDuplex: true,
        defaultMonoOnColor: mode === 'color',
        setAsDefault: prev.length === 0,
      },
    ])
    notify('success', `Đã thêm Konica UPD (${mode === 'color' ? 'Màu' : 'BW'}).`)
  }

  const addFujifilm = (m: FujifilmModelSpec) => {
    setPrinters((prev) => [
      ...prev,
      {
        uid: makeUid(),
        brand: 'fujifilm',
        modelId: m.id,
        label: m.label,
        isColor: m.isColor,
        ip: '',
        printerName: m.label,
        defaultA4: true,
        defaultDuplex: true,
        defaultMonoOnColor: false,
        setAsDefault: prev.length === 0,
      },
    ])
    setFfPickerOpen(false)
    setFfQuery('')
    notify('success', `Đã thêm ${m.label}.`)
  }

  const updatePrinter = (uid: string, patch: Partial<DraftPrinter>) => {
    setPrinters((prev) =>
      prev.map((p) => (p.uid === uid ? { ...p, ...patch } : p))
    )
  }

  // Cho phép bật/tắt tự do Máy in chính (tránh đè máy in mặc định cũ trên PC khách)
  const toggleDefaultPrinter = (uid: string) => {
    setPrinters((prev) => {
      const target = prev.find((p) => p.uid === uid)
      const nextVal = !target?.setAsDefault
      return prev.map((p) => ({
        ...p,
        setAsDefault: nextVal && p.uid === uid,
      }))
    })
  }

  const removePrinter = (uid: string) => {
    setPrinters((prev) => prev.filter((p) => p.uid !== uid))
  }

  const cannotCreate = printers.length === 0 && !scanEnabled

  const handleSubmit = async () => {
    if (submitting || cannotCreate) return
    const missingIp = printers.findIndex((p) => !p.ip.trim())
    if (missingIp >= 0) {
      notify('error', `Vui lòng nhập địa chỉ IP cho máy #${missingIp + 1} (${printers[missingIp].label}).`)
      return
    }
    if (scanEnabled && scanPass.trim().length < 4) {
      notify('error', 'Mật khẩu Scan phải từ 4 ký tự trở lên.')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/deploy/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteLabel: siteLabel.trim(),
          ttlHours,
          printers: printers.map((p) => ({
            brand: p.brand,
            modelId: p.modelId,
            ip: p.ip.trim(),
            printerName: p.printerName.trim(),
            defaultA4: p.defaultA4,
            defaultDuplex: p.defaultDuplex,
            defaultMonoOnColor: p.isColor ? p.defaultMonoOnColor : false,
            setAsDefault: p.setAsDefault,
          })),
          scanConfig: {
            enabled: scanEnabled,
            locationMode,
            customPath: locationMode === 'custom' ? customPath.trim() : '',
            shareName: shareName.trim() || 'Scan',
            scanUser: scanUser.trim() || 'scanuser',
            scanPass: scanPass.trim(),
            hideUserFromLogin,
            addressMode: 'hostname',
          },
        }),
      })
      const json = (await res.json().catch(() => ({}))) as { data?: PdSessionView; error?: string }
      if (!res.ok || !json.data) {
        notify('error', json.error || 'Không tạo được phiên triển khai.')
        return
      }
      notify('success', `Đã tạo phiên mã ${json.data.shortCode}!`)
      onCreated(json.data)
    } catch {
      notify('error', 'Lỗi kết nối máy chủ khi tạo phiên.')
    } finally {
      setSubmitting(false)
    }
  }

  const renderChip = (
    on: boolean,
    label: string,
    onClick: () => void,
    isRadio = false
  ) => (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[44px] md:min-h-[34px] px-2.5 py-2 md:py-1.5 rounded-xl md:rounded-lg border-[1.5px] md:border text-[13.5px] md:text-xs flex items-center gap-2 text-left leading-tight transition cursor-pointer ${
        on
          ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
          : 'border-slate-300 bg-white text-slate-700 font-medium hover:bg-slate-50'
      }`}
    >
      <span
        className={`w-[18px] h-[18px] md:w-4 md:h-4 ${isRadio ? 'rounded-full' : 'rounded'} border-[1.5px] text-[11px] flex items-center justify-center shrink-0 ${
          on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300'
        }`}
      >
        {on ? (isRadio ? '●' : <Check className="w-3 h-3" strokeWidth={3} />) : null}
      </span>
      <span>{label}</span>
    </button>
  )

  return (
    <div className="space-y-3.5 md:space-y-4">
      {/* 1. Danh sách máy photocopy (0 máy mặc định) */}
      <section className="bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden">
        <div className="px-3.5 md:px-4 py-3 border-b border-slate-100 md:border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
              1. Máy photocopy cần cài
            </h2>
            <p className="hidden md:block text-xs text-slate-500 mt-0.5">
              Chọn đúng hãng/model tại điểm khách (hỗ trợ 1..N máy; mỗi gói ZIP chỉ tải 1 lần &amp; kiểm tra SHA-256).
            </p>
          </div>
          <Badge tone="blue" className="text-[12px] md:text-[11px]">
            {printers.length} máy
          </Badge>
        </div>

        <div className="p-3.5 md:p-4 space-y-3">
          {printers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center text-[13.5px] md:text-xs text-slate-600 leading-relaxed">
              <div className="font-semibold text-slate-800">Chưa chọn máy nào</div>
              <div>Bấm chọn đúng hãng máy tại khách bên dưới.</div>
              <div className="text-[12px] md:text-[11px] text-slate-400 mt-0.5">
                (Có thể thêm nhiều máy, hoặc bỏ qua nếu chỉ cài Scan SMB)
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {printers.map((p, idx) => (
                <div
                  key={p.uid}
                  className="rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <Badge
                        tone={p.brand === 'fujifilm' ? 'violet' : 'blue'}
                        className="text-[12px] md:text-[11px]"
                      >
                        {p.brand === 'fujifilm' ? 'Fujifilm' : 'Konica UPD'}
                      </Badge>
                      <span className="text-[14.5px] md:text-xs font-semibold text-slate-900 md:text-slate-800 truncate">
                        {p.label}
                      </span>
                      <Badge
                        tone={p.isColor ? 'sky' : 'slate'}
                        className="hidden sm:inline-flex text-[11px]"
                      >
                        {p.isColor ? 'Màu' : 'Đen trắng'}
                      </Badge>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePrinter(p.uid)}
                      title="Xóa máy này"
                      aria-label="Xóa máy này"
                      className="w-9 h-9 md:w-8 md:h-8 rounded-xl md:rounded-lg border border-rose-200 bg-white hover:bg-rose-50 active:bg-rose-100 text-rose-600 flex items-center justify-center shrink-0 cursor-pointer transition"
                    >
                      <Trash2 className="w-4 h-4 md:w-3.5 md:h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[13.5px] md:text-[11px] font-medium text-slate-700 md:text-slate-600 mb-1">
                        Địa chỉ IP máy #{idx + 1} <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={p.ip}
                        onChange={(e) => updatePrinter(p.uid, { ip: e.target.value })}
                        placeholder="VD: 192.168.1.250"
                        className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white font-mono text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[13.5px] md:text-[11px] font-medium text-slate-700 md:text-slate-600 mb-1">
                        Tên máy in trên Windows
                      </label>
                      <input
                        type="text"
                        value={p.printerName}
                        onChange={(e) => updatePrinter(p.uid, { printerName: e.target.value })}
                        placeholder="VD: bizhub C300i (Tầng 3)"
                        maxLength={80}
                        className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500"
                      />
                      {p.brand === 'konica' && (
                        <p className="text-[12px] md:text-[11px] text-slate-500 mt-1">
                          Giữ mặc định để tự nhận tên model Konica qua SNMP, hoặc nhập tên riêng.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:flex md:flex-wrap gap-2 pt-1">
                    {renderChip(p.defaultA4, 'Khổ A4', () =>
                      updatePrinter(p.uid, { defaultA4: !p.defaultA4 })
                    )}
                    {renderChip(p.defaultDuplex, 'In 2 mặt', () =>
                      updatePrinter(p.uid, { defaultDuplex: !p.defaultDuplex })
                    )}
                    {p.isColor &&
                      renderChip(p.defaultMonoOnColor, 'Mặc định in BW', () =>
                        updatePrinter(p.uid, { defaultMonoOnColor: !p.defaultMonoOnColor })
                      )}
                    {renderChip(
                      p.setAsDefault,
                      'Máy in chính',
                      () => toggleDefaultPrinter(p.uid),
                      true
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Nút thêm máy: 2 nút Konica + 1 nút chọn 59 model Fujifilm */}
          <div className="grid grid-cols-2 md:flex md:flex-wrap gap-2">
            <button
              type="button"
              onClick={() => addKonica('color')}
              className="h-[44px] md:h-8 px-3 rounded-xl md:rounded-md border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-[14px] md:text-xs font-medium text-slate-800 md:text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
              <span>Konica Màu</span>
            </button>
            <button
              type="button"
              onClick={() => addKonica('mono')}
              className="h-[44px] md:h-8 px-3 rounded-xl md:rounded-md border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-[14px] md:text-xs font-medium text-slate-800 md:text-slate-700 inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
              <span>Konica BW</span>
            </button>
            <button
              type="button"
              onClick={() => setFfPickerOpen(true)}
              className="col-span-2 md:col-span-1 h-[44px] md:h-8 px-3.5 rounded-xl md:rounded-md bg-blue-600 hover:bg-blue-700 active:bg-blue-700 text-white text-[14px] md:text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Search className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
              <span>Chọn model Fujifilm (59 model)</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2. Cài Scan to PC (SMB) */}
      <section className="bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden">
        <div className="px-3.5 md:px-4 py-3 border-b border-slate-100 md:border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[15px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
              2. Cài Scan to PC (SMB)
            </h2>
            <p className="hidden md:block text-xs text-slate-500 mt-0.5">
              Chuẩn Win 11 24H2: tạo Local User, cấp quyền NTFS theo SID &amp; mở Firewall TCP 445 theo đúng IP máy photo.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={scanEnabled}
            aria-label="Bật tắt cài Scan SMB"
            onClick={() => setScanEnabled((v) => !v)}
            className={`relative w-12 h-7 md:w-10 md:h-6 rounded-full transition-colors cursor-pointer shrink-0 ${
              scanEnabled ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`absolute top-0.5 md:top-1 left-0.5 md:left-1 w-6 h-6 md:w-4 md:h-4 rounded-full bg-white shadow transition-transform ${
                scanEnabled ? 'translate-x-5 md:translate-x-4' : ''
              }`}
            />
          </button>
        </div>

        {scanEnabled && (
          <div className="p-3.5 md:p-4 space-y-3.5">
            <div>
              <label className="block text-[14px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1.5">
                Vị trí lưu thư mục Scan
              </label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'auto_data',
                      title: 'Tự chọn ổ D → E → C + Shortcut',
                      desc: 'Ưu tiên ổ dữ liệu, tạo sẵn lối tắt Scan ngoài Desktop.',
                    },
                    {
                      id: 'desktop',
                      title: 'Desktop (nhận cả OneDrive)',
                      desc: 'Tạo thẳng thư mục Scan trên màn hình Desktop của máy.',
                    },
                    {
                      id: 'custom',
                      title: 'Đường dẫn tùy chọn',
                      desc: 'Tự nhập thư mục cố định (VD: D:\\Data\\Scan).',
                    },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setLocationMode(m.id)}
                    className={`p-3 md:p-2.5 rounded-xl md:rounded-lg border-[1.5px] md:border text-left transition cursor-pointer ${
                      locationMode === m.id
                        ? 'border-blue-600 bg-blue-50/80 md:ring-1 md:ring-blue-600'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-[14px] md:text-xs font-semibold text-slate-900 md:text-slate-800">
                      {m.title}
                    </div>
                    <div className="text-[12.5px] md:text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {m.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {locationMode === 'custom' && (
              <div>
                <label className="block text-[14px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1">
                  Đường dẫn trên PC
                </label>
                <input
                  type="text"
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="VD: D:\Data\Scan"
                  className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 font-mono text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-[14px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1">
                Mật khẩu Scan <span className="text-rose-500">*</span>
                <span className="font-normal text-slate-400 ml-1">(hiện rõ để dễ nhập, server tự mã hóa AES-256)</span>
              </label>
              <div className="flex gap-1.5">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={scanPass}
                  onChange={(e) => setScanPass(e.target.value)}
                  maxLength={64}
                  className="flex-1 min-w-0 h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white font-mono text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (await copyQuick(scanPass)) notify('success', 'Đã copy mật khẩu Scan.')
                  }}
                  title="Copy mật khẩu"
                  aria-label="Copy mật khẩu"
                  className="w-[42px] h-[44px] md:w-9 md:h-9 rounded-xl md:rounded-lg border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Copy className="w-4 h-4 md:w-3.5 md:h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  title={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-label={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="w-[42px] h-[44px] md:w-9 md:h-9 rounded-xl md:rounded-lg border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  {showPass ? (
                    <EyeOff className="w-4 h-4 md:w-3.5 md:h-3.5" />
                  ) : (
                    <Eye className="w-4 h-4 md:w-3.5 md:h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScanPass(randomStrongPassword())
                    setShowPass(true)
                  }}
                  className="h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border border-slate-300 bg-white hover:bg-slate-50 active:bg-slate-100 text-[14px] md:text-xs font-medium text-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tạo</span>
                </button>
              </div>
            </div>

            {/* Thu gọn các tùy chỉnh mặc định ít đổi */}
            <div>
              <button
                type="button"
                onClick={() => setAdvOpen((v) => !v)}
                className="w-full min-h-[44px] md:min-h-[36px] px-3 py-2 rounded-xl md:rounded-lg border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-[13.5px] md:text-xs font-medium text-slate-700 flex items-center justify-between gap-2 text-left cursor-pointer transition"
              >
                <span className="flex items-center gap-1.5 min-w-0 truncate">
                  {advOpen ? (
                    <ChevronDown className="w-4 h-4 shrink-0 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-4 h-4 shrink-0 text-slate-500" />
                  )}
                  <span className="truncate">
                    Tùy chỉnh nâng cao (Share: {shareName.trim() || 'Scan'} · User:{' '}
                    {scanUser.trim() || 'scanuser'})
                  </span>
                </span>
              </button>

              {advOpen && (
                <div className="mt-2.5 p-3 rounded-xl md:rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[13.5px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1">
                        Tên Share
                      </label>
                      <input
                        type="text"
                        value={shareName}
                        onChange={(e) => setShareName(e.target.value)}
                        maxLength={40}
                        className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white font-mono text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[13.5px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1">
                        Tài khoản Scan
                      </label>
                      <input
                        type="text"
                        value={scanUser}
                        onChange={(e) => setScanUser(e.target.value)}
                        maxLength={20}
                        className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white font-mono text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                  {renderChip(
                    hideUserFromLogin,
                    `Ẩn tài khoản "${scanUser.trim() || 'scanuser'}" khỏi màn hình đăng nhập Windows`,
                    () => setHideUserFromLogin((v) => !v)
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Thông tin phiên gọn */}
      <section className="bg-white border border-slate-200 rounded-2xl md:rounded-xl shadow-xs overflow-hidden">
        <div className="px-3.5 md:px-4 py-3 border-b border-slate-100 md:border-slate-200 flex items-center justify-between gap-2">
          <h2 className="text-[15px] md:text-sm font-semibold text-slate-900 md:text-slate-800">
            3. Thông tin phiên
          </h2>
          <span className="hidden md:inline text-xs text-slate-400">
            Tự xóa cứng khi hết thời hạn hoặc khi đóng phiên
          </span>
        </div>
        <div className="p-3.5 md:p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[14px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1.5">
              Tên khu vực / khách (tùy chọn)
            </label>
            <input
              type="text"
              value={siteLabel}
              onChange={(e) => setSiteLabel(e.target.value)}
              placeholder="VD: Tầng 3 — Phòng Kế toán"
              maxLength={120}
              className="w-full h-[44px] md:h-9 px-3 rounded-xl md:rounded-lg border-[1.5px] md:border border-slate-300 bg-white text-[15px] md:text-xs text-slate-900 outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-[14px] md:text-xs font-medium text-slate-700 md:text-slate-600 mb-1.5">
              Thời hạn phiên (tự xóa khi hết)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {PD_TTL_OPTIONS.map((opt) => {
                const active = ttlHours === opt.hours
                return (
                  <button
                    key={opt.hours}
                    type="button"
                    onClick={() => setTtlHours(opt.hours)}
                    className={`h-[44px] md:h-9 rounded-xl md:rounded-lg border-[1.5px] md:border text-[14px] md:text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt.hours} giờ
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Footer CTA */}
      {cannotCreate && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[13px] md:text-xs text-amber-800 text-center">
          Cần chọn ít nhất <strong>1 máy photocopy</strong> hoặc bật <strong>Scan SMB</strong>.
        </div>
      )}
      <div className="md:bg-white md:border md:border-slate-200 md:rounded-xl md:p-4 md:flex md:items-center md:justify-between md:gap-3">
        <p className="hidden md:block text-xs text-slate-500">
          Zero-Retention · Không lưu mật khẩu chữ rõ · Xóa cứng toàn bộ PC khi đóng phiên.
        </p>
        <button
          type="button"
          disabled={submitting || cannotCreate}
          onClick={handleSubmit}
          className="w-full md:w-auto md:px-6 h-[50px] md:h-10 rounded-2xl md:rounded-lg bg-blue-600 hover:bg-blue-700 active:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[15.5px] md:text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:cursor-not-allowed"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Đang tạo phiên…
            </>
          ) : (
            'Tạo phiên & Sinh mã 4 số'
          )}
        </button>
      </div>

      {/* Bottom Sheet (Mobile) / Modal (PC): Chọn nhanh 59 model Fujifilm */}
      {ffPickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
          onClick={() => setFfPickerOpen(false)}
        >
          <div
            className="w-full md:max-w-lg max-h-[86vh] bg-white rounded-t-3xl md:rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 className="text-[15.5px] md:text-sm font-semibold text-slate-900">
                Chọn model Fujifilm ({FUJIFILM_APEOS_MODELS.length} model)
              </h3>
              <button
                type="button"
                onClick={() => setFfPickerOpen(false)}
                aria-label="Đóng"
                className="w-9 h-9 md:w-8 md:h-8 rounded-xl md:rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-50 border-b border-slate-200 shrink-0">
              <SearchInput
                value={ffQuery}
                onChange={setFfQuery}
                placeholder="Gõ model: C3070, 5571, 3560, ApeosPrint 4560…"
                inputClassName="h-[44px] md:h-9 text-[15px] md:text-xs rounded-xl md:rounded-md"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {filteredModels.length === 0 ? (
                <div className="p-8 text-center text-[14px] md:text-xs text-slate-400">
                  Không tìm thấy model phù hợp.
                </div>
              ) : (
                filteredModels.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => addFujifilm(m)}
                    className="w-full min-h-[48px] md:min-h-0 px-4 py-3 md:py-2.5 bg-white hover:bg-blue-50 active:bg-blue-50 flex items-center justify-between gap-2 text-left transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <span className="text-[14.5px] md:text-xs font-medium text-slate-900 md:text-slate-800">
                        {m.label}
                      </span>
                      <span className="hidden sm:inline text-[11px] text-slate-400 ml-1.5">
                        · {m.driverName}
                      </span>
                    </div>
                    <Badge tone={m.isColor ? 'sky' : 'slate'} className="text-[12px] md:text-[11px]">
                      {m.isColor ? 'Màu' : 'Đen trắng'}
                    </Badge>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
