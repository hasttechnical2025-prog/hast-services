import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { ktvHasPerm } from '@/lib/ktv-kho-auth'
import { broadcastJobsChanged } from '@/lib/realtime'
import { logAudit } from '@/lib/audit'
import { LOAI_HD_BAO_TRI } from '@/lib/bao-tri'

export const runtime = 'nodejs'
const H = 3600 * 1000

// KTV quét Sổ bảo trì TẠI KHÁCH -> tạo/đóng phiếu giao việc loại "Bảo trì".
// CHỈ đụng loai_cong_viec = 'Bảo trì'. Mọi loại việc khác không bị ảnh hưởng.
//
// Luật (đã chốt với nghiệp vụ):
//  - CTP (công tác phí qua `km`) tính 1 LẦN / chuyến = (khách + buổi). Máy thêm cùng chuyến -> ghép ghi chú, km=0.
//  - Xử mỗi máy theo thứ tự:
//     1) Đã có phiếu Bảo trì HOÀN THÀNH trong tháng -> CHẶN ("1 sổ không đi 2 lần").
//     2) Có phiếu Bảo trì ĐANG MỞ (bất kể ngày) -> DÙNG LẠI: Hoàn thành + kéo ngày về hôm nay + reset cuốn.
//     3) Chuyến đã có phiếu -> GHÉP mã máy vào ghi chú (km giữ nguyên, không CTP mới).
//     4) Không dính gì -> TẠO phiếu mới (Hoàn thành, km mặc định).

function todayVN(): string {
  const vn = new Date(Date.now() + 7 * H)
  return vn.toISOString().slice(0, 10)
}
function nowISO(): string {
  return new Date().toISOString()
}
function dauThangVN(): string {
  const vn = new Date(Date.now() + 7 * H)
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}-01`
}
function thangNayVN(): string {
  const vn = new Date(Date.now() + 7 * H)
  return `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}`
}
// Khóa gom chuyến theo ĐỊA ĐIỂM (vị trí đặt máy || địa chỉ) — khớp đúng chuỗi KTV thấy & chuẩn hóa.
function addrKey(c: any): string {
  return String(c?.vi_tri_dat_may || c?.dia_chi || '').replace(/\s+/g, ' ').trim().toLowerCase()
}
// Buổi (sáng/chiều) suy từ 1 timestamp ISO theo giờ VN — để khớp chuyến cùng buổi qua các lần quét lẻ.
function buoiCuaISO(iso: string | null | undefined): 'sang' | 'chieu' {
  if (!iso) return 'sang'
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return 'sang'
  return new Date(t + 7 * H).getUTCHours() < 13 ? 'sang' : 'chieu'
}
// Nối "Bảo trì cùng chuyến: ..." vào ghi chú sẵn có mà không nhân đôi.
function ghepGhiChu(cu: string | null | undefined, extras: string[]): string {
  const base = String(cu || '').trim()
  if (extras.length === 0) return base
  const them = `Bảo trì cùng chuyến: ${extras.join(', ')}`
  return base ? `${base}\n${them}` : them
}

export async function POST(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'ktv')
    if (!session) return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    if (session.role === 'ktv' && !(await ktvHasPerm(session.id, 'can_quet_bao_tri'))) {
      return NextResponse.json({ error: 'Bạn chưa được cấp quyền Quét sổ bảo trì.' }, { status: 403 })
    }

    const body = await request.json()
    const rawItems: { ma_may: string; buoi: string }[] = Array.isArray(body?.items) ? body.items : []
    const items = rawItems
      .map((x) => ({ ma_may: String(x?.ma_may ?? '').trim(), buoi: x?.buoi === 'chieu' ? 'chieu' : 'sang' }))
      .filter((x) => x.ma_may)
    if (items.length === 0) return NextResponse.json({ error: 'Giỏ quét rỗng' }, { status: 400 })

    const masInput = [...new Set(items.map((i) => i.ma_may))]

    // 1) Tra khách cho các mã (chỉ nhận máy còn HĐ bảo trì HĐBT/MF).
    const { data: custs, error: custErr } = await supabaseAdmin
      .from('soct_khach_hang')
      .select('id, ma_may, ten_khach_hang, dia_chi, vi_tri_dat_may, km_mac_dinh, loai_hd')
      .in('ma_may', masInput)
    if (custErr) throw custErr
    const custByMa = new Map<string, any>()
    for (const c of custs || []) {
      if (c.ma_may && LOAI_HD_BAO_TRI.includes(String(c.loai_hd || '').trim())) {
        custByMa.set(String(c.ma_may), c)
      }
    }

    // 2) Phiếu Bảo trì hiện có của các mã -> suy "đã HT trong tháng" + "phiếu đang mở" (mới nhất).
    const { data: phieus, error: pErr } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, ma_may, ket_qua, ngay, km, ghi_chu, ktv_id')
      .in('ma_may', masInput)
      .eq('loai_cong_viec', 'Bảo trì')
      .order('ngay', { ascending: false })
    if (pErr) throw pErr
    const dauThang = dauThangVN()
    const doneThisMonth = new Set<string>() // "đã bảo trì tháng này" = phiếu HT tháng này HOẶC có sổ nhập
    const openByMa = new Map<string, any>() // ma -> phiếu mở MỚI NHẤT
    for (const p of phieus || []) {
      const ma = String(p.ma_may || '')
      if (p.ket_qua === 'Hoàn thành') {
        if (String(p.ngay || '') >= dauThang) doneThisMonth.add(ma)
      } else if (!openByMa.has(ma)) {
        openByMa.set(ma, p)
      }
    }
    // Nguồn thứ 2 cho "đã bảo trì tháng này": bản ghi sổ office nhập tay (soct_bao_tri, key ma_may+thang_nam).
    const { data: soRec } = await supabaseAdmin
      .from('soct_bao_tri')
      .select('ma_may')
      .in('ma_may', masInput)
      .eq('thang_nam', thangNayVN())
    for (const r of soRec || []) doneThisMonth.add(String(r.ma_may || ''))

    // 2b) Phiếu Bảo trì ĐÃ TẠO HÔM NAY (mọi KTV) + địa chỉ -> map (địa chỉ + buổi) để GỘP chuyến khi
    //     KTV quét LẺ nhiều lần trong ngày (máy 1 tạo phiếu xong, sang máy 2 cùng chỗ mới quét tiếp).
    //     Nhờ vậy CTP vẫn chỉ tính 1 lần/địa chỉ/buổi dù không bấm "Tạo phiếu" 1 lượt.
    const todayStr = todayVN()
    const { data: phieuHomNay } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('id, km, ghi_chu, so_luong, hoan_thanh_luc, soct_khach_hang ( vi_tri_dat_may, dia_chi )')
      .eq('loai_cong_viec', 'Bảo trì')
      .eq('ket_qua', 'Hoàn thành')
      .eq('ngay', todayStr)
    const todayByKey = new Map<string, any>() // "địa chỉ|buổi" -> phiếu chuyến (ưu tiên phiếu mang CTP km>0)
    for (const p of phieuHomNay || []) {
      const key = `${addrKey(p.soct_khach_hang)}|${buoiCuaISO(p.hoan_thanh_luc)}`
      const cur = todayByKey.get(key)
      if (!cur || ((p.km || 0) > 0 && (cur.km || 0) <= 0)) todayByKey.set(key, p)
    }

    // 3) Gom item theo (khách + buổi); bỏ mã không khớp khách / đã bảo trì tháng này.
    const notFound: string[] = []
    const blocked: string[] = []
    const groups = new Map<string, { mas: string[] }>()
    for (const it of items) {
      const cust = custByMa.get(it.ma_may)
      if (!cust) { notFound.push(it.ma_may); continue }
      if (doneThisMonth.has(it.ma_may)) { blocked.push(it.ma_may); continue }
      // Gom theo ĐỊA CHỈ + buổi (không theo id — mỗi máy là 1 dòng khách riêng).
      const key = `${addrKey(cust)}|${it.buoi}`
      let g = groups.get(key)
      if (!g) { g = { mas: [] }; groups.set(key, g) }
      if (!g.mas.includes(it.ma_may)) g.mas.push(it.ma_may)
    }

    const today = todayVN()
    const now = nowISO()
    let soPhieu = 0   // số phiếu mang CTP (số chuyến MỚI)
    let soMay = 0     // tổng máy được bảo trì
    let soDong = 0    // số phiếu office được cú quét đóng lại
    let soGhep = 0    // số máy ghép vào chuyến ĐÃ CÓ hôm nay (không CTP mới)

    // 4) Xử từng chuyến.
    for (const [key, g] of groups.entries()) {
      const mas = g.mas
      soMay += mas.length
      const withOpen = mas.filter((m) => openByMa.has(m))

      // 4a) Chuyến này HÔM NAY đã có phiếu (lần quét trước) -> GỘP, KHÔNG tạo CTP mới.
      const existing = todayByKey.get(key)
      if (existing) {
        // Đóng mọi phiếu office đang mở của nhóm (km=0, không thêm CTP).
        for (const m of withOpen) {
          const op = openByMa.get(m)
          const { error: eo } = await supabaseAdmin.from('soct_cong_viec').update({
            ket_qua: 'Hoàn thành', ngay: today, so_lan_cuon: 0, hoan_thanh_luc: now, km: 0,
          }).eq('id', op.id)
          if (eo) throw eo
          soDong++
        }
        // Thêm tất cả mã của nhóm vào ghi chú phiếu chuyến + tăng số lượng.
        const { error: eu } = await supabaseAdmin.from('soct_cong_viec').update({
          ghi_chu: ghepGhiChu(existing.ghi_chu, mas),
          so_luong: (existing.so_luong || 1) + mas.length,
        }).eq('id', existing.id)
        if (eu) throw eu
        soGhep += mas.length
        continue
      }

      if (withOpen.length > 0) {
        // DÙNG LẠI phiếu mở đầu tiên làm phiếu chính (giữ km + ktv_id office đã gán).
        const primary = openByMa.get(withOpen[0])
        const extras = mas.filter((m) => m !== withOpen[0])
        const { error } = await supabaseAdmin.from('soct_cong_viec').update({
          ket_qua: 'Hoàn thành', ngay: today, so_lan_cuon: 0, hoan_thanh_luc: now,
          so_luong: mas.length, ghi_chu: ghepGhiChu(primary.ghi_chu, extras),
        }).eq('id', primary.id)
        if (error) throw error
        soPhieu++; soDong++
        // Các phiếu MỞ khác cùng chuyến: cũng đóng, nhưng km=0 (CTP chỉ tính 1 lần/chuyến).
        for (const m of withOpen.slice(1)) {
          const op = openByMa.get(m)
          const { error: e2 } = await supabaseAdmin.from('soct_cong_viec').update({
            ket_qua: 'Hoàn thành', ngay: today, so_lan_cuon: 0, hoan_thanh_luc: now, km: 0,
          }).eq('id', op.id)
          if (e2) throw e2
          soDong++
        }
      } else {
        // TẠO phiếu mới cho máy đầu; máy sau ghép vào ghi chú (không đẻ row -> không double CTP).
        const primaryMa = mas[0]
        const c0 = custByMa.get(primaryMa)
        const extras = mas.slice(1)
        const { error } = await supabaseAdmin.from('soct_cong_viec').insert({
          ngay: today, ma_may: primaryMa, id_khach_hang: c0.id,
          loai_cong_viec: 'Bảo trì', km: c0.km_mac_dinh || 0, so_luong: mas.length,
          ktv_id: session.id, ket_qua: 'Hoàn thành', trang_thai_hd: 'Chưa hóa đơn',
          created_by: session.id, telegram_sent: true, hoan_thanh_luc: now, so_lan_cuon: 0,
          ghi_chu: ghepGhiChu('', extras),
        })
        if (error) throw error
        soPhieu++
      }
    }

    if (soMay > 0) {
      await broadcastJobsChanged()
      await logAudit(session, 'KTV quét sổ hoàn thành bảo trì', `${soPhieu} phiếu mới · ${soMay} máy (ghép ${soGhep}, đóng ${soDong} phiếu office)`)
    }

    return NextResponse.json({ success: true, soPhieu, soMay, soDong, soGhep, blocked, notFound })
  } catch (error: any) {
    console.error('Error quet-hoan-thanh:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
