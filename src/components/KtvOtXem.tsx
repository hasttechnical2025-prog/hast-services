"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw, Clock, MapPin, ChevronLeft, ChevronRight } from "lucide-react"
import { currentYmVN } from "@/lib/bao-tri"
import { thuLabelVN, fmtNgayVN, khoangGio, gioCa, shiftMonthYM, type OtRow } from "@/lib/ot"

// KTV XEM lịch làm thêm giờ (OT) ĐƯỢC PHÂN — READ-ONLY. KTV không tự đăng ký (tech_admin tạo ca).
const thangLabel = (ym: string) => {
  const [y, m] = ym.split('-')
  return `Tháng ${m}/${y}`
}

export default function KtvOtXem() {
  const maxThang = useMemo(() => shiftMonthYM(currentYmVN(), 1), [])
  const [thang, setThang] = useState<string>(() => currentYmVN())
  const [rows, setRows] = useState<OtRow[]>([])
  const [loading, setLoading] = useState(true)
  const seqRef = useRef(0)

  const fetchData = useCallback(async () => {
    const seq = ++seqRef.current
    setLoading(true)
    try {
      const res = await fetch(`/api/ktv/ot?thang=${encodeURIComponent(thang)}`)
      const j = await res.json().catch(() => ({}))
      if (seq === seqRef.current && res.ok) setRows(j.data || [])
    } catch {
      /* giữ dữ liệu cũ */
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [thang])

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchData()
    }, 0)
    return () => clearTimeout(t)
  }, [fetchData])

  const tongGio = useMemo(() => rows.reduce((s, r) => s + gioCa(r.tu_gio, r.den_gio), 0), [rows])

  return (
    <div className="space-y-3">
      {/* Chọn tháng (cho xem tới tháng kế tiếp để nắm lịch OT đã phân trước) */}
      <div className="flex items-center justify-between bg-white rounded-xl border border-slate-200 p-2">
        <button
          type="button"
          onClick={() => setThang(t => shiftMonthYM(t, -1))}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500"
          title="Tháng trước"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="text-sm font-bold text-slate-700">{thangLabel(thang)}</div>
        <button
          type="button"
          onClick={() => setThang(t => (t >= maxThang ? t : shiftMonthYM(t, 1)))}
          disabled={thang >= maxThang}
          className="h-9 w-9 inline-flex items-center justify-center rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-30 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          title="Tháng sau"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>

      {/* Tóm tắt */}
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3 text-center">
          <div className="text-2xl font-bold text-emerald-700">{rows.length}</div>
          <div className="text-[11px] text-emerald-600 font-medium">ca OT</div>
        </div>
        <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3 text-center">
          <div className="text-2xl font-bold text-emerald-700">{tongGio.toLocaleString('vi-VN')}</div>
          <div className="text-[11px] text-emerald-600 font-medium">giờ (tạm tính)</div>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="text-center text-sm text-slate-400 py-8">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-1.5 text-emerald-600" />
          Đang tải lịch OT...
        </div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-400">
          Không có ca OT nào trong {thangLabel(thang).toLowerCase()}.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map(r => (
            <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-800 text-sm font-mono">
                  {fmtNgayVN(r.ngay)}{' '}
                  <span className="text-slate-400 font-sans font-normal">· {thuLabelVN(r.ngay)}</span>
                </div>
                {khoangGio(r.tu_gio, r.den_gio) && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded">
                    <Clock className="w-3 h-3" />
                    {khoangGio(r.tu_gio, r.den_gio)}
                  </span>
                )}
              </div>
              {r.dia_diem && (
                <div className="text-xs text-slate-500 mt-1.5 flex items-start gap-1">
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400 mt-0.5" />
                  <span>{r.dia_diem}</span>
                </div>
              )}
              {r.dau_viec && <div className="text-sm text-slate-700 mt-1">{r.dau_viec}</div>}
              <div className="flex items-center gap-2 mt-1.5">
                {r.ket_qua && <span className="text-[11px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">{r.ket_qua}</span>}
                {r.ghi_chu && <span className="text-[11px] text-slate-400">{r.ghi_chu}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
