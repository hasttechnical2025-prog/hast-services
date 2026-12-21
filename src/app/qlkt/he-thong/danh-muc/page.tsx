'use client'
import { useToast } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { AdminGuard } from '@/features/he-thong/AdminGuard'
import { DanhMucTool } from '@/features/he-thong/DanhMucTool'

// Hệ thống › Danh mục (chỉ admin) = DanhMucTool (dropdown danh mục). Biệt danh Trợ lý AI đã chuyển
// sang tab "Trợ lý AI". Chỉ refetchDanhMuc sau mỗi thao tác thay vì kéo lại toàn bộ kho/khách hàng.
export default function DanhMucPage() {
  const { danhMuc, refetchDanhMuc } = useShared()
  const { notify, toastNode } = useToast()
  return (
    <AdminGuard>
      <DanhMucTool danhMuc={danhMuc} onUpdateSuccess={refetchDanhMuc} showNotification={notify} />
      {toastNode}
    </AdminGuard>
  )
}
