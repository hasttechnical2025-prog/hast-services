'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Camera, CheckCircle2, Image as ImageIcon, Loader2, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import DateField from '@/components/DateField'
import { useConfirm } from '@/components/ConfirmDialog'
import { compressImageForUpload } from '@/lib/image-resize'

type CustomerSuggest = {
  code: string
  serial: string
  name: string
  address: string
  model: string
  nv_kd: string
}

const OPTS = ['', '100%', '75%', '50%', '25%', '0%', 'Tốt', 'TB', 'Kém']

const COLOR_GROUPS = [
  { key: 'toner', label: 'Hộp mực' },
  { key: 'drum', label: 'Cụm trống' },
  { key: 'dev', label: 'Hộp từ' },
] as const

const COLORS = [
  ['k', 'Đen K'],
  ['c', 'Xanh C'],
  ['m', 'Hồng M'],
  ['y', 'Vàng Y'],
] as const

const SINGLE_PARTS = [
  { id: 'fuse', label: 'Cụm sấy' },
  { id: 'belt', label: 'Băng tải sang ảnh' },
  { id: 'roller', label: 'Trục chuyển in' },
  { id: 'feed0', label: 'Kéo giấy: Khay tay' },
  { id: 'feed1', label: 'Kéo giấy: Khay 1' },
  { id: 'feed2', label: 'Kéo giấy: Khay 2' },
  { id: 'feed_df', label: 'DADF (kéo giấy)' },
  { id: 'feed_du', label: 'Duplex (2 mặt)' },
] as const

const REQUIRED: [string, string][] = [
  ['khach_hang', 'Khách hàng'],
  ['dia_chi', 'Địa chỉ'],
  ['ly_do', 'Lý do nhập về'],
  ['model', 'Model'],
  ['serial', 'Số serial'],
  ['counter', 'Số counter'],
  ['machine_condition', 'Tình trạng máy'],
  ['toner_k', 'Hộp mực Đen K'],
  ['drum_k', 'Cụm trống Đen K'],
  ['fuse', 'Cụm sấy'],
  ['feed1', 'Kéo giấy Khay 1'],
  ['feed2', 'Kéo giấy Khay 2'],
  ['feed_df', 'DADF (kéo giấy)'],
  ['date', 'Ngày lập'],
]
const REQ_SET = new Set(REQUIRED.map(([k]) => k))

function todayVN(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
}

function fmtDateVN(iso: string): string {
  if (!iso) return ''
  const d = new Date(new Date(iso).getTime() + 7 * 3600 * 1000)
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
}

function normVi(s: string): string {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim()
}

function emptyForm(): Record<string, string> {
  return {
    khach_hang: '', dia_chi: '', to_kt: '', nv_kd: '', ly_do: 'Hết hạn Hợp đồng',
    model: '', code: '', serial: '', counter: '', ins_date: '',
    options: '', machine_condition: '',
    toner_k: '', toner_c: '', toner_m: '', toner_y: '',
    drum_k: '', drum_c: '', drum_m: '', drum_y: '',
    dev_k: '', dev_c: '', dev_m: '', dev_y: '',
    fuse: '', belt: '', roller: '',
    feed0: '', feed1: '', feed2: '', feed_df: '', feed_du: '',
    finisher: '', others: '', date: todayVN(),
  }
}

export default function KtvGiamDinhThue({
  ktvName,
  notify,
}: {
  ktvName: string
  notify: (type: 'success' | 'error', msg: string) => void
}) {
  const { confirm, confirmNode } = useConfirm()
  const [form, setForm] = useState<Record<string, string>>(emptyForm)
  const [customers, setCustomers] = useState<CustomerSuggest[]>([])
  const [sales, setSales] = useState<string[]>([])
  const [showKhDrop, setShowKhDrop] = useState(false)
  const [showSaleDrop, setShowSaleDrop] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedBanner, setSavedBanner] = useState<string | null>(null)
  const [serialWarn, setSerialWarn] = useState<{ serial: string; count: number; latest: { created_at: string; khach_hang: string; ktv: string } | null } | null>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  // Nạp danh sách gợi ý khách hàng & NVKD 1 lần khi mở form
  useEffect(() => {
    let alive = true
    fetch('/api/ktv/giam-dinh-thue?suggest=1')
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        if (!alive || !j) return
        setCustomers(j.customers || [])
        setSales(j.sales || [])
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  // Kiểm tra trùng serial (cảnh báo mềm, không chặn)
  const serialTrim = (form.serial || '').trim()
  useEffect(() => {
    if (serialTrim.length < 3) return
    let alive = true
    const t = setTimeout(() => {
      fetch(`/api/ktv/giam-dinh-thue?serial=${encodeURIComponent(serialTrim)}`)
        .then(r => r.ok ? r.json() : null)
        .then(j => {
          if (!alive) return
          const c = j?.serialCheck
          setSerialWarn(c && c.count > 0 ? { serial: serialTrim, ...c } : null)
        })
        .catch(() => {})
    }, 500)
    return () => { alive = false; clearTimeout(t) }
  }, [serialTrim])
  const activeSerialWarn = serialWarn && serialWarn.serial === serialTrim ? serialWarn : null

  const setField = (k: string, v: string) => {
    setSavedBanner(null)
    setForm(prev => ({ ...prev, [k]: v }))
  }

  const khSuggestions = useMemo(() => {
    const q = normVi(form.khach_hang)
    if (!q) return customers.slice(0, 12)
    const toks = q.split(/\s+/).filter(Boolean)
    return customers.filter(c => {
      const hay = normVi(`${c.name} ${c.code} ${c.serial} ${c.model}`)
      return toks.every(t => hay.includes(t))
    }).slice(0, 15)
  }, [customers, form.khach_hang])

  const saleSuggestions = useMemo(() => {
    const q = normVi(form.nv_kd)
    if (!q) return sales.slice(0, 15)
    return sales.filter(s => normVi(s).includes(q)).slice(0, 15)
  }, [sales, form.nv_kd])

  const pickCustomer = (c: CustomerSuggest) => {
    setForm(prev => ({
      ...prev,
      khach_hang: c.name || prev.khach_hang,
      dia_chi: c.address || prev.dia_chi,
      model: c.model || prev.model,
      code: (c.code || prev.code).toUpperCase(),
      serial: (c.serial || prev.serial).toUpperCase(),
      nv_kd: c.nv_kd || prev.nv_kd,
    }))
    setShowKhDrop(false)
  }

  const handleScanSerial = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0]
    e.target.value = ''
    if (!rawFile) return
    setScanning(true)
    try {
      const file = await compressImageForUpload(rawFile)
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kind', 'machine')
      const res = await fetch('/api/ktv/doc-tem', { method: 'POST', body: fd })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify('error', j.error || 'Không đọc được ảnh tem serial')
        return
      }
      const d = j.data || {}
      const model = String(d.model || '').trim()
      const serial = String(d.serial || '').trim().toUpperCase()
      const code = String(d.code || '').trim().toUpperCase()
      if (!model && !serial && !code) {
        notify('error', 'Chưa đọc rõ thông tin trên tem. Thử chụp gần và đủ sáng hơn.')
        return
      }
      // Nếu khớp máy sẵn trong danh sách HAST -> tự điền luôn Khách hàng / Địa chỉ / NVKD
      const normSer = serial.replace(/\s+/g, '')
      const matched = customers.find(c =>
        (normSer && c.serial.replace(/\s+/g, '').toUpperCase() === normSer) ||
        (code && c.code.toUpperCase() === code),
      )
      setForm(prev => ({
        ...prev,
        model: model || matched?.model || prev.model,
        serial: serial || matched?.serial.toUpperCase() || prev.serial,
        code: code || matched?.code.toUpperCase() || prev.code,
        khach_hang: matched?.name || prev.khach_hang,
        dia_chi: matched?.address || prev.dia_chi,
        nv_kd: matched?.nv_kd || prev.nv_kd,
      }))
      const parts = [model && `Model ${model}`, serial && `Serial ${serial}`, code && `Mã ${code}`].filter(Boolean)
      notify('success', `Đã đọc tem: ${parts.join(' · ')}`)
    } catch {
      notify('error', 'Lỗi kết nối khi đọc ảnh tem')
    } finally {
      setScanning(false)
    }
  }

  const handleSubmit = async () => {
    const missing = REQUIRED.filter(([k]) => !(form[k] || '').trim()).map(([, label]) => label)
    if (missing.length > 0) {
      notify('error', `Thiếu mục bắt buộc: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` (+${missing.length - 4})` : ''}`)
      return
    }
    const ok = await confirm(
      `Lưu biên bản giám định máy ${form.model} (Serial: ${form.serial}) về Kho máy thuê?`,
      { confirmLabel: 'Lưu biên bản' },
    )
    if (!ok) return

    setSaving(true)
    try {
      const res = await fetch('/api/ktv/giam-dinh-thue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        notify('error', j.error || 'Không lưu được biên bản')
        return
      }
      const label = `${form.model} · Serial ${form.serial}`
      setForm(emptyForm())
      setSerialWarn(null)
      setSavedBanner(label)
      notify('success', 'Đã lưu biên bản giám định vào hệ thống!')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      notify('error', 'Lỗi kết nối khi lưu biên bản')
    } finally {
      setSaving(false)
    }
  }

  const selectCls = 'w-full h-9 px-2 rounded-md border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500'
  const labelCls = 'block text-xs font-semibold text-slate-600 mb-1'

  return (
    <div className="space-y-3 pb-4">
      {savedBanner && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-start gap-2 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <b>Đã lưu biên bản thành công</b> ({savedBanner}). Văn phòng đã thấy trong mục <b>Kho máy thuê</b> và có thể xuất file in bất cứ lúc nào.
          </div>
        </div>
      )}

      {/* Nút chụp ảnh / chọn ảnh tem serial AI */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5 shadow-2xs">
        <div>
          <h3 className="font-bold text-slate-800 text-sm">Biên bản giám định máy thuê</h3>
          <p className="text-[11px] text-slate-500 mt-0.5">Chụp hoặc chọn ảnh tem serial để điền nhanh Model / Serial / Mã máy, hoặc nhập trực tiếp bên dưới.</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => cameraRef.current?.click()}
            disabled={scanning}
            className="h-9 gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
            <span className="text-xs font-semibold">{scanning ? 'Đang đọc...' : 'Chụp tem serial'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => galleryRef.current?.click()}
            disabled={scanning}
            className="h-9 gap-1.5 border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            <ImageIcon className="w-4 h-4 text-slate-600" />
            <span className="text-xs font-semibold">Chọn ảnh có sẵn</span>
          </Button>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleScanSerial}
            className="hidden"
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            onChange={handleScanSerial}
            className="hidden"
          />
        </div>
      </div>

      {/* Khối thông tin chung */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 shadow-2xs">
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 border-b border-slate-100 pb-1.5">
          Thông tin máy &amp; khách hàng
        </h4>

        <div className="relative">
          <label className={labelCls}>Khách hàng <span className="text-red-500">*</span></label>
          <Input
            value={form.khach_hang}
            onFocus={() => setShowKhDrop(true)}
            onBlur={() => setTimeout(() => setShowKhDrop(false), 180)}
            onChange={(e) => { setField('khach_hang', e.target.value); setShowKhDrop(true) }}
            placeholder="Gõ tên khách / mã máy / serial để gợi ý..."
            className="h-9 text-sm bg-white"
          />
          {showKhDrop && khSuggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1 z-40 max-h-56 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-lg divide-y divide-slate-100">
              {khSuggestions.map((c, idx) => (
                <button
                  key={`${c.code}-${c.serial}-${idx}`}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); pickCustomer(c) }}
                  className="w-full text-left px-3 py-2 hover:bg-blue-50 transition"
                >
                  <div className="text-xs font-semibold text-slate-800 truncate">{c.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {[c.model, c.code && `Mã ${c.code}`, c.serial && `SN ${c.serial}`].filter(Boolean).join(' · ')}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className={labelCls}>Địa chỉ khách hàng <span className="text-red-500">*</span></label>
          <Input
            value={form.dia_chi}
            onChange={(e) => setField('dia_chi', e.target.value)}
            placeholder="Địa chỉ đặt máy / công ty"
            className="h-9 text-sm bg-white"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="relative">
            <label className={labelCls}>NV Kinh doanh</label>
            <Input
              value={form.nv_kd}
              onFocus={() => setShowSaleDrop(true)}
              onBlur={() => setTimeout(() => setShowSaleDrop(false), 180)}
              onChange={(e) => { setField('nv_kd', e.target.value); setShowSaleDrop(true) }}
              placeholder="Tên NVKD"
              className="h-9 text-sm bg-white"
            />
            {showSaleDrop && saleSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full mt-1 z-40 max-h-44 overflow-y-auto rounded-lg border border-slate-300 bg-white shadow-lg divide-y divide-slate-100">
                {saleSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); setField('nv_kd', s); setShowSaleDrop(false) }}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-blue-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className={labelCls}>Tổ kỹ thuật</label>
            <Input value={form.to_kt} onChange={(e) => setField('to_kt', e.target.value)} placeholder="VD: Tổ 1" className="h-9 text-sm bg-white" />
          </div>
        </div>

        <div>
          <label className={labelCls}>Lý do nhập về <span className="text-red-500">*</span></label>
          <Input value={form.ly_do} onChange={(e) => setField('ly_do', e.target.value)} className="h-9 text-sm bg-white" />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className={labelCls}>Model <span className="text-red-500">*</span></label>
            <Input value={form.model} onChange={(e) => setField('model', e.target.value)} placeholder="VD: bizhub 368e" className="h-9 text-sm bg-white" />
          </div>
          <div>
            <label className={labelCls}>Mã máy</label>
            <Input value={form.code} onChange={(e) => setField('code', e.target.value.toUpperCase())} placeholder="VD: M0123" className="h-9 text-sm bg-white font-mono uppercase" />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className={labelCls}>Số serial <span className="text-red-500">*</span></label>
            <Input value={form.serial} onChange={(e) => setField('serial', e.target.value.toUpperCase())} placeholder="IN HOA" className="h-9 text-sm bg-white font-mono uppercase" />
          </div>
          <div>
            <label className={labelCls}>Số counter <span className="text-red-500">*</span></label>
            <Input value={form.counter} onChange={(e) => setField('counter', e.target.value)} placeholder="VD: 125000" className="h-9 text-sm bg-white font-mono" />
          </div>
        </div>

        {activeSerialWarn && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-xs text-amber-800 flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              Serial này <b>đã có {activeSerialWarn.count} biên bản</b>.
              {activeSerialWarn.latest && (
                <span>
                  {' '}Gần nhất: <b>{fmtDateVN(activeSerialWarn.latest.created_at)}</b>
                  {activeSerialWarn.latest.ktv ? ` · KTV ${activeSerialWarn.latest.ktv}` : ''}
                  {activeSerialWarn.latest.khach_hang ? ` · ${activeSerialWarn.latest.khach_hang}` : ''}.
                </span>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className={labelCls}>Ngày lắp</label>
            <Input value={form.ins_date} onChange={(e) => setField('ins_date', e.target.value)} placeholder="VD: 15/03/2023" className="h-9 text-sm bg-white" />
          </div>
          <div>
            <label className={labelCls}>Ngày lập <span className="text-red-500">*</span></label>
            <DateField value={form.date} onChange={(v) => setField('date', v)} className="h-9" />
          </div>
        </div>

        <div>
          <label className={labelCls}>Cấu hình / bộ phận chọn thêm</label>
          <textarea
            value={form.options}
            onChange={(e) => setField('options', e.target.value)}
            rows={2}
            placeholder="Khay thêm, chân đế, card mạng..."
            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
          />
        </div>
      </div>

      {/* 1. Tình trạng máy */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2 shadow-2xs">
        <label className="text-xs font-bold uppercase tracking-wide text-slate-500 block">
          1. Tình trạng máy <span className="text-red-500">*</span>
        </label>
        <textarea
          value={form.machine_condition}
          onChange={(e) => setField('machine_condition', e.target.value)}
          rows={3}
          placeholder="Mô tả tình trạng tổng quát của máy..."
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
        />
      </div>

      {/* 2. Tình trạng vật tư (% còn lại) */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 shadow-2xs">
        <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500 border-b border-slate-100 pb-1.5">
          2. Tình trạng vật tư (% còn lại)
        </h4>

        {COLOR_GROUPS.map((g) => (
          <div key={g.key} className="space-y-1">
            <div className="text-xs font-semibold text-slate-700">{g.label}</div>
            <div className="grid grid-cols-4 gap-1.5">
              {COLORS.map(([c, cname]) => {
                const id = `${g.key}_${c}`
                return (
                  <div key={id}>
                    <label className="block text-[10px] text-slate-500 text-center mb-0.5">
                      {cname}{REQ_SET.has(id) && <span className="text-red-500"> *</span>}
                    </label>
                    <select value={form[id]} onChange={(e) => setField(id, e.target.value)} className={selectCls}>
                      {OPTS.map(o => <option key={o} value={o}>{o || '—'}</option>)}
                    </select>
                  </div>
                )
              })}
            </div>
          </div>
        ))}

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          {SINGLE_PARTS.map((p) => (
            <div key={p.id}>
              <label className={labelCls}>
                {p.label}{REQ_SET.has(p.id) && <span className="text-red-500"> *</span>}
              </label>
              <select value={form[p.id]} onChange={(e) => setField(p.id, e.target.value)} className={selectCls}>
                {OPTS.map(o => <option key={o} value={o}>{o || '—'}</option>)}
              </select>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-2.5 pt-1">
          <div>
            <label className={labelCls}>Finisher &amp; option khác</label>
            <Input value={form.finisher} onChange={(e) => setField('finisher', e.target.value)} className="h-9 text-sm bg-white" />
          </div>
          <div>
            <label className={labelCls}>Vật tư khác / Khung / Vỏ</label>
            <Input value={form.others} onChange={(e) => setField('others', e.target.value)} className="h-9 text-sm bg-white" />
          </div>
        </div>

        <div className="text-xs text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
          KTV giám định: <b className="text-slate-800">{ktvName}</b>
        </div>
      </div>

      <Button
        type="button"
        onClick={handleSubmit}
        disabled={saving}
        className="w-full h-11 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl gap-2 shadow-sm"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        {saving ? 'Đang lưu biên bản...' : 'Lưu biên bản vào hệ thống'}
      </Button>

      {confirmNode}
    </div>
  )
}
