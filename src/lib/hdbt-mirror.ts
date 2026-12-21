import { supabaseAdmin } from '@/lib/supabase-admin'

// Đồng bộ phản chiếu (mirror) thông tin từ Hợp đồng Bảo trì ĐANG HIỆU LỰC (soct_hdbt + soct_hdbt_may)
// sang soct_khach_hang để mọi màn đọc cũ (AlertsProvider chuông sắp hết hạn, JobForm huy hiệu HĐ,
// CustomerListTool cột Hết hạn/Lịch) luôn đồng bộ 100% và có thể rollback bất cứ lúc nào.
export async function mirrorActiveHdbtToKhachHang(idKhachHangs: string[]): Promise<void> {
  const uniq = [...new Set(idKhachHangs.filter(Boolean))]
  if (uniq.length === 0) return

  // Lấy toàn bộ bản ghi máy thuộc các HĐ ĐANG HIỆU LỰC của các idKhachHangs này
  const rows: {
    id_khach_hang: string
    thang_bao_tri: string | null
    bat_dau_tu_thang: string | null
    tam_dung_tu_thang: string | null
    tam_dung_den_thang: string | null
    ghi_chu_bao_tri: string | null
    don_gia_bt: number | null
    so_thang_bt: number | null
    soct_hdbt: {
      loai_hd: string
      so_hddv: string | null
      ngay_ky_hddv: string | null
      ngay_bat_dau: string
      ngay_ket_thuc: string
      tam_hoan_tu_thang: string | null
      tam_hoan_den_thang: string | null
      trang_thai: string
    } | {
      loai_hd: string
      so_hddv: string | null
      ngay_ky_hddv: string | null
      ngay_bat_dau: string
      ngay_ket_thuc: string
      tam_hoan_tu_thang: string | null
      tam_hoan_den_thang: string | null
      trang_thai: string
    }[] | null
  }[] = []

  for (let i = 0; i < uniq.length; i += 150) {
    const chunk = uniq.slice(i, i + 150)
    const { data, error } = await supabaseAdmin
      .from('soct_hdbt_may')
      .select(`
        id_khach_hang, thang_bao_tri, bat_dau_tu_thang, tam_dung_tu_thang, tam_dung_den_thang,
        ghi_chu_bao_tri, don_gia_bt, so_thang_bt,
        soct_hdbt!inner (
          loai_hd, so_hddv, ngay_ky_hddv, ngay_bat_dau, ngay_ket_thuc,
          tam_hoan_tu_thang, tam_hoan_den_thang, trang_thai
        )
      `)
      .in('id_khach_hang', chunk)
      .eq('soct_hdbt.trang_thai', 'hieu_luc')
    if (error) {
      console.error('mirrorActiveHdbtToKhachHang select error:', error)
      return
    }
    if (data) rows.push(...data)
  }

  // Với mỗi máy, chọn HĐ hiệu lực có ngay_ket_thuc lớn nhất (mới nhất)
  const bestByKh = new Map<string, { may: typeof rows[number]; hd: NonNullable<Exclude<typeof rows[number]['soct_hdbt'], unknown[]>> }>()
  for (const r of rows) {
    const hd = Array.isArray(r.soct_hdbt) ? r.soct_hdbt[0] : r.soct_hdbt
    if (!hd) continue
    const cur = bestByKh.get(r.id_khach_hang)
    if (!cur || hd.ngay_ket_thuc > cur.hd.ngay_ket_thuc) {
      bestByKh.set(r.id_khach_hang, { may: r, hd })
    }
  }

  for (const khId of uniq) {
    const hit = bestByKh.get(khId)
    if (hit) {
      const { may, hd } = hit
      await supabaseAdmin
        .from('soct_khach_hang')
        .update({
          loai_hd: hd.loai_hd,
          ngay_het_han_hdbt: hd.ngay_ket_thuc,
          so_hddv: hd.so_hddv || null,
          ngay_ky_hddv: hd.ngay_ky_hddv || hd.ngay_bat_dau || null,
          thang_bao_tri: may.thang_bao_tri || null,
          bat_dau_tu_thang: may.bat_dau_tu_thang || null,
          tam_dung_tu_thang: may.tam_dung_tu_thang || null,
          tam_dung_den_thang: may.tam_dung_den_thang || null,
          tam_hoan_cum_tu_thang: hd.tam_hoan_tu_thang || null,
          tam_hoan_cum_den_thang: hd.tam_hoan_den_thang || null,
          ghi_chu_bao_tri: may.ghi_chu_bao_tri || null,
          don_gia_bt: may.don_gia_bt,
          so_thang_bt: may.so_thang_bt,
        })
        .eq('id', khId)
    } else {
      // Máy không còn trong HĐ hiệu lực nào -> gỡ tạm hoãn cụm cũ để khỏi kẹt
      await supabaseAdmin
        .from('soct_khach_hang')
        .update({
          tam_hoan_cum_tu_thang: null,
          tam_hoan_cum_den_thang: null,
        })
        .eq('id', khId)
    }
  }
}
