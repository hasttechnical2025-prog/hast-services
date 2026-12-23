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

**Cập nhật lần cuối:** 2026-12-23 · agent: GA · nhánh: `main` · đã commit/push (Mig 124 đã chạy trên Supabase, mặc định chỉ Admin thấy trước để test)

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang chưa commit.** Module **Đọc Counter tự động (Konica Minolta · Fujifilm / Fuji Xerox · Epson)** đã tích hợp trọn bộ, vá bảo mật, chạy Migration 124 trên Supabase, và đẩy lên `origin/main` (chỉ Admin thấy trước để test thực tế; `npm run verify` 100% xanh — 25 test files / 199 tests + `check-ui.mjs` 0 lỗi):
  - **Migration 124 (`migrations/supabase_migration_124_counter_reader.sql` — ĐÃ CHẠY trên Supabase 2026-12-23 & đã gộp vào `supabase_migrations_ALL.sql`):** tạo 5 bảng cô lập `soct_cr_agents`, `soct_cr_install_codes`, `soct_cr_printers`, `soct_cr_readings`, `soct_cr_alerts` (đều bật RLS deny-all) + seed `cr_telegram_config` & `cr_role_permissions` vào `soct_cau_hinh`.
  - **Core & API (`/api/counter/*`):** 13 endpoint + `src/lib/counter-reader.ts` (7 unit tests) + `src/lib/counter-reader-server.ts` — xác thực dùng chung `soct_session`, đẩy trực tiếp snapshot cuối kỳ `month` vào `soct_thue_cpc_counter` (`POST /api/counter/push-sct`), tự động khớp máy `soct_khach_hang` (serial đầy đủ hoặc 6 số cuối Fuji Xerox, chặn ghi đè chéo giữa các Agent & chặn PostgREST filter injection), gửi Telegram qua `@HAST_Report_bot` (fallback `TELEGRAM_GROUP_CHAT_ID`), lọc `sctClusters`/`sctMachines` theo quyền, và cổng cài đặt cách ly `/counter/install` (CHỈ nhận OTP 6 số có rate-limit 5 lần sai/15p từ nhân sự đã đăng nhập; KTV tạo điểm mới + OTP ngay trên `/counter/m`; tải 1 lần atomic qua `POST` + AES-256-GCM không lộ `agentKey` trong URL/Browser History; endpoint `/api/counter/agent/binary` lấy signed URL GitHub 60s đúng lúc chạy `.cmd`; fallback domain `https://services.hasttech.app`, tác vụ `PhotocopyCounterAgent`, kết thúc `[DONE]`).
  - **Giao diện Desktop `/counter/*` & Mobile `/counter/m`:** chuẩn UI 2027 (`bg-slate-200`, khe `8px`, sidebar co dãn `GripVertical`, bảng chốt counter 2 tầng header, lịch đọc linh hoạt từng khách, phân quyền động tick được trong Hệ thống); bản Mobile `/counter/m` tách luồng riêng cho `KTV`, `Staff`, `Admin`/`Tech Admin` kèm nút **Hướng dẫn** thao tác hiện trường (gồm nút Copy link `services.hasttech.app/counter/install`).
  - **Điều hướng tích hợp Sổ công tác (mặc định chỉ Admin thấy trước để test):** thêm menu sidebar `Đọc Counter tự động` chữ đậm màu xanh lá (`tone: 'emerald'`) trong `/qlkt` (`counter_reader: false` mặc định cho `tech_admin`/`staff`/`kthc`), mặc định `DEFAULT_CR_PERMISSIONS` tắt toàn bộ quyền cho non-admin, và ẩn lối vào `/counter/m` trên `/m` & `/ktv` theo quyền `viewCounters` (khi sẵn sàng, Admin chỉ cần tick bật trong *Hệ thống › Cài đặt › Phân quyền tab* và *Counter Reader › Hệ thống › Phân quyền* — không cần deploy lại).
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
- **Migration SQL:** đã chạy tới `124` (`counter_reader`) trên Supabase — DB production đồng bộ hoàn toàn với thư mục `migrations/`. *(Lưu ý: máy local đã đăng nhập `supabase` CLI với quyền Management API vào project `gdlsyktofnvmzajocfcs`, có thể chạy/kiểm tra SQL trực tiếp bằng `supabase db query --linked`.)*
- **Commit/push CHỈ khi user yêu cầu.** Push production có cổng duyệt (xem AGENTS.md › Cộng tác).
