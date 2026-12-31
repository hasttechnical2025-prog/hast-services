import { NextResponse } from 'next/server'
import { supabaseAdmin, selectAll } from '@/lib/supabase-admin'
import { requireRole } from '@/lib/session'
import { broadcastJobsChanged, broadcastKhoChanged, broadcastBaoTriChanged, broadcastCongNoChanged } from '@/lib/realtime'
import { INVOICE_MAX_DECIMALS, roundDec } from '@/lib/invoice-math'
import { getCauHinh } from '@/lib/config'
import { parsePhuongTienList, kmZero, PHUONG_TIEN_CFG_KEY } from '@/lib/km-rule'
import { logAudit } from '@/lib/audit'
import { clampTapISO, clampPhut } from '@/lib/thoi-gian'
import { sendTelegramMessage, editTelegramMessageText } from '@/lib/telegram'
import { laLoaiPhucVuCSKH, syncCskhFromPhieu } from '@/lib/cskh'
import { normReport } from '@/lib/report'
import { ensureVatTuSnapshot } from '@/lib/vat-tu-snapshot'
import { isKtvBlockedOnDate, type KtvLeaveLite } from '@/lib/nghi-phep'

async function isKtvOnApprovedFullLeave(userId: string, ngay: string | null | undefined): Promise<boolean> {
  if (!userId || !ngay || !/^\d{4}-\d{2}-\d{2}$/.test(ngay)) return false
  const { data } = await supabaseAdmin
    .from('soct_nghi_phep')
    .select('user_id, tu_ngay, den_ngay, buoi, trang_thai')
    .eq('user_id', userId)
    .eq('trang_thai', 'da_duyet')
    .lte('tu_ngay', ngay)
    .gte('den_ngay', ngay)
  return isKtvBlockedOnDate((data || []) as KtvLeaveLite[], ngay, userId)
}

// Giao mực / Thay vật tư BẮT BUỘC có Số phiếu + ít nhất 1 vật tư (loại khác thì không).
// Chặn ở server để gọi API trực tiếp cũng không lọt. Trả chuỗi lỗi hoặc null.
const LOAI_CV_CAN_VAT_TU = ['Giao mực', 'Thay vật tư']
// Chốt km khi lưu phiếu — luật km=0 dùng chung @/lib/km-rule (Hỗ trợ online / phương tiện có cờ km0 /
// fallback "CPN"). Lưới an toàn phía server (áp cả /admin, /m, PDF import); client gửi km>0 -> dùng.
// honorExplicit=true (SỬA phiếu): lấy ĐÚNG km gửi lên, KỂ CẢ 0 — admin chủ đích đặt km=0.
// honorExplicit=false (TẠO mới): km trống/0 (vd mobile gửi cứng 0) -> TỰ lấy km_mac_dinh của điểm máy.
async function resolveKm(loai_cong_viec: any, ghi_chu: any, km: any, id_khach_hang: any, honorExplicit = false): Promise<number> {
  const cfg = await getCauHinh()
  const ptList = parsePhuongTienList(cfg[PHUONG_TIEN_CFG_KEY])
  if (kmZero(loai_cong_viec, ghi_chu, ptList)) return 0
  const kmNum = Number(km) || 0
  // Sửa phiếu: có gửi km (số, kể cả 0) -> tôn trọng, KHÔNG lấp km_mac_dinh. Chỉ bỏ qua khi km thực sự trống.
  if (honorExplicit && km !== null && km !== undefined && km !== '') return kmNum
  if (kmNum > 0) return kmNum
  if (!id_khach_hang) return 0
  const { data: kh } = await supabaseAdmin.from('soct_khach_hang').select('km_mac_dinh').eq('id', id_khach_hang).single()
  return Number(kh?.km_mac_dinh) || 0
}
function loiThieuVatTu(loai_cong_viec: any, report: any, vat_tu: any): string | null {
  if (!LOAI_CV_CAN_VAT_TU.includes(String(loai_cong_viec || '').trim())) return null
  if (!String(report || '').trim()) return `"${loai_cong_viec}" bắt buộc phải có Số phiếu (Report).`
  if (!(Array.isArray(vat_tu) && vat_tu.some((v: any) => String(v?.ma_hang || '').trim()))) {
    return `"${loai_cong_viec}" bắt buộc phải có ít nhất 1 vật tư/linh kiện.`
  }
  return null
}

// Escape HTML để dữ liệu người dùng không phá parse_mode='HTML' của Telegram
function esc(s: any): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function fmtDate(s: any): string {
  if (!s) return ''
  const d = new Date(s)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

// ===== Thông báo Telegram khi giao việc — GỬI TRỰC TIẾP TỪ API =====
// Trước đây dựa vào Supabase Database Webhook bắn sang /api/webhook/supabase; đó là mắt
// xích NGOÀI, hay hỏng (đã gây mất thông báo). Nay API tự gửi + set telegram_sent=true
// để webhook DB (nếu còn bật) bỏ qua, không bắn trùng.
async function fetchTgUser(id: string | null | undefined): Promise<{ name: string, tg: string }> {
  if (!id) return { name: '', tg: '' }
  const { data } = await supabaseAdmin.from('soct_users').select('full_name, telegram_id').eq('id', id).single()
  return { name: data?.full_name || '', tg: data?.telegram_id || '' }
}
function assigneeLine(n1: string, n2: string): string | null {
  if (n1 && n2) return `👥 <b>Phân công:</b> ${esc(n1)} (chính), ${esc(n2)} (kèm)`
  if (n1) return `👤 <b>Phân công:</b> ${esc(n1)}`
  if (n2) return `👤 <b>Phân công:</b> ${esc(n2)} (kèm)`
  return null
}
// Địa chỉ KTV cần đến: ƯU TIÊN vị trí đặt máy (máy thuê hay khác địa chỉ hóa đơn),
// thiếu thì mới dùng địa chỉ (hóa đơn) của khách. Tránh KTV đi nhầm chỗ.
function khDiaChi(kh: any): string {
  return kh?.vi_tri_dat_may || kh?.dia_chi || 'Không rõ'
}
function buildJobMsg(job: any, kh: any, heading: string, extraLine: string | null, assignee: string | null, creatorName?: string): string {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app'
  return [
    heading, extraLine, assignee,
    `🗓 <b>Ngày thực hiện:</b> ${fmtDate(job.ngay)}`,
    `📌 <b>Loại công việc:</b> ${esc(job.loai_cong_viec)}`,
    `🏢 <b>Khách hàng:</b> ${esc(kh?.ten_khach_hang || 'Không rõ')}`,
    `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
    `🖨 <b>Model máy:</b> ${esc(kh?.model || 'N/A')}`,
    job.ma_may ? `🔢 <b>Mã máy:</b> ${esc(job.ma_may)}` : null,
    job.report ? `📄 <b>Số phiếu:</b> ${esc(job.report)}` : null,
    `📝 <b>Ghi chú:</b> ${esc(job.ghi_chu || 'Không')}`,
    creatorName ? `👤 <b>Người tạo phiếu:</b> ${esc(creatorName)}` : null,
    '', `👉 <a href="${appUrl}/ktv">Mở App KTV</a>`, '',
    '<b>HAST — Sổ công tác</b>', 'Hệ thống quản lý giao việc tự động',
  ].filter(l => l !== null && l !== undefined).join('\n')
}

// Phiếu MỚI: chưa gán -> báo group; gán sẵn -> DM KTV chính/kèm.
async function notifyNewJob(job: any, creatorName: string): Promise<number | null> {
  try {
    const { data: kh } = await supabaseAdmin.from('soct_khach_hang').select('ten_khach_hang, dia_chi, model, vi_tri_dat_may').eq('id', job.id_khach_hang).single()
    const u1 = await fetchTgUser(job.ktv_id), u2 = await fetchTgUser(job.ktv2_id)
    const assignee = assigneeLine(u1.name, u2.name)
    const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID
    if (!job.ktv_id && groupChatId) {
      const res = await sendTelegramMessage(groupChatId, buildJobMsg(job, kh, '🆕 <b>CÔNG VIỆC MỚI — CHỜ NHẬN</b>', null, assignee, creatorName))
      if (res.success && res.messageId) {
        return res.messageId
      }
      // Gửi group fail (bot bị kick / sai chat id / đang bảo trì) HOẶC thiếu message_id ->
      // phiếu sẽ KHÔNG có id để cập nhật "ĐÃ CÓ NGƯỜI NHẬN" về sau. Log để soi được nguyên nhân.
      console.error(`[notifyNewJob] gửi tin CHỜ NHẬN không lấy được message_id (job ${job.id}): success=${res.success}, messageId=${res.messageId}`)
    } else if (!job.ktv_id && !groupChatId) {
      console.error('[notifyNewJob] thiếu env TELEGRAM_GROUP_CHAT_ID -> không gửi được tin CHỜ NHẬN lên group')
    }
    if (job.ktv_id && u1.tg) await sendTelegramMessage(u1.tg, buildJobMsg(job, kh, '🔔 <b>CÔNG VIỆC ĐƯỢC GIAO</b>', `Xin chào ${esc(u1.name)}, bạn có một công việc!`, assignee, creatorName))
    if (job.ktv2_id && u2.tg) await sendTelegramMessage(u2.tg, buildJobMsg(job, kh, '🔔 <b>CÔNG VIỆC ĐI KÈM ĐƯỢC GIAO</b>', `Xin chào ${esc(u2.name)}, bạn được gán làm KTV kèm cho một công việc!`, assignee, creatorName))
  } catch (e) { console.error('notifyNewJob failed:', e) }
  return null
}

// Giao LẠI (admin sửa phiếu): DM người MỚI được gán và KTV CŨ bị thu hồi / điều chuyển.
async function notifyReassign(job: any, prevKtv1: string | null, prevKtv2: string | null, creatorName: string) {
  try {
    const { data: kh } = await supabaseAdmin.from('soct_khach_hang').select('ten_khach_hang, dia_chi, model, vi_tri_dat_may').eq('id', job.id_khach_hang).single()
    const u1 = await fetchTgUser(job.ktv_id), u2 = await fetchTgUser(job.ktv2_id)
    const assignee = assigneeLine(u1.name, u2.name)
    const tenKh = kh?.ten_khach_hang || 'Không rõ'

    // 1. KTV CHÍNH MỚI được gán (KTV B)
    if (job.ktv_id && job.ktv_id !== prevKtv1 && u1.tg) {
      await sendTelegramMessage(u1.tg, buildJobMsg(job, kh, '🔔 <b>CÔNG VIỆC ĐƯỢC GIAO</b>', `Xin chào ${esc(u1.name)}, bạn có một công việc!`, assignee, creatorName))
    }

    // 2. KTV KÈM MỚI được gán
    if (job.ktv2_id && job.ktv2_id !== prevKtv2 && u2.tg) {
      await sendTelegramMessage(u2.tg, buildJobMsg(job, kh, '🔔 <b>CÔNG VIỆC ĐI KÈM ĐƯỢC GIAO</b>', `Xin chào ${esc(u2.name)}, bạn được gán làm KTV kèm cho một công việc!`, assignee, creatorName))
    }

    // 3. KTV CHÍNH CŨ (prevKtv1): bị BỎ GÁN hoặc ĐIỀU CHUYỂN sang người khác
    if (prevKtv1 && prevKtv1 !== job.ktv_id && prevKtv1 !== job.ktv2_id) {
      const oldU1 = await fetchTgUser(prevKtv1)
      if (oldU1.tg) {
        if (!job.ktv_id) {
          // Bỏ gán KTV chính -> việc chuyển về Chờ nhận
          const msgThuHoi = [
            '⚠️ <b>CÔNG VIỆC ĐÃ ĐƯỢC THU HỒI / HỦY PHÂN CÔNG</b>',
            `Công việc tại <b>${esc(tenKh)}</b> đã được văn phòng chuyển lại trạng thái <b>Chờ nhận</b>.`,
            `🗓 <b>Ngày thực hiện:</b> ${fmtDate(job.ngay)}`,
            `📌 <b>Loại công việc:</b> ${esc(job.loai_cong_viec)}`,
            `🏢 <b>Khách hàng:</b> ${esc(tenKh)}`,
            `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
            job.ma_may ? `🔢 <b>Mã máy:</b> ${esc(job.ma_may)}` : null,
            job.report ? `📄 <b>Số phiếu:</b> ${esc(job.report)}` : null,
            creatorName ? `👤 <b>Người thực hiện:</b> ${esc(creatorName)}` : null,
            '',
            '<b>HAST — Sổ công tác</b>',
          ].filter(l => l !== null && l !== undefined).join('\n')
          await sendTelegramMessage(oldU1.tg, msgThuHoi)
        } else {
          // Đổi KTV chính từ A sang B
          const msgDieuChuyen = [
            'ℹ️ <b>CÔNG VIỆC ĐÃ ĐƯỢC ĐIỀU CHUYỂN</b>',
            `Công việc tại <b>${esc(tenKh)}</b> đã được văn phòng phân công cho <b>${esc(u1.name || 'KTV khác')}</b>.`,
            `🗓 <b>Ngày thực hiện:</b> ${fmtDate(job.ngay)}`,
            `📌 <b>Loại công việc:</b> ${esc(job.loai_cong_viec)}`,
            `🏢 <b>Khách hàng:</b> ${esc(tenKh)}`,
            `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
            job.ma_may ? `🔢 <b>Mã máy:</b> ${esc(job.ma_may)}` : null,
            job.report ? `📄 <b>Số phiếu:</b> ${esc(job.report)}` : null,
            creatorName ? `👤 <b>Người điều chuyển:</b> ${esc(creatorName)}` : null,
            '',
            '<b>HAST — Sổ công tác</b>',
          ].filter(l => l !== null && l !== undefined).join('\n')
          await sendTelegramMessage(oldU1.tg, msgDieuChuyen)
        }
      }
    }

    // 4. KTV KÈM CŨ (prevKtv2): bị BỎ GÁN hoặc ĐIỀU CHUYỂN
    if (prevKtv2 && prevKtv2 !== job.ktv2_id && prevKtv2 !== job.ktv_id) {
      const oldU2 = await fetchTgUser(prevKtv2)
      if (oldU2.tg) {
        if (!job.ktv2_id) {
          const msgThuHoi2 = [
            '⚠️ <b>CÔNG VIỆC ĐÃ ĐƯỢC THU HỒI / HỦY PHÂN CÔNG (KÈM)</b>',
            `Phân công đi kèm công việc tại <b>${esc(tenKh)}</b> đã được văn phòng hủy.`,
            `🗓 <b>Ngày thực hiện:</b> ${fmtDate(job.ngay)}`,
            `📌 <b>Loại công việc:</b> ${esc(job.loai_cong_viec)}`,
            `🏢 <b>Khách hàng:</b> ${esc(tenKh)}`,
            `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
            job.ma_may ? `🔢 <b>Mã máy:</b> ${esc(job.ma_may)}` : null,
            job.report ? `📄 <b>Số phiếu:</b> ${esc(job.report)}` : null,
            creatorName ? `👤 <b>Người thực hiện:</b> ${esc(creatorName)}` : null,
            '',
            '<b>HAST — Sổ công tác</b>',
          ].filter(l => l !== null && l !== undefined).join('\n')
          await sendTelegramMessage(oldU2.tg, msgThuHoi2)
        } else {
          const msgDieuChuyen2 = [
            'ℹ️ <b>CÔNG VIỆC ĐÃ ĐƯỢC ĐIỀU CHUYỂN (KÈM)</b>',
            `Vị trí KTV đi kèm tại <b>${esc(tenKh)}</b> đã được văn phòng phân công cho <b>${esc(u2.name || 'KTV khác')}</b>.`,
            `🗓 <b>Ngày thực hiện:</b> ${fmtDate(job.ngay)}`,
            `📌 <b>Loại công việc:</b> ${esc(job.loai_cong_viec)}`,
            `🏢 <b>Khách hàng:</b> ${esc(tenKh)}`,
            `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
            job.ma_may ? `🔢 <b>Mã máy:</b> ${esc(job.ma_may)}` : null,
            job.report ? `📄 <b>Số phiếu:</b> ${esc(job.report)}` : null,
            creatorName ? `👤 <b>Người điều chuyển:</b> ${esc(creatorName)}` : null,
            '',
            '<b>HAST — Sổ công tác</b>',
          ].filter(l => l !== null && l !== undefined).join('\n')
          await sendTelegramMessage(oldU2.tg, msgDieuChuyen2)
        }
      }
    }
  } catch (e) { console.error('notifyReassign failed:', e) }
}

// SỬA TẠI CHỖ tin nhắn CHỜ NHẬN/ĐÃ CÓ NGƯỜI NHẬN trên group cho khớp trạng thái phân
// công HIỆN TẠI của phiếu. Dùng CHUNG cho: KTV nhận từ pool, admin gán/bỏ gán KTV -> mọi
// đường đều cập nhật đồng nhất. Nếu phiếu chưa từng có tin trên group (tạo trực tiếp cho KTV)
// mà nay bỏ gán về Chờ nhận -> gửi MỚI lên group và lưu telegram_message_id vào phiếu.
async function syncGroupJobMessage(jobId: string): Promise<void> {
  try {
    const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID
    if (!groupChatId) return
    const { data } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('ngay, ma_may, report, ghi_chu, loai_cong_viec, created_by, ktv_id, ktv2_id, telegram_message_id, soct_khach_hang ( ten_khach_hang, dia_chi, model, vi_tri_dat_may )')
      .eq('id', jobId).single()
    if (!data) return

    const kh = (data as any).soct_khach_hang
    let creatorName = ''
    if (data.created_by) {
      const { data: creator } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', data.created_by).single()
      creatorName = creator?.full_name || ''
    }
    const u1 = await fetchTgUser(data.ktv_id), u2 = await fetchTgUser(data.ktv2_id)
    const hasOwner = !!data.ktv_id
    const phuTrach = u1.name && u2.name ? `👥 <b>Phụ trách:</b> ${esc(u1.name)} (chính), ${esc(u2.name)} (kèm)`
      : u1.name ? `👤 <b>Phụ trách:</b> ${esc(u1.name)}` : null
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app'

    const msg = [
      hasOwner ? '✅ <b>CÔNG VIỆC ĐÃ CÓ NGƯỜI NHẬN</b>' : '🆕 <b>CÔNG VIỆC MỚI — CHỜ NHẬN</b>',
      phuTrach,
      `🗓 <b>Ngày thực hiện:</b> ${fmtDate(data.ngay)}`,
      `📌 <b>Loại công việc:</b> ${esc(data.loai_cong_viec)}`,
      `🏢 <b>Khách hàng:</b> ${esc(kh?.ten_khach_hang || 'Không rõ')}`,
      `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
      `🖨 <b>Model máy:</b> ${esc(kh?.model || 'N/A')}`,
      data.ma_may ? `🔢 <b>Mã máy:</b> ${esc(data.ma_may)}` : null,
      data.report ? `📄 <b>Số phiếu:</b> ${esc(data.report)}` : null,
      `📝 <b>Ghi chú:</b> ${esc(data.ghi_chu || 'Không')}`,
      creatorName ? `👤 <b>Người tạo phiếu:</b> ${esc(creatorName)}` : null,
      hasOwner ? null : `\n👉 <a href="${appUrl}/ktv">Mở App KTV</a>`,
      '',
      '<b>HAST — Sổ công tác</b>',
      'Hệ thống quản lý giao việc tự động',
    ].filter(l => l !== null && l !== undefined).join('\n')

    if (data.telegram_message_id) {
      const ok = await editTelegramMessageText(groupChatId, Number(data.telegram_message_id), msg)
      // Nếu sửa tin thất bại (tin cũ bị xóa) và việc đang Chờ nhận -> gửi tin mới lên group
      if (!ok && !hasOwner) {
        const res = await sendTelegramMessage(groupChatId, msg)
        if (res.success && res.messageId) {
          await supabaseAdmin.from('soct_cong_viec').update({ telegram_message_id: res.messageId }).eq('id', jobId)
        }
      }
    } else if (!hasOwner) {
      // Phiếu chưa từng có tin trên group (ban đầu giao trực tiếp KTV) -> nay bỏ gán đưa về Chờ nhận:
      // Gửi MỚI một tin lên group và lưu message_id vào phiếu để KTV nhận sau này có thể cập nhật.
      const res = await sendTelegramMessage(groupChatId, msg)
      if (res.success && res.messageId) {
        await supabaseAdmin.from('soct_cong_viec').update({ telegram_message_id: res.messageId }).eq('id', jobId)
      } else {
        console.error(`[syncGroupJobMessage] gửi tin mới CHỜ NHẬN thất bại (job ${jobId}):`, res)
      }
    }
  } catch (e) { console.error('syncGroupJobMessage failed:', e) }
}

// Lấy danh sách công việc kèm thông tin khách hàng, kỹ thuật viên và vật tư liên quan
// KTV thấy việc gán cho chính mình VÀ việc chưa gán ai (pool chờ nhận)
export async function GET(request: Request) {
  try {
    const session = await requireRole()
    if (!session) {
      return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const dateStr = searchParams.get('date')          // lọc đúng 1 ngày (YYYY-MM-DD)
    const report = (searchParams.get('report') || '').trim() // tìm theo số phiếu
    const tuNgay = searchParams.get('tuNgay') || ''   // lọc từ ngày (YYYY-MM-DD)
    const denNgay = searchParams.get('denNgay') || '' // lọc đến ngày
    const ketQuaList = searchParams.get('ket_qua') || '' // lọc theo trạng thái
    // Tìm toàn cục (mã máy + tên/địa chỉ/vị trí khách) — server-side để tìm được cả phiếu ngoài trang đã tải.
    // Chỉ UI 2027 gửi `q`; các client cũ không gửi nên không ảnh hưởng.
    const q = (searchParams.get('q') || '').trim()
    // Lọc ký tự phá cú pháp PostgREST .or()/.in() rồi mới nội suy.
    const qSafe = q.replace(/[,()]/g, ' ').trim()
    // Tìm theo VẬT TƯ (UI 2027): lọc phiếu CÓ CHỨA mã/tên hàng. Toàn cục (bỏ lọc ngày) như Số phiếu.
    const vatTu = (searchParams.get('vat_tu') || '').trim()
    const vatTuSafe = vatTu.replace(/[,()]/g, ' ').trim()
    // GIẢM EGRESS: client KHÔNG cần tiền vật tư (vd /ktv — thợ không xem giá) gửi ?light=1 →
    // bỏ don_gia/vat/thanh_tien/hoa_don khỏi embed vật tư (payload nhẹ ~40% phần vật tư).
    // Client có sẵn SharedDataProvider (vd /qlkt Giao việc, AlertsProvider) gửi ?compact=1 →
    // bỏ embed tên khách/KTV/tên hàng (ghép từ shared map lúc render). /m và /ktv KHÔNG gửi
    // compact nên response giữ nguyên 100%.
    const light = searchParams.get('light') === '1'
    const compact = searchParams.get('compact') === '1'
    const vtEmbed = light
      ? (compact
          ? 'soct_chi_tiet_vat_tu ( id, ma_hang, so_luong, da_tra )'
          : 'soct_chi_tiet_vat_tu ( id, ma_hang, so_luong, da_tra, soct_kho_hang ( ten_hang ) )')
      : (compact
          ? 'soct_chi_tiet_vat_tu ( id, ma_hang, so_luong, don_gia, vat, thanh_tien, hoa_don, da_tra, ten_hang_hd )'
          : `soct_chi_tiet_vat_tu (
            id, ma_hang, so_luong, don_gia, vat, thanh_tien, hoa_don, da_tra, ten_hang_hd,
            soct_kho_hang ( ten_hang )
          )`)

    // Cột chọn dùng chung cho MỌI nhánh GET (giữ 1 nguồn để không lệch cột giữa các nhánh).
    const refEmbeds = compact
      ? ''
      : `soct_khach_hang (
            ten_khach_hang,
            dia_chi,
            model,
            vi_tri_dat_may
          ),
          soct_users!ktv_id (
            full_name
          ),
          ktv2:soct_users!ktv2_id (
            full_name
          ),
          moi_ktv:soct_users!moi_ktv_id (
            full_name
          ),
          moi_boi_user:soct_users!moi_boi (
            full_name
          ),`
    const baseSelect = `
          id, ngay, ma_may, id_khach_hang, loai_cong_viec, km, ket_qua, report, ghi_chu, mien_phi, bbbg_luc, ktv_id, ktv2_id, so_luong, created_by, created_at, da_nop_phieu, trang_thai_hd, so_hoa_don, minvoice_luc, nguon_nhan, so_lan_cuon,
          bat_dau_luc, hoan_thanh_luc, so_phut_xu_ly, moi_ktv_id, moi_boi, moi_luc, nhan_luc, ngay_hen, phieu_goc_id,
          ${refEmbeds}
          ${vtEmbed}`

    // GIẢM EGRESS (siết thêm): /ktv chỉ cần việc ĐANG hoạt động (≠ Hoàn thành) + phiếu của MÌNH
    // đã xong nhưng CHƯA nộp giấy. Trước đây trả CẢ lịch sử phiếu Hoàn thành của KTV mỗi lần poll
    // (payload lớn, nhiều thợ poll liên tục). ktvScope=active ⇒ 2 truy vấn gọn rồi gộp. UI /ktv KHÔNG đổi.
    if (session.role === 'ktv' && searchParams.get('ktvScope') === 'active') {
      const me = session.id
      const active = await selectAll((from, to) => supabaseAdmin
        .from('soct_cong_viec')
        .select(baseSelect)
        .is('nguon', null)
        .neq('ket_qua', 'Hoàn thành')
        .or(`ktv_id.eq.${me},ktv2_id.eq.${me},moi_ktv_id.eq.${me},ktv_id.is.null`)
        .order('ngay', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, to))
      // Phiếu cứng của tôi đã Hoàn thành nhưng chưa nộp bản giấy (khớp bộ lọc `unreturned` ở client).
      const unreturned = await selectAll((from, to) => supabaseAdmin
        .from('soct_cong_viec')
        .select(baseSelect)
        .is('nguon', null)
        .eq('ktv_id', me)
        .eq('ket_qua', 'Hoàn thành')
        .not('report', 'is', null)
        .neq('report', '')
        .eq('da_nop_phieu', false)
        .order('ngay', { ascending: false })
        .range(from, to))
      return NextResponse.json({ data: [...active, ...unreturned] })
    }

    // q có giá trị -> tìm trước các khách khớp tên/địa chỉ (embed không OR được với bảng gốc),
    // rồi lọc cong_viec theo (mã máy ilike q) HOẶC (id_khach_hang thuộc danh sách khách khớp).
    let khIdsForQ: string[] = []
    if (qSafe) {
      const { data: khs } = await supabaseAdmin
        .from('soct_khach_hang')
        .select('id')
        .or(`ten_khach_hang.ilike.%${qSafe}%,dia_chi.ilike.%${qSafe}%,vi_tri_dat_may.ilike.%${qSafe}%`)
        .limit(2000)
      khIdsForQ = (khs || []).map((k: any) => k.id)
    }

    // Khớp vật tư: mã hàng (ilike) + tên trên dòng (ten_hang_hd) + tên trong kho (ten_hang -> ma_hang).
    // Lọc phiếu qua embed !inner nên KHÔNG phải tải danh sách id phiếu khổng lồ khi mã phổ biến.
    let vtOr = ''
    if (vatTuSafe) {
      const { data: khoM } = await supabaseAdmin
        .from('soct_kho_hang').select('ma_hang').ilike('ten_hang', `%${vatTuSafe}%`).limit(500)
      const maList = Array.from(new Set((khoM || [])
        .map((k: any) => String(k.ma_hang || '').trim())
        .filter((m: string) => m && !/[,()]/.test(m))))
      const parts = [`ma_hang.ilike.%${vatTuSafe}%`, `ten_hang_hd.ilike.%${vatTuSafe}%`]
      if (maList.length) parts.push(`ma_hang.in.(${maList.join(',')})`)
      vtOr = parts.join(',')
    }

    const data = await selectAll((from, to) => {
      let query = supabaseAdmin
        .from('soct_cong_viec')
        .select(`${baseSelect}${vatTuSafe ? ', vt_filter:soct_chi_tiet_vat_tu!inner(id)' : ''}`)
        .order('ngay', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, to)

      // Ẩn phiếu TỔNG HỢP (nguon != null: 'thue_cpc' billing, 'tach_hd' tách hóa đơn) khỏi Sổ công
      // tác — chúng chỉ phục vụ Kanban HĐ / Công nợ, không phải việc KTV.
      query = query.is('nguon', null)

      if (session.role === 'ktv') {
        // Việc mình làm CHÍNH + việc mình làm KÈM (ktv2_id) + việc trong pool (chưa gán KTV)
        // + việc được người khác MỜI mình nhận (moi_ktv_id) -> để hiện hộp thư lời mời.
        // Thiếu ktv2_id -> KTV kèm không nhận được phiếu từ server dù client có lọc đúng.
        query = query.or(`ktv_id.eq.${session.id},ktv2_id.eq.${session.id},moi_ktv_id.eq.${session.id},ktv_id.is.null`)
      }
      if (dateStr) query = query.eq('ngay', dateStr)
      // Tìm theo Số phiếu / Vật tư = tìm TOÀN CỤC (bỏ lọc ngày) để luôn thấy phiếu cũ; có thể kết
      // hợp cả hai (AND). Không tìm cả hai thì mới áp lọc khoảng ngày. Đều lọc phía server.
      if (report) query = query.ilike('report', `%${report}%`)
      if (vatTuSafe && vtOr) query = query.or(vtOr, { referencedTable: 'vt_filter' })
      // Tìm mã máy / tên khách (q) cũng TOÀN CỤC như Số phiếu & Vật tư -> gõ q thì bỏ lọc khoảng ngày.
      if (!report && !vatTuSafe && !qSafe) {
        if (tuNgay) query = query.gte('ngay', tuNgay)
        if (denNgay) query = query.lte('ngay', denNgay)
      }
      if (ketQuaList) {
        query = query.in('ket_qua', ketQuaList.split(','))
      }
      // Tìm toàn cục: mã máy khớp HOẶC thuộc khách khớp tên/địa chỉ (đã bỏ lọc ngày ở trên).
      if (qSafe) {
        const ors = [`ma_may.ilike.%${qSafe}%`]
        if (khIdsForQ.length > 0) ors.push(`id_khach_hang.in.(${khIdsForQ.join(',')})`)
        query = query.or(ors.join(','))
      }
      return query
    })

    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error fetching jobs:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Tạo công việc mới (admin/tech_admin/staff đều được giao việc cho KTV)
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = await request.json()
    const {
      ngay,
      ma_may,
      id_khach_hang,
      loai_cong_viec,
      km,
      so_luong,
      ktv_id,
      ktv2_id,
      report,
      ghi_chu,
      mien_phi,
      vat_tu // mảng: [{ ma_hang, so_luong, don_gia, vat, hoa_don }]
    } = body

    if (!id_khach_hang || !loai_cong_viec) {
      return NextResponse.json({ error: 'Thiếu thông tin bắt buộc' }, { status: 400 })
    }
    // Loại việc "Khác" BẮT BUỘC có Ghi chú (nêu rõ công việc cụ thể).
    if (String(loai_cong_viec).trim() === 'Khác' && !String(ghi_chu || '').trim()) {
      return NextResponse.json({ error: 'Loại việc "Khác" bắt buộc nhập Ghi chú để nêu rõ công việc cụ thể.' }, { status: 400 })
    }
    const loiVT = loiThieuVatTu(loai_cong_viec, report, vat_tu)
    if (loiVT) return NextResponse.json({ error: loiVT }, { status: 400 })

    // Kiểm tra và đánh dấu repeat call tự động (nếu máy này sửa gần đây: 15-30 ngày)
    let repeat_call = false
    if (ma_may) {
      const cfg = await getCauHinh()
      const repeatNgay = parseInt(cfg.repeat_ngay || '30') || 30
      const dateLimit = new Date()
      dateLimit.setDate(dateLimit.getDate() - repeatNgay)
      const dateLimitStr = dateLimit.toISOString().split('T')[0]

      const { data: recentJobs } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id')
        .eq('ma_may', ma_may)
        .gte('ngay', dateLimitStr)
        .eq('ket_qua', 'Hoàn thành')
        .limit(1)

      if (recentJobs && recentJobs.length > 0) {
        repeat_call = true
      }
    }

    // Số phiếu chuẩn hóa dùng chung (bỏ ký tự ẩn + khoảng trắng + viết hoa); rỗng -> null (không tính trùng)
    const reportNorm = normReport(report)
    // Trạng thái hóa đơn (công nợ) đồng bộ với cờ hoa_don của vật tư
    const hasHD = Array.isArray(vat_tu) && vat_tu.some((v: any) => v.hoa_don && v.ma_hang && Number(v.so_luong) > 0)

    // Insert công việc mới
    const { data, error } = await supabaseAdmin
      .from('soct_cong_viec')
      .insert({
        ngay: ngay || new Date().toISOString().split('T')[0],
        ma_may,
        id_khach_hang,
        loai_cong_viec,
        km: await resolveKm(loai_cong_viec, ghi_chu, km, id_khach_hang),
        so_luong: parseInt(so_luong) || 1,
        ktv_id: ktv_id || null,
        ktv2_id: ktv2_id || null,
        report: reportNorm || null,
        ghi_chu,
        mien_phi: !!mien_phi,
        repeat_call,
        created_by: session.id,
        // Gán KTV ngay khi tạo -> 'Đã nhận'; chưa gán -> 'Chờ nhận' (vào pool)
        ket_qua: ktv_id ? 'Đã nhận' : 'Chờ nhận',
        // Nguồn nhận: tạo có KTV = giao trực tiếp; chưa gán = null (chờ KTV tự nhận)
        nguon_nhan: ktv_id ? 'giao' : null,
        // Giao sẵn KTV -> đóng dấu mốc NHẬN (phục vụ nhắc "đã nhận nhưng chưa Đang làm")
        nhan_luc: ktv_id ? new Date().toISOString() : null,
        // MF (miễn phí) = không thu tiền/không lên HĐ/không công nợ -> trạng thái tài chính KẾT THÚC 'Miễn phí'
        // (ra khỏi Kanban + Công nợ; vẫn nằm trong Sổ công tác). Ngược lại theo cờ hoa_don của vật tư.
        trang_thai_hd: mien_phi ? 'Miễn phí' : (hasHD ? 'Chờ xuất HĐ' : 'Chưa hóa đơn'),
        // API tự gửi Telegram (bên dưới) -> đánh dấu để webhook DB không bắn trùng
        telegram_sent: true,
      })
      .select()
      .single()

    // Trùng số phiếu (unique index) -> báo lỗi thân thiện, không lưu
    if (error?.code === '23505') {
      return NextResponse.json({ error: `Số phiếu "${reportNorm}" đã tồn tại — không thể lưu trùng.` }, { status: 409 })
    }
    if (error) throw error

    // Insert vật tư nếu có
    if (vat_tu && Array.isArray(vat_tu) && vat_tu.length > 0) {
      const validVatTu = vat_tu.filter(v => v.ma_hang && v.so_luong > 0)
      if (validVatTu.length > 0) {
        const vatTuInserts = validVatTu.map((v, idx) => {
          const so_luong = parseInt(v.so_luong, 10) || 0
          const don_gia = roundDec(parseFloat(v.don_gia) || 0, INVOICE_MAX_DECIMALS)
          return {
            id_cong_viec: data.id,
            ma_hang: v.ma_hang,
            so_luong,
            don_gia,
            vat: parseFloat(v.vat) || 0,
            thanh_tien: don_gia * so_luong, // chưa gồm VAT
            hoa_don: !!v.hoa_don,
            thu_tu: idx // giữ đúng thứ tự nhập ở form giao việc
          }
        })

        const { error: vtError } = await supabaseAdmin
          .from('soct_chi_tiet_vat_tu')
          .insert(vatTuInserts)

        if (vtError) {
          // Không để phiếu MỒ CÔI (không vật tư) mà vẫn báo thành công: xóa phiếu vừa tạo + báo lỗi.
          console.error("Lỗi thêm vật tư:", vtError)
          await supabaseAdmin.from('soct_cong_viec').delete().eq('id', data.id)
          return NextResponse.json({ error: 'Lỗi lưu vật tư — đã hủy tạo phiếu, vui lòng thử lại.' }, { status: 500 })
        }
        // Nếu phiếu đi thẳng vào Kanban Cột 1 (tick HĐ lúc tạo mới) -> chụp bản gốc vat_tu_goc luôn.
        if (!mien_phi && hasHD) {
          await ensureVatTuSnapshot([data.id])
        }
      }
    }

    // Gửi Telegram TRỰC TIẾP (không còn phụ thuộc webhook DB ngoài).
    const msgId = await notifyNewJob(data, session.full_name)
    if (msgId) {
      const { error: tgErr } = await supabaseAdmin.from('soct_cong_viec').update({ telegram_message_id: msgId }).eq('id', data.id)
      // Ghi id fail -> tin "CHỜ NHẬN" sẽ đứng yên (không đổi khi có người nhận). Log để soi.
      if (tgErr) console.error(`[cong-viec] lưu telegram_message_id thất bại (job ${data.id}, msgId ${msgId}):`, tgErr)
    } else if (!data.ktv_id) {
      // Phiếu CHỜ NHẬN nhưng không có message_id (gửi group fail) -> tin group không tự cập nhật.
      console.error(`[cong-viec] phiếu ${data.id} (CHỜ NHẬN) không có telegram_message_id -> tin group sẽ KHÔNG đổi trạng thái khi có người nhận.`)
    }

    await broadcastJobsChanged()
    await logAudit(session, 'Tạo công việc', `${loai_cong_viec}${ma_may ? ` — máy ${ma_may}` : ''}`)

    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error creating job:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Thay đổi trạng thái/kết quả công việc hoặc cập nhật thông tin
// KTV chỉ được cập nhật ket_qua trên công việc của chính mình
export async function PUT(request: Request) {
  try {
    const session = await requireRole()
    if (!session) {
      return NextResponse.json({ error: 'Chưa đăng nhập' }, { status: 401 })
    }

    const body = await request.json()
    const { id, claim, release, reason, ket_qua, ktv_id, ktv2_id, report, ghi_chu, mien_phi, edit, tapped_at, so_phut, ngay_hen } = body

    if (!id) {
      return NextResponse.json({ error: 'Thiếu ID công việc' }, { status: 400 })
    }

    // REVERT "Đang làm" -> "Đã nhận" (CHỈ admin). Vd KTV bấm nhầm Đang làm phiếu tương lai.
    // Xóa mốc bắt đầu (bat_dau_luc) + reset nhắc -> lead-time coi như chưa bắt đầu. Giữ nguyên KTV.
    if (body.revertDangLam === true) {
      if (session.role !== 'admin') return NextResponse.json({ error: 'Chỉ admin được đưa phiếu về "Đã nhận".' }, { status: 403 })
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('ket_qua, report, ma_may').eq('id', id).single()
      if (!cur) return NextResponse.json({ error: 'Không tìm thấy phiếu' }, { status: 404 })
      if (cur.ket_qua !== 'Đang làm') return NextResponse.json({ error: 'Chỉ đưa về "Đã nhận" khi phiếu đang ở trạng thái "Đang làm".' }, { status: 409 })
      const { error } = await supabaseAdmin.from('soct_cong_viec')
        .update({ ket_qua: 'Đã nhận', bat_dau_luc: null, nhac_luc: null }).eq('id', id)
      if (error) throw error
      await broadcastJobsChanged()
      await logAudit(session, 'Đưa phiếu về Đã nhận', `phiếu ${cur.report || id}${cur.ma_may ? ` — máy ${cur.ma_may}` : ''}`)
      return NextResponse.json({ success: true })
    }

    // CHUYỂN 'Chưa hoàn thành' -> 'Hoàn thành' (KTV hiểu lầm: VD mang mực đến, khách từ chối nhận).
    // Chỉ admin. Kho SẼ tự trừ vật tư (trigger chạy khi -> 'Hoàn thành'); nếu khách trả hàng thì office
    // dùng nút "Trả về kho" sau. Giữ nguyên mốc/so_phut đã đóng dấu lúc bấm Chưa hoàn thành.
    if (body.chuyenHoanThanh === true) {
      if (session.role !== 'admin') return NextResponse.json({ error: 'Chỉ admin được chuyển phiếu sang "Hoàn thành".' }, { status: 403 })
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('ket_qua, report, ma_may').eq('id', id).single()
      if (!cur) return NextResponse.json({ error: 'Không tìm thấy phiếu' }, { status: 404 })
      if (cur.ket_qua !== 'Chưa hoàn thành') return NextResponse.json({ error: 'Chỉ chuyển sang "Hoàn thành" từ trạng thái "Chưa hoàn thành".' }, { status: 409 })
      const upd: any = { ket_qua: 'Hoàn thành', ngay_hen: null }
      const { error: cErr } = await supabaseAdmin.from('soct_cong_viec').update(upd).eq('id', id)
      if (cErr) throw cErr
      await broadcastJobsChanged()
      await broadcastKhoChanged()   // → Hoàn thành: trigger trừ kho → báo UI refetch tồn
      await logAudit(session, 'Chuyển phiếu sang Hoàn thành', `phiếu ${cur.report || id}${cur.ma_may ? ` — máy ${cur.ma_may}` : ''} (từ "Chưa hoàn thành")`)
      return NextResponse.json({ success: true })
    }

    // SỬA TOÀN PHẦN phiếu (admin/tech_admin/staff) — chỉ khi KTV chưa nhận (ket_qua = 'Chờ nhận')
    if (edit) {
      if (!['admin', 'tech_admin', 'staff'].includes(session.role)) {
        return NextResponse.json({ error: 'Không có quyền sửa phiếu' }, { status: 403 })
      }
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('ket_qua, trang_thai_hd, ktv_id, ktv2_id, so_hoa_don, id_khach_hang, ma_may, loai_cong_viec, report, ghi_chu, ngay, km, mien_phi, minvoice_luc').eq('id', id).single()
      if (!cur) return NextResponse.json({ error: 'Không tìm thấy công việc' }, { status: 404 })
      // Vật tư hiện tại — để phát hiện "chạm hóa đơn" (Lớp ①), cập nhật bảo toàn id/da_tra/ten_hang_hd/don_vi_tinh,
      // và ghi diff audit (Lớp ③).
      const { data: curVT } = await supabaseAdmin
        .from('soct_chi_tiet_vat_tu')
        .select('id, ma_hang, so_luong, don_gia, vat, hoa_don, da_tra, ten_hang_hd, don_vi_tinh, thu_tu')
        .eq('id_cong_viec', id)
      // Admin sửa được mọi trạng thái; tech_admin/staff chỉ sửa khi phiếu chưa bắt đầu
      // (Chờ nhận / Đã nhận) — sau khi KTV bấm Đang làm thì không cho sửa nữa
      const preWork = ['Chờ nhận', 'Đã nhận'].includes(cur.ket_qua)
      if (!preWork && session.role !== 'admin') {
        return NextResponse.json({ error: 'KTV đã bắt đầu việc — không thể sửa phiếu này' }, { status: 403 })
      }

      const { ngay, ma_may, id_khach_hang, loai_cong_viec, km, so_luong, vat_tu } = body
      if (!id_khach_hang || !loai_cong_viec) {
        return NextResponse.json({ error: 'Thiếu thông tin bắt buộc' }, { status: 400 })
      }
      if (String(loai_cong_viec).trim() === 'Khác' && !String(ghi_chu || '').trim()) {
        return NextResponse.json({ error: 'Loại việc "Khác" bắt buộc nhập Ghi chú để nêu rõ công việc cụ thể.' }, { status: 400 })
      }
      const loiVTedit = loiThieuVatTu(loai_cong_viec, report, vat_tu)
      if (loiVTedit) return NextResponse.json({ error: loiVTedit }, { status: 400 })
      // Nếu phiếu còn ở giai đoạn tiền-xử lý: gán KTV -> 'Đã nhận', bỏ gán -> 'Chờ nhận'.
      // Nếu đã Đang làm/Hoàn thành/Chưa hoàn thành (admin sửa): giữ nguyên trạng thái.
      const nextKetQua = preWork ? (ktv_id ? 'Đã nhận' : 'Chờ nhận') : cur.ket_qua
      const reportNorm = normReport(report)

      // Nguồn nhận: bỏ gán -> null; gán KTV MỚI (khác chính cũ) -> 'giao'; không đổi
      // chính -> giữ nguyên (không ghi đè, để không xóa dấu 'tu_nhan' của phiếu KTV tự nhận).
      const nguonNhanUpd: { nguon_nhan?: string | null } =
        !ktv_id ? { nguon_nhan: null }
          : ktv_id !== cur.ktv_id ? { nguon_nhan: 'giao' }
            : {}
      // Mốc NHẬN (nhắc trạng thái): gán KTV chính MỚI -> đóng dấu now + reset nhắc; bỏ gán -> xóa.
      const nhanLucUpd: { nhan_luc?: string | null; nhac_luc?: null } =
        !ktv_id ? { nhan_luc: null }
          : ktv_id !== cur.ktv_id ? { nhan_luc: new Date().toISOString(), nhac_luc: null }
            : {}

      // ===== Lớp ① — CHẶN SỬA VẬT TƯ / GIÁ / MF KHI PHIẾU ĐÃ LÊN KANBAN (Phương án B) =====
      // "Khóa HĐ" = phiếu đã lên Kanban từ Cột 1 trở đi (Chờ xuất HĐ / Đang xử lý HĐ / Đã lên hóa đơn /
      // Đã thanh toán), HOẶC đã có số HĐ / dấu M-invoice. Áp mọi role kể cả Admin để giữ 1 nguồn duy nhất.
      const HD_LOCK_STATES = ['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán']
      const hdLocked = HD_LOCK_STATES.includes(cur.trang_thai_hd) || !!cur.so_hoa_don || !!cur.minvoice_luc

      // Chỉ so sánh & đồng bộ các dòng ACTIVE (da_tra = false). Dòng đã trả về kho (da_tra = true)
      // LUÔN ĐƯỢC BẢO TOÀN, không bao giờ bị xóa/chèn lại khi sửa phiếu.
      type CurVtRow = {
        id: string; ma_hang: string; so_luong: number; don_gia: number; vat: number
        hoa_don: boolean; da_tra: boolean; ten_hang_hd: string | null; don_vi_tinh: string | null; thu_tu: number | null
      }
      const activeCurVT = ((curVT || []) as CurVtRow[]).filter(v => !v.da_tra)
      const activeCurById = new Map<string, CurVtRow>(activeCurVT.map(v => [v.id, v]))
      const incomingActiveVT = (Array.isArray(vat_tu) ? vat_tu : [])
        .filter((v: any) => !v?.da_tra && v?.ma_hang && Number(v.so_luong) > 0)

      // Diff vật tư + miễn phí giữa payload và DB (dùng cho cả guard Lớp ①, bảo toàn dòng, và audit Lớp ③).
      const upMa = (s: any) => String(s || '').trim().toUpperCase()
      const vtDiffs: string[] = []
      const keptCurIds = new Set<string>()
      const matchedIncoming = incomingActiveVT.map((nv: any, idx: number) => {
        const byId = nv.id && activeCurById.has(String(nv.id)) ? activeCurById.get(String(nv.id)) : undefined
        // Fallback cho caller cũ không gửi id: khớp theo ma_hang chưa được dùng
        const curMatch = byId ?? activeCurVT.find(cv => !keptCurIds.has(cv.id) && upMa(cv.ma_hang) === upMa(nv.ma_hang))
        if (curMatch) keptCurIds.add(curMatch.id)
        return { nv, curMatch, idx }
      })
      for (const cv of activeCurVT) {
        if (!keptCurIds.has(cv.id)) vtDiffs.push(`xóa dòng ${cv.ma_hang}`)
      }
      for (const { nv, curMatch } of matchedIncoming) {
        const ma = String(nv.ma_hang).trim()
        if (!curMatch) {
          vtDiffs.push(`thêm dòng ${ma}`)
          continue
        }
        const slNew = parseInt(nv.so_luong, 10) || 0
        const dgNew = roundDec(parseFloat(nv.don_gia) || 0, INVOICE_MAX_DECIMALS)
        const vatNew = parseFloat(nv.vat) || 0
        if (upMa(ma) !== upMa(curMatch.ma_hang)) vtDiffs.push(`đổi mã ${curMatch.ma_hang} → ${ma}`)
        if (!!nv.hoa_don !== !!curMatch.hoa_don) vtDiffs.push(`${nv.hoa_don ? 'tick' : 'bỏ tick'} HĐ: ${ma}`)
        else if (
          slNew !== (Number(curMatch.so_luong) || 0) ||
          Math.abs(dgNew - (Number(curMatch.don_gia) || 0)) > 1e-6 ||
          Math.abs(vatNew - (Number(curMatch.vat) || 0)) > 1e-6
        ) {
          vtDiffs.push(`đổi SL/đơn giá ${ma}`)
        }
      }
      const mienPhiChanged = (!!mien_phi) !== (!!cur.mien_phi)
      const touchesHD = vtDiffs.length > 0 || mienPhiChanged

      // Phiếu đã khóa HĐ + edit CHẠM hóa đơn (đổi vật tư / cờ HĐ / miễn phí) -> TỪ CHỐI, không lưu gì.
      // Muốn sửa vật tư hoặc hủy HĐ phải "Thu hồi HĐ" ở Kanban trước (đường có chủ đích, có xác nhận).
      if (hdLocked && touchesHD) {
        const lyDo = [...vtDiffs, mienPhiChanged ? (mien_phi ? 'bật' : 'tắt') + ' miễn phí' : ''].filter(Boolean).join('; ')
        await logAudit(session, 'Chặn sửa phiếu đã khóa HĐ', `phiếu ${cur.report || id}${cur.ma_may ? ` — máy ${cur.ma_may}` : ''} — ${lyDo} (đã chặn)`)
        return NextResponse.json({ error: 'Phiếu đã lên Kanban (Chờ xuất HĐ / đã vào luồng hóa đơn). Để sửa vật tư, đơn giá hoặc Miễn phí (MF), vui lòng sửa trong Trợ thủ hóa đơn hoặc "Thu hồi HĐ" về Công nợ ở Kanban trước.' }, { status: 409 })
      }

      // Đồng bộ trạng thái hóa đơn với cờ hoa_don của vật tư — CHỈ khi CHƯA khóa HĐ.
      const hasHD = incomingActiveVT.some((v: any) => v.hoa_don)
      const baseHd = cur.trang_thai_hd === 'Miễn phí' ? 'Chưa hóa đơn' : cur.trang_thai_hd
      const nextTrangThaiHd = hdLocked
        ? cur.trang_thai_hd
        : (mien_phi
          ? 'Miễn phí'
          : hasHD
            ? (['Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán'].includes(baseHd) ? baseHd : 'Chờ xuất HĐ')
            : (['Chờ xuất HĐ', 'Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán'].includes(baseHd) ? 'Chưa hóa đơn' : (baseHd || 'Chưa hóa đơn')))

      // Về 'Chưa hóa đơn' hoặc sửa vật tư khi phiếu chưa lên Kanban -> xóa bản chụp vat_tu_goc tồn đọng (nếu có)
      // để lần đẩy Kanban tiếp theo chụp đúng đơn giá mới, không bị Thu hồi HĐ lật ngược về giá cũ.
      const resetHd = nextTrangThaiHd === 'Chưa hóa đơn'
      const resetHdFields = resetHd ? { so_hoa_don: null, ngay_xuat_hd: null, nguoi_xuat_hd: null } : {}
      const clearSnapshotFields = !hdLocked && (vtDiffs.length > 0 || resetHd) ? { vat_tu_goc: null } : {}
      const kmResolved = await resolveKm(loai_cong_viec, ghi_chu, km, id_khach_hang, true)

      const { error: upErr } = await supabaseAdmin
        .from('soct_cong_viec')
        .update({
          ngay: ngay || new Date().toISOString().split('T')[0],
          ma_may: ma_may || null, id_khach_hang, loai_cong_viec,
          km: kmResolved, so_luong: parseInt(so_luong) || 1,
          ktv_id: ktv_id || null,
          ktv2_id: ktv2_id || null,
          report: reportNorm || null, ghi_chu,
          mien_phi: !!mien_phi,
          ket_qua: nextKetQua,
          trang_thai_hd: nextTrangThaiHd,
          ...resetHdFields,
          ...clearSnapshotFields,
          ...nguonNhanUpd,
          ...nhanLucUpd,
          // API tự DM người mới được gán (bên dưới) -> chặn webhook DB bắn trùng
          telegram_sent: true,
        })
        .eq('id', id)
      if (upErr?.code === '23505') {
        return NextResponse.json({ error: `Số phiếu "${reportNorm}" đã tồn tại — không thể lưu trùng.` }, { status: 409 })
      }
      if (upErr) throw upErr

      // Bỏ HĐ (về 'Chưa hóa đơn') mà phiếu từng có số HĐ thật -> xóa bản ghi thu tiền cũ theo số HĐ đó
      if (resetHd && cur.so_hoa_don) {
        await supabaseAdmin.from('soct_hd_thu').delete().eq('so_hoa_don', cur.so_hoa_don)
      }

      // CHỈ cập nhật bảng vật tư khi thực sự có thay đổi (vtDiffs.length > 0).
      // Cập nhật tại chỗ theo id (giữ nguyên ten_hang_hd, don_vi_tinh, id khớp vat_tu_goc) và
      // TUYỆT ĐỐI KHÔNG ĐỤNG các dòng đã trả kho (da_tra = true) -> hết lỗi mất da_tra / trừ oan kho!
      if (vtDiffs.length > 0) {
        const toDeleteIds = activeCurVT.filter(cv => !keptCurIds.has(cv.id)).map(cv => cv.id)
        if (toDeleteIds.length > 0) {
          const { error: delErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').delete().in('id', toDeleteIds)
          if (delErr) {
            console.error('Lỗi xóa dòng vật tư khi sửa phiếu:', delErr)
            return NextResponse.json({ error: 'Lỗi cập nhật vật tư — vui lòng thử lại.' }, { status: 500 })
          }
        }
        const toInsert: Record<string, unknown>[] = []
        for (const { nv, curMatch, idx } of matchedIncoming) {
          const sl = parseInt(nv.so_luong, 10) || 0
          const dg = roundDec(parseFloat(nv.don_gia) || 0, INVOICE_MAX_DECIMALS)
          const vat = parseFloat(nv.vat) || 0
          if (curMatch) {
            const { error: uErr } = await supabaseAdmin
              .from('soct_chi_tiet_vat_tu')
              .update({
                ma_hang: nv.ma_hang,
                so_luong: sl,
                don_gia: dg,
                vat,
                thanh_tien: dg * sl,
                hoa_don: !!nv.hoa_don,
                thu_tu: idx,
              })
              .eq('id', curMatch.id)
            if (uErr) {
              console.error('Lỗi cập nhật dòng vật tư:', uErr)
              return NextResponse.json({ error: 'Lỗi lưu vật tư khi sửa phiếu — vui lòng kiểm tra lại và lưu lại.' }, { status: 500 })
            }
          } else {
            toInsert.push({
              id_cong_viec: id,
              ma_hang: nv.ma_hang,
              so_luong: sl,
              don_gia: dg,
              vat,
              thanh_tien: dg * sl,
              hoa_don: !!nv.hoa_don,
              thu_tu: idx,
            })
          }
        }
        if (toInsert.length > 0) {
          const { error: vtErr } = await supabaseAdmin.from('soct_chi_tiet_vat_tu').insert(toInsert)
          if (vtErr) {
            console.error('Lỗi thêm dòng vật tư khi sửa phiếu:', vtErr)
            return NextResponse.json({ error: 'Lỗi lưu vật tư khi sửa phiếu — vui lòng kiểm tra lại và lưu lại.' }, { status: 500 })
          }
        }
      }

      // CHỐNG SPAM TELE: chỉ đụng Telegram khi có thay đổi THỰC SỰ liên quan tin/gán KTV.
      // Các field KHÔNG nằm trong tin (KM, số lượng, vật tư, MF, giá…) -> sửa vặt KHÔNG bắn tin.
      // (VD hay gặp: sửa lại KM=0 khi KTV không đi xe / cập nhật KM sau khi đo khoảng cách.)
      const ngayEff = ngay || new Date().toISOString().split('T')[0]
      const ktvChanged = (ktv_id || null) !== (cur.ktv_id || null) || (ktv2_id || null) !== (cur.ktv2_id || null)
      const msgChanged =
        id_khach_hang !== cur.id_khach_hang ||
        (ma_may || null) !== (cur.ma_may || null) ||
        loai_cong_viec !== cur.loai_cong_viec ||
        (reportNorm || null) !== (cur.report || null) ||
        (ghi_chu || '') !== (cur.ghi_chu || '') ||
        ngayEff !== cur.ngay

      // DM người MỚI được gán — chỉ khi KTV thực sự đổi.
      if (ktvChanged) {
        await notifyReassign(
          { id_khach_hang, ngay: ngayEff, ma_may, loai_cong_viec, ghi_chu, report: reportNorm || null, ktv_id: ktv_id || null, ktv2_id: ktv2_id || null },
          cur.ktv_id || null, cur.ktv2_id || null, session.full_name
        )
      }
      // Đồng bộ tin group phiếu tiền-xử lý — chỉ khi đổi KTV hoặc nội dung tin (khách/ngày/loại/mã máy/
      // số phiếu/ghi chú). Sửa KM/SL/vật tư/MF đơn thuần -> KHÔNG gọi (không sửa/không đẻ tin trên group).
      if (preWork && (ktvChanged || msgChanged)) await syncGroupJobMessage(id)

      await broadcastJobsChanged()
      if (vtDiffs.length > 0 || mienPhiChanged || nextTrangThaiHd !== cur.trang_thai_hd) {
        await broadcastCongNoChanged()
      }
      // Chỉ báo refetch kho khi phiếu đã vào làm/hoàn thành VÀ vật tư thực sự thay đổi.
      if (!preWork && vtDiffs.length > 0) await broadcastKhoChanged()
      // Lớp ③ — audit ghi SỐ PHIẾU + diff thay đổi nhạy cảm (chống "em chả làm gì cả").
      const auditDiffs: string[] = []
      if (nextTrangThaiHd !== cur.trang_thai_hd) auditDiffs.push(`trạng thái HĐ: ${cur.trang_thai_hd || '—'} → ${nextTrangThaiHd}`)
      auditDiffs.push(...vtDiffs)
      if (mienPhiChanged) auditDiffs.push(mien_phi ? 'bật miễn phí' : 'tắt miễn phí')
      if ((Number(kmResolved) || 0) !== (Number(cur.km) || 0)) auditDiffs.push(`km: ${Number(cur.km) || 0} → ${Number(kmResolved) || 0}`)
      const auditMay = ma_may || cur.ma_may
      await logAudit(session, 'Sửa công việc', `phiếu ${reportNorm || cur.report || 'chưa có số'}${auditMay ? ` — máy ${auditMay}` : ''}${auditDiffs.length ? ` — ${auditDiffs.join('; ')}` : ''}`)
      return NextResponse.json({ success: true })
    }

    if (session.role === 'staff') {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 403 })
    }

    // KTV nhận việc từ pool: chỉ nhận được nếu việc còn trống (atomic, chống tranh chấp)
    // Chặn cứng nếu KTV đang nghỉ phép CẢ NGÀY (đã duyệt) vào ngày thực hiện của phiếu.
    // Nhận việc -> chuyển 'Chờ nhận' sang 'Đã nhận' (chưa di chuyển nên chưa Đang làm)
    if (session.role === 'ktv' && claim === true) {
      const { data: targetJob } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id, ngay, ktv_id')
        .eq('id', id)
        .maybeSingle()
      if (!targetJob || targetJob.ktv_id) {
        return NextResponse.json({ error: 'Việc này đã có người nhận hoặc không tồn tại' }, { status: 409 })
      }
      if (await isKtvOnApprovedFullLeave(session.id, targetJob.ngay)) {
        return NextResponse.json(
          { error: `Bạn đang nghỉ phép ngày ${fmtDate(targetJob.ngay)} — không thể nhận việc này.` },
          { status: 409 }
        )
      }

      const { data, error } = await supabaseAdmin
        .from('soct_cong_viec')
        // telegram_sent=true: webhook DB không bắn DM thừa cho chính KTV vừa tự bấm nhận.
        // nhan_luc: mốc nhận (nhắc trạng thái); nhac_luc=null: bắt đầu chu kỳ nhắc mới.
        .update({ ktv_id: session.id, ket_qua: 'Đã nhận', nguon_nhan: 'tu_nhan', telegram_sent: true, nhan_luc: new Date().toISOString(), nhac_luc: null })
        .eq('id', id)
        .is('ktv_id', null)
        .select('*, soct_khach_hang(ten_khach_hang, dia_chi)')
        .single()

      if (error) {
        if (error.code === 'PGRST116') {
          return NextResponse.json({ error: 'Việc này đã có người nhận hoặc không tồn tại' }, { status: 409 })
        }
        throw error
      }

      // Cập nhật tin group tại chỗ -> "ĐÃ CÓ NGƯỜI NHẬN" (dùng chung với luồng admin gán).
      await syncGroupJobMessage(id)

      await broadcastJobsChanged()
      return NextResponse.json({ data })
    }

    // KTV HỦY NHẬN việc: chỉ khi việc thuộc về mình & CHƯA bắt đầu (Đã nhận / Chờ nhận).
    // KTV1 hủy -> KTV2 lên làm chính (nếu có), không có -> về pool. KTV2 hủy -> bỏ KTV2.
    if (session.role === 'ktv' && release === true) {
      // 1. Lấy thông tin phiếu hiện tại
      const { data: curJob, error: fetchErr } = await supabaseAdmin
        .from('soct_cong_viec')
        .select('id, ktv_id, ktv2_id, ket_qua, ngay, ma_may, report, loai_cong_viec, created_by, soct_khach_hang ( ten_khach_hang, dia_chi, vi_tri_dat_may )')
        .eq('id', id)
        .in('ket_qua', ['Đã nhận', 'Chờ nhận'])
        .single()

      if (fetchErr || !curJob) {
        return NextResponse.json({ error: 'Chỉ hủy được việc bạn đã nhận và chưa bắt đầu.' }, { status: 409 })
      }
      if (curJob.ktv_id !== session.id && curJob.ktv2_id !== session.id) {
        return NextResponse.json({ error: 'Bạn không có trong danh sách phân công của việc này.' }, { status: 403 })
      }

      // 2. Xử lý logic hủy 2 KTV
      let next_ktv_id = curJob.ktv_id
      let next_ktv2_id = curJob.ktv2_id
      let next_ket_qua = curJob.ket_qua

      if (curJob.ktv_id === session.id) {
        // KTV chính hủy
        if (curJob.ktv2_id) {
          next_ktv_id = curJob.ktv2_id // KTV kèm lên chính
          next_ktv2_id = null
        } else {
          next_ktv_id = null // Về pool
          next_ket_qua = 'Chờ nhận'
        }
      } else if (curJob.ktv2_id === session.id) {
        // KTV kèm hủy
        next_ktv2_id = null
      }

      // Nguồn nhận: chỉ đổi khi CHÍNH thay đổi (KTV chính rút). KTV kèm lên chính = 'giao'
      // (vốn do admin gán kèm); về pool = null. KTV kèm rút -> chính giữ nguyên, không đụng.
      const nguonNhanRel: { nguon_nhan?: string | null } =
        curJob.ktv_id === session.id ? { nguon_nhan: next_ktv_id ? 'giao' : null } : {}

      // 3. Cập nhật db
      const { data, error } = await supabaseAdmin
        .from('soct_cong_viec')
        // Hủy nhận -> xóa luôn lời mời chuyển việc đang treo (nếu có) để không bị nhận nhầm.
        .update({ ktv_id: next_ktv_id, ktv2_id: next_ktv2_id, ket_qua: next_ket_qua, ...nguonNhanRel, moi_ktv_id: null, moi_boi: null, moi_luc: null })
        .eq('id', id)
        .select('id, ngay, ma_may, report, ghi_chu, loai_cong_viec, created_by, telegram_message_id, soct_khach_hang ( ten_khach_hang, dia_chi, vi_tri_dat_may )')
        .single()

      if (error) {
        return NextResponse.json({ error: 'Không thể hủy nhận việc lúc này.' }, { status: 500 })
      }

      // Nếu phiếu có telegram_message_id, cập nhật lại tin nhắn gốc trên Telegram quay lại pool chờ nhận
      if (data && data.telegram_message_id) {
        const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID
        if (groupChatId) {
          let creatorName = ''
          if (data.created_by) {
            const { data: creator } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', data.created_by).single()
            creatorName = creator?.full_name || ''
          }

          const kh = (data as any).soct_khach_hang

          let assigneeText = ''
          if (next_ktv_id) {
            const { data: u1 } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', next_ktv_id).single()
            assigneeText = `👤 <b>Phụ trách:</b> ${esc(u1?.full_name || 'Không rõ')}`
          }

          const heading = next_ktv_id === null ? '🆕 <b>CÔNG VIỆC MỚI — CHỜ NHẬN (KTV HỦY NHẬN)</b>' : '✅ <b>CÔNG VIỆC ĐÃ CÓ NGƯỜI PHỤ TRÁCH</b>'

          const updatedMsg = [
            heading,
            reason ? `📝 <b>Lý do hủy:</b> ${esc(reason)}` : null,
            assigneeText ? assigneeText : null,
            `🗓 <b>Ngày thực hiện:</b> ${fmtDate(data.ngay)}`,
            `📌 <b>Loại công việc:</b> ${esc(data.loai_cong_viec)}`,
            `🏢 <b>Khách hàng:</b> ${esc(kh?.ten_khach_hang || 'Không rõ')}`,
            `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
            `🖨 <b>Mã máy:</b> ${esc(data.ma_may || 'N/A')}`,
            `📝 <b>Ghi chú:</b> ${esc(data.ghi_chu || 'Không')}`,
            creatorName ? `👤 <b>Người tạo phiếu:</b> ${esc(creatorName)}` : null,
            next_ktv_id === null ? `\n👉 <a href="${process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app'}/ktv">Mở App KTV để nhận việc</a>` : null,
          ].filter(l => l !== null && l !== undefined).join('\n')

          await editTelegramMessageText(groupChatId, Number(data.telegram_message_id), updatedMsg)
        }
      }

      // Bắn group: có việc bị hủy (kèm lý do) — để team/văn phòng biết
      const groupChatId = process.env.TELEGRAM_GROUP_CHAT_ID
      if (groupChatId) {
        const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app'
        const kh = (data as any).soct_khach_hang
        const reasonText = reason ? String(reason).trim() : ''
        // Người tạo phiếu (để hiển thị trong tin nhắn)
        let creatorName = ''
        if ((data as any).created_by) {
          const { data: creator } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', (data as any).created_by).single()
          creatorName = creator?.full_name || ''
        }
        // Lấy tên người phụ trách còn lại (nếu có)
        let assigneeText = ''
        if (next_ktv_id) {
          const { data: u1 } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', next_ktv_id).single()
          let txt = `👤 <b>Phụ trách:</b> ${esc(u1?.full_name || 'Không rõ')}`
          if (next_ktv2_id) {
            const { data: u2 } = await supabaseAdmin.from('soct_users').select('full_name').eq('id', next_ktv2_id).single()
            txt = `👥 <b>Phụ trách:</b> ${esc(u1?.full_name || 'Không rõ')} (chính), ${esc(u2?.full_name || 'Không rõ')} (kèm)`
          }
          assigneeText = txt
        }

        const msg = [
          '🔄 <b>VIỆC BỊ HỦY NHẬN</b>',
          `${esc(session.full_name)} đã rút khỏi công việc này.`,
          reasonText ? `📝 <b>Lý do:</b> ${esc(reasonText)}` : null,
          next_ktv_id === null ? `⚠️ <b>Trạng thái:</b> Chờ nhận lại` : `✅ <b>Trạng thái:</b> Đã có người phụ trách`,
          assigneeText ? assigneeText : null,
          `🗓 <b>Ngày:</b> ${fmtDate(data.ngay)}`,
          `📌 <b>Loại việc:</b> ${esc(data.loai_cong_viec)}`,
          `🏢 <b>Khách hàng:</b> ${esc(kh?.ten_khach_hang || 'Không rõ')}`,
          `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
          `🖨 <b>Mã máy:</b> ${esc(data.ma_may || 'N/A')}`,
          creatorName ? `👤 <b>Người tạo phiếu:</b> ${esc(creatorName)}` : null,
          next_ktv_id === null ? `\n👉 <a href="${appUrl}/ktv">Mở App KTV để nhận việc</a>` : null,
        ].filter(l => l !== null).join('\n')
        await sendTelegramMessage(groupChatId, msg)
      }

      await broadcastJobsChanged()
      await logAudit(session, 'Hủy nhận việc', `phiếu ${data.report || id}${reason && String(reason).trim() ? ` — lý do: ${String(reason).trim()}` : ''}`)
      return NextResponse.json({ data })
    }

    // ===== CHUYỂN VIỆC KTV→KTV DẠNG "LỜI MỜI" =====
    // A (đang giữ việc, 'Đã nhận') mời B nhận thay: đặt moi_ktv_id=B; việc VẪN của A tới khi B bấm Nhận.
    const invJobSel = 'id, ktv_id, ktv2_id, ket_qua, ma_may, report, ngay, loai_cong_viec, ghi_chu, moi_ktv_id, moi_boi, soct_khach_hang ( ten_khach_hang, dia_chi, vi_tri_dat_may )'
    const appUrlKtv = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://services.hasttech.app') + '/ktv'
    const buildInviteMsg = (cur: any, fromName: string) => {
      const kh = cur.soct_khach_hang
      return [
        '🔁 <b>LỜI MỜI NHẬN VIỆC</b>',
        `${esc(fromName)} muốn chuyển việc này cho bạn:`,
        `🗓 <b>Ngày:</b> ${fmtDate(cur.ngay)}`,
        `📌 <b>Loại việc:</b> ${esc(cur.loai_cong_viec)}`,
        `🏢 <b>Khách hàng:</b> ${esc(kh?.ten_khach_hang || 'N/A')}`,
        `📍 <b>Địa chỉ:</b> ${esc(khDiaChi(kh))}`,
        `🖨 <b>Mã máy:</b> ${esc(cur.ma_may || 'N/A')}`,
        `\n👉 <a href="${appUrlKtv()}">Mở App KTV để Nhận / Từ chối</a>`,
      ].join('\n')
    }

    // A gửi lời mời cho B
    if (session.role === 'ktv' && body.invite === true) {
      const targetId = body.moi_ktv_id
      if (!targetId) return NextResponse.json({ error: 'Chưa chọn KTV để chuyển' }, { status: 400 })
      if (targetId === session.id) return NextResponse.json({ error: 'Không thể tự mời chính mình' }, { status: 400 })
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select(invJobSel).eq('id', id).single()
      if (!cur) return NextResponse.json({ error: 'Không tìm thấy việc' }, { status: 404 })
      if (cur.ktv_id !== session.id) return NextResponse.json({ error: 'Chỉ chuyển được việc bạn đang giữ.' }, { status: 403 })
      if (cur.ket_qua !== 'Đã nhận') return NextResponse.json({ error: 'Chỉ chuyển khi việc còn ở "Đã nhận" (chưa bắt đầu).' }, { status: 409 })
      const { data: target } = await supabaseAdmin.from('soct_users').select('id, full_name, telegram_id, role, is_active').eq('id', targetId).single()
      if (!target || target.role !== 'ktv' || target.is_active === false) return NextResponse.json({ error: 'KTV nhận không hợp lệ.' }, { status: 400 })
      if (await isKtvOnApprovedFullLeave(targetId, cur.ngay)) {
        return NextResponse.json(
          { error: `${target.full_name} đang nghỉ phép ngày ${fmtDate(cur.ngay)} — không thể chuyển việc.` },
          { status: 409 }
        )
      }

      const { error } = await supabaseAdmin.from('soct_cong_viec')
        .update({ moi_ktv_id: targetId, moi_boi: session.id, moi_luc: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      if (target.telegram_id) await sendTelegramMessage(target.telegram_id, buildInviteMsg(cur, session.full_name))
      await broadcastJobsChanged()
      await logAudit(session, 'Mời chuyển việc', `phiếu ${cur.report || id} → ${target.full_name}`)
      return NextResponse.json({ success: true })
    }

    // A thu hồi lời mời (chưa được B trả lời)
    if (session.role === 'ktv' && body.cancelInvite === true) {
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('id, moi_boi, ktv_id, report').eq('id', id).single()
      if (!cur || (cur.moi_boi !== session.id && cur.ktv_id !== session.id)) {
        return NextResponse.json({ error: 'Không có lời mời để thu hồi.' }, { status: 403 })
      }
      const { error } = await supabaseAdmin.from('soct_cong_viec')
        .update({ moi_ktv_id: null, moi_boi: null, moi_luc: null }).eq('id', id)
      if (error) throw error
      await broadcastJobsChanged()
      return NextResponse.json({ success: true })
    }

    // B nhận lời mời -> việc chuyển sang B
    if (session.role === 'ktv' && body.acceptInvite === true) {
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select(invJobSel).eq('id', id).single()
      if (!cur) return NextResponse.json({ error: 'Không tìm thấy việc' }, { status: 404 })
      if (cur.moi_ktv_id !== session.id) return NextResponse.json({ error: 'Lời mời không dành cho bạn hoặc đã bị thu hồi.' }, { status: 409 })
      if (cur.ket_qua !== 'Đã nhận') return NextResponse.json({ error: 'Việc đã đổi trạng thái — không nhận chuyển được nữa.' }, { status: 409 })
      if (await isKtvOnApprovedFullLeave(session.id, cur.ngay)) {
        return NextResponse.json(
          { error: `Bạn đang nghỉ phép ngày ${fmtDate(cur.ngay)} — không thể nhận việc chuyển.` },
          { status: 409 }
        )
      }
      const fromId = cur.moi_boi

      const { error } = await supabaseAdmin.from('soct_cong_viec').update({
        ktv_id: session.id,
        // Nếu B vốn là KTV kèm của chính việc này -> gỡ khỏi ô kèm để không trùng.
        ktv2_id: cur.ktv2_id === session.id ? null : cur.ktv2_id,
        nguon_nhan: 'chuyen',
        nhan_luc: new Date().toISOString(),
        nhac_luc: null,
        moi_ktv_id: null, moi_boi: null, moi_luc: null,
      }).eq('id', id)
      if (error) throw error

      await syncGroupJobMessage(id) // office thấy người phụ trách mới
      // DM báo người chuyển (A)
      if (fromId) {
        const { data: fromU } = await supabaseAdmin.from('soct_users').select('telegram_id').eq('id', fromId).single()
        if (fromU?.telegram_id) {
          const kh = (cur as any).soct_khach_hang
          await sendTelegramMessage(fromU.telegram_id, `✅ <b>${esc(session.full_name)}</b> đã NHẬN việc bạn chuyển: ${esc(kh?.ten_khach_hang || cur.ma_may || cur.report || '')}.`)
        }
      }
      await broadcastJobsChanged()
      await logAudit(session, 'Nhận việc chuyển', `phiếu ${cur.report || id}`)
      return NextResponse.json({ success: true })
    }

    // B từ chối lời mời -> việc vẫn của A
    if (session.role === 'ktv' && body.declineInvite === true) {
      const { data: cur } = await supabaseAdmin.from('soct_cong_viec').select('id, moi_ktv_id, moi_boi, ma_may, report, soct_khach_hang ( ten_khach_hang )').eq('id', id).single()
      if (!cur || cur.moi_ktv_id !== session.id) return NextResponse.json({ error: 'Lời mời không dành cho bạn.' }, { status: 409 })
      const fromId = cur.moi_boi
      const { error } = await supabaseAdmin.from('soct_cong_viec')
        .update({ moi_ktv_id: null, moi_boi: null, moi_luc: null }).eq('id', id)
      if (error) throw error
      if (fromId) {
        const { data: fromU } = await supabaseAdmin.from('soct_users').select('telegram_id').eq('id', fromId).single()
        if (fromU?.telegram_id) {
          const kh = (cur as any).soct_khach_hang
          await sendTelegramMessage(fromU.telegram_id, `❌ <b>${esc(session.full_name)}</b> đã TỪ CHỐI việc bạn chuyển: ${esc(kh?.ten_khach_hang || cur.ma_may || cur.report || '')}. Việc vẫn thuộc bạn.`)
        }
      }
      await broadcastJobsChanged()
      return NextResponse.json({ success: true })
    }

    const updates: any = {}

    if (session.role === 'ktv') {
      // KTV chỉ được đổi trạng thái công việc
      if (ket_qua === undefined) {
        return NextResponse.json({ error: 'Thiếu trạng thái cần cập nhật' }, { status: 400 })
      }
      updates.ket_qua = ket_qua

      // Đóng dấu mốc thời gian (GHI MỘT LẦN -> gửi lại từ hàng đợi offline không ghi đè).
      // Giờ chạm do client gửi (tapped_at) được clamp trong [lúc tạo phiếu, giờ server].
      // 'Chưa hoàn thành' = KẾT THÚC BUỔI này (làm dở) -> ghi giờ buổi như Hoàn thành + ngày hẹn làm tiếp.
      if (ket_qua === 'Đang làm' || ket_qua === 'Hoàn thành' || ket_qua === 'Chưa hoàn thành') {
        const { data: cur } = await supabaseAdmin
          .from('soct_cong_viec')
          .select('bat_dau_luc, hoan_thanh_luc, so_phut_xu_ly, created_at')
          .eq('id', id).single()
        const t = clampTapISO(tapped_at, cur?.created_at, Date.now())
        if (ket_qua === 'Đang làm' && cur && cur.bat_dau_luc == null) {
          updates.bat_dau_luc = t
          updates.nhac_luc = null // sang pha "Đang làm" -> bắt đầu chu kỳ nhắc mới
          // Bắt đầu làm -> hủy mọi lời mời chuyển việc đang treo.
          updates.moi_ktv_id = null; updates.moi_boi = null; updates.moi_luc = null
        }
        if (ket_qua === 'Hoàn thành' || ket_qua === 'Chưa hoàn thành') {
          if (cur && cur.hoan_thanh_luc == null) updates.hoan_thanh_luc = t
          if (cur && cur.so_phut_xu_ly == null && so_phut != null) updates.so_phut_xu_ly = clampPhut(so_phut)
        }
        // Ngày hẹn làm tiếp (chỉ 'Chưa hoàn thành'). Ghi kể cả gửi lại từ hàng đợi (giá trị cố định).
        if (ket_qua === 'Chưa hoàn thành' && ngay_hen !== undefined) {
          updates.ngay_hen = ngay_hen || null
        }
      }
    } else {
      if (ket_qua !== undefined) updates.ket_qua = ket_qua
      if (ktv_id !== undefined) updates.ktv_id = ktv_id || null
      if (ktv2_id !== undefined) updates.ktv2_id = ktv2_id || null
      if (report !== undefined) updates.report = report
      if (ghi_chu !== undefined) updates.ghi_chu = ghi_chu
    }

    let query = supabaseAdmin
      .from('soct_cong_viec')
      .update(updates)
      .eq('id', id)

    // KTV chỉ được cập nhật công việc gán cho chính mình HOẶC mình làm kèm
    if (session.role === 'ktv') {
      query = query.or(`ktv_id.eq.${session.id},ktv2_id.eq.${session.id}`)
    }

    const { data, error } = await query.select().single()

    if (error) {
      // Không tìm thấy bản ghi (VD: KTV cố cập nhật việc của người khác)
      if (error.code === 'PGRST116') {
        return NextResponse.json({ error: 'Không tìm thấy công việc hoặc không có quyền cập nhật' }, { status: 403 })
      }
      throw error
    }

    // Cơ chế lai: công việc loại 'Bảo trì' vừa Hoàn thành -> tự đánh dấu máy đã bảo trì tháng đó
    const cfgPut = await getCauHinh()
    if (updates.ket_qua === 'Hoàn thành' && data.loai_cong_viec === 'Bảo trì' && data.ma_may && (cfgPut.auto_bao_tri ?? '1') !== '0') {
      const thang_nam = String(data.ngay).slice(0, 7) // YYYY-MM
      await supabaseAdmin
        .from('soct_bao_tri')
        .upsert({ ma_may: data.ma_may, thang_nam, ngay: data.ngay, ktv_id: data.ktv_id || null }, { onConflict: 'ma_may,thang_nam' })
      await broadcastBaoTriChanged()
    }

    // Nối CSKH: phiếu PHỤC VỤ (Sửa chữa/Thay vật tư/Giao mực/Lắp đặt, không miễn phí) vừa Hoàn thành
    // -> đồng bộ máy đó vào Chăm sóc KH (nguồn sống). Best-effort: lỗi KHÔNG làm hỏng cập nhật phiếu.
    if (updates.ket_qua === 'Hoàn thành' && data.ma_may && !data.mien_phi && laLoaiPhucVuCSKH(data.loai_cong_viec)) {
      try { await syncCskhFromPhieu([String(data.ma_may)]) } catch (e) { console.error('Sync CSKH từ phiếu lỗi:', e) }
    }

    await broadcastJobsChanged()
    // Phiếu → Hoàn thành: trigger trừ kho → báo UI refetch tồn (SharedData nghe KHO, KHÔNG nghe
    // JOBS cho tồn → đổi phiếu thường không kéo full kho hàng). Mở lại Hoàn thành (hiếm) → poll 120s bù.
    if (updates.ket_qua === 'Hoàn thành') await broadcastKhoChanged()

    return NextResponse.json({ data })
  } catch (error: any) {
    console.error('Error updating job:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}

// Xóa công việc (chỉ admin/tech_admin)
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')
    if (!id) {
      return NextResponse.json({ error: 'Thiếu ID công việc' }, { status: 400 })
    }

    const { data: cur } = await supabaseAdmin
      .from('soct_cong_viec')
      .select('ket_qua, trang_thai_hd, so_hoa_don, minvoice_luc, report')
      .eq('id', id)
      .single()
    if (!cur) {
      return NextResponse.json({ error: 'Không tìm thấy công việc' }, { status: 404 })
    }

    // CHẶN XÓA PHIẾU ĐÃ VÀO LUỒNG HÓA ĐƠN (áp cho MỌI role, kể cả admin) — chống xóa nhầm hóa đơn đã xuất.
    const HD_LOCK_STATES = ['Đang xử lý HĐ', 'Đã lên hóa đơn', 'Đã thanh toán']
    if (HD_LOCK_STATES.includes(cur.trang_thai_hd || '') || cur.so_hoa_don || cur.minvoice_luc) {
      return NextResponse.json(
        { error: `Phiếu ${cur.report || ''} đã vào luồng hóa đơn (${cur.so_hoa_don ? `HĐ ${cur.so_hoa_don}` : cur.trang_thai_hd}). Vui lòng "Thu hồi HĐ" ở Kanban trước khi xóa.` },
        { status: 409 }
      )
    }

    // Phiếu ĐÃ VÀO VIỆC (Đang làm / Chưa hoàn thành / Hoàn thành): CHỈ admin được xóa.
    // tech_admin chỉ xóa phiếu CHƯA động tay (Chờ nhận / Đã nhận) — khớp luật Sửa.
    if (session.role !== 'admin') {
      const k = cur.ket_qua ?? 'Chờ nhận'
      if (!['Chờ nhận', 'Đã nhận'].includes(k)) {
        return NextResponse.json({ error: 'Phiếu đã vào việc (Đang làm / Chưa hoàn thành / Hoàn thành) — chỉ admin được xóa.' }, { status: 403 })
      }
    }

    const { error } = await supabaseAdmin
      .from('soct_cong_viec')
      .delete()
      .eq('id', id)

    if (error) throw error

    await broadcastJobsChanged()
    await logAudit(session, 'Xóa công việc', `phiếu ${cur.report || id}`)

    return NextResponse.json({ success: true })
  } catch (error: any) {
    console.error('Error deleting job:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
