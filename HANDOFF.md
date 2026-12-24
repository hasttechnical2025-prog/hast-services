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

**Cập nhật lần cuối:** 2026-12-23 · agent: GA · nhánh: `main` · đã commit/push (Mig 125 đã chạy trên Supabase, mặc định chỉ Admin thấy trước để test)

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang chưa commit.** Đã hoàn tất chuẩn hóa nghiệp vụ, sửa lỗi trắng màn và dọn gọn module Counter Reader trên `origin/main` (Mig 125 ĐÃ CHẠY trên Supabase 2026-12-23, `npm run verify` xanh — 25 test files / 200 tests + `check-ui.mjs` 0 lỗi):
  - **Migration 125 (`migrations/supabase_migration_125_cr_agent_khach_hang.sql` — ĐÃ CHẠY trên Supabase & đã gộp `supabase_migrations_ALL.sql`):** thêm `soct_cr_agents.khach_hang_id` (FK → `soct_khach_hang`) để neo Trạm Agent trực tiếp vào Điểm máy Sổ công tác (nguồn chân lý duy nhất).
  - **Chống trắng màn & dọn 6 mục thừa (`src/app/counter/(desk)/layout.tsx` + `CounterShell.tsx`):** tách route group `(desk)` giữ sống Sidebar + cache `me`/`dashboard` xuyên suốt chuyển trang (0ms trắng màn, có nút Thử lại nếu lỗi mạng); gỡ hẳn 6 mục thừa (*Tài khoản Sổ CT*, *Khách hàng* riêng, *Cổng cài KTV* trên sidebar PC, *Bản Mobile*, *Đăng xuất*, *icon Chuông* trùng) → Sidebar chỉ còn 4 mục (*Chốt counter · Trạm Agent & Lịch đọc · Cảnh báo · Hệ thống*).
  - **Gộp màn `Trạm Agent & Lịch đọc` (`AgentsView.tsx`, xóa `CustomersView.tsx`):** bỏ hẳn luồng tạo điểm tạm/chờ duyệt; gồm 3 tab con (*Đang theo dõi · Điểm máy chưa cài Agent [mặc định 73 Máy thuê/CPC + lọc Ẩn máy Lấy online + công tắc mở rộng tất cả điểm máy, tự gợi ý lịch từ `chot_so_ngay`/`chot_so_cuoi_thang`, nút Loại trừ kèm lý do lưu ở `soct_cau_hinh.cr_excluded_machines` (0 migration)] · Đã loại trừ [khôi phục 1 chạm]*). Trên `MobileCounterView.tsx` & `/counter/install`: hiển thị đủ toàn bộ điểm máy (trừ máy đã loại trừ), thẻ `Tên khách · Model` + `Vị trí đặt máy`, thêm **3 lớp chống bấm nhầm** (hộp xác nhận 1 chạm trước khi sinh mã, tạo trạm nháp `pending_approval` chỉ kích hoạt sang `active` khi hoàn tất cài đặt tại `/counter/install` nên không bao giờ sinh "trạm ma", và hiển thị `Model + Vị trí đặt máy` tại Bước 1 `/counter/install`).
  - **Remote LAN Agent (`D:\Claude Code\App PhotocopyCounter Reader\agent\agent.js` v2.0.0):** nâng cấp sang cơ chế Heartbeat `/api/counter/agent/schedule` (15 phút/lần, ~300 byte) + chỉ quét SNMP (Konica / Fujifilm / Epson) và đẩy `/api/counter/agent/report` khi đúng lịch, quét bù, hoặc bấm Đọc ngay.

## 🧭 Quyết định quan trọng gần đây
- **Module Đọc Counter tự động (chốt 2026-12-23):** tích hợp trực tiếp vào App Sổ công tác dùng chung Supabase & phiên đăng nhập, mở tab mới từ Sidebar `/qlkt` để giữ nguyên không gian full-width; KHÔNG lưu PII cá nhân (tên/SĐT liên hệ) ở bảng khách/biên bản xác nhận; KHÔNG lưu `SUPABASE_URL`/`SUPABASE_KEY` hay phiên đăng nhập ở máy khách (`/counter/install` cách ly hoàn toàn, không có dropdown liệt kê khách khác).
- **Phân công duyệt nghỉ phép (chốt với user):** KHÔNG đổi chuông, Telegram, hiển thị danh sách công khai; KHÔNG dùng mô hình phân khối `khoi_nghi_phep`. Dùng phân công đích danh 1-nhiều (`soct_users.nguoi_duyet_phep_id`): mỗi nhân sự `ktv` thuộc tối đa 1 người duyệt; chọn danh sách cho người B tự động loại trừ người đã thuộc người A; `admin` luôn là tầng duyệt tổng cho mọi đơn (kể cả đơn của chính mình / nhân sự mới chưa gán).
- UI 2027: Badge = **pill chỉ đọc** (`rounded-full`), tách bạch với Chip (tương tác). Nguồn chuẩn
  UI = `docs/design-system.md` + `docs/design-system.html`.
- Thuê/CPC: ô **Kỳ** nằm cùng hàng thanh tab (căn phải), bỏ Kỳ ở tab Chốt counter; state tab lấy
  local làm nguồn chân lý (click đổi ngay, URL `?tab=` đồng bộ phụ).
- Bỏ hẳn nút `⋮` ẩn/hiện cột (`useColView`/`ColumnMenu`) khỏi `@/ui` và toàn bộ `/qlkt`.
- In sổ loạt luôn đi qua form đệm dùng chung `SoTheoDoiBatchDialog` (chỉ áp cho bản in, không ghi đè DB); cả in đơn & in loạt đều chỉnh được `Ngày in sổ`.

## ✅ Việc cần làm tiếp
- [x] Chạy `migrations/supabase_migration_124_counter_reader.sql` trên Supabase (`HAST-ServiceReports` — đã chạy & xác minh 5 bảng `soct_cr_*` bật RLS + 2 seed cấu hình ngày 2026-12-23).
- [x] Vá bảo mật cổng `/counter/install`, chặn cross-tenant hijack, khóa mặc định chỉ Admin thấy trước, bổ sung hướng dẫn KTV và đẩy lên `origin/main`.
- [ ] Admin test thực tế trên production (`services.hasttech.app`) và mở dần quyền cho `tech_admin` / `staff` / `ktv` khi sẵn sàng.
- [ ] (Tùy chọn — 0đ không cần thẻ Visa) Tạo GitHub Private Release chứa `PhotocopyAgent.exe` và gắn 3 biến env `CR_AGENT_GH_REPO`, `CR_AGENT_GH_TOKEN`, `CR_AGENT_GH_ASSET` trên Vercel Pro.
- [ ] (Tùy chọn) Dọn UI cho phần còn lại: `DatHangTool.tsx`, cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy tới `125` (`cr_agent_khach_hang`) trên Supabase — DB production đồng bộ hoàn toàn với thư mục `migrations/`. *(Lưu ý: máy local đã đăng nhập `supabase` CLI với quyền Management API vào project `gdlsyktofnvmzajocfcs`, có thể chạy/kiểm tra SQL trực tiếp bằng `supabase db query --linked`.)*
- **Commit/push CHỈ khi user yêu cầu.** Push production có cổng duyệt (xem AGENTS.md › Cộng tác).
