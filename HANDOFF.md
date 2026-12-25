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

**Cập nhật lần cuối:** 2026-12-25 · agent: GA · nhánh: `main` · đã verify & push sạch

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang.** Vừa hoàn tất và push lên `origin/main` (`npm run verify` xanh: 25 test files / 201 tests + `check-ui.mjs` 0 lỗi):
  - **Đổi "Đọc ngay" → "Gửi lệnh đọc" theo Phương án A + hỗ trợ đặt lệnh trước cả khi Offline** (`types.ts`, `AgentsView.tsx`, `MobileCounterView.tsx`, `SystemPermissionsView.tsx`, `api/counter/agents/route.ts`):
    - Cột `Thao tác` PC giữ nút vuông icon `h-7 w-7`: đổi `▶ Play` → `✈ Send`; sau khi gửi đổi sang `🕒 Clock` màu hổ phách + `disabled` (chặn bấm trùng).
    - Cột `Trạng thái Agent` PC & thẻ Mobile hiển thị thêm pill hổ phách **`Chờ đọc ~HH:mm`** *(tính từ `lastHeartbeatAt + 15 phút` khi Online)* hoặc **`Chờ máy bật`** *(khi Offline — sáng hôm sau máy khách bật lên Agent tự quét ngay 1 lần)*.
    - Mobile `/counter/m` và `SystemPermissionsView` đồng bộ nhãn **Gửi lệnh đọc** (giữ nguyên key audit `Gửi lệnh Đọc counter ngay` để không đứt đếm hạn mức ngày).
- **Agent Windows (`D:\Claude Code\App PhotocopyCounter Reader`, v2.0.1):** đã đóng gói lại bản **32-bit universal (`win-x86`, Node.js v22.24.0 LTS SEA, 73,91 MB)** qua `npm run build:exe` (`scripts/build-agent-x86.js`) chạy chung cho cả Windows 32-bit & 64-bit, sẵn sàng upload đè lên GitHub Private Release.
- **Các phần trước đó đã push sạch lên `origin/main` (`4dc0836`):** Toàn bộ module **Đọc Counter tự động (Counter Reader)** đã hoàn thiện end-to-end, test thực tế thành công trên production với đủ 3 hãng máy (Konica Minolta · Fujifilm · Epson):
  - **Migrations 124 · 125 · 126 (ĐÃ CHẠY & xác minh trên Supabase production):** 5 bảng `soct_cr_*` (RLS deny-all) + `soct_cr_agents.khach_hang_id` (neo Điểm máy Sổ công tác) + `soct_users.can_counter_reader` (bật/tắt Counter Reader theo từng KTV ở *Hệ thống › Tài khoản*).
  - **Agent Windows (`D:\Claude Code\App PhotocopyCounter Reader`, v2.0.1):** đóng gói Node 24 SEA (`PhotocopyAgent.exe`) đã đưa lên GitHub Private Release `hasttechnical2025-prog/hast-counter-agent` + gắn 3 biến env (`CR_AGENT_GH_REPO`, `CR_AGENT_GH_TOKEN` [PAT 90 ngày], `CR_AGENT_GH_ASSET`) trên Vercel Pro; Heartbeat 15 phút/lần, log CMD không dấu sạch sẽ, thoát `--once` gọn không lỗi `libuv`. Bộ cài `.cmd` sinh động tại `/api/counter/install/download` đã có: bước `[0/3] taskkill` tự dừng Agent cũ để cài đè 100% auto, tạo `run-hidden.vbs` & `uninstall.cmd` qua Base64, đăng ký Control Panel Uninstall với Publisher **`MFP Counter Services`**, `serverUrl` trỏ thẳng về `https://setup.hasttech.app`.
  - **Cách ly tuyệt đối cổng cài đặt khách hàng (`https://setup.hasttech.app`, DNS & SSL Vercel đã xanh):**
    - `src/proxy.ts`: `setup.hasttech.app` rewrite `/` → `/counter/install`, chỉ mở `/`, `/counter/install`, `/api/counter/install/*`, `/api/counter/agent/*`, `/logo.png`, `/robots.txt` (`Disallow: /`); mọi route nội bộ (`/login`, `/qlkt`, `/ktv`, `/m`, `/manifest.json`, `/api/admin/*`…) trả **404 thật**. Host chính `services.hasttech.app` **đóng hẳn** `/counter/install` và `/api/counter/install/*` bằng 404 thật (vẫn mở trên `localhost` khi dev).
    - Chuyển `src/app/manifest.ts` → `public/manifest.json` + gắn ở `src/app/layout.tsx`; `src/app/counter/install/layout.tsx` đặt `manifest: null`, `appleWebApp: false`, `robots: noindex/nofollow` + chặn `beforeinstallprompt` + skip `UpdateChecker`/`MaintenanceGate` → Microsoft Edge/Chrome **không bao giờ hiện popup cài PWA** và không để lại dấu vết app Sổ công tác trên máy khách.
  - **Nâng cấp UI/UX Counter Reader & Realtime:**
    - Đấu nối **Supabase Realtime Broadcast (`COUNTER_TOPIC = 'soct_counter'`)** tự cập nhật tức thì trên cả PC (`CounterShell`) và Mobile (`MobileCounterView`).
    - **Chốt counter (Phương án A — `CountersView.tsx`):** bỏ dropdown khách hàng dài, gom nút hãng thành `<select>`, thêm bộ lọc **Ngày chốt** (`chotSoNgay`/`chotSoCuoiThang`) + **Kết nối**, cột **Checkbox** đẩy Sổ công tác theo lô chọn hoặc theo tập đang lọc, nút toggle **`Gom theo khách`**, tiêu đề tab trình duyệt **`Quản lý dịch vụ · Counter Reader`**.
    - Đồng nhất toàn bộ tab bar (ra nền xám ngoài card trắng `px-4 py-2 text-sm`), badge thuần chữ, tiêu đề cột `<thead>` IN HOA ở `CountersView`/`AgentsView`/`AlertsView`, đổi toàn bộ `Sổ CT` → `Sổ công tác`.
    - **Mobile `/counter/m` & KTV:** nút bấm cao `h-10`, thẻ `Tên khách · Model` + `Vị trí đặt máy`, loại trừ máy không dùng Agent (`soct_cau_hinh.cr_excluded_machines`), 3 lớp chống bấm nhầm OTP, tự chuyển hướng `role === 'ktv'` từ màn PC về `/counter/m`, mở nút **Đọc ngay** cho KTV kèm **3 lớp rào mềm** (xác nhận 1 chạm · chặn bấm đúp & cooldown 30 phút/trạm · hạn mức 10 lượt/ngày VN + ghi Audit Log; Admin bỏ qua cooldown).
  - **Hệ thống › Tài khoản (`UserManagementTool.tsx`):** tách chùm chip ở cột Quyền hạn thành cột **`Vai trò`** (1 pill), cột **`Mã CC`** (sort được) và nhóm 4 cột 2 tầng **`QUYỀN KTV`** (`Quét BT · BBGĐ thuê · Tra kho · Counter`) đánh dấu tick `✓` xanh (Kiểu A chỉ hiển thị, sửa qua nút ✎).

## 🧭 Quyết định quan trọng gần đây
- **Cách ly cổng cài đặt khách hàng (2026-12-24):** tách hẳn sang subdomain **`setup.hasttech.app`**, đóng `/counter/install` trên `services.hasttech.app`, đổi `serverUrl` trong `config.json` sang `https://setup.hasttech.app`, đổi Publisher Control Panel thành **`MFP Counter Services`**, xóa `src/app/manifest.ts` dùng `public/manifest.json` để Edge không bung popup PWA trên máy khách.
- **Chốt counter 73+ máy (Phương án A):** giữ 3 tab ngang trên 1 màn, lọc theo **Ngày chốt** + **Kết nối** + **Hãng**, thêm cột checkbox chọn nhiều để đẩy theo lô và chế độ **Gom theo khách**.
- **Nút Đọc ngay cho KTV:** mở kèm xác nhận 1 chạm + cooldown 30 phút/trạm + quota 10 lượt/ngày + Audit Log (không mở gửi counter liên tục 15 phút để tránh Firewall/IT khách báo động nhầm và tránh tốn Egress Realtime).
- **Bảng Tài khoản:** gom 4 quyền KTV dưới nhóm tiêu đề `QUYỀN KTV` đánh dấu tick chỉ đọc (Kiểu A, sửa quyền trong modal Sửa ✎ để tránh click nhầm).
- **Module Đọc Counter tự động:** nguồn chân lý duy nhất = Điểm máy `soct_khach_hang`; KHÔNG lưu PII cá nhân; KHÔNG lưu `SUPABASE_URL`/`SUPABASE_KEY` hay phiên đăng nhập ở máy khách.
- **Phân công duyệt nghỉ phép:** đích danh 1-nhiều (`soct_users.nguoi_duyet_phep_id`), không đổi chuông/Telegram/hiển thị công khai; `admin` luôn duyệt được mọi đơn.

## ✅ Việc cần làm tiếp
- [x] Chạy Migrations 124, 125, 126 trên Supabase production.
- [x] Build & upload `PhotocopyAgent.exe` v2.0.1 lên GitHub Private Release, gắn biến env trên Vercel Pro, test live thành công 3 hãng máy + Realtime + `setup.hasttech.app`.
- [ ] Admin hoàn tất training KTV trên điểm test `99999` và mở dần công tắc `Counter` cho từng KTV / bật quyền cho `tech_admin`, `staff` khi sẵn sàng.
- [ ] Nhớ xoay mới GitHub Fine-grained PAT (`CR_AGENT_GH_TOKEN`, hạn 90 ngày, tạo 2026-12-24 → hết hạn khoảng cuối tháng 03/2027).
- [ ] (Tùy chọn) Dọn UI cho phần còn lại: `DatHangTool.tsx`, cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy đồng bộ tới **`126` (`ktv_counter_reader`)** trên Supabase production (`gdlsyktofnvmzajocfcs`) và đã gộp vào `migrations/supabase_migrations_ALL.sql`. *(Máy local đã đăng nhập `supabase` CLI với Management API.)*
- **GitHub PAT `CR_AGENT_GH_TOKEN`:** tạo ngày 2026-12-24 với hạn 90 ngày — trước khi hết hạn cần tạo PAT mới cập nhật trên Vercel Environment Variables.
- **Commit/push CHỈ khi user yêu cầu.** Luôn verify bằng `npm run verify` (KHÔNG chạy `npm run build`).
