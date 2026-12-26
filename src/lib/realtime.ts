// Phát tín hiệu realtime qua Supabase Realtime "Broadcast" (HTTP endpoint).
// Server phát; client lắng nghe topic 'soct_jobs' rồi refetch qua API đã xác thực.
// Không mở quyền đọc bảng cho anon key -> dữ liệu vẫn kín.

export const JOBS_TOPIC = 'soct_jobs'
export const JOBS_EVENT = 'changed'

// Topic riêng cho đơn nghỉ phép (đăng ký / duyệt) -> KTV & màn duyệt tự cập nhật.
export const LEAVE_TOPIC = 'soct_leave'
export const LEAVE_EVENT = 'changed'

// Kho hàng / tồn kho (thêm-sửa-xóa mặt hàng, hàng về, import) -> danh sách kho tự cập nhật.
export const KHO_TOPIC = 'soct_kho'
// Khách hàng / điểm máy / khách cụm (thêm-sửa-xóa, gán cụm) -> danh sách khách tự cập nhật.
export const KHACH_TOPIC = 'soct_khach'
// Các nghiệp vụ office khác — mỗi domain một topic để tránh refetch thừa.
export const CONGNO_TOPIC = 'soct_congno'
export const GIAMDINH_TOPIC = 'soct_giamdinh'
export const DATHANG_TOPIC = 'soct_dathang'
export const BAOTRI_TOPIC = 'soct_baotri'
export const THUECPC_TOPIC = 'soct_thuecpc'
// Lệnh xuất hàng (kinh doanh) — topic RIÊNG để không refetch chéo Kanban kỹ thuật.
export const LENHXUAT_TOPIC = 'soct_lenhxuat'
// CSKH — nhật ký chăm sóc / việc hẹn / khách tiềm năng -> module CSKH + chuông "đến hẹn" tự cập nhật.
export const CSKH_TOPIC = 'soct_cskh'
// Phiếu đề nghị (BM38) — topic RIÊNG để tạo/sửa phiếu nháp không kích refetch toàn bảng kho hàng.
export const PHIEUDENGHI_TOPIC = 'soct_phieudenghi'
// Counter Reader — cập nhật realtime khi KTV cài đặt, Agent đẩy counter/heartbeat đầu tiên, hoặc Office thao tác.
export const COUNTER_TOPIC = 'soct_counter'
// Print & Scan SMB Deploy — cập nhật realtime khi PC khách hoàn tất cài đặt, sửa tên hoặc đóng phiên.
export const DEPLOY_TOPIC = 'soct_deploy'
export const DATA_EVENT = 'changed'

async function broadcast(topic: string, event: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return

  try {
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        messages: [{ topic, event, payload: { at: Date.now() } }],
      }),
    })
  } catch (error) {
    // Realtime lỗi không được làm hỏng mutation chính
    console.error(`Broadcast ${topic} failed:`, error)
  }
}

export function broadcastJobsChanged(): Promise<void> {
  // Cập nhật "Bảng việc hôm nay" trên nhóm Telegram (fire-and-forget; tự gated config + throttle;
  // lỗi nuốt gọn) — phủ mọi đường phiếu đổi mà không phải sửa từng endpoint.
  import('@/lib/tele-board').then(m => m.refreshTeleBoard()).catch(() => { /* bỏ qua */ })
  return broadcast(JOBS_TOPIC, JOBS_EVENT)
}

export function broadcastLeaveChanged(): Promise<void> {
  return broadcast(LEAVE_TOPIC, LEAVE_EVENT)
}

export function broadcastKhoChanged(): Promise<void> {
  return broadcast(KHO_TOPIC, DATA_EVENT)
}

export function broadcastKhachChanged(): Promise<void> {
  return broadcast(KHACH_TOPIC, DATA_EVENT)
}

export function broadcastCongNoChanged(): Promise<void> {
  return broadcast(CONGNO_TOPIC, DATA_EVENT)
}

export function broadcastGiamDinhChanged(): Promise<void> {
  return broadcast(GIAMDINH_TOPIC, DATA_EVENT)
}

export function broadcastDatHangChanged(): Promise<void> {
  return broadcast(DATHANG_TOPIC, DATA_EVENT)
}

export function broadcastBaoTriChanged(): Promise<void> {
  return broadcast(BAOTRI_TOPIC, DATA_EVENT)
}

export function broadcastThueCpcChanged(): Promise<void> {
  return broadcast(THUECPC_TOPIC, DATA_EVENT)
}

export function broadcastLenhXuatChanged(): Promise<void> {
  return broadcast(LENHXUAT_TOPIC, DATA_EVENT)
}

export function broadcastCskhChanged(): Promise<void> {
  return broadcast(CSKH_TOPIC, DATA_EVENT)
}

export function broadcastPhieuDeNghiChanged(): Promise<void> {
  return broadcast(PHIEUDENGHI_TOPIC, DATA_EVENT)
}

export function broadcastCounterChanged(): Promise<void> {
  return broadcast(COUNTER_TOPIC, DATA_EVENT)
}

export function broadcastDeployChanged(): Promise<void> {
  return broadcast(DEPLOY_TOPIC, DATA_EVENT)
}
