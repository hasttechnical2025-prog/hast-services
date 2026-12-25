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

**Cập nhật lần cuối:** 2026-12-25 · agent: GA · nhánh: `main` · đã verify xanh (`tsc` + 201 tests + `check-ui.mjs`)

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang.** Toàn bộ đợt nâng cấp **Counter Reader**, **Biên bản giám định (Mig 127)** và **Bảng Tài khoản** đã hoàn thiện, rà soát live PC + Mobile + `setup.hasttech.app`:
  - **Counter Reader — hoàn thiện end-to-end (Mig 124 · 125 · 126 ĐÃ CHẠY trên Supabase):**
    - **Agent Windows 32-bit universal (`D:\Claude Code\App PhotocopyCounter Reader`, v2.0.1):** đóng gói bản **32-bit x86 (`win-x86`, Node.js v22.24.0 LTS SEA, 73,91 MB)** qua `npm run build:exe` (`scripts/build-agent-x86.js`), đã upload lên GitHub Private Release `hasttechnical2025-prog/hast-counter-agent` (+ 3 biến env trên Vercel Pro: `CR_AGENT_GH_REPO`, `CR_AGENT_GH_TOKEN` [PAT 90 ngày], `CR_AGENT_GH_ASSET`) và **test live OK trên cả Windows 10 32-bit & 64-bit** với đủ 3 hãng máy (Konica Minolta · Fujifilm · Epson).
    - **Bộ cài `.cmd` không cần quyền Windows Admin (`/api/counter/install/download`):** cài vào `%LOCALAPPDATA%\PhotocopyCounterAgent` (hỗ trợ tên user có khoảng trắng), tự khởi động bằng `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (bỏ `schtasks /SC ONLOGON`), bước `[0/3] taskkill` tự dừng bản cũ để cài đè 100% auto, đăng ký Control Panel Uninstall với Publisher **`MFP Counter Services`**, `serverUrl = https://setup.hasttech.app`.
    - **Cách ly tuyệt đối cổng cài đặt (`https://setup.hasttech.app`, DNS & SSL Vercel xanh):** `src/proxy.ts` rewrite `/` → `/counter/install` và trả **404 thật** cho mọi route/API nội bộ (`/login`, `/qlkt`, `/ktv`, `/m`, `/manifest.json`, `/api/admin/*`…); host chính `services.hasttech.app` **đóng hẳn** `/counter/install` & `/api/counter/install/*` bằng 404 thật (chỉ mở trên `setup.hasttech.app` và `localhost` dev). Tách `src/app/manifest.ts` → `public/manifest.json` + đặt `manifest: null`, `appleWebApp: false`, `noindex/nofollow`, chặn `beforeinstallprompt`, skip `UpdateChecker`/`MaintenanceGate` → **0 popup PWA trên Microsoft Edge**.
    - **Nút "Gửi lệnh đọc" (Phương án A, `e4d5d5d`) + cấu hình giới hạn động (`0b40451`):** đổi nhãn "Đọc ngay" → **"Gửi lệnh đọc"** (icon `Send` → `Clock` màu hổ phách + khóa bấm trùng); hiện pill **`Chờ đọc ~HH:mm`** (theo chu kỳ Heartbeat 15p khi Online) hoặc **`Chờ máy bật`** (cho đặt lệnh trước cả khi Offline); Admin tự cấu hình **Thời gian chờ / trạm (phút)** (mặc định `30`) và **Số lượt tối đa / ngày / KTV** (mặc định `10`) ngay trong *Hệ thống › Phân quyền* (`soct_cau_hinh.cr_on_demand_limits`, 0 migration; Admin bỏ qua giới hạn; ghi Audit Log).
    - **Trạng thái Online/Offline 3 tầng + Cron Telegram (`690f614`):** Trạm Agent quá **40 phút** không Heartbeat → **`Offline`** (tỉnh dậy tự đóng cảnh báo offline cũ & báo Realtime); máy photo phân rõ **`Online`** · **`Agent Offline`** · **`Không thấy trong LAN`** (`last_sync_at > last_seen_at + 2 phút`); Cron `/api/cron/counter-offline` (09:00 sáng VN T2–T7 trong `vercel.json`) tự cảnh báo Telegram khi Agent offline quá `alertOfflineHours` (48h, chống spam).
    - **Hiệu năng & UI/UX chuẩn UI 2027 (`e5de782` → hiện tại):** **Optimistic UI (0ms)** (`patchDashboard`) + `busyKey` spinner + debounce Realtime 350ms + giới hạn cửa sổ đọc `soct_cr_readings`; diệt sạch reload trắng màn hình trên `/counter/m` và `PrinterDetailView`; **Chốt counter Phương án A** (lọc Ngày chốt / Kết nối / Hãng, Checkbox đẩy theo lô, nút `Gom theo khách`, chip nhỏ `10px`, cảnh báo nổi bật kèm giờ đọc cuối trong hộp xác nhận khi đẩy máy đang Offline); co Sidebar `208px` + padding `px-2.5` hết tràn ngang; tách **6 số cuối Serial Fujifilm** (`formatDisplaySerial`, giữ serial gốc trong DB & tooltip); khớp dropdown `PrinterDetailView` cho điểm máy ngoài nhóm Thuê/CPC; cân bằng đáy 2 thẻ `Telegram & Cảnh báo`; cột **KTV** ở `Phân quyền` chỉ mở đúng 3 quyền Mobile (`/counter/m`) và tự chuyển KTV về `/counter/m` nếu mở link PC; tiêu đề tab `Quản lý dịch vụ · Counter Reader`; bỏ nút `← Về Sổ công tác` trên Sidebar PC.
  - **Biên bản giám định theo từng dòng vật tư — Migration 127 (ĐÃ CHẠY & backfill trên Supabase, `f66358e`):**
    - Thêm `trang_thai` (`cho_thay` · `da_thay` · `khong_thay`), `ngay_thay`, `so_report` vào `soct_giam_dinh_vat_tu`.
    - Form **Giao công việc mới (`JobForm.tsx` — Phương án 1 + Cách A):** tự động tick sẵn dòng BBGĐ trùng mã với bảng vật tư (PDF/nhập tay) mà không chèn trùng; hỗ trợ tick tay mã tương đương; ẩn nút `+ Chép mục đã tick vào bảng vật tư` khi bảng vật tư đã có dòng; cho phép thay một phần hoặc tick *Đóng luôn phần còn lại (Khách không thay)*; hộp nhắc nhẹ nếu quên tick.
    - Màn **Theo dõi máy › Giám định (`GiamDinhTool.tsx`):** hiện tiến độ **`Thay một phần (x/y)`**, số phiếu riêng từng món, nút `Không thay` / `Mở lại` từng món, thanh đóng nhanh chọn từng món, nút Báo giá ưu tiên món đang chờ thay.
  - **Hệ thống › Tài khoản (`UserManagementTool.tsx`, `37d6259`):** tách chùm chip ở cột Quyền hạn thành cột **`Vai trò`** (1 pill), cột **`Mã CC`** (sort được) và nhóm 4 cột 2 tầng **`QUYỀN KTV`** (`Quét BT · BBGĐ thuê · Tra kho · Counter`) đánh dấu tick `✓` chỉ đọc (Kiểu A).

## 🧭 Quyết định quan trọng gần đây
- **Cảnh báo đẩy Sổ công tác khi máy Offline (2026-12-25):** KHÔNG khóa cứng nút đẩy (vì tối ngày chốt/cuối tuần PC khách tắt là bình thường), nhưng hộp thoại xác nhận phải bật cảnh báo nổi bật liệt kê rõ các máy đang Offline/Không thấy LAN kèm **ngày giờ đọc lần cuối** và nút `Vẫn đẩy Sổ công tác`.
- **Agent Windows 32-bit universal + không cần quyền Admin:** luôn build bản **`win-x86`** (`npm run build:exe`, Node 22 LTS SEA) chạy chung cả Win 32/64-bit; bộ cài `.cmd` cài vào `%LOCALAPPDATA%\PhotocopyCounterAgent` + `HKCU\Run` + Publisher `MFP Counter Services` + `serverUrl = https://setup.hasttech.app`.
- **Nút Gửi lệnh đọc (Phương án A):** giữ Heartbeat 15 phút, cho đặt lệnh trước cả khi Offline (`Chờ máy bật`) hoặc Online (`Chờ đọc ~HH:mm`), giới hạn cooldown & quota ngày do Admin tự chỉnh trong Phân quyền.
- **Phân quyền cột KTV (Hướng A):** KTV chỉ dùng Mobile `/counter/m`, nên bảng Phân quyền chỉ mở tick 3 quyền thực sự có trên Mobile (`viewCounters`, `downloadAgentConfig`, `resolveAlerts`), các quyền PC Office hiển thị `—`.
- **BBGĐ theo từng dòng vật tư (Mig 127 — Phương án 1 + Cách A):** tương thích 100% luồng nhập PDF (99% ca thực tế), tự khớp mã 0 click, hỗ trợ mã tương đương, thay nhiều đợt và đóng phần còn lại dạng `Khách không thay`.

## ✅ Việc cần làm tiếp
- [x] Chạy Migrations 124, 125, 126, 127 trên Supabase production.
- [x] Build & upload `PhotocopyAgent.exe` v2.0.1 bản **32-bit universal (Win 32/64-bit)** lên GitHub Private Release, test live OK 3 hãng máy + Win 10 32-bit + `setup.hasttech.app` + rà live PC & Mobile.
- [ ] Admin hoàn tất training KTV trên điểm test `99999` và mở dần công tắc `Counter` cho từng KTV / bật quyền cho `tech_admin`, `staff` khi sẵn sàng.
- [ ] Nhớ xoay mới GitHub Fine-grained PAT (`CR_AGENT_GH_TOKEN`, hạn 90 ngày, tạo 2026-12-24 → hết hạn khoảng cuối tháng 03/2027).
- [ ] (Tùy chọn) Dọn UI cho phần còn lại: `DatHangTool.tsx`, cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy đồng bộ tới **`127` (`giam_dinh_vat_tu_status`)** trên Supabase production (`gdlsyktofnvmzajocfcs`) và đã gộp vào `migrations/supabase_migrations_ALL.sql`. *(Máy local đã đăng nhập `supabase` CLI với Management API.)*
- **GitHub PAT `CR_AGENT_GH_TOKEN`:** tạo ngày 2026-12-24 với hạn 90 ngày — trước khi hết hạn cần tạo PAT mới cập nhật trên Vercel Environment Variables.
- **Commit/push CHỈ khi user yêu cầu.** Luôn verify bằng `npm run verify` (KHÔNG chạy `npm run build`).
