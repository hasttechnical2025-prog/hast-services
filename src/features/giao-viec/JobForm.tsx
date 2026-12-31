'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Plus, Trash2, Loader2, MapPin, AlertTriangle, Check } from 'lucide-react'
import DateField from '@/components/DateField'
import { useConfirm } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { loaiHdBadge } from '@/lib/hd-status'
import { LOAI_HD_BAO_TRI, nghiBaoTri, coBaoTriThang, moTaLichBaoTri, fmtThang } from '@/lib/bao-tri'
import { CustomerCombobox } from './CustomerCombobox'
import { MaterialCombobox } from './MaterialCombobox'
import { createCustomer, saveJob, importPdf, fetchMayStatus, addKhoItem, closeGiamDinh, updateGiamDinhItems, checkReport, type ReportDup, type GiamDinhItemUpdate } from './api'
import { fmtDate, MoneyInput } from '@/ui'
import { isSameDirtyValue, normDirtyNumber, normDirtyText } from '@/lib/dirty-state'
import { INVOICE_MAX_DECIMALS } from '@/lib/invoice-math'
import { emptyForm, emptyVatTu, todayVN, LOAI_CV_CAN_VAT_TU, RENTAL_LOAI_HD, type Job, type JobForm as JForm } from './types'
import { useSession } from '@/features/_shell/SessionProvider'
import { parsePhuongTienList, ptMacDinh, splitGhiChu, composeGhiChu, kmZero as kmZeroFn, PHUONG_TIEN_CFG_KEY } from '@/lib/km-rule'
import { resolveDefaultVat } from '@/lib/vat-config'
import { evaluateKtvLeaveOnDate, type KtvLeaveLite } from '@/lib/nghi-phep'

type GdVtFlat = {
  gdId: string
  ngay_giam_dinh: string
  ktv_giam_dinh: string
  id: string
  ma_hang: string
  ten_hang: string
  so_luong: number
  trang_thai: 'cho_thay' | 'da_thay' | 'khong_thay'
  ngay_thay: string
  so_report: string
}

export function JobFormModal({ editingJob, onClose, onSaved, notify, customers, inventory, committed, users, loaiOptions, canEdit, role, refetchInventory }: {
  editingJob: Job | null
  onClose: () => void
  onSaved: (msg: string) => void
  notify: (type: 'success' | 'error', msg: string) => void
  customers: any[]
  inventory: any[]
  committed: Record<string, number>
  users: any[]
  loaiOptions: string[]
  canEdit: boolean
  role: string
  refetchInventory: () => void
}) {
  const editing = !!editingJob
  const { confirm, confirmNode } = useConfirm()
  const { config } = useSession()
  const ptList = useMemo(() => parsePhuongTienList(config[PHUONG_TIEN_CFG_KEY]), [config])
  const [form, setForm] = useState<JForm>(() => {
    if (!editingJob) return { ...emptyForm(todayVN()), phuong_tien: ptMacDinh(ptList) }
    const { pt, note } = splitGhiChu(editingJob.ghi_chu, ptList)   // bóc nhãn phương tiện khỏi ghi chú
    return {
      ngay: editingJob.ngay || todayVN(), ma_may: editingJob.ma_may || '', id_khach_hang: editingJob.id_khach_hang || '',
      loai_cong_viec: editingJob.loai_cong_viec || '', km: editingJob.km || 0, so_luong: editingJob.so_luong || 1,
      ktv_id: editingJob.ktv_id || '', ktv2_id: editingJob.ktv2_id || '', report: editingJob.report || '',
      ghi_chu: note, phuong_tien: pt || ptMacDinh(ptList), mien_phi: !!editingJob.mien_phi,
      vat_tu: (editingJob.soct_chi_tiet_vat_tu || []).map(v => ({ id: v.id, ma_hang: v.ma_hang, so_luong: String(v.so_luong), don_gia: String(v.don_gia ?? ''), vat: String(v.vat ?? '8'), hoa_don: !!v.hoa_don, da_tra: !!v.da_tra })),
      ten_khach_hang_moi: '', dia_chi_moi: '', model_moi: '', vi_tri_dat_may_moi: '',
    }
  })
  const [submitting, setSubmitting] = useState(false)
  // "Đang giữ" của CHÍNH phiếu đang sửa (chỉ phiếu chưa Hoàn thành mới nằm trong committed) → trừ ra
  // khi tính khả dụng để không báo thiếu nhầm chính phần phiếu này đã giữ chỗ.
  const selfGiu = useMemo(() => {
    const m: Record<string, number> = {}
    if (editingJob && editingJob.ket_qua !== 'Hoàn thành') {
      for (const v of (editingJob.soct_chi_tiet_vat_tu || [])) {
        if ((v as any)?.da_tra) continue
        const ma = String(v.ma_hang || ''); if (!ma) continue
        m[ma] = (m[ma] || 0) + (Number(v.so_luong) || 0)
      }
    }
    return m
  }, [editingJob])
  const lock = useRef(false)
  // PDF import
  const pdfRef = useRef<HTMLInputElement>(null)
  const [pdfImporting, setPdfImporting] = useState(false)
  const [pdfWarnings, setPdfWarnings] = useState<string[]>([])
  const [pdfTenByMa, setPdfTenByMa] = useState<Record<string, string>>({})
  // Pre-check trùng số phiếu (Lớp UX): cảnh báo ngay khi nhập PDF / blur ô số phiếu + chặn lúc Lưu.
  const [reportDup, setReportDup] = useState<ReportDup | null>(null)
  const [reportChecking, setReportChecking] = useState(false)
  // Kiểm tra số phiếu đã tồn tại chưa (bỏ chính phiếu đang sửa). Lỗi mạng -> không chặn ở client
  // (server vẫn chặn cứng bằng unique index/409); chỉ dùng để cảnh báo sớm.
  const runReportCheck = async (val: string): Promise<ReportDup | null> => {
    if (!(val || '').trim()) { setReportDup(null); return null }
    setReportChecking(true)
    try { const dup = await checkReport(val, editing ? editingJob!.id : null); setReportDup(dup); return dup }
    catch { return null }
    finally { setReportChecking(false) }
  }
  const dupLabel = (d: ReportDup) => `phiếu ngày ${fmtDate(d.ngay)}${d.khach ? ` — ${d.khach}` : ''}${d.ma_may ? ` — máy ${d.ma_may}` : ''}${d.ktv ? ` — KTV ${d.ktv}` : ''}${d.ket_qua ? ` — ${d.ket_qua}` : ''}`
  // Giám định (theo dõi trạng thái từng dòng vật tư — Phương án 1 + Cách A)
  const [mayStatus, setMayStatus] = useState<any | null>(null)
  const [gdSelectedIds, setGdSelectedIds] = useState<Set<string>>(() => new Set())
  const [gdManualOverrides, setGdManualOverrides] = useState<Set<string>>(() => new Set())
  const [gdCancelRest, setGdCancelRest] = useState(false)
  const [dongGdKhongVt, setDongGdKhongVt] = useState(false)
  const [confirmGd, setConfirmGd] = useState<{ custId: string; pickedIds: Set<string>; cancelRest: boolean } | null>(null)
  // Mã lạ -> thêm kho
  const [khoAdd, setKhoAdd] = useState<{ items: { ma_hang: string; ten_hang: string }[] } | null>(null)
  const [khoAdding, setKhoAdding] = useState(false)

  // Lịch nghỉ của KTV theo ngày đang chọn trên phiếu (form.ngay):
  // - Nghỉ cả ngày (đã duyệt): loại khỏi dropdown (chỉ giữ lại nếu đang Sửa phiếu đã gán sẵn người đó)
  // - Nghỉ nửa ngày (sáng/chiều) hoặc Chờ duyệt: giữ ở cuối dropdown kèm nhãn cảnh báo
  const [leavesOnDate, setLeavesOnDate] = useState<KtvLeaveLite[]>([])
  useEffect(() => {
    const d = (form.ngay || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { setLeavesOnDate([]); return }
    let alive = true
    fetch(`/api/admin/nghi-phep?ngay=${encodeURIComponent(d)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => {
        if (!alive) return
        const rows = Array.isArray(j?.data) ? (j.data as KtvLeaveLite[]) : []
        setLeavesOnDate(rows)
        if (!editing) {
          setForm((prev) => {
            const b1 = prev.ktv_id && evaluateKtvLeaveOnDate(rows, d, prev.ktv_id).blocked
            const b2 = prev.ktv2_id && evaluateKtvLeaveOnDate(rows, d, prev.ktv2_id).blocked
            if (!b1 && !b2) return prev
            return { ...prev, ktv_id: b1 ? '' : prev.ktv_id, ktv2_id: b2 ? '' : prev.ktv2_id }
          })
        }
      })
      .catch(() => { if (alive) setLeavesOnDate([]) })
    return () => { alive = false }
  }, [form.ngay, editing])

  const techOptions = useMemo(() => {
    const rank = (status: string) =>
      status === 'none' ? 0 : status === 'pending' ? 1 : status === 'approved_half' ? 2 : 3
    return users
      .filter(
        (u) =>
          u.role === 'ktv' &&
          (u.is_active !== false || u.id === form.ktv_id || u.id === form.ktv2_id)
      )
      .map((u) => ({
        user: u,
        leave: evaluateKtvLeaveOnDate(leavesOnDate, form.ngay, u.id),
      }))
      .filter(
        ({ user: u, leave }) =>
          !leave.blocked || u.id === form.ktv_id || u.id === form.ktv2_id
      )
      .sort((a, b) => rank(a.leave.status) - rank(b.leave.status))
  }, [users, leavesOnDate, form.ngay, form.ktv_id, form.ktv2_id])
  const set = <K extends keyof JForm>(k: K, v: JForm[K]) => setForm(prev => ({ ...prev, [k]: v }))

  // Mã máy LÀ CHÍNH.
  const handleMaMayChange = (val: string) => {
    if (val.trim() === '') { setForm(prev => ({ ...prev, ma_may: val })); return }
    const m = customers.find(c => c.ma_may && String(c.ma_may).toLowerCase() === val.trim().toLowerCase())
    if (m) setForm(prev => ({ ...prev, ma_may: val, id_khach_hang: m.id, ten_khach_hang_moi: '', dia_chi_moi: '', model_moi: '', vi_tri_dat_may_moi: '' }))
    else setForm(prev => ({ ...prev, ma_may: val, id_khach_hang: prev.id_khach_hang === 'NEW' ? 'NEW' : '' }))
  }

  // KM = 0 theo luật chung (loại "Hỗ trợ online" / phương tiện có cờ km0 / fallback "CPN").
  // Dùng ghi chú ĐÃ GHÉP nhãn phương tiện để khớp y server.
  const composedGhiChu = composeGhiChu(form.phuong_tien, form.ghi_chu, ptList)
  const kmZero = kmZeroFn(form.loai_cong_viec, composedGhiChu, ptList)
  const kmZeroReason = form.loai_cong_viec?.trim().toLowerCase() === 'hỗ trợ online'
    ? 'Hỗ trợ online'
    : (ptList.find(p => p.ten === form.phuong_tien && p.km0)?.ten || (/cpn/i.test(form.ghi_chu) ? 'CPN' : form.phuong_tien))

  // Autofill km khi chọn khách; điền mã máy theo khách nếu đang trống. KHÔNG autofill km nếu đang thuộc luật km=0.
  // Khi sửa phiếu cũ, bỏ qua lần mount đầu để giữ đúng KM đã lưu trên phiếu (chỉ autofill khi đổi khách).
  const prevCustIdRef = useRef(form.id_khach_hang)
  useEffect(() => {
    if (editing && prevCustIdRef.current === form.id_khach_hang) return
    prevCustIdRef.current = form.id_khach_hang
    if (!form.id_khach_hang || form.id_khach_hang === 'NEW') return
    const c = customers.find(x => x.id === form.id_khach_hang)
    if (c) setForm(prev => ({ ...prev, km: kmZero ? prev.km : (c.km_mac_dinh ?? prev.km), ma_may: prev.ma_may || c.ma_may || '' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.id_khach_hang])

  // Trúng luật km=0 → tự đưa KM về 0 (minh bạch, thấy ngay khi gõ "CPN" / chọn "Hỗ trợ online").
  useEffect(() => {
    if (kmZero && form.km !== 0) set('km', 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kmZero])

  // MF-auto theo mã máy (chỉ tạo mới).
  useEffect(() => {
    if (editing) return
    const mm = form.ma_may.trim()
    const m = mm ? customers.find(c => c.ma_may && String(c.ma_may).toLowerCase() === mm.toLowerCase()) : undefined
    const rental = RENTAL_LOAI_HD.includes(String(m?.loai_hd || '').trim())
    setForm(f => (f.mien_phi === rental ? f : { ...f, mien_phi: rental }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.ma_may, editing])

  // Trạng thái máy (bảo trì/giám định) khi mã máy khớp khách.
  useEffect(() => {
    const mm = form.ma_may.trim()
    const m = mm ? customers.find(c => c.ma_may && String(c.ma_may).toLowerCase() === mm.toLowerCase()) : undefined
    setGdSelectedIds(new Set())
    setGdManualOverrides(new Set())
    setGdCancelRest(false)
    setDongGdKhongVt(false)
    if (!m) { setMayStatus(null); return }
    let alive = true
    fetchMayStatus(m.ma_may).then(d => { if (alive && d) setMayStatus(d) })
    return () => { alive = false }
  }, [form.ma_may, customers])

  const allGdItems = useMemo<GdVtFlat[]>(() => {
    const gds = mayStatus?.giam_dinh || []
    return gds.flatMap((g: any) =>
      (g.soct_giam_dinh_vat_tu || []).map((v: any) => ({
        gdId: String(g.id),
        ngay_giam_dinh: String(g.ngay_giam_dinh || ''),
        ktv_giam_dinh: String(g.ktv_giam_dinh || ''),
        id: String(v.id),
        ma_hang: String(v.ma_hang || ''),
        ten_hang: String(v.soct_kho_hang?.ten_hang || ''),
        so_luong: Number(v.so_luong) || 1,
        trang_thai: (v.trang_thai === 'da_thay' || v.trang_thai === 'khong_thay' ? v.trang_thai : 'cho_thay') as 'cho_thay' | 'da_thay' | 'khong_thay',
        ngay_thay: String(v.ngay_thay || ''),
        so_report: String(v.so_report || ''),
      }))
    )
  }, [mayStatus])

  const pendingGdItems = useMemo(() => allGdItems.filter(it => it.trang_thai === 'cho_thay'), [allGdItems])
  const jobMatCodeSet = useMemo(
    () => new Set(form.vat_tu.filter(v => !v.da_tra && v.ma_hang.trim()).map(v => v.ma_hang.trim().toUpperCase())),
    [form.vat_tu]
  )
  const hasJobMaterials = jobMatCodeSet.size > 0

  // Tự động tick sẵn các dòng BBGĐ trùng mã với bảng vật tư (PDF hoặc nhập tay) — KHÔNG tự thêm dòng vào bảng vật tư
  // và tôn trọng các dòng người dùng đã chủ động tick/bỏ tick bằng tay.
  useEffect(() => {
    const pendingSet = new Set(pendingGdItems.map(it => it.id))
    setGdSelectedIds(prev => {
      const next = new Set<string>()
      for (const id of prev) {
        if (pendingSet.has(id)) next.add(id)
      }
      for (const it of pendingGdItems) {
        if (gdManualOverrides.has(it.id)) continue
        if (jobMatCodeSet.has(it.ma_hang.trim().toUpperCase())) next.add(it.id)
        else next.delete(it.id)
      }
      if (next.size === prev.size && [...next].every(x => prev.has(x))) return prev
      return next
    })
  }, [pendingGdItems, jobMatCodeSet, gdManualOverrides])

  const toggleGdItem = (itemId: string) => {
    setGdManualOverrides(prev => { const n = new Set(prev); n.add(itemId); return n })
    setGdSelectedIds(prev => {
      const n = new Set(prev)
      if (n.has(itemId)) n.delete(itemId)
      else n.add(itemId)
      return n
    })
  }

  const lockedCustomer = form.ma_may.trim() ? customers.find(c => c.ma_may && String(c.ma_may).toLowerCase() === form.ma_may.trim().toLowerCase()) : undefined
  const selected = form.id_khach_hang && form.id_khach_hang !== 'NEW' ? customers.find(c => c.id === form.id_khach_hang) : undefined

  const defaultVatStr = useMemo(() => String(resolveDefaultVat(config, form.ngay)), [config, form.ngay])

  // ===== Vật tư =====
  const setVt = (i: number, field: keyof JForm['vat_tu'][number], value: string | boolean) => setForm(prev => ({ ...prev, vat_tu: prev.vat_tu.map((r, idx) => idx === i ? { ...r, [field]: value } : r) }))
  const addVt = () => setForm(prev => ({ ...prev, vat_tu: [...prev.vat_tu, emptyVatTu(defaultVatStr)] }))
  const rmVt = (i: number) => setForm(prev => ({ ...prev, vat_tu: prev.vat_tu.filter((_, idx) => idx !== i) }))
  const unknownMa = () => {
    const seen = new Set<string>(); const out: string[] = []
    for (const v of form.vat_tu) { if (v.da_tra) continue; const ma = String(v.ma_hang || '').trim(); if (!ma || seen.has(ma)) continue; seen.add(ma); if (!inventory.find(i => i.ma_hang === ma)) out.push(ma) }
    return out
  }

  // Cách A: chỉ dùng khi bảng vật tư bên dưới ĐANG TRỐNG (1% ca gõ tay không qua PDF)
  const handleCopyGdToJob = () => {
    const targets = gdSelectedIds.size > 0
      ? pendingGdItems.filter(it => gdSelectedIds.has(it.id))
      : pendingGdItems
    if (targets.length === 0) { notify('error', 'Không có vật tư giám định chờ thay để chép.'); return }
    const existing = new Set(form.vat_tu.filter(v => v.ma_hang.trim()).map(v => v.ma_hang.trim().toUpperCase()))
    const toAdd = targets
      .filter(it => !existing.has(it.ma_hang.trim().toUpperCase()))
      .map(it => ({ ma_hang: it.ma_hang, so_luong: String(it.so_luong), don_gia: '', vat: defaultVatStr, hoa_don: false }))
    if (toAdd.length === 0) { notify('error', 'Các mã vật tư đã có sẵn trong bảng bên dưới.'); return }
    setForm(prev => ({ ...prev, vat_tu: [...prev.vat_tu.filter(v => v.ma_hang.trim()), ...toAdd] }))
    setGdSelectedIds(prev => {
      const n = new Set(prev)
      for (const it of targets) n.add(it.id)
      return n
    })
    notify('success', `Đã chép ${toAdd.length} vật tư giám định vào bảng vật tư.`)
  }

  const handleImportPdf = async (file: File) => {
    setPdfImporting(true); setPdfWarnings([])
    try {
      const p = await importPdf(file)
      const warns: string[] = []
      const ma_may = (p.ma_may || '').trim()
      const matched = ma_may ? customers.find(c => c.ma_may && String(c.ma_may).toLowerCase() === ma_may.toLowerCase()) : undefined
      let loai = form.loai_cong_viec
      if (p.loai_mapped && loaiOptions.includes(p.loai_mapped)) loai = p.loai_mapped
      else if (p.loai_goc) warns.push(`Không nhận diện được loại việc từ "${p.loai_goc}" — hãy chọn tay.`)
      const vat_tu = (p.vat_tu || []).map((v: any) => ({ ma_hang: String(v.ma_hang || ''), so_luong: String(v.so_luong || 1), don_gia: String(v.don_gia ?? ''), vat: defaultVatStr, hoa_don: false }))
      const tenByMa: Record<string, string> = {}
      for (const v of (p.vat_tu || [])) if (v.ma_hang) tenByMa[String(v.ma_hang)] = v.ten_hang || ''
      setPdfTenByMa(tenByMa)
      setForm(prev => ({ ...prev, ma_may, loai_cong_viec: loai, report: p.so_phieu || prev.report, vat_tu,
        ...(matched ? { id_khach_hang: matched.id, ten_khach_hang_moi: '', dia_chi_moi: '', model_moi: '' } : { id_khach_hang: 'NEW', ten_khach_hang_moi: p.khach_ten || '', dia_chi_moi: p.dia_chi || '', model_moi: p.model || '' }) }))
      if (!ma_may) warns.push('Phiếu không có mã máy — hãy nhập/chọn khách hàng.')
      else if (!matched) warns.push(`Mã máy "${ma_may}" chưa có trong hệ thống — đã điền sẵn khách mới từ phiếu (kiểm tra kỹ), hoặc xóa mã máy để chọn khách có sẵn.`)
      const unknown = (p.vat_tu || []).map((v: any) => String(v.ma_hang)).filter((ma: string, i: number, a: string[]) => ma && a.indexOf(ma) === i && !inventory.find(x => x.ma_hang === ma))
      if (unknown.length) warns.push(role === 'admin' ? `Mã hàng chưa có trong kho: ${unknown.join(', ')}. Khi bấm Lưu sẽ hiện nút "Thêm vào kho".` : `Mã hàng chưa có trong kho: ${unknown.join(', ')}. Cần ADMIN thêm vào kho trước khi lưu được phiếu.`)
      // Cảnh báo TRÙNG SỐ PHIẾU ngay khi đọc PDF (đưa lên đầu, tô đỏ nhờ cụm "đã tồn tại").
      if (p.so_phieu) {
        const dup = await runReportCheck(p.so_phieu)
        if (dup) warns.unshift(`Số phiếu "${dup.report}" đã tồn tại — KHÔNG thể lưu trùng (${dupLabel(dup)}). Hãy sửa số phiếu hoặc mở phiếu cũ.`)
      } else setReportDup(null)
      setPdfWarnings(warns)
      notify('success', `Đã đọc phiếu ${p.so_phieu || ''} — ${vat_tu.length} vật tư. Vui lòng rà soát trước khi lưu.`)
    } catch (e: any) { notify('error', e?.message || 'Lỗi đọc phiếu PDF') }
    finally { setPdfImporting(false); if (pdfRef.current) pdfRef.current.value = '' }
  }

  // ===== Lưu =====
  const executeSave = async (pickedGdIds: Set<string>, cancelRest: boolean, closeEmptyGd: boolean, custId: string) => {
    try {
      // Ghép nhãn [Phương tiện] vào ĐẦU ghi chú trước khi lưu (để KTV đọc trên Telegram).
      const formToSave = { ...form, ghi_chu: composeGhiChu(form.phuong_tien, form.ghi_chu, ptList) }
      await saveJob(formToSave, custId, editing ? editingJob!.id : null)

      let gdNote = ''
      const gds = mayStatus?.giam_dinh || []
      if (gds.length > 0) {
        if (pickedGdIds.size > 0) {
          const rpt = form.report.trim()
          const byGd = new Map<string, GiamDinhItemUpdate[]>()
          const touchedGdIds = new Set<string>()
          for (const it of pendingGdItems) {
            if (pickedGdIds.has(it.id)) touchedGdIds.add(it.gdId)
          }
          for (const it of pendingGdItems) {
            if (!touchedGdIds.has(it.gdId)) continue
            if (pickedGdIds.has(it.id)) {
              if (!byGd.has(it.gdId)) byGd.set(it.gdId, [])
              byGd.get(it.gdId)!.push({ id: it.id, trang_thai: 'da_thay', ngay_thay: form.ngay, so_report: rpt })
            } else if (cancelRest) {
              if (!byGd.has(it.gdId)) byGd.set(it.gdId, [])
              byGd.get(it.gdId)!.push({ id: it.id, trang_thai: 'khong_thay' })
            }
          }
          const summaries = await Promise.all(
            Array.from(byGd.entries()).map(([gdId, updates]) => updateGiamDinhItems(gdId, updates))
          )
          const closedCount = summaries.filter(s => s?.closed).length
          const remainCount = summaries.reduce((acc, s) => acc + (s?.pending || 0), 0)
          if (remainCount === 0 && closedCount > 0) {
            gdNote = ' · Đã đóng hoàn tất BBGĐ.'
          } else if (remainCount > 0) {
            gdNote = ` · BBGĐ đã ghi nhận ${pickedGdIds.size} vật tư (còn ${remainCount} món chờ thay).`
          }
        } else if (closeEmptyGd && allGdItems.length === 0) {
          await Promise.all(gds.map((g: any) => closeGiamDinh(g.id, form.ngay, form.report.trim())))
          gdNote = ' · Đã đóng BBGĐ.'
        }
      }

      onSaved(`${editing ? 'Đã cập nhật công việc' : 'Tạo và giao công việc thành công'}${gdNote || '.'}`)
    } catch (e: any) { notify('error', e?.message || 'Lỗi lưu phiếu.') }
    finally { lock.current = false; setSubmitting(false) }
  }

  const normalizeJobSnap = (f: JForm) => ({
    ngay: normDirtyText(f.ngay),
    ma_may: normDirtyText(f.ma_may),
    id_khach_hang: normDirtyText(f.id_khach_hang),
    loai_cong_viec: normDirtyText(f.loai_cong_viec),
    km: normDirtyNumber(f.km, 0),
    so_luong: normDirtyNumber(f.so_luong, 1, { integer: true }),
    ktv_id: normDirtyText(f.ktv_id),
    ktv2_id: normDirtyText(f.ktv2_id),
    report: normDirtyText(f.report),
    ghi_chu: normDirtyText(f.ghi_chu),
    phuong_tien: normDirtyText(f.phuong_tien),
    mien_phi: Boolean(f.mien_phi),
    ten_khach_hang_moi: normDirtyText(f.ten_khach_hang_moi),
    dia_chi_moi: normDirtyText(f.dia_chi_moi),
    model_moi: normDirtyText(f.model_moi),
    vi_tri_dat_may_moi: normDirtyText(f.vi_tri_dat_may_moi),
    vat_tu: f.vat_tu
      .filter(v => normDirtyText(v.ma_hang))
      .map(v => ({
        ma_hang: normDirtyText(v.ma_hang),
        so_luong: normDirtyNumber(v.so_luong, 1),
        don_gia: normDirtyText(v.don_gia),
        vat: normDirtyText(v.vat),
        hoa_don: Boolean(v.hoa_don),
        da_tra: Boolean(v.da_tra),
      })),
  })
  const [initialJobSnap] = useState(() => normalizeJobSnap(form))
  const hasGdAction = gdSelectedIds.size > 0 || dongGdKhongVt
  const hasFormDiff = !isSameDirtyValue(initialJobSnap, normalizeJobSnap(form))
  const isJobDirty = !editing || hasGdAction || hasFormDiff

  const requestClose = async () => {
    if (submitting) return
    if (hasFormDiff || (editing && hasGdAction)) {
      const ok = await confirm(
        'Phiếu giao việc đang có thay đổi chưa lưu.\n\nBạn chắc chắn muốn đóng và bỏ các nội dung vừa nhập?',
        { confirmLabel: 'Đóng bỏ thay đổi', danger: true },
      )
      if (!ok) return
    }
    onClose()
  }

  const save = async () => {
    if (lock.current) return
    if (editing && !isJobDirty) return
    const loai = form.loai_cong_viec.trim()
    // Validate khách.
    let custId = form.id_khach_hang
    if (custId === 'NEW') {
      if (!form.ten_khach_hang_moi || !form.dia_chi_moi) return notify('error', 'Nhập Tên khách hàng và Địa chỉ mới.')
      if (!form.ma_may.trim()) return notify('error', 'Nhập Mã máy cho khách hàng mới.')
    } else if (!custId) {
      return notify('error', 'Vui lòng chọn khách hàng (gõ mã máy hoặc chọn từ danh sách).')
    }
    if (!loai) return notify('error', 'Vui lòng chọn Loại công việc.')
    if (loai === 'Khác' && !form.ghi_chu.trim()) return notify('error', 'Loại việc "Khác" bắt buộc nhập Ghi chú.')
    if (LOAI_CV_CAN_VAT_TU.includes(loai)) {
      if (!form.report.trim()) return notify('error', `"${loai}" bắt buộc có Số phiếu.`)
      if (!form.vat_tu.some(v => v.ma_hang.trim())) return notify('error', `"${loai}" bắt buộc có ít nhất 1 vật tư.`)
    }
    if ((gdSelectedIds.size > 0 || dongGdKhongVt) && !form.report.trim()) {
      return notify('error', 'Cần điền Số phiếu để đánh dấu đã thay vật tư giám định.')
    }
    // CHẶN TRÙNG SỐ PHIẾU — kiểm TRƯỚC khi tạo khách (tránh tạo khách mồ côi) + báo rõ phiếu đang tồn.
    // Server vẫn là chốt chặn cứng (unique index/409); đây là cảnh báo sớm, thân thiện.
    if (form.report.trim()) {
      const dup = await runReportCheck(form.report)
      if (dup) return notify('error', `Số phiếu "${dup.report}" đã tồn tại — không thể lưu trùng (${dupLabel(dup)}).`)
    }
    // Mã lạ.
    const unknown = unknownMa()
    if (unknown.length > 0) {
      if (role !== 'admin') return notify('error', `Cần ADMIN thêm mã hàng vào kho trước khi lưu: ${unknown.join(', ')}`)
      setKhoAdd({ items: unknown.map(ma => ({ ma_hang: ma, ten_hang: pdfTenByMa[ma] || '' })) })
      return
    }

    lock.current = true; setSubmitting(true)
    try {
      if (custId === 'NEW') custId = await createCustomer(form)
    } catch (e: any) { lock.current = false; setSubmitting(false); return notify('error', e?.message || 'Không tạo được khách hàng') }

    // Có vật tư giám định đang chờ thay nhưng chưa tick món nào -> hỏi nhanh 1 lần (cho tick ngay tại popup hoặc bỏ qua).
    if (pendingGdItems.length > 0 && gdSelectedIds.size === 0) {
      setConfirmGd({ custId, pickedIds: new Set(), cancelRest: false })
      return
    }
    // Biên bản giám định không có danh sách vật tư (cũ) mà chưa tick đóng -> hỏi nhanh.
    if (pendingGdItems.length === 0 && (mayStatus?.giam_dinh?.length || 0) > 0 && allGdItems.length === 0 && !dongGdKhongVt) {
      setConfirmGd({ custId, pickedIds: new Set(), cancelRest: false })
      return
    }
    executeSave(gdSelectedIds, gdCancelRest, dongGdKhongVt, custId)
  }

  const runKhoAdd = async () => {
    if (!khoAdd) return
    if (khoAdd.items.some(it => !it.ten_hang.trim())) { notify('error', 'Vui lòng nhập tên cho tất cả mã hàng.'); return }
    setKhoAdding(true)
    try {
      for (const it of khoAdd.items) await addKhoItem(it.ma_hang, it.ten_hang.trim())
      refetchInventory()
      setKhoAdd(null)
      notify('success', 'Đã thêm mã hàng vào kho. Bấm "Lưu công việc" lại để lưu phiếu.')
    } catch (e: any) { notify('error', e?.message || 'Lỗi thêm mã vào kho') }
    finally { setKhoAdding(false) }
  }

  const lbl = 'text-sm font-medium text-slate-700'
  const inp = 'w-full h-10 px-3 rounded-md border border-slate-200 text-sm focus:border-blue-500 outline-none bg-white'
  const ghiChuBatBuoc = form.loai_cong_viec.trim() === 'Khác'
  const hdLocked = editing && (
    ['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán'].includes(editingJob?.trang_thai_hd || '') ||
    !!editingJob?.so_hoa_don ||
    !!editingJob?.minvoice_luc
  )
  const hdLockLabel = editingJob?.so_hoa_don
    ? `HĐ ${editingJob.so_hoa_don}`
    : editingJob?.trang_thai_hd === 'Chờ xuất HĐ'
      ? 'Cột 1 · Chờ lên hóa đơn'
      : editingJob?.trang_thai_hd || 'Đã đóng dấu M-Invoice'

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-6xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="p-6 border-b border-slate-100 flex justify-between items-center sticky top-0 bg-white z-10">
          <h2 className="text-xl font-semibold text-slate-800">{editing ? 'Sửa công việc' : 'Giao công việc mới'}</h2>
          <button onClick={requestClose} className="text-slate-400 hover:text-slate-600"><X className="w-6 h-6" /></button>
        </div>

        {editing && !canEdit && <div className="mx-5 mt-3 px-3 py-2 rounded-md bg-amber-50 border border-amber-200 t2 text-amber-800">KTV đã bắt đầu việc — chỉ admin mới sửa được phiếu này.</div>}
        {hdLocked && (
          <div className="mx-5 mt-3 px-3.5 py-2.5 rounded-md bg-amber-50 border border-amber-200 t2 text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Phiếu đã lên Kanban ({hdLockLabel})</span> — chỉ sửa được thông tin chung (ngày, KTV, phương tiện, KM, ghi chú). Phần <b>Vật tư, Đơn giá &amp; Miễn phí (MF)</b> đã khóa; muốn sửa vui lòng thao tác tại Trợ thủ hóa đơn hoặc <b>Thu hồi HĐ</b> về Công nợ ở Kanban trước.
            </div>
          </div>
        )}

        <div className="p-6 space-y-6">
          {/* Nhập từ PDF (chỉ tạo mới) */}
          {!editing && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="text-sm text-slate-700"><b>Nhập từ file PDF</b> <span className="text-slate-500">— đọc phiếu công tác để điền sẵn khách, số phiếu, vật tư. Luôn kiểm tra lại trước khi lưu.</span></div>
                <input ref={pdfRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) handleImportPdf(f) }} />
                <Button type="button" variant="outline" size="sm" disabled={pdfImporting} onClick={() => pdfRef.current?.click()} className="h-9 gap-2 border-blue-300 text-blue-700 hover:bg-blue-100 shrink-0">{pdfImporting ? 'Đang đọc...' : '📄 Chọn file PDF'}</Button>
              </div>
              {pdfWarnings.length > 0 && <ul className="mt-2 space-y-1 text-xs list-disc pl-5">{pdfWarnings.map((w, i) => <li key={i} className={w.includes('đã tồn tại') ? 'text-red-600 font-bold' : 'text-amber-800'}>{w}</li>)}</ul>}
            </div>
          )}

          {/* Ngày · KTV chính · KTV kèm */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            <div className="space-y-1.5 lg:col-span-1"><label className={lbl}>Ngày</label><DateField value={form.ngay} onChange={v => set('ngay', v)} heightClass="h-10" className="w-full" /></div>
            <div className="space-y-1.5 lg:col-span-2"><label className={lbl}>Kỹ thuật viên (chính)</label>
              <select className={inp} value={form.ktv_id} onChange={e => { const v = e.target.value; setForm(p => ({ ...p, ktv_id: v, ktv2_id: p.ktv2_id === v ? '' : p.ktv2_id })) }}>
                <option value="">-- Chưa giao --</option>
                {techOptions.map(({ user: u, leave }) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}{u.is_active === false ? ' (Ngừng)' : ''}{leave.label ? ` (${leave.label})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 lg:col-span-2"><label className={lbl}>Kỹ thuật viên (kèm)</label>
              <select className={inp} value={form.ktv2_id} onChange={e => set('ktv2_id', e.target.value)}>
                <option value="">— Không —</option>
                {techOptions.filter(({ user: u }) => u.id !== form.ktv_id).map(({ user: u, leave }) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}{u.is_active === false ? ' (Ngừng)' : ''}{leave.label ? ` (${leave.label})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Mã máy · Khách hàng */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            <div className="space-y-1.5 lg:col-span-1"><label className={lbl}>Mã máy <span className="text-amber-500 font-normal text-xs italic">(Gõ mã để điền KH)</span></label><input className={inp} placeholder="VD: 35953" value={form.ma_may} onChange={e => handleMaMayChange(e.target.value)} /></div>
            <div className="space-y-1.5 lg:col-span-4">
              <label className={lbl}>Khách hàng <span className="text-red-500">*</span>{lockedCustomer && <span className="text-slate-400 font-normal text-xs italic ml-1">(khóa theo mã máy)</span>}</label>
              {lockedCustomer
                ? <div className="w-full h-10 px-3 rounded-md border border-slate-200 bg-slate-100 text-slate-600 text-sm flex items-center cursor-not-allowed" title="Khách hàng được xác định theo mã máy. Sửa/xóa mã máy để chọn khách khác."><span className="truncate">{lockedCustomer.ten_khach_hang}{lockedCustomer.ma_may ? ` — ${lockedCustomer.ma_may}` : ''}</span></div>
                : <CustomerCombobox customers={customers} value={form.id_khach_hang === 'NEW' ? '' : form.id_khach_hang} onPick={id => set('id_khach_hang', id)} onCreateNew={() => set('id_khach_hang', 'NEW')} />}
              {selected && (selected.model || selected.vi_tri_dat_may || selected.dia_chi) && (
                <div className="flex flex-wrap gap-2 text-xs pt-1">
                  {selected.model && <span className="text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-blue-200">Model: <b>{selected.model}</b></span>}
                  {(selected.vi_tri_dat_may || selected.dia_chi) && <span className="inline-flex items-center gap-1 text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full text-[11px] font-medium border border-blue-200 max-w-full"><MapPin className="w-3 h-3 shrink-0" /><b className="truncate">{selected.vi_tri_dat_may || selected.dia_chi}</b></span>}
                </div>
              )}
            </div>
            {form.id_khach_hang === 'NEW' && (
              <div className="lg:col-span-5 grid grid-cols-1 md:grid-cols-3 gap-4 bg-blue-50/50 p-4 rounded-lg border border-blue-100">
                <div className="space-y-1.5"><label className={lbl}>Tên Khách Hàng mới <span className="text-red-500">*</span></label><input className={inp} placeholder="Nhập tên khách hàng" value={form.ten_khach_hang_moi} onChange={e => set('ten_khach_hang_moi', e.target.value)} /></div>
                <div className="space-y-1.5"><label className={lbl}>Địa chỉ mới <span className="text-red-500">*</span></label><input className={inp} placeholder="VD: 2 Hoàng Văn Thụ, Ba Đình, Hà Nội" value={form.dia_chi_moi} onChange={e => set('dia_chi_moi', e.target.value)} /></div>
                <div className="space-y-1.5"><label className={lbl}>Model máy</label><input className={inp} placeholder="VD: bizhub 950i" value={form.model_moi} onChange={e => set('model_moi', e.target.value)} /></div>
                <div className="space-y-1.5 md:col-span-2"><label className={`${lbl} flex items-center gap-1`}><MapPin className="w-3.5 h-3.5 text-blue-500" /> Nơi đặt máy <span className="font-normal text-slate-400 text-xs">(để trống nếu trùng địa chỉ hóa đơn)</span></label><input className={inp} placeholder="VD: Tầng 3, chi nhánh Nội Bài" value={form.vi_tri_dat_may_moi} onChange={e => set('vi_tri_dat_may_moi', e.target.value)} /></div>
              </div>
            )}
          </div>

          {/* Phù hiệu trạng thái máy + panel giám định */}
          {lockedCustomer && (() => {
            const matched = lockedCustomer
            const hd = loaiHdBadge(matched.loai_hd, matched.ngay_het_han_hdbt)
            const gd = mayStatus?.giam_dinh || []
            const doneCount = allGdItems.length - pendingGdItems.length
            const selectedCount = gdSelectedIds.size
            const isPartial = selectedCount > 0 && selectedCount < pendingGdItems.length
            const isFull = selectedCount > 0 && selectedCount === pendingGdItems.length
            const pill = 'px-2.5 py-0.5 rounded-full text-[11px] font-medium border'
            return (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {LOAI_HD_BAO_TRI.includes(String(matched.loai_hd || '').trim()) && mayStatus && (
                    nghiBaoTri(matched, mayStatus.thang_nam)
                      ? <span className={`${pill} bg-slate-100 text-slate-600 border-slate-200`}>Tạm dừng bảo trì (từ {fmtThang(matched.tam_dung_tu_thang || matched.tam_hoan_cum_tu_thang)})</span>
                      : mayStatus.bao_tri_thang
                        ? <span className={`${pill} bg-emerald-50 text-emerald-700 border-emerald-200`}>✓ Đã bảo trì T{mayStatus.thang_nam.split('-')[1]}</span>
                        : coBaoTriThang(matched.thang_bao_tri, parseInt(mayStatus.thang_nam.split('-')[1], 10))
                          ? <span className={`${pill} bg-amber-50 text-amber-700 border-amber-200`}>Chưa bảo trì tháng này</span>
                          : <span className={`${pill} bg-slate-100 text-slate-600 border-slate-200`}>Tháng này không theo lịch bảo trì ({moTaLichBaoTri(matched.thang_bao_tri)})</span>
                  )}
                  <span className={`${pill} ${hd.cls}`}>{hd.text}</span>
                  {gd.length > 0 && (
                    <span className={`${pill} bg-red-50 text-red-700 border-red-200`}>
                      {allGdItems.length > 0
                        ? (doneCount > 0
                            ? `Giám định: còn ${pendingGdItems.length}/${allGdItems.length} vật tư chờ thay`
                            : `Giám định: ${pendingGdItems.length} vật tư chờ thay`)
                        : `Giám định: ${gd.length} biên bản chờ thay`}
                    </span>
                  )}
                </div>

                {gd.length > 0 && (
                  <div className="border border-rose-200 bg-rose-50/40 rounded-xl p-3.5 space-y-2.5">
                    <div className="flex justify-between items-start flex-wrap gap-2">
                      <div className="space-y-0.5">
                        <div className="text-xs font-semibold text-rose-700">
                          Vật tư giám định đề xuất thay
                          {gd.length === 1 && gd[0]?.ngay_giam_dinh && (
                            <span className="font-normal text-rose-600/80">
                              {' '}(BBGĐ {fmtDate(gd[0].ngay_giam_dinh)}{gd[0].ktv_giam_dinh ? ` · ${gd[0].ktv_giam_dinh}` : ''})
                            </span>
                          )}
                        </div>
                        {allGdItems.length > 0 && (
                          <div className="text-[11px] text-slate-500">
                            Tick món phiếu này đang thay để tự động cập nhật BBGĐ khi lưu (trùng mã tự tick sẵn, không chèn trùng xuống bảng vật tư).
                          </div>
                        )}
                      </div>
                      {/* Cách A: CHỈ hiện nút chép vào bảng vật tư khi bảng vật tư bên dưới ĐANG TRỐNG */}
                      {!hasJobMaterials && pendingGdItems.length > 0 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleCopyGdToJob}
                          className="h-8 text-xs border-rose-200 text-rose-700 hover:bg-rose-50 shrink-0"
                        >
                          + Chép mục đã tick vào bảng vật tư
                        </Button>
                      )}
                    </div>

                    {allGdItems.length > 0 ? (
                      <>
                        <div className="space-y-1.5">
                          {allGdItems.map((v) => {
                            const isPending = v.trang_thai === 'cho_thay'
                            const isChecked = gdSelectedIds.has(v.id)
                            const exactMatch = jobMatCodeSet.has(v.ma_hang.trim().toUpperCase())
                            return (
                              <label
                                key={v.id}
                                className={[
                                  'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition',
                                  !isPending
                                    ? 'border-slate-200 bg-slate-50/80 opacity-70 cursor-default'
                                    : isChecked
                                      ? 'border-emerald-300 bg-emerald-50/70 cursor-pointer'
                                      : 'border-slate-200 bg-white hover:border-rose-300 cursor-pointer',
                                ].join(' ')}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {isPending ? (
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => toggleGdItem(v.id)}
                                      className="w-4 h-4 accent-emerald-600 shrink-0 cursor-pointer"
                                    />
                                  ) : (
                                    <span className={v.trang_thai === 'da_thay' ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
                                      {v.trang_thai === 'da_thay' ? <Check className="w-3.5 h-3.5" /> : '✕'}
                                    </span>
                                  )}
                                  <span className={!isPending ? 'line-through text-slate-400' : 'text-slate-800'}>
                                    <span className="font-mono font-medium">{v.ma_hang}</span>{' '}
                                    {v.ten_hang}
                                    <span className="text-slate-400"> ×{v.so_luong}</span>
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {!isPending ? (
                                    v.trang_thai === 'da_thay' ? (
                                      <span className={`${pill} bg-emerald-50 text-emerald-700 border-emerald-200`}>
                                        Đã thay{v.so_report ? ` · Phiếu ${v.so_report}` : ''}
                                      </span>
                                    ) : (
                                      <span className={`${pill} bg-slate-100 text-slate-500 border-slate-200`}>
                                        Khách không thay
                                      </span>
                                    )
                                  ) : isChecked && exactMatch ? (
                                    <span className={`${pill} bg-blue-50 text-blue-700 border-blue-200`}>Khớp mã</span>
                                  ) : isChecked ? (
                                    <span className={`${pill} bg-emerald-50 text-emerald-700 border-emerald-200`}>Sẽ đánh dấu Đã thay</span>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">Chờ thay</span>
                                  )}
                                </div>
                              </label>
                            )
                          })}
                        </div>

                        {isPartial && (
                          <div className="pt-2 border-t border-rose-200/70 flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={gdCancelRest}
                                onChange={e => setGdCancelRest(e.target.checked)}
                                className="w-4 h-4 accent-amber-600 cursor-pointer"
                              />
                              <span>
                                <strong className="font-semibold">Đóng luôn phần còn lại</strong>{' '}
                                <span className="text-slate-500">(đánh dấu các món chưa tick là Khách không thay)</span>
                              </span>
                            </label>
                            <span
                              className={`${pill} ${
                                gdCancelRest
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {gdCancelRest
                                ? 'Khi lưu → Đóng hẳn BBGĐ'
                                : `Khi lưu → Giữ mở (còn ${pendingGdItems.length - selectedCount} món)`}
                            </span>
                          </div>
                        )}

                        {isFull && (
                          <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-500">Đã chọn đủ tất cả vật tư chờ thay còn lại.</span>
                            <span className={`${pill} bg-emerald-50 text-emerald-700 border-emerald-200`}>
                              Khi lưu → Tự động đóng hoàn tất BBGĐ
                            </span>
                          </div>
                        )}
                      </>
                    ) : (
                      <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={dongGdKhongVt}
                          onChange={e => setDongGdKhongVt(e.target.checked)}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        Đóng giám định (đã thay) khi lưu việc — dùng Số phiếu bên dưới
                      </label>
                    )}
                  </div>
                )}
              </div>
            )
          })()}

          {/* Loại · SL · Số phiếu · Phương tiện · KM */}
          <div className="grid grid-cols-2 md:grid-cols-12 gap-4">
            <div className="space-y-1.5 col-span-2 md:col-span-3"><label className={lbl}>Loại công việc <span className="text-red-500">*</span></label>
              <select className={inp} value={form.loai_cong_viec} onChange={e => set('loai_cong_viec', e.target.value)}>
                <option value="" disabled>— Chọn loại việc —</option>
                {form.loai_cong_viec && !loaiOptions.includes(form.loai_cong_viec) && <option value={form.loai_cong_viec}>{form.loai_cong_viec} (không còn trong danh mục)</option>}
                {loaiOptions.map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
            <div className="space-y-1.5 col-span-1 md:col-span-1"><label className={lbl}>Số lượng</label><input type="number" min={1} className={inp} value={form.so_luong} onChange={e => set('so_luong', parseInt(e.target.value) || 1)} /></div>
            <div className="space-y-1.5 col-span-2 md:col-span-3"><label className={lbl}>Số phiếu (Report)</label>
              <input className={`${inp} ${reportDup ? 'border-red-400 ring-1 ring-red-300' : ''}`} placeholder="VD: 958102" value={form.report}
                onChange={e => { set('report', e.target.value); if (reportDup) setReportDup(null) }}
                onBlur={e => runReportCheck(e.target.value)} />
              {reportChecking && <div className="text-[11px] text-slate-500">Đang kiểm tra số phiếu…</div>}
              {reportDup && <div className="text-[11px] text-red-600 font-bold">⚠️ Số phiếu "{reportDup.report}" đã tồn tại — không thể lưu trùng ({dupLabel(reportDup)}).</div>}
            </div>
            <div className="space-y-1.5 col-span-1 md:col-span-3"><label className={lbl}>Phương tiện</label>
              <select className={inp} value={form.phuong_tien} onChange={e => set('phuong_tien', e.target.value)}>
                {form.phuong_tien && !ptList.some(p => p.ten === form.phuong_tien) && <option value={form.phuong_tien}>{form.phuong_tien}</option>}
                {ptList.map(p => <option key={p.ten} value={p.ten}>{p.ten}{p.km0 ? ' (0 km)' : ''}</option>)}
              </select>
            </div>
            <div className="space-y-1.5 col-span-1 md:col-span-2"><label className={lbl}>Khoảng cách (KM)</label>
              <input type="number" step="0.1" min={0} disabled={kmZero} title={kmZero ? `${kmZeroReason} — không tính km` : undefined} className={`${inp} ${kmZero ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}`} value={form.km} onChange={e => set('km', parseFloat(e.target.value) || 0)} />
              {kmZero && <p className="t3 text-amber-600">{kmZeroReason} — không tính km</p>}
            </div>
          </div>

          {/* Hình thức xuất */}
          <div className="flex items-center gap-3 flex-wrap">
            <label className={lbl}>Hình thức xuất vật tư:</label>
            <div className={`inline-flex rounded-md border border-slate-300 overflow-hidden ${hdLocked ? 'opacity-60' : ''}`}>
              <button type="button" disabled={hdLocked} onClick={() => !hdLocked && set('mien_phi', false)} className={`px-3 h-9 text-sm transition ${!form.mien_phi ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'} ${hdLocked ? 'cursor-not-allowed' : ''}`}>Có phí</button>
              <button type="button" disabled={hdLocked} onClick={() => !hdLocked && set('mien_phi', true)} className={`px-3 h-9 text-sm transition border-l border-slate-300 ${form.mien_phi ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'} ${hdLocked ? 'cursor-not-allowed' : ''}`}>Miễn phí (MF)</button>
            </div>
            {form.mien_phi && <span className="text-xs text-emerald-600">Phiếu <b>MF</b> không vào Công nợ / Kanban — chỉ theo dõi ở Sổ công tác.</span>}
          </div>

          {/* Vật tư */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex justify-between items-center">
              <h3 className="text-sm font-semibold text-slate-700">Vật tư / Linh kiện thay thế</h3>
              {hdLocked ? (
                <span className="t3 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">Đã khóa theo Kanban</span>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={addVt} className="h-8 text-xs gap-1"><Plus className="w-3 h-3" /> Thêm vật tư</Button>
              )}
            </div>
            <div className="p-4 space-y-3 bg-white">
              {form.vat_tu.length === 0 ? <p className="text-sm text-slate-400 italic text-center py-2">Chưa có vật tư nào được chọn.</p> : form.vat_tu.map((vt, index) => {
                const selectedItem = inventory.find(i => i.ma_hang === vt.ma_hang)
                if (vt.da_tra) {
                  return (
                    <div key={vt.id || index} className="bg-slate-50 px-3 py-2 rounded-md border border-slate-200 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-semibold line-through">{vt.ma_hang}</span>
                        {selectedItem?.ten_hang && <span className="ml-1.5 line-through">{selectedItem.ten_hang}</span>}
                        <span className="ml-2">· SL: {vt.so_luong}</span>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-medium shrink-0">↩ Đã trả kho (khóa)</span>
                    </div>
                  )
                }
                const sl = parseInt(vt.so_luong) || 0
                const dg = parseFloat(vt.don_gia) || 0
                const thanhTien = dg * sl
                return (
                  <div key={vt.id || index} className="bg-slate-50 p-3 rounded-md border border-slate-100 space-y-2">
                    <div className="flex gap-2 items-end">
                      <div className="flex-1 min-w-0"><label className="text-xs font-medium text-slate-500 mb-1 block">Mã hàng hóa (Kho)</label><MaterialCombobox inventory={inventory} value={vt.ma_hang} onChange={v => setVt(index, 'ma_hang', v)} committed={committed} disabled={hdLocked} /></div>
                      <div className="w-16 shrink-0"><label className="text-xs font-medium text-slate-500 mb-1 block">SL</label><input type="number" min={1} disabled={hdLocked} className={`w-full h-9 px-2 text-sm rounded-md border border-slate-200 outline-none focus:border-blue-500 ${hdLocked ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white'}`} value={vt.so_luong} onChange={e => setVt(index, 'so_luong', e.target.value)} /></div>
                      <div className="w-32 shrink-0"><label className="text-xs font-medium text-slate-500 mb-1 block">Đơn giá</label><MoneyInput value={vt.don_gia} maxDecimals={INVOICE_MAX_DECIMALS} disabled={hdLocked} onChange={v => setVt(index, 'don_gia', v)} /></div>
                      <div className="w-20 shrink-0"><label className="text-xs font-medium text-slate-500 mb-1 block">VAT %</label><input type="number" min={0} step="0.1" disabled={hdLocked} placeholder="0" className={`w-full h-9 px-2 text-sm rounded-md border border-slate-200 outline-none focus:border-blue-500 ${hdLocked ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white'}`} value={vt.vat} onChange={e => setVt(index, 'vat', e.target.value)} /></div>
                      <div className="w-32 shrink-0"><label className="text-xs font-medium text-slate-500 mb-1 block">Thành tiền</label><div className="h-9 flex items-center justify-end px-2 rounded-md border border-slate-200 bg-slate-100 text-sm font-semibold text-slate-700 whitespace-nowrap overflow-hidden">{Math.round(thanhTien).toLocaleString('vi-VN')} đ</div></div>
                      <label className={`shrink-0 flex items-center gap-1.5 h-9 select-none ${hdLocked ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}><input type="checkbox" disabled={hdLocked} checked={vt.hoa_don} onChange={e => setVt(index, 'hoa_don', e.target.checked)} className="w-4 h-4 accent-blue-600" /><span className="text-xs font-medium text-slate-600">HĐ</span></label>
                      {!hdLocked && <button type="button" onClick={() => rmVt(index)} className="text-slate-400 hover:text-red-500 p-2 shrink-0 h-9 flex items-center"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                    {selectedItem && (() => {
                      const giu = Math.max(0, (committed[selectedItem.ma_hang] || 0) - (selfGiu[selectedItem.ma_hang] || 0))
                      const kd = (Number(selectedItem.ton_kho) || 0) - giu
                      const thieu = sl > kd
                      return (
                        <div className={`text-xs px-2.5 py-1 rounded border font-medium ${thieu ? 'bg-red-50 border-red-200 text-red-700' : 'bg-white border-slate-100 text-slate-500'}`}>
                          Tồn: <span className={`font-semibold ${selectedItem.ton_kho <= 0 ? 'text-red-500' : 'text-emerald-600'}`}>{selectedItem.ton_kho}</span>
                          {giu > 0 && <> · Đang giữ: <span className="font-semibold text-amber-600">{giu}</span></>}
                          {' '}· Khả dụng: <span className={`font-semibold ${kd <= 0 ? 'text-red-500' : 'text-emerald-600'}`}>{kd}</span>
                          {' '}| Model: <span className="font-semibold text-slate-700">{selectedItem.model || 'Dùng chung'}</span>
                          {thieu && <div className="mt-0.5 font-semibold">⚠ Cần {sl} nhưng chỉ còn {kd} khả dụng. Vẫn lưu được — cân nhắc đặt thêm hàng.</div>}
                        </div>
                      )
                    })()}
                    {vt.ma_hang && !selectedItem && (
                      <div className="text-xs px-2.5 py-1 rounded border font-medium bg-amber-50 border-amber-200 text-amber-800">⚠ Mã <span className="font-mono font-semibold">{vt.ma_hang}</span> chưa có trong kho{pdfTenByMa[vt.ma_hang] ? ` — ${pdfTenByMa[vt.ma_hang]}` : ''}. {role === 'admin' ? 'Bấm Lưu để thêm mã vào kho.' : 'Cần admin thêm vào kho trước khi lưu.'}</div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Ghi chú */}
          <div className="space-y-1.5">
            <label className={lbl}>Ghi chú {ghiChuBatBuoc && <span className="text-rose-600 text-xs">* (bắt buộc với loại việc "Khác")</span>}</label>
            <textarea className={`w-full p-3 rounded-md border text-sm focus:border-blue-500 outline-none min-h-[80px] ${ghiChuBatBuoc && !form.ghi_chu.trim() ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'}`} placeholder={ghiChuBatBuoc ? 'Nêu rõ công việc cụ thể (vì loại việc là "Khác")...' : 'Nhập ghi chú cho KTV...'} value={form.ghi_chu} onChange={e => set('ghi_chu', e.target.value)} />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100">
          <Button type="button" variant="outline" onClick={requestClose} disabled={submitting}>Hủy</Button>
          <Button onClick={save} disabled={submitting || (editing && (!canEdit || !isJobDirty))} className="bg-blue-600 hover:bg-blue-700 text-white">
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />}{editing ? 'Cập nhật công việc' : 'Lưu công việc & Báo KTV'}
          </Button>
        </div>
      </div>

      {/* Modal admin thêm mã lạ vào kho */}
      {khoAdd && (
        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4" onClick={e => e.stopPropagation()}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 bg-slate-50 border-b border-slate-100 flex justify-between items-center shrink-0"><h3 className="font-semibold text-slate-800 text-base">Thêm mã hàng mới vào kho</h3><button onClick={() => setKhoAdd(null)} disabled={khoAdding} className="text-slate-400 hover:text-slate-600 text-xl leading-none font-medium">✕</button></div>
            <div className="p-4 overflow-y-auto space-y-3 flex-1 min-h-0">
              <p className="text-xs text-slate-500">Các mã dưới đây chưa có trong kho nên chưa lưu được phiếu. Kiểm tra/chỉnh tên rồi thêm vào kho (tồn khởi tạo = 0). Chỉ admin được thao tác này.</p>
              {khoAdd.items.map((it, idx) => (
                <div key={it.ma_hang} className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-700 w-32 shrink-0 truncate" title={it.ma_hang}>{it.ma_hang}</span>
                  <input className="h-9 px-2 text-sm rounded-md border border-slate-200 bg-white flex-1 outline-none focus:border-blue-500" placeholder="Tên hàng" value={it.ten_hang} onChange={e => setKhoAdd(prev => prev ? { items: prev.items.map((x, i) => i === idx ? { ...x, ten_hang: e.target.value } : x) } : null)} />
                </div>
              ))}
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2 shrink-0">
              <Button variant="outline" type="button" onClick={() => setKhoAdd(null)} disabled={khoAdding} className="h-9 text-xs">Hủy</Button>
              <Button disabled={khoAdding} onClick={runKhoAdd} className="h-9 text-xs">{khoAdding ? 'Đang thêm...' : 'Thêm vào kho'}</Button>
            </div>
          </div>
        </div>
      )}

      {/* Xác nhận khi lưu việc mà máy vẫn có vật tư giám định chờ thay nhưng chưa tick */}
      {confirmGd && (
        <div className="fixed inset-0 bg-black/50 z-[90] flex items-center justify-center p-4" onClick={e => e.stopPropagation()}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="p-5 space-y-3">
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
                <span>Biên bản giám định đang chờ thay</span>
              </h3>
              {pendingGdItems.length > 0 ? (
                <>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Máy này đang có <strong>{pendingGdItems.length} vật tư giám định</strong> chờ thay nhưng bạn chưa tick món nào (có thể do xuất mã tương đương hoặc phiếu này làm việc khác). Chọn nhanh món phiếu này đang thay, hoặc bỏ qua nếu không liên quan:
                  </p>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {pendingGdItems.map(it => {
                      const on = confirmGd.pickedIds.has(it.id)
                      return (
                        <label
                          key={it.id}
                          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition ${
                            on ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setConfirmGd(prev => {
                                if (!prev) return null
                                const next = new Set(prev.pickedIds)
                                if (next.has(it.id)) next.delete(it.id)
                                else next.add(it.id)
                                return { ...prev, pickedIds: next }
                              })
                            }
                            className="w-4 h-4 accent-emerald-600 shrink-0 cursor-pointer"
                          />
                          <span className="text-slate-800">
                            <span className="font-mono font-medium">{it.ma_hang}</span> {it.ten_hang}
                            <span className="text-slate-400"> ×{it.so_luong}</span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                  {confirmGd.pickedIds.size > 0 && confirmGd.pickedIds.size < pendingGdItems.length && (
                    <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={confirmGd.cancelRest}
                        onChange={e => setConfirmGd(prev => (prev ? { ...prev, cancelRest: e.target.checked } : null))}
                        className="w-4 h-4 accent-amber-600 cursor-pointer"
                      />
                      <span>Đóng luôn phần còn lại (Khách không thay)</span>
                    </label>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  Máy này đang có biên bản giám định chưa đóng. Bạn có muốn đánh dấu đã thay bằng Số phiếu hiện tại không?
                </p>
              )}
            </div>
            <div className="bg-slate-50 px-5 py-3.5 flex flex-wrap justify-end gap-2 border-t border-slate-100">
              <Button
                variant="outline"
                onClick={() => { setConfirmGd(null); lock.current = false; setSubmitting(false) }}
                className="h-9 text-xs"
              >
                Quay lại
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const cid = confirmGd.custId
                  setConfirmGd(null)
                  executeSave(new Set(), false, false, cid)
                }}
                className="h-9 text-xs border-slate-300 text-slate-700"
              >
                Không liên quan, chỉ lưu phiếu
              </Button>
              {pendingGdItems.length > 0 ? (
                <Button
                  disabled={confirmGd.pickedIds.size === 0}
                  onClick={() => {
                    if (!form.report.trim()) {
                      notify('error', 'Cần điền Số phiếu để đánh dấu đã thay vật tư giám định.')
                      setConfirmGd(null)
                      lock.current = false
                      setSubmitting(false)
                      return
                    }
                    const { custId, pickedIds, cancelRest } = confirmGd
                    setConfirmGd(null)
                    executeSave(pickedIds, cancelRest, false, custId)
                  }}
                  className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Cập nhật ({confirmGd.pickedIds.size}) &amp; Lưu phiếu
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    if (!form.report.trim()) {
                      notify('error', 'Cần điền Số phiếu để đóng giám định.')
                      setConfirmGd(null)
                      lock.current = false
                      setSubmitting(false)
                      return
                    }
                    const { custId } = confirmGd
                    setConfirmGd(null)
                    executeSave(new Set(), false, true, custId)
                  }}
                  className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Đồng ý đóng &amp; Lưu
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
      {confirmNode}
    </div>
  )
}
