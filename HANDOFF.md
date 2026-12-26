# 🔄 HANDOFF — Bàn giao giữa các phiên & giữa 2 agent (CC ↔ GA)

> **File này là "cây gậy tiếp sức".** Dùng để chuyền việc ĐANG DỞ giữa các phiên làm việc và
> giữa **Claude Code (CC)** với **Google Antigravity (GA)**. Giữ NGẮN GỌN, luôn phản ánh hiện tại.
>
> - **Khi MỞ phiên:** đọc file này + chạy `git status` / `git diff` để biết phiên/agent trước
>   đang làm gì, có thay đổi chưa commit nào không.
> - **Khi DỪNG phiên:** cập nhật 4 mục bên dưới (Đang làm dở · Quyết định · Việc tiếp · Cảnh báo)
>   + đổi dòng "Cập nhật lần cuối". Một câu nhắc mẫu: *"Cập nhật HANDOFF.md rồi dừng."*
>
> Phân vai tài liệu (đừng nhập nhằng):
> - **HANDOFF.md** (file này) = việc in-flight, thay đổi liên tục từng phiên.
> - **PROJECT_STATUS.md** = trạng thái SÂU & ổn định (module, migration, gotcha). Cập nhật theo mốc lớn.
> - **AGENTS.md** = luật bất biến + quy trình chung cho cả CC và GA.
> - **MEMORY.md** (chỉ CC, ngoài repo) = ghi nhớ riêng của CC. GA không thấy → kiến thức cần
>   chia sẻ phải nằm trong repo (PROJECT_STATUS / AGENTS / docs).

---

**Cập nhật lần cuối:** 2026-12-26 (sáng) · agent: GA · nhánh: `main` (Dirty-State Đợt 1 + 2 + 3 — chốt sổ 100% PC & Mobile) · đã verify xanh (`tsc` + 26/26 file test, 218 tests + `check-ui.mjs`)

## 🏗️ Đang làm dở (in-flight)
- **Không còn code dở dang.** Đã hoàn thiện & đẩy **Cơ chế Dirty-State trọn bộ 3 đợt (100% Counter Reader PC, Sổ công tác `/qlkt`, và Mobile mọi role)**:
  - **Lõi dùng chung (`src/lib/dirty-state.ts`, `src/lib/dirty-state.test.ts` — 12 tests, `src/ui/useDirtyState.ts` export ở `@/ui`, cập nhật `docs/design-system.md`):** chuẩn hóa so sánh (trim, null/`""`, key sort, số/mã), chống ghi đè bản nháp khi Realtime/reload nền về (`syncFromServer`), 4 trạng thái nút (`clean` · `dirty` · `saving` · `saved` nháy xanh `✓ Đã lưu` 1,5s rồi tự mờ; giữ sáng nếu lưu lỗi).
  - **Đợt 1 — Counter Reader PC (100%) + Mobile Admin `/m` (`745ed13`, `4d01e6f`):** `SystemAgentUpdateView`, `SystemTelegramView`, `SystemPermissionsView`, Modal *Thiết lập & Liên kết* (`PrinterDetailView`), Modal *Sửa lịch / targets* (`AgentsView`), và `AdminMobileConsole` (Bottom Sheet Quyền KTV + 3 khối Quản trị Counter Reader độc lập). Gỡ nút `Mặc định` thừa ở Sidebar (`CounterShell.tsx`, giữ click đúp cạnh để reset `208px`).
  - **Đợt 2 — Sổ công tác `/qlkt` Cấu hình & Danh mục lõi (`7df56c7`):** đồng bộ 4 trạng thái nháy `✓ Đã lưu` cho `CaiDatHeThongTool`; gắn Dirty-State cho chế độ Sửa ở `UserManagementTool`, `DanhMucTool`, `AliasTool`, `CustomerListTool` (đồng bộ baseline khi *Đổi mã…*), `KhachCumTool`, `HdbtModals` (`mode === 'edit'`), `InventoryManagementTool`, `KhoMayThueTool`, và `DonGiaKhungTab` (cả 2 modal *Đơn giá máy* & *Hợp đồng khung*).
  - **Đợt 3 — Form sửa nghiệp vụ PC & Mobile `/m` (`tech_admin`):** `PhiBaoTriModule` (Modal sửa Số HĐDV & đơn giá phí BT), `GiamDinhTool` (Sửa biên bản), `PhieuDeNghiModule` (Sửa phiếu, `syncFromServer` chống dirty oan khi nạp chi tiết), `JobForm` (Sửa phiếu giao việc, tính cả tick BBGĐ + fix giữ nguyên KM cũ lúc mới mở modal sửa), `FbvnModule` (nút *Lưu* thuần ở Sửa hồ sơ bảo hành — giữ 2 nút xuất Word luôn sáng — và Sửa dòng `RefTable` PL-Invoice / DM hàng), cùng 2 modal Mobile `/m` cho `tech_admin` (`JobEditSheet` & *Sửa ca OT*). *(Giữ nguyên mọi chế độ Tạo mới / Tái ký và các thao tác 1 chạm.)*
- **Đợt nâng cấp 2026-12-25 đã ổn định trên production (`de2e9ac`):**
  - **Agent v2.4.0 ĐÃ TEST LIVE THÀNH CÔNG tại khách hàng (Mirai Clinic / 36288):** bản `agent.cjs` v2.4.0 (360,3 KB, SHA-256 `7a9f8ee0064175bf640e3e2540c4ab9002628fe69a37b5f51764d8f8cc7d2612`, chạy trên `node.exe` 32-bit chính chủ vượt Win 11 Smart App Control) đã tự đọc IP từ Windows TCP/IP Printer Ports / quét ra máy photo tại khách hàng thực tế và đồng bộ counter lên server ổn định.
  - **Hoàn thiện UI/UX Counter Reader PC (`1397ef4` → `de2e9ac`):**
    - Đổi tên menu & giữ TopBar tĩnh chuẩn Sổ công tác (`CounterShell.tsx`, `CountersView.tsx`): `Chốt counter` → **`Danh sách máy`** (tab con đầu thành `Tất cả máy`; giữ nguyên link `Xem →` trong banner cảnh báo), `Trạm Agent & Lịch đọc` → **`Danh sách trạm Agent`**.
    - Sửa triệt để lỗi trắng màn hình khi bấm vào máy (`PrinterDetailView.tsx` seed 0ms từ cache `dashboard` + `src/app/counter/(desk)/printers/[serial]/loading.tsx`), bỏ hẳn thanh `← Quay lại` trên PC.
    - Bố cục mới **4 khối tra cứu** trang `Chi tiết máy`: **Định danh máy** (kèm nút **`Thiết lập & Liên kết`** mở Modal, không đóng khi bấm nền) → **Counter hiện tại** (gộp `Copy / In / Khổ lớn A3` không dấu `:` ngay dưới từng KPI + `Sản lượng kỳ này`) → **Vật tư tiêu hao** → **Lịch sử counter theo ngày**.
    - Trang **Hệ thống › Cập nhật Agent** (`SystemAgentUpdateView.tsx`): bố cục full-width 2 hàng ngang thẳng tắp (Hàng 1: `Phiên bản` 116px · `SHA-256` 500px · `Ghi chú` flex-1 cùng chiều cao `h-9`; Hàng 2: cụm chọn 2 nút `Chỉ trạm thử nghiệm | Toàn bộ trạm` + ô `Mã trạm` 176px / lưu ý 1 dòng + nút động `Đẩy cập nhật thử nghiệm` / `Đẩy cập nhật toàn bộ`), công tắc Bật/Tắt tức thì thu gọn form khi tắt, `Quy trình 3 bước` đóng/mở gọn, đếm ngược Auto-Update 0 egress (`~MM:SS` / `Đang cập nhật…` / `Chờ máy bật`) + Realtime broadcast khi trạm lên phiên bản mới (`schedule/route.ts`).
  - **Mobile Admin "Trung tâm Điều hành" (`/m` cho `admin`, `AdminMobileConsole.tsx`, `113a92a`, `f5e7afb`):** tách hẳn giao diện Mobile Admin (header xanh than `slate-900`, 3 tab độc quyền: `Giám sát` · `Phê duyệt` · `Hệ thống`, chống chạm nhầm quyền KTV/Counter bằng Bottom Sheet & nút Lưu riêng, badge Giám sát đếm theo số nhóm cảnh báo). `tech_admin` trên `/m` giữ nguyên 100%.
  - **KTV Mobile (`/ktv`, `629f11b` — Phương án B):** tách bạch *Việc của tôi · Hôm nay* & *Chờ nhận · Hôm nay* lên trên, gom *Lịch việc sắp tới* vào ngăn thu gọn mặc định ở dưới cùng (bấm việc trong ngăn giữ mở, bấm vùng trên tự đóng).
  - **Cảnh báo mực PC (Mig 129, `ca6e511`), Hiển thị Consumables PC (`5d6e42f`), Phối màu Phương án A (`88ed3b1`), Chuẩn hóa 3 chữ số thập phân (Mig 128) & Khóa Kanban từ Cột 1 (`300f18f`):** đã ổn định trên production.

## 🧭 Quyết định quan trọng gần đây
- **Cơ chế Dirty-State toàn app (`src/lib/dirty-state.ts` + `useDirtyState` ở `@/ui`):** đã hoàn thành 100% cả 3 đợt cho Counter Reader PC, Sổ công tác `/qlkt` và Mobile `/m` (mọi nút Lưu ở chế độ Sửa chỉ sáng khi khác bản server, lưu xong nháy `✓ Đã lưu` 1,5s rồi tự mờ, lưu lỗi giữ sáng, chống ghi đè khi Realtime về lúc đang gõ dở; giữ nguyên mọi nút Tạo mới / Tái ký / Xuất file / Thao tác lệnh).
- **Chuẩn UI Counter Reader PC:** giữ TopBar dạng chữ tĩnh giống App Sổ công tác (không làm breadcrumb bấm được, không đặt nút `← Quay lại` trên PC, đã gỡ nút `Mặc định` thừa dưới logo Sidebar); giữ link `Xem →` trong banner cảnh báo vàng ở `Danh sách máy`.
- **Agent v2.4.0 (`agent.cjs` + `node.exe` 32-bit chính chủ):** chuẩn cài đặt mới trên Win 10 & Win 11 Smart App Control (lệnh PowerShell 1 dòng dán trực tiếp không bọc `powershell.exe` tránh ClickFix, `Get-ScheduledTask` thay `schtasks`, `uninstall.ps1`).

## ✅ Việc cần làm tiếp
- [x] **Hoàn tất trọn bộ Dirty-State (Đợt 1 + 2 + 3):** Counter Reader PC, Sổ công tác `/qlkt`, và Mobile `/m` (Admin + Tech Admin).
- [ ] Admin hoàn tất training KTV trên điểm test `99999` và mở dần công tắc `Counter` cho từng KTV / bật quyền cho `tech_admin`, `staff` khi sẵn sàng.
- [ ] Nhớ xoay mới GitHub Fine-grained PAT (`CR_AGENT_GH_TOKEN`, hạn 90 ngày, tạo 2026-12-24 → hết hạn khoảng cuối tháng 03/2027).
- [ ] (Tùy chọn) Dọn UI cho phần còn lại: `DatHangTool.tsx`, cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy đồng bộ tới **`129` (`cr_consumable_alerts`)** trên Supabase production (`gdlsyktofnvmzajocfcs`) và đã gộp vào `migrations/supabase_migrations_ALL.sql`. *(Máy local đã đăng nhập `supabase` CLI với Management API.)*
- **GitHub PAT `CR_AGENT_GH_TOKEN`:** tạo ngày 2026-12-24 với hạn 90 ngày — trước khi hết hạn cần tạo PAT mới cập nhật trên Vercel Environment Variables.
- **Commit/push CHỈ khi user yêu cầu.** Luôn verify bằng `npm run verify` (KHÔNG chạy `npm run build`).
