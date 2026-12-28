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

**Cập nhật lần cuối:** 2026-12-28 (sáng) · agent: GA · nhánh: `main` (**Cổng tra cứu Counter cô lập cho Khách hàng `counter.hasttech.app/v/<token>` — Mig 133** đã chạy Supabase production) · đã verify xanh (`tsc` + 28/28 file test, 228 tests + `check-ui.mjs`)

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang.** Vừa hoàn thiện & đẩy production **Cổng tra cứu Counter cô lập cho Khách hàng (`counter.hasttech.app`, Migration 133)**:
  - **Migration 133 (ĐÃ CHẠY & XÁC MINH trên Supabase `gdlsyktofnvmzajocfcs`):** thêm 5 cột `portal_token` (unique 128-bit base64url 22 ký tự), `portal_enabled`, `portal_show_toner`, `portal_show_logs`, `portal_updated_at` vào `soct_cr_agents`, và tạo bảng nhật ký đọc từng lần `soct_cr_sync_logs` (RLS deny-all, `ON DELETE CASCADE`, phân loại `scheduled` / `on_demand` / `install`).
  - **Cô lập tuyệt đối tên miền `counter.hasttech.app` (`src/proxy.ts`, `MaintenanceGate.tsx`, `UpdateChecker.tsx`):** strict allowlist chỉ mở `/v/<16..64 ký tự>` (rewrite về `/counter/portal/[token]`) và `/api/counter/portal/[token]`, trả **HTTP 404 thật** cho mọi đường dẫn nội bộ (`/`, `/login`, `/admin`, `/qlkt`, `/ktv`, `/counter`, `/deploy`, `/v/36288`…); đồng thời đóng `/counter/portal*`, `/v/*` và `/api/counter/portal/*` trên `services.hasttech.app` (chỉ mở trên `counter.hasttech.app` hoặc `localhost` dev); gắn `noindex/nofollow` & `manifest: null`.
  - **API & Nhật ký giờ đọc:** `POST /api/counter/agent/report` tự ghi chính xác mốc giờ phút & hình thức đọc vào `soct_cr_sync_logs`; `GET /api/counter/portal/[token]` rate-limit IP (`__cr_portal__`, 15 lần sai/15p → 429) và chỉ trả dữ liệu kỹ thuật khách quan (**Tổng / Đen trắng / Màu**, mực tùy chọn, **Nhật ký thời điểm đọc** — tuyệt đối KHÔNG trả Sản lượng kỳ, trạng thái chốt/đối soát, giá tiền, IP hay tên nhân viên nội bộ); `POST /api/counter/agents/[id]/portal` cho Office bật/tắt, đổi mã link mới (hủy link cũ ngay) & chỉnh tùy chọn hiển thị (KTV không thấy token).
  - **UI (`CustomerPortalView.tsx`, `AgentsView.tsx`):** trang khách chỉ đọc gọn đẹp trên cả PC & Mobile Zalo (3 cột Counter + Nhật ký giờ đọc có bộ lọc + Cam kết minh bạch); nút `Link2` + Modal *Link tra cứu Counter cho Khách hàng* ngay trên *Danh sách trạm Agent* (Copy link, Copy tin Zalo, Đổi mã link, Xem thử). Không đụng vào Bảng kê Word/Excel.
- **Trước đó (`85b3314`) — Cài đặt Thuế suất VAT mặc định + Ngày hiệu lực + Thuê/CPC Cách A (Mig 132):**
  - **Lõi tính VAT (`src/lib/vat-config.ts`, `src/lib/vat-config.test.ts` — 5 tests):** 3 khóa `soct_cau_hinh` (`vat_mac_dinh`, `vat_moi`, `vat_ap_dung_tu` `YYYY-MM-DD`). `resolveDefaultVat(cfg, refDate)` đối chiếu ngày phiếu (`YYYY-MM-DD`) hoặc kỳ bảng kê (`YYYY-MM`) với ngày hiệu lực — phiếu đã tạo trong Công nợ / Kanban giữ nguyên 100% VAT cũ; phiếu tạo mới từ `01/01/2027` tự động nhảy sang `10%`, phiếu ghi lùi ngày `12/2026` vẫn nhận `8%`.
  - **Cài đặt hệ thống (`CaiDatHeThongTool.tsx` › tab `Kế toán — Hóa đơn`) & API đồng bộ (`GET/POST /api/admin/thue-cpc/vat-sync`):** 3 ô cấu hình VAT kèm Dirty-State + xem trước hiệu lực trực tiếp + nút Admin 1 chạm **`Chuyển máy/khung 8% → Mặc định`** (đặt `vat_thue_cpc = NULL` chỉ cho máy/khung đang `8%`, giữ nguyên `0%`/`5%` và không đụng bảng kê lịch sử).
  - **Đấu nối 4 cụm chứng từ:** Giao việc (`JobForm.tsx`, `types.ts` — theo `form.ngay`), Báo giá & Giám định (`BaoGiaEditor.tsx`, `GiamDinhTool.tsx`), Phí bảo trì (`PhiBaoTriModule.tsx`), Lệnh xuất hàng Kinh doanh (`lenh-xuat-hang/page.tsx`, mở `GET /api/admin/cau-hinh` cho `kinh_doanh`).
  - **Thuê / CPC — Cách A + Sửa tay VAT riêng từng bảng kê (`Migration 132` ĐÃ CHẠY & XÁC MINH trên Supabase `gdlsyktofnvmzajocfcs`):** cho phép `soct_khach_hang.vat_thue_cpc` & `soct_thue_cpc_hop_dong_khung.vat_thue_cpc` nhận `NULL` (`Mặc định (%)` tự chạy theo kỳ bảng kê); bổ sung sửa tay `VAT (%)` riêng từng bảng kê ở cả 3 điểm (ô `VAT (%)` khi *Lập bảng kê thủ công* ở `BangKeTab`, hộp xác nhận *Đẩy Kanban* ở `CounterTab`, và sửa trực tiếp *VAT (%)* trong *Chi tiết bảng kê* nháp chưa đẩy Kanban — khóa 409 nếu đã đẩy Kanban). Giữ nguyên **Kanban Cột 1 (`InvoiceAssistantModal`) chỉ đọc VAT**.
- **Trước đó (`5d7458c`) — Tích hợp trọn gói Triển khai In UPD & Scan SMB** (`/deploy`, `/deploy/install`, Zero-Retention) và gom cụm **`Tech Tools`** trên Sidebar `/qlkt`:
  - **File bàn giao copy nguyên bản từ `PrintDeployKit\handoff-sct\`:** `src/lib/print-deploy-catalog.ts`, `src/lib/print-deploy-script.ts`, `src/lib/print-deploy-csv.ts`, `migrations/supabase_migration_130_print_deploy.sql`.
  - **Migration `130` & `131` (ĐÃ CHẠY & XÁC MINH trên Supabase `gdlsyktofnvmzajocfcs` + gộp `migrations/supabase_migrations_ALL.sql`):** `soct_pd_sessions`, `soct_pd_machines` (RLS enabled, `ON DELETE CASCADE`) và `soct_users.can_print_deploy BOOLEAN NOT NULL DEFAULT false`.
  - **Kho driver 302 GitHub Private Release (Chốt 4B):** mở rộng `resolveGithubPrivateReleaseUrl(requestedAsset, releaseTag?)` hỗ trợ env tùy chọn **`PD_DRIVER_GH_TAG`** (chưa set fallback về `releases/latest` của `CR_AGENT_GH_REPO`). `/api/deploy/driver` trả `302 Redirect` sang signed URL (0 byte egress Vercel/Supabase).
  - **Cô lập `setup.hasttech.app` (`src/proxy.ts`, `MaintenanceGate.tsx`, `UpdateChecker.tsx`):** URL 1 đường dẫn 2 công dụng `^\/(\d{4,6})$` (`PowerShell` → `/api/deploy/ps?c=`, trình duyệt → `/deploy/install?c=`), `/print` → `/deploy/install`, allowlist cứng 5 API public (chặn `/api/deploy/sessions*` 404 thật), đóng `/deploy/install` & 5 API public trên `services.hasttech.app` (trừ localhost dev).
  - **Phân quyền chi tiết (Chốt #1 & #2):** `src/lib/print-deploy.ts` + `src/lib/print-deploy-server.ts` + `soct_cau_hinh.pd_role_permissions` + `soct_users.can_print_deploy` (cột thứ 5 `In & Scan` trong `UserManagementTool.tsx` + `AdminMobileConsole.tsx`). `staff`/`kthc`/`kinh_doanh` bị ẩn hoàn toàn & chặn 403; KTV (khi bật `can_print_deploy`) chỉ thấy/thao tác phiên của chính mình; `tech_admin` mặc định tắt hết.
  - **API (`src/app/api/deploy/*`) & Cron:** `me`, `permissions`, `sessions`, `sessions/[id]`, `sessions/[id]/export` (`cleanup=0|1`), `verify`, `ps`, `cmd`, `driver`, `report` (timing-safe `x-deploy-secret`, rate-limit `__pd_code__`, Realtime `soct_deploy`); gộp 1 dòng xóa phiên hết hạn vào đầu `src/app/api/cron/counter-offline/route.ts`.
  - **UI:** gom **`Tech Tools`** (`v2-nav.ts`, `AppShell.tsx` hỗ trợ `autoVisible` & `newTabHref` cấp con, `tabs.ts` giữ nguyên quyền `counter_reader` cũ) chứa `Đọc Counter tự động` & `Triển khai In & Scan`. Gắn nút `/deploy` cạnh `/counter/m` trên `/ktv`, `/m` (`OfficeMobile` & `AdminMobileConsole`). Đầy đủ màn `/deploy` (Tạo phiên 1..N máy + tìm nhanh 59 model Fujifilm + Scan SMB 3 chế độ; Phiên đang chạy với mã 4 số, lệnh ngắn, tin Zalo không kèm MK, QR `qrcode`, sửa tên inline Dirty-State, 3 nút Tải CSV tách riêng với Đóng phiên & Xóa sạch `ConfirmDialog`; tab Phân quyền Admin) & `/deploy/install`.
  - **Test:** `src/lib/print-deploy.test.ts` (5 tests) — `npm run verify` xanh 0 lỗi.
- **Trước đó — Đã hoàn thiện trọn bộ Dirty-State toàn app**, dọn chuẩn UI 2027 cụm Kinh doanh và nâng cấp **xác nhận đóng khi có thay đổi chưa lưu (`ConfirmDialog`, 0% popup trình duyệt)**:
  - **Lõi dùng chung (`src/lib/dirty-state.ts`, `src/lib/dirty-state.test.ts` — 12 tests, `src/ui/useDirtyState.ts` export ở `@/ui`, cập nhật `docs/design-system.md`):** chuẩn hóa so sánh (trim, null/`""`, key sort, số/mã), chống ghi đè bản nháp khi Realtime/reload nền về (`syncFromServer`), 4 trạng thái nút (`clean` · `dirty` · `saving` · `saved` nháy xanh `✓ Đã lưu` 1,5s rồi tự mờ; giữ sáng nếu lưu lỗi).
  - **Đợt 1–3 (`745ed13` → `acc7246`):** 100% Counter Reader PC + Mobile Admin `/m` + gỡ nút `Mặc định` thừa Sidebar + 10 màn cấu hình/danh mục `/qlkt` + 6 màn sửa nghiệp vụ (`PhiBaoTriModule`, `GiamDinhTool`, `PhieuDeNghiModule`, `JobForm`, `FbvnModule`, Mobile `/m` `tech_admin`).
  - **Đợt hoàn thiện cuối:**
    - `DatHangTool.tsx`: giữ nguyên UI hiện tại (đã note coi như xong trong `docs/design-system.md`), gắn Dirty-State cho nút *Lưu đè nháp* + `ConfirmDialog` khi hủy đơn nháp đang sửa dở.
    - Cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`): dọn chuẩn UI 2027 (`SearchInput`, `ClearFilters`, `Badge` pill, sort cột danh sách Lệnh xuất, chuẩn hóa typography) + gắn Dirty-State cho 3 form sửa (*Lệnh xuất*, *Danh mục máy*, *Danh mục khách*).
    - Xác nhận **`/admin` legacy đã khai tử sạch** (`src/app/admin/page.tsx` chỉ còn 15 dòng `redirect('/qlkt')`; giữ nguyên `/admin/scan` cho quét QR từ `/m` & sổ theo dõi, và giữ `/api/admin/*`).
    - Nâng cấp **cảnh báo có thay đổi chưa lưu khi bấm Hủy / Đóng** bằng `ConfirmDialog` (không dùng popup trình duyệt) trên 7 form dài: `CaiDatHeThongTool`, `HdbtModals`, `JobForm`, `PhieuDeNghiModule`, `GiamDinhTool`, `DatHangTool`, `/lenh-xuat-hang`.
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
- **Thuế suất VAT mặc định & Thuê/CPC Cách A (Mig 132):** dùng 3 khóa `soct_cau_hinh` (`vat_mac_dinh`, `vat_moi`, `vat_ap_dung_tu`) để chứng từ mới tự chuyển mức theo ngày/kỳ hiệu lực (không đụng Công nợ cũ); Thuê/CPC `vat_thue_cpc = NULL` tự theo VAT mặc định hệ thống của từng kỳ bảng kê + cho phép sửa tay riêng từng bảng kê; giữ nguyên **Kanban Cột 1 chỉ đọc VAT**.
- **Cơ chế Dirty-State toàn app (`src/lib/dirty-state.ts` + `useDirtyState` ở `@/ui`):** đã hoàn thành 100% cả 3 đợt cho Counter Reader PC, Sổ công tác `/qlkt` và Mobile `/m` (mọi nút Lưu ở chế độ Sửa chỉ sáng khi khác bản server, lưu xong nháy `✓ Đã lưu` 1,5s rồi tự mờ, lưu lỗi giữ sáng, chống ghi đè khi Realtime về lúc đang gõ dở; giữ nguyên mọi nút Tạo mới / Tái ký / Xuất file / Thao tác lệnh).
- **Chuẩn UI Counter Reader PC:** giữ TopBar dạng chữ tĩnh giống App Sổ công tác (không làm breadcrumb bấm được, không đặt nút `← Quay lại` trên PC, đã gỡ nút `Mặc định` thừa dưới logo Sidebar); giữ link `Xem →` trong banner cảnh báo vàng ở `Danh sách máy`.
- **Agent v2.4.0 (`agent.cjs` + `node.exe` 32-bit chính chủ):** chuẩn cài đặt mới trên Win 10 & Win 11 Smart App Control (lệnh PowerShell 1 dòng dán trực tiếp không bọc `powershell.exe` tránh ClickFix, `Get-ScheduledTask` thay `schtasks`, `uninstall.ps1`).

## ✅ Việc cần làm tiếp
- [x] **Hoàn tất trọn bộ Dirty-State + Dọn UI Kinh doanh + Cảnh báo đóng chưa lưu (`ConfirmDialog`).**
- [ ] Admin hoàn tất training KTV trên điểm test `99999` và mở dần công tắc `Counter` cho từng KTV / bật quyền cho `tech_admin`, `staff` khi sẵn sàng.
- [ ] Nhớ xoay mới GitHub Fine-grained PAT (`CR_AGENT_GH_TOKEN`, hạn 90 ngày, tạo 2026-12-24 → hết hạn khoảng cuối tháng 03/2027).

## ⚠️ Cảnh báo / đang chờ
- **Tên miền `counter.hasttech.app`:** cần gắn thêm domain `counter.hasttech.app` trên Vercel Domains (cùng project hiện tại) & trỏ DNS CNAME sang Vercel để link khách hàng hoạt động trực tiếp.
- **Migration SQL:** đã chạy đồng bộ tới **`133` (`cr_customer_portal` — `portal_*` trên `soct_cr_agents` + `soct_cr_sync_logs`)** trên Supabase production (`gdlsyktofnvmzajocfcs`) và đã gộp vào `migrations/supabase_migrations_ALL.sql`. *(Máy local đã đăng nhập `supabase` CLI với Management API.)*
- **Chứng chỉ Fujifilm trong `ff-apeos-pcl-x64.zip` (`Certificate.cer`):** hết hạn **`2027-05-10`** — nhớ cập nhật gói driver trước hạn.
- **Ghim Release driver (tùy chọn 4B):** nếu sau này bump `agent.cjs` lên release mới của `CR_AGENT_GH_REPO`, nên tạo 1 Release tag riêng chứa 2 file ZIP (VD `pd-drivers-v1`) và điền env `PD_DRIVER_GH_TAG` trên Vercel để không phải đính kèm lại 63 MB mỗi lần release CounterReader.
- **GitHub PAT `CR_AGENT_GH_TOKEN`:** tạo ngày 2026-12-24 với hạn 90 ngày — trước khi hết hạn cần tạo PAT mới cập nhật trên Vercel Environment Variables.
- **Commit/push CHỈ khi user yêu cầu.** Luôn verify bằng `npm run verify` (KHÔNG chạy `npm run build`).
