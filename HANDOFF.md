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

**Cập nhật lần cuối:** 2026-12-25 (tối) · agent: GA · nhánh: `main` · đã verify xanh (`tsc` + 206 tests + `check-ui.mjs`)

## 🏗️ Đang làm dở (in-flight)
- **Không còn việc dở dang.** Toàn bộ đợt nâng cấp chiều/tối 2026-12-25 đã hoàn thiện, test live & đẩy production:
  - **Agent v2.4.0 + Cấu hình quét mạng từ xa (`targets` `/22–/24` + `community` + `onlyCustomTargets`) & Auto-Update v2.4.0:** nâng `DisplayVersion = '2.4.0'` trong bộ cài mới (`counter-installer.ts`), cập nhật mặc định Auto-Update & nút **Điền nhanh v2.4.0** (`SHA-256: 7a9f8ee0...2612`, 360,3 KB) trong *Hệ thống › Cập nhật Agent*; bổ sung ô nhập **SNMP Read Community Name** + tùy chọn **Chỉ quét IP đích (`onlyCustomTargets`)** + hỗ trợ `/22`, `/23`, `/24` trong `ScheduleEditor` (lưu `schedule_json` — 0 migration — và trả ra trong `GET /api/counter/agent/schedule`).
  - **Mobile Admin — "Trung tâm Điều hành" (`/m` cho `admin`, `AdminMobileConsole.tsx`, `113a92a`, `f5e7afb`):** tách hẳn giao diện Mobile Admin (header xanh than `slate-900`, 0 trùng lặp với `tech_admin` xanh dương và `ktv` xanh lá) thành 3 tab độc quyền Admin: (1) **`Giám sát`** (trạng thái Bảo trì + Counter Online + Radar Cảnh báo 3 nhóm, badge đếm theo số loại cảnh báo); (2) **`Phê duyệt`** (duyệt Nghỉ phép toàn công ty, kể cả đơn của `tech_admin`); (3) **`Hệ thống`** gồm *Nhân sự & Quyền KTV* (chống chạm nhầm: 4 chip chỉ đọc + nút `Quyền` mở Bottom Sheet xác nhận Lưu, khóa TK, đặt lại mật khẩu) · *Quản trị Counter Reader* (phân quyền từng vai trò có nút Lưu riêng, giới hạn lệnh đọc, ngưỡng mực %, Telegram, Auto-Update Agent + mở `/counter/m`) · *Nhật ký Audit Logs* · *Chế độ Bảo trì*. `tech_admin` trên `/m` giữ nguyên 100%.
  - **KTV Mobile (`/ktv`, `629f11b` — Phương án B):** tách bạch *Việc của tôi · Hôm nay* & *Chờ nhận · Hôm nay* lên trên, gom toàn bộ *Lịch việc sắp tới* (theo ngày tăng dần) vào ngăn **thu gọn mặc định** ở dưới cùng (bấm việc bên trong vẫn giữ mở, bấm vùng trên tự đóng), nút `Nhận trước (DD/MM)` màu dịu, gộp thanh tên KTV + Telegram thành 1 dòng.
  - **Bộ cài Agent v2.3.0 vượt Win 11 Smart App Control + IP đích từ xa (`4d61d5d`, `4e06827`, `75487bf`):** đã test live OK trên Win 11 64-bit SAC (3 hãng + mực); cấu hình `IP / dải mạng đích` (`CrSchedule.targets`) trong `ScheduleEditor`, nhúng vào `config.json` & trả trong `/api/counter/agent/schedule`; thêm khung nhắc kiểm tra SNMP trên `https://setup.hasttech.app`.
  - **Counter Reader — Cảnh báo mực PC (Mig 129) + Auto-Update từ xa + Phối màu Phương án A (đã push `88ed3b1`):**
    - **Cảnh báo mực & vật tư tiêu hao — Migration 129 (ĐÃ CHẠY trên Supabase, Kiểu 2 — chỉ tab Cảnh báo PC, không gửi Telegram):** mở rộng CHECK constraint `soct_cr_alerts.type` thêm `'low_toner'` & `'supply_alert'`. `POST /api/counter/agent/report` tự đồng bộ cảnh báo cho các máy **đã ghép Sổ công tác**: báo mực ≤ ngưỡng (mặc định **`15%`**, Admin chỉnh được `5..50%` trong *Hệ thống › Telegram & Cảnh báo* — lưu ngay tự đánh giá lại toàn bộ máy), hộp mực thải đầy/gần đầy và vật tư báo `empty` (0%); chống spam trùng & chống mở lại trong 7 ngày sau khi Office xác nhận *Đã xử lý* (trừ khi tụt từ `amber` → `rose`), tự động đóng khi máy nạp mực mới (`> ngưỡng + 10%`). Tab `Cảnh báo` bổ sung bộ lọc loại (*Mực & Vật tư / Offline & Tụt counter*); `ConsumablesWidgets` đồng bộ màu cảnh báo theo đúng ngưỡng Admin cấu hình; KTV Mobile giữ nguyên 0 cảnh báo.
    - **Cấu hình đẩy Auto-Update từ xa (0 migration, Admin-only):** thêm mục **Hệ thống › Cập nhật Agent** (`/counter/system/agent-update`, `SystemAgentUpdateView.tsx`, lưu `soct_cau_hinh.cr_agent_release`): chọn chế độ **Tắt · Thử nghiệm (Canary: 99999) · Toàn bộ trạm**, nhập phiên bản mục tiêu + `SHA-256` (64 hex), xem bảng tiến độ phiên bản live từng trạm (phân biệt trạm `< v2.2.0` cần cài đè `.cmd` 1 lần vs trạm `v2.2.0+` tự cập nhật). `GET /api/counter/agent/schedule` so semver chặt (chỉ nâng bản, không downgrade) và trả thêm `update: { version, sha256 }` đúng phạm vi.
    - **Hoàn thiện thị giác bảng `Chốt counter` (`CountersView.tsx`):** đổi chấm tròn cạnh tên model & chú thích từ màu hãng sang **đèn trạng thái kết nối thật** (🟢 Online · 🟡 Agent Offline · 🔴 Không thấy LAN); áp **Phương án A** tách biệt màu nhóm khách hàng (xanh băng nhạt + vạch trái xanh dương), dòng `Không thấy trong LAN` (hồng phớt + làm mờ chữ/số, không vạch trái) và dòng `Agent Offline` (hổ phách phớt + làm mờ nhẹ, không vạch trái).
    - **Hiển thị mực & vật tư trên PC (`ConsumablesWidgets.tsx`, `5d6e42f`):** thanh mực mini `K/C/M/Y` + chip cảnh báo sắp hết/hết ngay dưới Model ở bảng `Chốt counter`, bộ lọc `Sắp hết mực / vật tư`, và thẻ **Mực & Vật tư tiêu hao** đầy đủ (mực + trống/từ/sấy/mực thải) trong `PrinterDetailView` (chỉ PC, chưa bắn Telegram).
    - **Nghiệp vụ `SẢN LƯỢNG KỲ` & mặc định `Gom theo khách` (`b975255`):** `SẢN LƯỢNG KỲ` tính chuẩn theo chênh lệch so với kỳ hóa đơn trước trong `soct_thue_cpc_counter` (`thang_nam = prevMonth`; máy chưa ghép / chưa có kỳ trước hiện `—` kèm tooltip); mặc định bật **`Gom theo khách`** (Lựa chọn B: ẩn cột `KHÁCH HÀNG`, hiện vị trí đặt máy `📍` dưới Model, cột `MÃ MÁY` hiển thị đúng `soct_khach_hang.ma_may`).
    - **Bảo mật Mobile KTV (`/counter/m`, `b975255`, `c8ac9cd`):** KTV chỉ còn 2 tab (**`Cài Agent`** + **`Chi tiết máy`**, bỏ hẳn `Cảnh báo` & `resolveAlerts` khỏi quyền KTV); `dashboard/route.ts` lọc cứng KTV chỉ thấy điểm máy Thuê/CPC có phiếu giao việc hôm nay + trạm KTV tự bật/lấy mã trong 24h; tra cứu điểm mới qua `action: 'lookup_site'` khớp chính xác 100% **Mã máy** (chống lộ danh sách khách hàng khác, bàn phím số `inputMode="numeric"`).
    - **Nền tảng Counter Reader đã ổn định (Mig 124–126):** cổng cài đặt cô lập tuyệt đối `https://setup.hasttech.app` (0 popup PWA trên Edge, 404 thật cho route nội bộ; đóng hẳn `/counter/install` trên `services.hasttech.app`); bộ cài `.cmd` không cần quyền Windows Admin (`%LOCALAPPDATA%\PhotocopyCounterAgent`, `HKCU\Run`, Publisher `MFP Counter Services`, `[0/3] taskkill` ghi đè auto); nút **Gửi lệnh đọc** Phương án A + cấu hình cooldown/quota động (`soct_cau_hinh.cr_on_demand_limits`); Online/Offline 3 tầng (`Online` · `Agent Offline` · `Không thấy trong LAN`) + Cron Telegram `/api/cron/counter-offline`; Optimistic UI 0ms + Realtime Broadcast `soct_counter`; tách 6 số cuối Serial Fujifilm; cảnh báo xác nhận khi đẩy máy Offline.
  - **Chuẩn hóa 3 chữ số thập phân toàn app (Mig 128) · Khóa Kanban từ Cột 1 · Ghép mã hàng bắt buộc trên HĐ (`300f18f`):**
    - **Migration 128 (`price_3_decimals` — ĐÃ CHẠY trên Supabase):** nới 13 cột tiền từ `NUMERIC(15,2)` → `NUMERIC(18,3)` và dọn `vat_tu_goc` cũ trên 3 phiếu Công nợ; giữ nguyên cột `NUMERIC(20,6)`/`NUMERIC(15,5)` cho dữ liệu HĐ lịch sử. Chuẩn hóa nhập/hiển thị tối đa **3 chữ số thập phân** (`INVOICE_MAX_DECIMALS = 3`, `fmtMoneyDec`, `MoneyInput`) khắp Kỹ thuật · Phí BT · Thuê/CPC · Giá niêm yết · Kinh doanh; vá lỗi `parseDecMoney("400.000")` hiểu nhầm thành `400`.
    - **Khóa sửa phiếu đã lên Kanban từ Cột 1 (Phương án B):** `HD_LOCK_STATES` gồm cả `'Chờ xuất HĐ'` (chặn 409 với mọi role kể cả Admin khi sửa vật tư/đơn giá/MF — muốn sửa phải thu hồi về Công nợ); sửa phiếu chưa lên Kanban tự xóa `vat_tu_goc` + phát `broadcastCongNoChanged()` (`CongNoTool` thêm `cache: 'no-store'`); `GiaoViecModule` hiện chip trạng thái Kanban cỡ nhỏ `t-time`, `JobForm` hiện banner cảnh báo + khóa ô vật tư/MF.
    - **Trợ thủ hóa đơn / Kanban / M-Invoice luôn ghép `- <Mã hàng>`:** giữ `ghepMa` cho mọi vật tư kho trừ 5 mã dịch vụ (`PHIBT`, `DVTM`, `DVCR`, `DVBDT`, `DVBM`), kể cả khi áp tên hàng riêng/mẫu khách (không áp cho Báo giá `.docx`); hiển thị gợi ý `· lên HĐ tự ghép: - <Mã>`.
  - **Biên bản giám định từng dòng vật tư (Mig 127, `f66358e`) & Bảng Tài khoản Kiểu A (`37d6259`):** đã vận hành ổn định trên production.

## 🧭 Quyết định quan trọng gần đây
- **Agent v2.2.0 (32-bit + Mực + Auto-Update):** luôn build bản `win-x86` chạy chung Win 32/64-bit; `GET /api/counter/agent/schedule` đã đọc sẵn `x-agent-version` và lưu `soct_cr_agents.agent_version` — khi duyệt phương án Auto-Update chỉ cần cấu hình trong `soct_cau_hinh` (0 migration) và bật Canary cho trạm test `99999` trước.
- **Bảo mật KTV Mobile `/counter/m`:** tuyệt đối không liệt kê toàn bộ danh sách điểm máy thuê trên app KTV; KTV chỉ thấy điểm có việc hôm nay / điểm vừa thao tác 24h hoặc tra đúng 100% **Mã máy** số; bỏ tab Cảnh báo khỏi KTV (để Office xử lý).
- **Khóa phiếu đã lên Kanban từ Cột 1 (Phương án B):** cấm sửa vật tư/giá/MF trên Phiếu giao việc ngay khi đã đẩy sang Kanban (cả Admin) để tránh lệch số 2 nơi; muốn sửa phải thu hồi thẻ về Công nợ.
- **Chuẩn hóa 3 số lẻ & ghép mã hàng HĐ:** thống nhất 3 chữ số thập phân toàn app; hậu tố `- <Mã>` bắt buộc trên Trợ thủ hóa đơn / Kanban / M-Invoice (trừ 5 mã dịch vụ), không áp lên Báo giá Word.
- **BBGĐ từng dòng vật tư (Mig 127 — Phương án 1 + Cách A) & Đẩy Counter khi Offline:** giữ nguyên cơ chế đã chốt.

## ✅ Việc cần làm tiếp
- [x] Chạy Migrations 124, 125, 126, 127, 128, **129** trên Supabase production.
- [x] Code xong bộ cài **Agent v2.3.0 (`node.exe` chính chủ + `agent.cjs` 355 KB + lệnh PowerShell 1 dòng vượt Win 11 Smart App Control + `uninstall.ps1`)**.
- [ ] User upload `agent.cjs` v2.3.0 lên GitHub Private Release (Latest), commit + push bản nâng cấp Sổ công tác, rồi test cài thực tế trên Win 11 64-bit có Smart App Control.
- [ ] Admin hoàn tất training KTV trên điểm test `99999` và mở dần công tắc `Counter` cho từng KTV / bật quyền cho `tech_admin`, `staff` khi sẵn sàng.
- [ ] Nhớ xoay mới GitHub Fine-grained PAT (`CR_AGENT_GH_TOKEN`, hạn 90 ngày, tạo 2026-12-24 → hết hạn khoảng cuối tháng 03/2027).
- [ ] (Tùy chọn) Dọn UI cho phần còn lại: `DatHangTool.tsx`, cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy đồng bộ tới **`129` (`cr_consumable_alerts`)** trên Supabase production (`gdlsyktofnvmzajocfcs`) và đã gộp vào `migrations/supabase_migrations_ALL.sql`. *(Máy local đã đăng nhập `supabase` CLI với Management API.)*
- **GitHub PAT `CR_AGENT_GH_TOKEN`:** tạo ngày 2026-12-24 với hạn 90 ngày — trước khi hết hạn cần tạo PAT mới cập nhật trên Vercel Environment Variables.
- **Commit/push CHỈ khi user yêu cầu.** Luôn verify bằng `npm run verify` (KHÔNG chạy `npm run build`).
