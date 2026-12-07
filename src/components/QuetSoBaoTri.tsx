"use client"

import { useState, useEffect, useRef, useMemo } from "react"
import { QrCode, Trash2, X, CameraOff, Loader2, CheckCircle2, AlertTriangle, Ban, LockOpen, GitMerge, Send, ChevronUp, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"

type Customer = { id: string; ma_may: string; ten_khach_hang: string; dia_chi: string; vi_tri_dat_may?: string | null; km_mac_dinh?: number }
type BaoTriFlag = { daThangNay: boolean; phieuMo: boolean; addrHomNay?: boolean }
type Status = "checking" | "ok" | "khac_hd" | "khong_co" | "loi"
type Item = { key: string; raw: string; customer: Customer | null; status: Status; baoTri?: BaoTriFlag }
type Buoi = "sang" | "chieu"

// Chuẩn hóa để SO SÁNH trong giỏ (chống trùng): bỏ mọi ký tự không phải chữ-số, viết hoa.
const normStr = (s: string) => (s || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase()
// Khóa GOM CHUYẾN theo địa điểm: dùng đúng chuỗi hiển thị (vị trí đặt máy || địa chỉ), gộp khoảng trắng + viết thường.
// -> cùng 1 địa chỉ = 1 chuyến = CTP tính 1 lần (office 1 dòng khách/máy nên KHÔNG gom theo id được).
const addrKey = (c: Customer) => (c.vi_tri_dat_may || c.dia_chi || "").replace(/\s+/g, " ").trim().toLowerCase()
// Làm sạch chuỗi QR gửi lên server: NFKC + bỏ ký tự ẩn iOS (zero-width/BOM/nbsp/điều khiển).
function cleanRaw(s: string): string {
  return String(s || "")
    .normalize("NFKC")
    // eslint-disable-next-line no-control-regex
    .replace(/[​-‍﻿ ]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F-\x9F]/g, "")
    .trim()
}
function buoiBayGio(): Buoi {
  return new Date().getHours() < 13 ? "sang" : "chieu"
}

// KTV quét Sổ bảo trì tại khách -> tạo/đóng phiếu "Bảo trì" (quét để HOÀN THÀNH). Không đụng loại việc khác.
export default function QuetSoBaoTri({ notify }: { notify: (type: "success" | "error", msg: string) => void }) {
  const [items, setItems] = useState<Item[]>([])
  const [buoiByAddr, setBuoiByAddr] = useState<Record<string, Buoi>>({})
  const [isScanning, setIsScanning] = useState(false)
  const [camOpen, setCamOpen] = useState(true) // gập/mở camera (vẫn chạy ngầm khi gập)
  const [submitting, setSubmitting] = useState(false)
  const lastCode = useRef<string>("")
  const lastTime = useRef(0)

  useEffect(() => {
    if (!isScanning) return
    let qr: any = null
    const timer = setTimeout(() => {
      try {
        const el = document.getElementById("qr-reader-bt")
        if (!el) return
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { Html5Qrcode } = require("html5-qrcode")
        qr = new Html5Qrcode("qr-reader-bt")
        qr.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: (w: number, h: number) => { const s = Math.min(w, h) * 0.7; return { width: s, height: s } } },
          (decoded: string) => {
            const now = Date.now()
            if (decoded === lastCode.current && now - lastTime.current < 3000) return
            lastCode.current = decoded; lastTime.current = now
            const raw = cleanRaw(String(decoded).split("#")[0])
            if (!raw) return
            if (navigator.vibrate) navigator.vibrate(80)
            handleScan(raw)
          },
          () => {},
        ).catch(() => notify("error", "Không mở được camera. Kiểm tra quyền truy cập camera."))
      } catch {
        notify("error", "Không khởi tạo được bộ quét QR.")
      }
    }, 350)
    return () => {
      clearTimeout(timer)
      if (qr) { try { if (qr.isScanning) qr.stop().catch(() => {}) } catch {} }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isScanning])

  function handleScan(raw: string) {
    const rawNorm = normStr(raw)
    setItems((prev) => {
      // Đã có item hợp lệ cùng mã -> bỏ qua. Item lỗi cùng mã -> thay (cho quét lại).
      if (prev.some((i) => normStr(i.key) === rawNorm && i.status !== "khong_co" && i.status !== "loi")) return prev
      const base = prev.filter((i) => normStr(i.key) !== rawNorm)
      return [...base, { key: raw, raw, customer: null, status: "checking" as Status }]
    })
    fetch(`/api/admin/scan-lookup?bt=1&ma_may=${encodeURIComponent(raw)}`)
      .then((r) => r.json())
      .then((j) => {
        setItems((prev) => prev.map((i) => normStr(i.key) === rawNorm ? {
          ...i,
          key: j.customer?.ma_may || i.key,
          customer: j.customer || null,
          status: (j.status as Status) || "khong_co",
          baoTri: j.baoTri,
        } : i))
        if (j.status === "ok" && j.customer) {
          const k = addrKey(j.customer)
          setBuoiByAddr((prev) => (prev[k] ? prev : { ...prev, [k]: buoiBayGio() }))
        }
      })
      .catch(() => setItems((prev) => prev.map((i) => normStr(i.key) === rawNorm ? { ...i, status: "loi" } : i)))
  }

  function removeItem(key: string) { setItems((prev) => prev.filter((i) => i.key !== key)) }
  function setBuoi(k: string, b: Buoi) { setBuoiByAddr((prev) => ({ ...prev, [k]: b })) }

  // Nhóm máy HỢP LỆ theo ĐỊA CHỈ (đã lọc #NA / hết HĐ / đã bảo trì tháng này).
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; cust: Customer; machines: Item[] }>()
    for (const it of items) {
      if (it.status !== "ok" || !it.customer || it.baoTri?.daThangNay) continue
      const k = addrKey(it.customer)
      const g = map.get(k) || { key: k, cust: it.customer, machines: [] }
      g.machines.push(it)
      map.set(k, g)
    }
    return [...map.values()]
  }, [items])

  const errorItems = items.filter((i) => i.status === "khong_co" || i.status === "khac_hd" || i.status === "loi" || (i.status === "ok" && i.baoTri?.daThangNay))
  const checkingItems = items.filter((i) => i.status === "checking")
  const soMay = groups.reduce((n, g) => n + g.machines.length, 0)

  async function submit() {
    const payload: { ma_may: string; buoi: Buoi }[] = []
    for (const g of groups) for (const m of g.machines) payload.push({ ma_may: m.customer!.ma_may, buoi: buoiByAddr[g.key] || buoiBayGio() })
    if (payload.length === 0) { notify("error", "Chưa có máy hợp lệ để tạo phiếu."); return }
    setSubmitting(true)
    try {
      const res = await fetch("/api/admin/cong-viec/quet-hoan-thanh", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: payload }),
      })
      const j = await res.json()
      if (res.ok) {
        notify("success", `Đã bảo trì ${j.soMay} máy · ${j.soPhieu} phiếu mới${j.soGhep ? `, ghép ${j.soGhep}` : ""}${j.soDong ? `, đóng ${j.soDong} phiếu office` : ""}.`)
        setItems([]); setBuoiByAddr({}); setIsScanning(false)
      } else notify("error", j.error || "Lỗi tạo phiếu.")
    } catch {
      notify("error", "Lỗi kết nối khi tạo phiếu.")
    } finally {
      setSubmitting(false)
    }
  }

  // Nhãn từng máy trong 1 chuyến: máy mang CTP / ghép / đóng phiếu office (chỉ hiển thị, server quyết định cuối).
  function nhanMay(g: { machines: Item[] }, m: Item): { text: string; tone: "ctp" | "ghep" | "office" } {
    if (m.baoTri?.phieuMo) return { text: "đóng phiếu office", tone: "office" }
    // Địa chỉ đã có phiếu hôm nay (quét lẻ lần trước) -> CTP đã tính, mọi máy còn lại = ghép.
    const addrDone = g.machines.some((x) => x.baoTri?.addrHomNay)
    if (addrDone) return { text: "ghép", tone: "ghep" }
    const hasOpen = g.machines.some((x) => x.baoTri?.phieuMo)
    const ctpKey = hasOpen ? g.machines.find((x) => x.baoTri?.phieuMo)!.key : g.machines.find((x) => !x.baoTri?.phieuMo)?.key
    if (m.key === ctpKey) return { text: "CTP", tone: "ctp" }
    return { text: "ghép", tone: "ghep" }
  }

  return (
    <div className="space-y-3">
      {/* Khu quét — GHIM trên cùng; GẬP được để xem giỏ mà camera vẫn chạy ngầm */}
      {isScanning ? (
        <div className="sticky top-0 z-20 bg-slate-50 pb-2">
          <div className="flex items-center gap-2 mb-1.5">
            <button
              onClick={() => setCamOpen((o) => !o)}
              className="flex-1 flex items-center gap-2 h-9 px-3 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg"
            >
              <QrCode className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="truncate">{camOpen ? "Đang quét — thu gọn để xem giỏ" : "Đang quét · chạm để mở camera"}</span>
              {camOpen ? <ChevronUp className="w-4 h-4 ml-auto text-slate-400 shrink-0" /> : <ChevronDown className="w-4 h-4 ml-auto text-slate-400 shrink-0" />}
            </button>
            <button
              onClick={() => setIsScanning(false)}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-300 rounded-lg shrink-0"
            >
              <CameraOff className="w-4 h-4" /> Tắt
            </button>
          </div>
          {/* Luôn MOUNTED để camera không phải khởi động lại; gập = co về 0 (video vẫn chạy) */}
          <div className={camOpen ? "rounded-xl overflow-hidden" : "h-0 overflow-hidden"}>
            <div id="qr-reader-bt" className="w-full bg-slate-900" style={{ minHeight: camOpen ? 200 : 0 }} />
          </div>
        </div>
      ) : (
        <button
          onClick={() => { setCamOpen(true); setIsScanning(true) }}
          className="w-full rounded-xl border border-blue-200 bg-blue-50 p-5 flex flex-col items-center gap-2 text-blue-700 hover:bg-blue-100 transition"
        >
          <QrCode className="w-8 h-8" />
          <span className="text-sm font-semibold">Bật camera quét QR trên sổ</span>
          <span className="text-xs text-blue-600/80">Quét xong máy nào, bấm tạo phiếu hoàn thành</span>
        </button>
      )}

      {/* Giỏ quét */}
      {(groups.length > 0 || errorItems.length > 0 || checkingItems.length > 0) && (
        <div className="text-xs text-slate-500 pt-1">
          Giỏ quét · {groups.length} chuyến{checkingItems.length > 0 ? ` · đang tra ${checkingItems.length}` : ""}
        </div>
      )}

      {groups.map((g) => (
        <div key={g.key} className="bg-white rounded-xl border border-slate-200 p-3">
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="min-w-0">
              <div className="font-semibold text-slate-800 text-sm truncate">{g.cust.ten_khach_hang}</div>
              <div className="text-xs text-slate-400 truncate">{g.cust.vi_tri_dat_may || g.cust.dia_chi}</div>
            </div>
            <div className="flex rounded-full border border-slate-300 overflow-hidden shrink-0 text-xs">
              {(["sang", "chieu"] as Buoi[]).map((b) => (
                <button
                  key={b}
                  onClick={() => setBuoi(g.key, b)}
                  className={`px-3 py-1 font-medium ${(buoiByAddr[g.key] || buoiBayGio()) === b ? "bg-blue-50 text-blue-700" : "text-slate-400"}`}
                >
                  {b === "sang" ? "Sáng" : "Chiều"}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-slate-100 pt-2 space-y-2">
            {g.machines.map((m) => {
              const nhan = nhanMay(g, m)
              return (
                <div key={m.key} className="flex items-center gap-2">
                  {nhan.tone === "office"
                    ? <LockOpen className="w-4 h-4 text-blue-600 shrink-0" />
                    : nhan.tone === "ctp"
                      ? <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
                      : <GitMerge className="w-4 h-4 text-slate-400 shrink-0" />}
                  <span className="text-sm font-mono text-slate-700">{m.customer!.ma_may}</span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-full ${nhan.tone === "ghep" ? "bg-slate-100 text-slate-500" : "bg-blue-50 text-blue-700"}`}>{nhan.text}</span>
                  <button aria-label={`Xóa máy ${m.customer!.ma_may}`} onClick={() => removeItem(m.key)} className="ml-auto text-slate-300 hover:text-slate-600 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ))}

      {/* Dòng đang tra */}
      {checkingItems.map((i) => (
        <div key={i.key} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <Loader2 className="w-4 h-4 text-slate-400 animate-spin shrink-0" />
          <span className="text-sm font-mono text-slate-500">{i.raw}</span>
          <span className="text-xs text-slate-400 ml-auto">đang tra…</span>
        </div>
      ))}

      {/* Ca lỗi / bị chặn */}
      {errorItems.map((i) => {
        const daThang = i.status === "ok" && i.baoTri?.daThangNay
        const amber = daThang
        return (
          <div key={i.key} className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 ${amber ? "border-amber-200 bg-amber-50" : "border-red-200 bg-red-50"}`}>
            {amber ? <Ban className="w-4 h-4 text-amber-600 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />}
            <span className={`text-sm font-mono ${amber ? "text-amber-800" : "text-red-700"}`}>{i.customer?.ma_may || i.raw}</span>
            <span className={`text-xs ${amber ? "text-amber-700" : "text-red-600"}`}>
              {daThang ? "đã bảo trì tháng này" : i.status === "khac_hd" ? "hết HĐ bảo trì" : i.status === "loi" ? "lỗi tra — quét lại" : "không khớp — quét lại"}
            </span>
            <button aria-label={`Bỏ mã ${i.customer?.ma_may || i.raw}`} onClick={() => removeItem(i.key)} className={`ml-auto p-1 ${amber ? "text-amber-500 hover:text-amber-700" : "text-red-400 hover:text-red-700"}`}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )
      })}

      {/* Nút tạo phiếu */}
      {groups.length > 0 && (
        <Button onClick={submit} disabled={submitting} className="w-full h-12 gap-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold">
          {submitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Đang tạo phiếu…</> : <><Send className="w-4 h-4" /> Tạo {groups.length} phiếu · {soMay} máy</>}
        </Button>
      )}
    </div>
  )
}
