'use client'
import { useToast, BoxLoading } from '@/ui'
import { useShared } from '@/features/_shell/SharedDataProvider'
import { useSession } from '@/features/_shell/SessionProvider'
import { InventoryManagementTool } from '@/features/kho-hang/InventoryManagementTool'
import { ExcelTool, type ExcelCol } from '@/features/kho-hang/ExcelTool'

// Kho hàng › Tồn kho — gọi /api/admin/kho-hang (+ committed/choVe từ SharedDataProvider).
const EXCEL_COLS: ExcelCol[] = [
  { header: 'Mã hàng', key: 'ma_hang', parse: (r) => (r || '').trim().toUpperCase() || null },
  { header: 'Tên vật tư', key: 'ten_hang' },
  { header: 'Model', key: 'model' },
  { header: 'Hãng', key: 'hang' },
  {
    header: 'Tồn kho',
    key: 'ton_kho',
    toCsv: (v) => (v === undefined ? '' : String(v ?? 0)),
    // Để trống ô Tồn kho khi import sẽ trả undefined -> server giữ nguyên tồn cũ (mã mới mặc định 0).
    parse: (r) => {
      const s = (r || '').trim()
      if (!s) return undefined
      const n = parseInt(s, 10)
      return Number.isFinite(n) ? n : undefined
    },
  },
  { header: 'Mã tương đương', key: 'ma_thay_the', toCsv: (v) => v || '', parse: (r) => (r || '').trim().toUpperCase() || undefined },
]

export default function TonKhoPage() {
  const { inventory, danhMuc, committed, choVe, refetchInventory, loading } = useShared()
  const { config } = useSession()
  const { notify, toastNode } = useToast()
  const lowStock = parseInt(config?.nguong_ton_thap || '0') || 0

  return (
    <div className="space-y-6">
      <div>
        {/* Dùng useShared -> hiện loading thay vì nháy "Kho hàng đang trống" + KPI 0 lúc đang tải. */}
        {loading && inventory.length === 0
          ? <BoxLoading label="Đang tải kho hàng..." />
          : (
            <InventoryManagementTool
              inventory={inventory}
              committed={committed}
              choVe={choVe}
              lowStock={lowStock}
              danhMuc={danhMuc}
              onUpdateSuccess={refetchInventory}
              showNotification={notify}
            />
          )}
      </div>
      <div className="bg-white rounded-lg border border-slate-200 p-5">
        <h3 className="text-sm font-semibold text-slate-800 mb-3">Nhập / Xuất kho hàng (Excel)</h3>
        <ExcelTool
          columns={EXCEL_COLS}
          rows={inventory}
          filename="kho-hang"
          endpoint="/api/admin/kho-hang/bulk"
          payloadKey="items"
          requiredKeys={['ma_hang', 'ten_hang']}
          unit="vật tư"
          onSuccess={refetchInventory}
          showNotification={notify}
          exportLabel="Xuất tồn kho"
        />
      </div>
      {toastNode}
    </div>
  )
}
