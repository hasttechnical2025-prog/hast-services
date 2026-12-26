'use client'

import React, { useMemo, useState } from 'react'
import {
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  FolderOpen,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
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

export function CreateSessionPanel({
  onCreated,
  notify,
}: {
  onCreated: (session: PdSessionView) => void
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  const [siteLabel, setSiteLabel] = useState('')
  const [ttlHours, setTtlHours] = useState<number>(8)
  const [addressMode, setAddressMode] = useState<'hostname' | 'ip'>('hostname')

  const [printers, setPrinters] = useState<DraftPrinter[]>([
    {
      uid: makeUid(),
      brand: 'konica',
      modelId: KONICA_PRESETS[0].id,
      label: KONICA_PRESETS[0].label,
      isColor: KONICA_PRESETS[0].isColor,
      ip: '',
      printerName: 'Konica UPD (Mau)',
      defaultA4: true,
      defaultDuplex: true,
      defaultMonoOnColor: true,
      setAsDefault: true,
    },
  ])

  const [ffPickerOpen, setFfPickerOpen] = useState(false)
  const [ffQuery, setFfQuery] = useState('')

  const [scanEnabled, setScanEnabled] = useState(true)
  const [locationMode, setLocationMode] = useState<'auto_data' | 'desktop' | 'custom'>('auto_data')
  const [customPath, setCustomPath] = useState('D:\\Data\\Scan')
  const [shareName, setShareName] = useState('Scan')
  const [scanUser, setScanUser] = useState('scanuser')
  const [scanPass, setScanPass] = useState(() => randomStrongPassword())
  const [showPass, setShowPass] = useState(false)
  const [hideUserFromLogin, setHideUserFromLogin] = useState(true)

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
        label: preset.label,
        isColor: preset.isColor,
        ip: '',
        printerName: mode === 'color' ? `Konica Mau ${prev.length + 1}` : `Konica BW ${prev.length + 1}`,
        defaultA4: true,
        defaultDuplex: true,
        defaultMonoOnColor: mode === 'color',
        setAsDefault: prev.length === 0,
      },
    ])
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
    notify('success', `Đã thêm ${m.label}.`)
  }

  const updatePrinter = (uid: string, patch: Partial<DraftPrinter>) => {
    setPrinters((prev) =>
      prev.map((p) => {
        if (patch.setAsDefault === true) {
          return p.uid === uid ? { ...p, ...patch, setAsDefault: true } : { ...p, setAsDefault: false }
        }
        return p.uid === uid ? { ...p, ...patch } : p
      })
    )
  }

  const removePrinter = (uid: string) => {
    setPrinters((prev) => {
      const next = prev.filter((p) => p.uid !== uid)
      if (next.length > 0 && !next.some((p) => p.setAsDefault)) {
        next[0] = { ...next[0], setAsDefault: true }
      }
      return next
    })
  }

  const handleSubmit = async () => {
    if (submitting) return
    if (printers.length === 0 && !scanEnabled) {
      notify('error', 'Cần thêm ít nhất 1 máy photocopy hoặc bật cài đặt Scan SMB.')
      return
    }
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
            addressMode,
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

  return (
    <div className="space-y-4">
      {/* 1. Thông tin phiên */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">1. Thông tin phiên tạm thời</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dữ liệu phiên tự xóa cứng khi hết hạn hoặc khi bấm Đóng phiên.
            </p>
          </div>
          <Badge tone="amber">Lưu tạm · Mã 4 số</Badge>
        </div>
        <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Nhãn phiên / khu vực (tùy chọn)
            </label>
            <input
              type="text"
              value={siteLabel}
              onChange={(e) => setSiteLabel(e.target.value)}
              placeholder="VD: Tầng 3 — Phòng Kế toán"
              maxLength={120}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Thời hạn phiên (TTL)</label>
            <select
              value={ttlHours}
              onChange={(e) => setTtlHours(Number(e.target.value))}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            >
              {PD_TTL_OPTIONS.map((opt) => (
                <option key={opt.hours} value={opt.hours}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Địa chỉ Scan mặc định khi xuất CSV
            </label>
            <select
              value={addressMode}
              onChange={(e) => setAddressMode(e.target.value === 'ip' ? 'ip' : 'hostname')}
              className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
            >
              <option value="hostname">Hostname (khuyên dùng)</option>
              <option value="ip">IPv4 (khi LAN không phân giải tên máy)</option>
            </select>
          </div>
        </div>
      </section>

      {/* 2. Danh sách máy photocopy (1..N) */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-slate-800">2. Danh sách máy photocopy cần cài in</h2>
              <Badge tone="blue">{printers.length} máy</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Mỗi gói driver ZIP chỉ tải 1 lần trên mỗi PC và tự kiểm tra SHA-256 trước khi nạp.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button type="button" variant="outline" size="sm" onClick={() => addKonica('color')}>
              <Plus className="w-3.5 h-3.5" /> Konica UPD (Màu)
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => addKonica('mono')}>
              <Plus className="w-3.5 h-3.5" /> Konica UPD (BW)
            </Button>
            <Button type="button" size="sm" onClick={() => setFfPickerOpen((v) => !v)}>
              <Printer className="w-3.5 h-3.5" /> Tìm 59 model Fujifilm
            </Button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          {printers.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-400 border border-dashed border-slate-200 rounded-lg">
              Chưa chọn máy in nào (phiên vẫn tạo được nếu chỉ cài Scan SMB).
            </div>
          ) : (
            printers.map((p, idx) => (
              <div key={p.uid} className="border border-slate-200 rounded-lg p-3 space-y-2.5 bg-slate-50/40">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <Badge tone={p.brand === 'fujifilm' ? 'violet' : 'blue'}>
                      {p.brand === 'fujifilm' ? 'Fujifilm' : 'Konica UPD'}
                    </Badge>
                    <span className="text-xs font-medium text-slate-800 truncate">{p.label}</span>
                    <Badge tone={p.isColor ? 'sky' : 'slate'}>
                      {p.isColor ? 'Màu' : 'Đen trắng'}
                    </Badge>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removePrinter(p.uid)}
                    className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Xóa
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Địa chỉ IPv4 máy #{idx + 1} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={p.ip}
                      onChange={(e) => updatePrinter(p.uid, { ip: e.target.value })}
                      placeholder="VD: 192.168.1.250"
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Tên máy in hiển thị trên Windows
                    </label>
                    <input
                      type="text"
                      value={p.printerName}
                      onChange={(e) => updatePrinter(p.uid, { printerName: e.target.value })}
                      maxLength={80}
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 border-t border-dashed border-slate-200 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={p.defaultA4}
                      onChange={(e) => updatePrinter(p.uid, { defaultA4: e.target.checked })}
                      className="w-3.5 h-3.5 accent-blue-600"
                    />
                    Khổ A4
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={p.defaultDuplex}
                      onChange={(e) => updatePrinter(p.uid, { defaultDuplex: e.target.checked })}
                      className="w-3.5 h-3.5 accent-blue-600"
                    />
                    In 2 mặt mặc định
                  </label>
                  {p.isColor && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={p.defaultMonoOnColor}
                        onChange={(e) => updatePrinter(p.uid, { defaultMonoOnColor: e.target.checked })}
                        className="w-3.5 h-3.5 accent-blue-600"
                      />
                      Mặc định đen trắng
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="radio"
                      name="pd-default-printer"
                      checked={p.setAsDefault}
                      onChange={() => updatePrinter(p.uid, { setAsDefault: true })}
                      className="w-3.5 h-3.5 accent-blue-600"
                    />
                    Đặt làm máy in chính
                  </label>
                </div>
              </div>
            ))
          )}

          {ffPickerOpen && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-blue-900">
                  Tìm nhanh 59 model FUJIFILM Apeos / ApeosPrint PCL 6
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setFfPickerOpen(false)}>
                  Đóng
                </Button>
              </div>
              <SearchInput
                value={ffQuery}
                onChange={setFfQuery}
                placeholder="Gõ model: C3070, 5571, 3560, ApeosPrint 4560…"
              />
              <div className="max-h-56 overflow-y-auto bg-white rounded-lg border border-slate-200 divide-y divide-slate-100">
                {filteredModels.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    Không tìm thấy model phù hợp.
                  </div>
                ) : (
                  filteredModels.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => addFujifilm(m)}
                      className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-blue-50 transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-medium text-slate-800">{m.label}</span>
                        <span className="text-[11px] text-slate-400 ml-1.5 hidden sm:inline">
                          · {m.driverName}
                        </span>
                      </div>
                      <Badge tone={m.isColor ? 'sky' : 'slate'}>
                        {m.isColor ? 'Màu' : 'Đen trắng'}
                      </Badge>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 3. Cài đặt Scan SMB */}
      <section className="bg-white border border-slate-200 rounded-xl shadow-xs">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              role="switch"
              aria-checked={scanEnabled}
              onClick={() => setScanEnabled((v) => !v)}
              className={`relative w-10 h-6 rounded-full transition cursor-pointer shrink-0 ${
                scanEnabled ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                  scanEnabled ? 'translate-x-4' : ''
                }`}
              />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-blue-600 shrink-0" />
                3. Cài đặt Scan to PC (SMB)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chuẩn Win 11 24H2: tạo Local User + quyền NTFS theo SID + Firewall TCP 445 theo đúng IP máy photo.
              </p>
            </div>
          </div>
          <Badge tone={scanEnabled ? 'emerald' : 'slate'}>
            {scanEnabled ? 'Đang bật' : 'Đã tắt'}
          </Badge>
        </div>

        {scanEnabled && (
          <div className="p-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Vị trí lưu thư mục Scan trên máy khách
              </label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'auto_data',
                      title: 'Tự chọn D → E → C',
                      desc: 'Ưu tiên ổ dữ liệu, tự tạo Shortcut Scan.lnk ra Public Desktop.',
                    },
                    {
                      id: 'desktop',
                      title: 'Desktop (nhận OneDrive)',
                      desc: 'Tự giữ đúng đường dẫn Desktop thật trước khi nâng quyền UAC.',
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
                    className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                      locationMode === m.id
                        ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                        : 'border-slate-300 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-800">{m.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{m.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {locationMode === 'custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Đường dẫn tùy chọn trên PC
                </label>
                <input
                  type="text"
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="VD: D:\Data\Scan"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tên Share (SMB ShareName)
                </label>
                <input
                  type="text"
                  value={shareName}
                  onChange={(e) => setShareName(e.target.value)}
                  maxLength={40}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tài khoản Scan (Local User)
                </label>
                <input
                  type="text"
                  value={scanUser}
                  onChange={(e) => setScanUser(e.target.value)}
                  maxLength={20}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Mật khẩu Scan <span className="text-rose-500">*</span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={scanPass}
                    onChange={(e) => setScanPass(e.target.value)}
                    maxLength={64}
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-slate-300 font-mono text-xs text-slate-800 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 shrink-0"
                    onClick={() => setShowPass((v) => !v)}
                    title={showPass ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  >
                    {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 shrink-0"
                    onClick={() => {
                      setScanPass(randomStrongPassword())
                      setShowPass(true)
                    }}
                    title="Sinh mật khẩu ngẫu nhiên mạnh"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Tạo
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideUserFromLogin}
                  onChange={(e) => setHideUserFromLogin(e.target.checked)}
                  className="w-3.5 h-3.5 accent-blue-600"
                />
                Ẩn tài khoản <code>{scanUser || 'scanuser'}</code> khỏi màn hình đăng nhập Windows
              </label>
              <Badge tone="slate">
                <ShieldCheck className="w-3 h-3 mr-1" /> Mã hóa AES-256-GCM trong phiên
              </Badge>
            </div>
          </div>
        )}
      </section>

      {/* Footer CTA */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap shadow-xs">
        <p className="text-xs text-slate-500 leading-relaxed">
          Không lưu mật khẩu dạng chữ rõ. Dữ liệu phiên &amp; danh sách PC chỉ tồn tại tạm trong buổi triển khai.
        </p>
        <Button type="button" size="lg" disabled={submitting} onClick={handleSubmit}>
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Đang tạo phiên…
            </>
          ) : (
            'Tạo phiên & Sinh mã 4 số'
          )}
        </Button>
      </div>
    </div>
  )
}
