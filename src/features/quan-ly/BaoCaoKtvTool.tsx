'use client'
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { RefreshCw, Download, ChevronRight, FileText, ChevronUp, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fmtThoiLuong, subtractWorkdaysIso } from '@/lib/thoi-gian'
import { todayIsoVN } from '@/lib/bao-tri'
import { BoxLoading, DateRangeField, fmtDate, compareVi } from '@/ui'

interface TechnicianRef {
  id: string
  full_name: string
  role?: string | null
}

interface TrangThaiBaoCao {
  ktv_id: string
  ngay_bao_cao: string
  da_nop: boolean
  thoi_gian_nop: string | null
}

interface BaoCaoJob {
  id: string
  ngay: string
  ktv_id: string | null
  ktv2_id: string | null
  ma_may: string | null
  loai_cong_viec: string | null
  ket_qua: string | null
  counter: number | null
  ghi_chu_ktv: string | null
  so_phut_xu_ly: number | null
  soct_khach_hang?: { ten_khach_hang?: string | null; dia_chi?: string | null } | null
  _luot?: boolean
}

interface BaoCaoExtra {
  id: string
  ktv_id: string
  ngay: string
  noi_dung: string
}

interface BaoCaoData {
  trang_thai: TrangThaiBaoCao[]
  jobs: BaoCaoJob[]
  extras: BaoCaoExtra[]
}

const KET_QUA_CLS: Record<string, string> = {
  'Hoàn thành': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Đang làm': 'bg-blue-50 text-blue-700 border-blue-200',
  'Chưa hoàn thành': 'bg-amber-50 text-amber-700 border-amber-200',
}

function fmtNopLucVN(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
}

function slugName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'ktv'
}

export function BaoCaoKtvTool({
  technicians,
  showNotification,
}: {
  technicians: TechnicianRef[]
  showNotification: (type: 'success' | 'error', msg: string) => void
}) {
  const [ktvId, setKtvId] = useState('')
  const [tuNgay, setTuNgay] = useState(() => subtractWorkdaysIso(todayIsoVN(), 2))
  const [denNgay, setDenNgay] = useState(() => subtractWorkdaysIso(todayIsoVN(), 1))

  const [data, setData] = useState<BaoCaoData>({ trang_thai: [], jobs: [], extras: [] })
  const [loading, setLoading] = useState(false)
  const [exportingKey, setExportingKey] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [jobSortCol, setJobSortCol] = useState<'khach' | 'ma_may' | 'loai' | 'ket_qua' | 'tg' | 'counter' | null>(null)
  const [jobSortAsc, setJobSortAsc] = useState(true)
  const fetchSeqRef = useRef(0)

  const toggleJobSort = (c: NonNullable<typeof jobSortCol>) => {
    if (jobSortCol === c) setJobSortAsc(a => !a)
    else { setJobSortCol(c); setJobSortAsc(true) }
  }

  const ktvOptions = useMemo(
    () =>
      technicians
        .filter(t => t.role === 'ktv')
        .sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi', { sensitivity: 'base' })),
    [technicians]
  )

  const techById = useMemo(() => new Map(technicians.map(t => [t.id, t])), [technicians])

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current
    setLoading(true)
    try {
      const q = new URLSearchParams()
      if (ktvId) q.set('ktv_id', ktvId)
      if (tuNgay) q.set('tu_ngay', tuNgay)
      if (denNgay) q.set('den_ngay', denNgay)
      const res = await fetch(`/api/admin/bao-cao-ktv?${q.toString()}`)
      const j = (await res.json().catch(() => ({}))) as { data?: BaoCaoData; error?: string }
      if (seq !== fetchSeqRef.current) return
      if (res.ok && j.data) setData(j.data)
      else showNotification('error', j.error || 'Không tải được báo cáo KTV')
    } catch {
      if (seq === fetchSeqRef.current) showNotification('error', 'Lỗi kết nối khi tải báo cáo!')
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false)
    }
  }, [ktvId, tuNgay, denNgay, showNotification])

  useEffect(() => {
    const t = setTimeout(() => { void fetchData() }, 0)
    return () => clearTimeout(t)
  }, [fetchData])

  const exportDocxFor = async (targetKtvId: string, targetDay: string) => {
    if (!targetKtvId) {
      showNotification('error', 'Vui lòng chọn 1 KTV để xuất báo cáo')
      return
    }
    if (!targetDay) {
      showNotification('error', 'Thiếu ngày cần xuất báo cáo')
      return
    }
    const key = `${targetDay}|${targetKtvId}`
    setExportingKey(key)
    try {
      const res = await fetch('/api/admin/bao-cao-ktv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ktv_id: targetKtvId, ngay: targetDay }),
      })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string }
        showNotification('error', j.error || 'Xuất báo cáo thất bại')
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const ktvObj = techById.get(targetKtvId)
      const ktvName = ktvObj ? slugName(ktvObj.full_name) : 'ktv'
      a.download = `Bao-cao-nhat-ky-${ktvName}-${targetDay.split('-').reverse().join('-')}.docx`
      a.click()
      URL.revokeObjectURL(url)
      showNotification('success', 'Đã xuất báo cáo KTV (.docx) thành công')
    } catch {
      showNotification('error', 'Lỗi kết nối khi xuất báo cáo!')
    } finally {
      setExportingKey('')
    }
  }

  const exportToolbarDocx = () => {
    if (!ktvId) {
      showNotification('error', 'Vui lòng chọn 1 KTV để xuất báo cáo')
      return
    }
    if (tuNgay !== denNgay) {
      showNotification('error', 'Báo cáo in ấn ký giấy yêu cầu chọn xuất theo từng ngày cụ thể (Từ ngày và Đến ngày phải trùng nhau)')
      return
    }
    void exportDocxFor(ktvId, tuNgay)
  }

  const reportDays = useMemo(() => {
    return Array.from(
      new Set([
        ...data.trang_thai.map(t => t.ngay_bao_cao),
        ...data.jobs.map(j => j.ngay),
        ...data.extras.map(e => e.ngay),
      ])
    )
      .filter(Boolean)
      .sort()
      .reverse()
  }, [data])

  const { tgList, tgTB, tgByType } = useMemo(() => {
    const list: number[] = []
    const byType = new Map<string, number[]>()
    for (const j of data.jobs) {
      const p = Number(j.so_phut_xu_ly)
      if (!(p > 0 && p <= 240)) continue
      list.push(p)
      const loai = String(j.loai_cong_viec || '').trim() || 'Khác'
      const arr = byType.get(loai)
      if (arr) arr.push(p)
      else byType.set(loai, [p])
    }
    const tb = list.length ? Math.round(list.reduce((s, p) => s + p, 0) / list.length) : null
    const grouped = [...byType.entries()]
      .map(([loai, arr]) => ({ loai, n: arr.length, tb: Math.round(arr.reduce((s, p) => s + p, 0) / arr.length) }))
      .sort((a, b) => b.n - a.n)
    return { tgList: list, tgTB: tb, tgByType: grouped }
  }, [data.jobs])

  const toolbarExporting = exportingKey === `${tuNgay}|${ktvId}`

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-3 shadow-sm">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">Kỹ thuật viên</label>
          <select value={ktvId} onChange={(e) => setKtvId(e.target.value)} className="h-9 px-3 rounded-md border border-slate-200 text-xs bg-white outline-none focus:ring-2 focus:ring-blue-500 w-44">
            <option value="">Tất cả KTV</option>
            {ktvOptions.map(t => (
              <option key={t.id} value={t.id}>{t.full_name}</option>
            ))}
          </select>
        </div>

        <DateRangeField
          from={tuNgay}
          to={denNgay}
          onFrom={(v) => { setTuNgay(v); if (v && denNgay && denNgay < v) setDenNgay(v) }}
          onTo={(v) => { setDenNgay(v); if (v && tuNgay && v < tuNgay) setTuNgay(v) }}
        />

        <div className="flex items-center gap-2 ml-auto">
          <Button
            variant="outline"
            onClick={exportToolbarDocx}
            disabled={!!exportingKey || !ktvId || tuNgay !== denNgay}
            className="h-9 gap-1.5 text-xs"
            title={!ktvId ? 'Chọn 1 KTV (hoặc bấm nút .docx ngay trên từng thẻ KTV đã chốt nộp)' : tuNgay !== denNgay ? 'Chọn cùng 1 ngày (hoặc bấm nút .docx ngay trên từng thẻ KTV)' : 'Xuất bản in Word cho KTV này'}
          >
            <Download className="w-4 h-4" />
            {toolbarExporting ? 'Đang xuất...' : 'Xuất báo cáo KTV (.docx)'}
          </Button>
          <Button variant="outline" onClick={() => void fetchData()} disabled={loading} title="Tải lại" className="h-9 px-3 gap-1.5 text-xs font-medium">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
          </Button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center gap-x-6 gap-y-1 shadow-sm">
        <div className="text-sm">
          <span className="text-slate-500">TG xử lý trung bình{ktvId ? '' : ' (mọi KTV)'}:</span>{' '}
          <b className="text-slate-800">{tgTB != null ? fmtThoiLuong(tgTB) : '—'}</b>
        </div>
        <div className="text-xs text-slate-400">Từ <b>{tgList.length}</b> phiếu có đo thời gian (đã bỏ ca quá 4 giờ).</div>
        <div className="text-xs text-slate-400">Lưu ý: gồm cả di chuyển/chờ — là con số tham khảo, không phải năng suất.</div>

        {tgByType.length > 0 && (
          <div className="w-full flex flex-wrap gap-2 pt-2 border-t border-slate-100 mt-1">
            <span className="text-xs text-slate-500 self-center mr-1">Theo loại việc:</span>
            {tgByType.map(t => (
              <span key={t.loai} className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-full px-3 py-1 text-xs">
                <span className="text-slate-600">{t.loai}</span>
                <b className="text-slate-800">{fmtThoiLuong(t.tb)}</b>
                <span className="text-slate-400">({t.n})</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {loading && reportDays.length === 0 ? (
        <BoxLoading label="Đang tải nhật ký..." />
      ) : reportDays.length === 0 ? (
        <div className="bg-white p-8 rounded-xl border border-slate-200 text-center text-slate-400 text-sm">
          Không có dữ liệu nhật ký báo cáo trong khoảng thời gian này.
        </div>
      ) : (
        <div className="space-y-4">
          {reportDays.map(day => {
            const rawIds = Array.from(
              new Set([
                ...data.trang_thai.filter(t => t.ngay_bao_cao === day).map(t => t.ktv_id),
                ...data.jobs.filter(j => j.ngay === day).flatMap(j => [j.ktv_id, j.ktv2_id].filter((x): x is string => Boolean(x))),
                ...data.extras.filter(e => e.ngay === day).map(e => e.ktv_id),
              ])
            )
            // Khi đang lọc theo 1 KTV cụ thể, không để lọt thẻ của KTV đi kèm (ktv2_id)
            const ktvIdsOfDay = (ktvId ? rawIds.filter(id => id === ktvId) : rawIds).sort((a, b) => {
              const na = techById.get(a)?.full_name || a
              const nb = techById.get(b)?.full_name || b
              return na.localeCompare(nb, 'vi', { sensitivity: 'base' })
            })

            if (ktvIdsOfDay.length === 0) return null

            return (
              <div key={day} className="space-y-3">
                <div className="text-sm font-semibold text-slate-800 border-l-4 border-blue-600 pl-2">Ngày {fmtDate(day)}</div>

                <div className="grid grid-cols-1 gap-2">
                  {ktvIdsOfDay.map(kId => {
                    const ktvInfo = techById.get(kId)
                    if (!ktvInfo) return null

                    const status = data.trang_thai.find(t => t.ktv_id === kId && t.ngay_bao_cao === day)
                    const rawJobsOfDay = data.jobs.filter(j => j.ngay === day && (j.ktv_id === kId || j.ktv2_id === kId))
                    const jobsOfDay = jobSortCol
                      ? [...rawJobsOfDay].sort((a, b) => {
                          let cmp = 0
                          if (jobSortCol === 'khach') cmp = compareVi(a.soct_khach_hang?.ten_khach_hang || '', b.soct_khach_hang?.ten_khach_hang || '')
                          else if (jobSortCol === 'ma_may') cmp = compareVi(a.ma_may || '', b.ma_may || '')
                          else if (jobSortCol === 'loai') cmp = compareVi(a.loai_cong_viec || '', b.loai_cong_viec || '')
                          else if (jobSortCol === 'ket_qua') cmp = compareVi(a.ket_qua || '', b.ket_qua || '')
                          else if (jobSortCol === 'tg') cmp = (a.so_phut_xu_ly ?? -1) - (b.so_phut_xu_ly ?? -1)
                          else cmp = (a.counter ?? -1) - (b.counter ?? -1)
                          return jobSortAsc ? cmp : -cmp
                        })
                      : rawJobsOfDay
                    const extrasOfDay = data.extras.filter(e => e.ngay === day && e.ktv_id === kId)
                    const cardKey = `${day}-${kId}`
                    const open = openKey === cardKey
                    const cardExporting = exportingKey === `${day}|${kId}`
                    const nopLuc = fmtNopLucVN(status?.thoi_gian_nop)

                    return (
                      <div key={kId} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                        <div className="flex items-center gap-2 px-3.5 py-2.5 hover:bg-slate-50">
                          <button
                            type="button"
                            onClick={() => setOpenKey(open ? null : cardKey)}
                            className="flex-1 min-w-0 flex items-center gap-2 text-left"
                          >
                            <ChevronRight className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
                            <div className="min-w-0 flex-1">
                              <div className="t1 font-semibold text-slate-800 truncate">{ktvInfo.full_name}</div>
                              <div className="t2 text-slate-400 truncate">
                                Phiếu sửa chữa: {jobsOfDay.length}
                                {extrasOfDay.length > 0 ? ` · Việc khác: ${extrasOfDay.length}` : ''}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {status?.da_nop ? (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); void exportDocxFor(kId, day) }}
                                  disabled={!!exportingKey}
                                  title={`Xuất báo cáo Word ngày ${fmtDate(day)} của ${ktvInfo.full_name}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 t2 font-semibold transition disabled:opacity-50"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  {cardExporting ? 'Đang xuất...' : '.docx'}
                                </button>
                                <span
                                  className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  title={nopLuc ? `Nộp lúc: ${nopLuc}` : 'Đã chốt nộp'}
                                >
                                  ✓ Đã chốt nộp
                                </span>
                              </>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-red-50 text-red-700 border border-red-200">
                                ⚠️ Chưa nộp
                              </span>
                            )}
                          </div>
                        </div>

                        {open && (
                          <div className="px-4 pb-4 pt-3 border-t border-slate-100 space-y-4">
                            <div className="space-y-2">
                              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Phiếu sửa chữa ({jobsOfDay.length})</div>
                              {jobsOfDay.length === 0 ? (
                                <p className="text-xs text-slate-400 italic">Không có ca sửa máy.</p>
                              ) : (
                                <div className="border border-slate-100 rounded-lg overflow-x-auto">
                                  <table className="w-full text-left text-xs text-slate-600">
                                    <thead className="bg-slate-50 text-slate-500 select-none">
                                      <tr>
                                        <th onClick={() => toggleJobSort('khach')} className={`px-3 py-2 cursor-pointer hover:bg-slate-100 ${jobSortCol === 'khach' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Khách hàng {jobSortCol === 'khach' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th onClick={() => toggleJobSort('ma_may')} className={`px-3 py-2 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${jobSortCol === 'ma_may' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Mã máy {jobSortCol === 'ma_may' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th onClick={() => toggleJobSort('loai')} className={`px-3 py-2 whitespace-nowrap cursor-pointer hover:bg-slate-100 ${jobSortCol === 'loai' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Loại việc {jobSortCol === 'loai' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th onClick={() => toggleJobSort('ket_qua')} className={`px-3 py-2 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${jobSortCol === 'ket_qua' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Kết quả {jobSortCol === 'ket_qua' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th onClick={() => toggleJobSort('tg')} className={`px-3 py-2 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${jobSortCol === 'tg' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Thời lượng {jobSortCol === 'tg' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th onClick={() => toggleJobSort('counter')} className={`px-3 py-2 text-center whitespace-nowrap cursor-pointer hover:bg-slate-100 ${jobSortCol === 'counter' ? 'text-blue-600 bg-blue-50/60' : ''}`}>
                                          <span className="inline-flex items-center gap-1">Counter {jobSortCol === 'counter' && (jobSortAsc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />)}</span>
                                        </th>
                                        <th className="px-3 py-2">Báo cáo KTV</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {jobsOfDay.map(j => {
                                        const isKtv2 = j.ktv2_id === kId
                                        const kqCls = (j.ket_qua && KET_QUA_CLS[j.ket_qua]) || 'bg-slate-100 text-slate-600 border-slate-200'
                                        return (
                                          <tr key={j.id} className="hover:bg-slate-50/50">
                                            <td className="px-3 py-2.5 font-medium text-slate-800">{j.soct_khach_hang?.ten_khach_hang || '—'}</td>
                                            <td className="px-3 py-2.5 font-mono text-slate-500 whitespace-nowrap">{j.ma_may || '—'}</td>
                                            <td className="px-3 py-2.5 whitespace-nowrap">
                                              {j.loai_cong_viec || '—'}
                                              {isKtv2 && <span className="ml-1 text-[10px] text-slate-400 italic">(kèm)</span>}
                                              {j._luot && <span className="ml-1 text-[10px] text-amber-600 italic">(lượt trước)</span>}
                                            </td>
                                            <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                              {j.ket_qua ? (
                                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${kqCls}`}>
                                                  {j.ket_qua}
                                                </span>
                                              ) : '—'}
                                            </td>
                                            <td className="px-3 py-2.5 text-center font-mono text-slate-600 whitespace-nowrap">
                                              {fmtThoiLuong(j.so_phut_xu_ly)}
                                            </td>
                                            <td className="px-3 py-2.5 text-center font-medium text-blue-700 font-mono whitespace-nowrap">
                                              {j.counter != null ? Number(j.counter).toLocaleString('vi-VN') : '—'}
                                            </td>
                                            <td className="px-3 py-2.5 text-slate-500 italic leading-relaxed">{j.ghi_chu_ktv || '—'}</td>
                                          </tr>
                                        )
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>

                            <div className="space-y-2 pt-1">
                              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Công việc khác ngoài luồng ({extrasOfDay.length})</div>
                              {extrasOfDay.length === 0 ? (
                                <p className="text-xs text-slate-400 italic">Không có việc khác.</p>
                              ) : (
                                <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
                                  {extrasOfDay.map(e => (<li key={e.id} className="leading-relaxed">{e.noi_dung}</li>))}
                                </ul>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
