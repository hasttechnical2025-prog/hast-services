// Nghiệp vụ KM = 0 + Phương tiện — NGUỒN CHÂN LÝ DUY NHẤT (client form, server, export).
// Phương tiện KHÔNG lưu cột riêng: nó là nhãn "[Tên]" ở ĐẦU ghi chú (để KTV đọc trên Telegram),
// cấu hình danh sách + cờ km=0 nằm ở soct_cau_hinh['phuong_tien_ds'] (admin sửa, không cần deploy).
// Không import gì phía server.

export type PhuongTien = { ten: string; km0: boolean; mac_dinh?: boolean }

// Danh sách khởi tạo (fallback khi chưa cấu hình). Xe máy = mặc định, tính km.
export const PT_DEFAULT: PhuongTien[] = [
  { ten: 'Xe máy', km0: false, mac_dinh: true },
  { ten: 'Xe công ty', km0: true },
  { ten: 'CPN', km0: true },
  { ten: 'Gửi ship', km0: true },
]

// Parse JSON cấu hình -> danh sách phương tiện an toàn (bỏ dòng trống, ép kiểu).
export function parsePhuongTienList(raw?: string | null): PhuongTien[] {
  try {
    const a = JSON.parse(raw || '')
    if (Array.isArray(a) && a.length) {
      const list = a
        .map((x: any) => ({ ten: String(x?.ten ?? '').replace(/[\[\]]/g, '').trim(), km0: !!x?.km0, mac_dinh: !!x?.mac_dinh }))
        .filter((x: PhuongTien) => x.ten)
      if (list.length) return list
    }
  } catch { /* dùng mặc định */ }
  return PT_DEFAULT
}

export function ptMacDinh(list: PhuongTien[]): string {
  return (list.find(p => p.mac_dinh) || list[0])?.ten || 'Xe máy'
}

// Bóc nhãn "[Tên]" ở ĐẦU ghi chú — CHỈ khi Tên khớp 1 phương tiện trong danh sách
// (tránh hiểu nhầm "[gấp]..." do người dùng tự gõ là phương tiện). Trả { pt, note }.
const TAG_RE = /^\s*\[([^\]]+)\]\s*/
export function splitGhiChu(ghiChu: string | null | undefined, list: PhuongTien[]): { pt: string | null; note: string } {
  const s = String(ghiChu || '')
  const m = TAG_RE.exec(s)
  if (m) {
    const name = m[1].trim()
    if (list.some(p => p.ten.toLowerCase() === name.toLowerCase())) return { pt: name, note: s.slice(m[0].length) }
  }
  return { pt: null, note: s }
}

// Ghép nhãn phương tiện vào đầu ghi chú. Mặc định (Xe máy) -> KHÔNG gắn nhãn.
export function composeGhiChu(pt: string, note: string, list: PhuongTien[]): string {
  const p = String(pt || '').trim()
  const n = String(note || '').trim()
  if (!p || p.toLowerCase() === ptMacDinh(list).toLowerCase()) return n
  return n ? `[${p}] ${n}` : `[${p}]`
}

// Tên phương tiện để hiển thị/xuất Excel (bóc từ nhãn; "CPN" gõ tay kiểu cũ -> "CPN"; còn lại -> mặc định).
export function phuongTienLabel(ghiChu: string | null | undefined, list: PhuongTien[]): string {
  const { pt } = splitGhiChu(ghiChu, list)
  if (pt) return pt
  if (/cpn/i.test(String(ghiChu || ''))) return 'CPN'
  return ptMacDinh(list)
}

// KM = 0 nếu: loại việc "Hỗ trợ online" HOẶC phương tiện (nhãn đầu ghi chú) có cờ km0
// HOẶC ghi chú chứa "CPN" (fallback phiếu cũ / gõ tay). Nhận ghi chú ĐÃ GHÉP nhãn.
export function kmZero(loai: string | null | undefined, ghiChu: string | null | undefined, list: PhuongTien[]): boolean {
  if (String(loai || '').trim().toLowerCase() === 'hỗ trợ online') return true
  const { pt } = splitGhiChu(ghiChu, list)
  if (pt) {
    const f = list.find(p => p.ten.toLowerCase() === pt.toLowerCase())
    if (f?.km0) return true
  }
  return /cpn/i.test(String(ghiChu || ''))
}

export const PHUONG_TIEN_CFG_KEY = 'phuong_tien_ds'
