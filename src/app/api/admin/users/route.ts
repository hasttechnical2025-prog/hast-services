import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { hashPassword } from '@/lib/password'
import { requireRole } from '@/lib/session'
import { logAudit } from '@/lib/audit'
import { errMsg } from '@/lib/err-msg'
import {
  formatUserAuditDiff,
  isValidRole,
  isValidUuid,
  normalizeFullName,
  normalizeMaChamCong,
  validatePassword,
  validateUsername,
  type UserAuditSnapshot,
} from '@/lib/users-validate'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const ADMIN_USER_COLS =
  'id, full_name, role, username, telegram_id, is_active, kd_quan_ly, ma_cham_cong, can_tra_kho, can_bbgd_thue, can_quet_bao_tri, can_counter_reader, can_print_deploy'
const BASIC_USER_COLS = 'id, full_name, role, is_active'

// Kiểm tra xem tài khoản đã có dữ liệu nghiệp vụ phát sinh chưa (tránh xóa nhầm gây mất lịch sử CASCADE hoặc lỗi FK 23503).
async function findUserHistoryReasons(userId: string): Promise<string[]> {
  const checks: Array<{ label: string; run: () => PromiseLike<{ data: unknown[] | null; error: { message?: string } | null }> }> = [
    {
      label: 'phiếu công việc',
      run: () =>
        supabaseAdmin
          .from('soct_cong_viec')
          .select('id')
          .or(`ktv_id.eq.${userId},ktv2_id.eq.${userId},created_by.eq.${userId},nguoi_xuat_hd.eq.${userId}`)
          .limit(1),
    },
    {
      label: 'đơn nghỉ phép',
      run: () =>
        supabaseAdmin
          .from('soct_nghi_phep')
          .select('id')
          .or(`user_id.eq.${userId},nguoi_duyet_id.eq.${userId}`)
          .limit(1),
    },
    {
      label: 'bản ghi OT',
      run: () =>
        supabaseAdmin
          .from('soct_ot')
          .select('id')
          .or(`nhan_vien_id.eq.${userId},nguoi_tao.eq.${userId}`)
          .limit(1),
    },
    {
      label: 'nhật ký KTV',
      run: () => supabaseAdmin.from('soct_nhat_ky_ktv').select('id').eq('ktv_id', userId).limit(1),
    },
    {
      label: 'báo cáo ngày KTV',
      run: () => supabaseAdmin.from('soct_trang_thai_bao_cao').select('id').eq('ktv_id', userId).limit(1),
    },
    {
      label: 'phiếu bảo trì',
      run: () => supabaseAdmin.from('soct_bao_tri').select('id').eq('ktv_id', userId).limit(1),
    },
    {
      label: 'phiếu đề nghị',
      run: () => supabaseAdmin.from('soct_phieu_de_nghi').select('id').eq('created_by', userId).limit(1),
    },
    {
      label: 'lệnh xuất hàng',
      run: () =>
        supabaseAdmin
          .from('soct_lenh_xuat')
          .select('id')
          .or(`nguoi_kinh_doanh_id.eq.${userId},created_by.eq.${userId},nguoi_xuat_hd.eq.${userId}`)
          .limit(1),
    },
    {
      label: 'báo cáo sửa chữa',
      run: () =>
        supabaseAdmin
          .from('soct_bao_cao_khach')
          .select('id')
          .or(`nguoi_tao.eq.${userId},nguoi_gui.eq.${userId}`)
          .limit(1),
    },
  ]

  const results = await Promise.all(
    checks.map(async (c) => {
      const { data, error } = await c.run()
      if (error) return null
      return data && data.length > 0 ? c.label : null
    })
  )

  return results.filter((x): x is string => x !== null)
}

// GET: Lấy danh sách toàn bộ nhân viên (phục vụ quản lý của Admin)
// Các role không phải admin chỉ nhận id/full_name/role/is_active (đủ cho dropdown giao việc & lọc KTV đang hoạt động)
export async function GET(request: Request) {
  try {
    const session = await requireRole('admin', 'tech_admin', 'staff', 'kthc')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền truy cập' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const onlyKtv = searchParams.get('ktv') === 'true'

    if (session.role === 'admin') {
      let query = supabaseAdmin.from('soct_users').select(ADMIN_USER_COLS)
      if (onlyKtv) query = query.eq('role', 'ktv')
      const { data, error } = await query.order('full_name')
      if (error) throw error
      return NextResponse.json({ data })
    }

    let query = supabaseAdmin.from('soct_users').select(BASIC_USER_COLS)
    if (onlyKtv) query = query.eq('role', 'ktv')
    const { data, error } = await query.order('full_name')
    if (error) throw error
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error fetching users:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// POST: Tạo nhân viên mới kèm mã hóa mật khẩu (chỉ admin)
export async function POST(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const fullName = normalizeFullName(body.full_name)
    if (!fullName) {
      return NextResponse.json({ error: 'Vui lòng nhập họ và tên.' }, { status: 400 })
    }
    if (!isValidRole(body.role)) {
      return NextResponse.json({ error: 'Quyền hạn không hợp lệ.' }, { status: 400 })
    }
    const role = body.role

    const uCheck = validateUsername(body.username)
    if (!uCheck.ok) {
      return NextResponse.json({ error: uCheck.error }, { status: 400 })
    }
    const username = uCheck.value

    const pCheck = validatePassword(body.password, true)
    if (!pCheck.ok || !pCheck.value) {
      return NextResponse.json({ error: pCheck.ok ? 'Thiếu mật khẩu.' : pCheck.error }, { status: 400 })
    }

    // Kiểm tra trùng username không phân biệt hoa/thường
    const { data: dupUser } = await supabaseAdmin
      .from('soct_users')
      .select('id, username')
      .ilike('username', username)
      .limit(1)
    if (dupUser && dupUser.length > 0) {
      return NextResponse.json({ error: 'Tên đăng nhập này đã tồn tại trên hệ thống.' }, { status: 400 })
    }

    const maChamCong = role === 'ktv' ? normalizeMaChamCong(body.ma_cham_cong) : null
    if (maChamCong) {
      const { data: dupCc } = await supabaseAdmin
        .from('soct_users')
        .select('id, full_name')
        .eq('ma_cham_cong', maChamCong)
        .limit(1)
      if (dupCc && dupCc.length > 0) {
        return NextResponse.json(
          { error: `Mã chấm công ${maChamCong} đã được gán cho ${dupCc[0].full_name}.` },
          { status: 400 }
        )
      }
    }

    const telegramId = typeof body.telegram_id === 'string' && body.telegram_id.trim() ? body.telegram_id.trim() : null

    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .insert({
        full_name: fullName,
        role,
        username,
        password: hashPassword(pCheck.value),
        telegram_id: telegramId,
        kd_quan_ly: role === 'kinh_doanh' ? Boolean(body.kd_quan_ly) : false,
        ma_cham_cong: maChamCong,
        can_tra_kho: role === 'ktv' ? Boolean(body.can_tra_kho) : false,
        can_bbgd_thue: role === 'ktv' ? Boolean(body.can_bbgd_thue) : false,
        can_quet_bao_tri: role === 'ktv' ? body.can_quet_bao_tri !== false : false,
        can_counter_reader: role === 'ktv' ? Boolean(body.can_counter_reader) : false,
        can_print_deploy: role === 'ktv' ? Boolean(body.can_print_deploy) : false,
      })
      .select(ADMIN_USER_COLS)
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Tên đăng nhập này đã tồn tại trên hệ thống.' }, { status: 400 })
      }
      throw error
    }

    await logAudit(session, 'Tạo tài khoản', `${fullName} (@${username}, ${role})`)
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error creating user:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// PUT: Cập nhật thông tin nhân viên hoặc đổi mật khẩu (chỉ admin)
export async function PUT(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isValidUuid(body.id)) {
      return NextResponse.json({ error: 'ID nhân viên không hợp lệ.' }, { status: 400 })
    }
    const id = body.id.trim()

    // Rào chống KHÓA QUYỀN + đọc snapshot trước cập nhật để ghi audit diff.
    const { data: target } = await supabaseAdmin
      .from('soct_users')
      .select(ADMIN_USER_COLS)
      .eq('id', id)
      .single()
    if (!target) {
      return NextResponse.json({ error: 'Không tìm thấy tài khoản.' }, { status: 404 })
    }

    if (body.role !== undefined && !isValidRole(body.role)) {
      return NextResponse.json({ error: 'Quyền hạn không hợp lệ.' }, { status: 400 })
    }
    const willBeRole = body.role !== undefined ? (body.role as string) : target.role
    const willBeActive = body.is_active !== undefined ? Boolean(body.is_active) : target.is_active !== false

    // (1) KHÔNG cho tự hạ quyền / tự ngừng tài khoản đang đăng nhập -> tránh tự khóa mình ra ngoài.
    if (id === session.id) {
      if (willBeRole !== 'admin') {
        return NextResponse.json(
          { error: 'Không thể tự bỏ quyền admin của tài khoản đang đăng nhập.' },
          { status: 400 }
        )
      }
      if (!willBeActive) {
        return NextResponse.json(
          { error: 'Không thể tự ngừng tài khoản đang đăng nhập.' },
          { status: 400 }
        )
      }
    }

    // (2) Bảo vệ ADMIN CUỐI: nếu đang hạ quyền/ngừng một admin active mà làm còn 0 admin -> chặn.
    const targetIsAdminActive = target.role === 'admin' && target.is_active !== false
    const stillAdminActive = willBeRole === 'admin' && willBeActive
    if (targetIsAdminActive && !stillAdminActive) {
      const { data: admins } = await supabaseAdmin
        .from('soct_users')
        .select('id, is_active')
        .eq('role', 'admin')
      const activeCount = (admins || []).filter((a) => a.is_active !== false).length
      if (activeCount <= 1) {
        return NextResponse.json(
          { error: 'Phải còn ít nhất 1 admin đang hoạt động — không thể hạ quyền/ngừng admin cuối cùng.' },
          { status: 400 }
        )
      }
    }

    const pCheck = validatePassword(body.password, false)
    if (!pCheck.ok) {
      return NextResponse.json({ error: pCheck.error }, { status: 400 })
    }

    const updates: Record<string, unknown> = {}

    if (body.full_name !== undefined) {
      const fullName = normalizeFullName(body.full_name)
      if (!fullName) {
        return NextResponse.json({ error: 'Họ và tên không được để trống.' }, { status: 400 })
      }
      updates.full_name = fullName
    }

    if (body.role !== undefined) {
      updates.role = willBeRole
    }

    if (body.username !== undefined) {
      const uCheck = validateUsername(body.username)
      if (!uCheck.ok) {
        return NextResponse.json({ error: uCheck.error }, { status: 400 })
      }
      const { data: dupUser } = await supabaseAdmin
        .from('soct_users')
        .select('id')
        .ilike('username', uCheck.value)
        .neq('id', id)
        .limit(1)
      if (dupUser && dupUser.length > 0) {
        return NextResponse.json({ error: 'Tên đăng nhập này đã tồn tại trên hệ thống.' }, { status: 400 })
      }
      updates.username = uCheck.value
    }

    if (body.telegram_id !== undefined) {
      const tg = typeof body.telegram_id === 'string' ? body.telegram_id.trim() : ''
      updates.telegram_id = tg || null
    }

    if (body.is_active !== undefined) {
      updates.is_active = Boolean(body.is_active)
    }

    // Cờ quản lý kinh doanh (sale_admin): chỉ giữ khi role === 'kinh_doanh'; đổi sang role khác thì tắt.
    if (willBeRole !== 'kinh_doanh') {
      if (body.role !== undefined || body.kd_quan_ly !== undefined) {
        updates.kd_quan_ly = false
      }
    } else if (body.kd_quan_ly !== undefined) {
      updates.kd_quan_ly = Boolean(body.kd_quan_ly)
    }

    // Các cờ & mã chấm công dành riêng cho KTV:
    // - Khi role !== 'ktv' và có sửa role/cờ -> dọn sạch.
    // - Khi role === 'ktv' -> chỉ cập nhật trường được gửi lên (tránh partial PUT xóa nhầm),
    //   nếu vừa chuyển TỪ role khác SANG ktv và không truyền can_quet_bao_tri thì bật mặc định true.
    const switchedIntoKtv = target.role !== 'ktv' && willBeRole === 'ktv'
    if (willBeRole !== 'ktv') {
      if (body.role !== undefined || body.ma_cham_cong !== undefined) updates.ma_cham_cong = null
      if (body.role !== undefined || body.can_tra_kho !== undefined) updates.can_tra_kho = false
      if (body.role !== undefined || body.can_bbgd_thue !== undefined) updates.can_bbgd_thue = false
      if (body.role !== undefined || body.can_quet_bao_tri !== undefined) updates.can_quet_bao_tri = false
      if (body.role !== undefined || body.can_counter_reader !== undefined) updates.can_counter_reader = false
      if (body.role !== undefined || body.can_print_deploy !== undefined) updates.can_print_deploy = false
    } else {
      if (body.ma_cham_cong !== undefined) {
        const maCc = normalizeMaChamCong(body.ma_cham_cong)
        if (maCc) {
          const { data: dupCc } = await supabaseAdmin
            .from('soct_users')
            .select('id, full_name')
            .eq('ma_cham_cong', maCc)
            .neq('id', id)
            .limit(1)
          if (dupCc && dupCc.length > 0) {
            return NextResponse.json(
              { error: `Mã chấm công ${maCc} đã được gán cho ${dupCc[0].full_name}.` },
              { status: 400 }
            )
          }
        }
        updates.ma_cham_cong = maCc
      }
      if (body.can_tra_kho !== undefined) updates.can_tra_kho = Boolean(body.can_tra_kho)
      if (body.can_bbgd_thue !== undefined) updates.can_bbgd_thue = Boolean(body.can_bbgd_thue)
      if (body.can_counter_reader !== undefined) updates.can_counter_reader = Boolean(body.can_counter_reader)
      if (body.can_print_deploy !== undefined) updates.can_print_deploy = Boolean(body.can_print_deploy)
      if (body.can_quet_bao_tri !== undefined) {
        updates.can_quet_bao_tri = body.can_quet_bao_tri !== false
      } else if (switchedIntoKtv) {
        updates.can_quet_bao_tri = true
      }
    }

    if (pCheck.value) {
      updates.password = hashPassword(pCheck.value)
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ data: target })
    }

    const { data, error } = await supabaseAdmin
      .from('soct_users')
      .update(updates)
      .eq('id', id)
      .select(ADMIN_USER_COLS)
      .single()

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Tên đăng nhập này đã tồn tại trên hệ thống.' }, { status: 400 })
      }
      throw error
    }

    const auditSummary = formatUserAuditDiff(
      target as UserAuditSnapshot,
      data as UserAuditSnapshot,
      Boolean(pCheck.value)
    )
    await logAudit(session, 'Sửa tài khoản', auditSummary)
    return NextResponse.json({ data })
  } catch (error) {
    console.error('Error updating user:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}

// DELETE: Xóa nhân viên (chỉ admin, không tự xóa, bảo vệ admin cuối, CHẶN xóa nếu đã có lịch sử phát sinh)
export async function DELETE(request: Request) {
  try {
    const session = await requireRole('admin')
    if (!session) {
      return NextResponse.json({ error: 'Không có quyền thực hiện thao tác này' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const rawId = searchParams.get('id')
    if (!isValidUuid(rawId)) {
      return NextResponse.json({ error: 'ID nhân viên không hợp lệ.' }, { status: 400 })
    }
    const id = rawId.trim()

    if (id === session.id) {
      return NextResponse.json({ error: 'Không thể xóa tài khoản đang đăng nhập.' }, { status: 400 })
    }

    const { data: target } = await supabaseAdmin
      .from('soct_users')
      .select('id, full_name, username, role, is_active')
      .eq('id', id)
      .single()
    if (!target) {
      return NextResponse.json({ error: 'Không tìm thấy tài khoản.' }, { status: 404 })
    }

    // Bảo vệ ADMIN CUỐI: không cho xóa admin nếu đang là admin active duy nhất còn lại.
    if (target.role === 'admin' && target.is_active !== false) {
      const { data: admins } = await supabaseAdmin
        .from('soct_users')
        .select('id, is_active')
        .eq('role', 'admin')
      const activeCount = (admins || []).filter((a) => a.is_active !== false).length
      if (activeCount <= 1) {
        return NextResponse.json(
          { error: 'Phải còn ít nhất 1 admin đang hoạt động — không thể xóa admin cuối cùng.' },
          { status: 400 }
        )
      }
    }

    // Chặn xóa tài khoản đã có dữ liệu nghiệp vụ để bảo toàn lịch sử (tránh CASCADE xóa mất nghỉ phép/OT/nhật ký).
    const reasons = await findUserHistoryReasons(id)
    if (reasons.length > 0) {
      return NextResponse.json(
        {
          error: `Không thể xóa tài khoản đã có dữ liệu (${reasons.join(', ')}). Hãy chuyển sang "Ngừng hoạt động" để bảo toàn lịch sử.`,
        },
        { status: 400 }
      )
    }

    const { error } = await supabaseAdmin.from('soct_users').delete().eq('id', id)
    if (error) {
      if (error.code === '23503') {
        return NextResponse.json(
          {
            error:
              'Tài khoản đang được tham chiếu bởi dữ liệu lịch sử nên không thể xóa. Hãy dùng "Ngừng hoạt động" thay thế.',
          },
          { status: 400 }
        )
      }
      throw error
    }

    await logAudit(session, 'Xóa tài khoản', `${target.full_name} (@${target.username || '—'}, ${target.role})`)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting user:', error)
    return NextResponse.json({ error: errMsg(error) }, { status: 500 })
  }
}
