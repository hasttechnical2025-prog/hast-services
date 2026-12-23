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

**Cập nhật lần cuối:** 2026-12-23 · agent: GA · nhánh: `main` · HEAD chuẩn bị commit Đặt hàng highlight 2 màu

## 🏗️ Đang làm dở (in-flight)
- **Không có việc dở.** Phiên này (GA) đã hoàn tất và push lên `origin/main`:
  - **Kho hàng › Đặt hàng (`DatHangTool.tsx`):** phân biệt 2 màu highlight khi tìm kiếm dòng hàng — vàng (`amber-100`) cho dòng còn thiếu, xanh lá (`emerald-100`) cho dòng đã về đủ; thay dấu `—` ở cột Còn thiếu bằng pill xanh `Đủ`.
  - **Nâng cấp Chuông cảnh báo (`c7ec4c7`):** tách riêng **HĐBT / MF sắp hết hạn** *(gom theo Cụm + Loại HĐ + Ngày hết hạn, mở thẳng Bảo trì › Hợp đồng & Đối chiếu lọc Sắp hết hạn)* và **Máy thuê / CPC sắp hết hạn** *(từng máy)*, tính hạn chuẩn giờ VN (`splitAndGroupExpiringContracts`, +2 unit tests), phân 3 nhóm (*Cần xử lý · Hợp đồng & Lịch · Chuẩn hóa dữ liệu*), fix nút làm mới 🔄 kéo kèm `customers` + `inventory`, nút "Xem thêm" mềm cho bảng dài và chuẩn hóa pill UI 2027. Giữ nguyên rule `canSee`/`canNav`.
  - **Phân công duyệt nghỉ phép đích danh (`8131ad8`, mig 123 — đã chạy & test prod OK).**
  - **Sổ theo dõi máy (In sổ loạt + In sổ đơn, `dab82a6`):** form đệm `SoTheoDoiBatchDialog` + ô `Ngày in sổ` cho cả in đơn & in loạt (đã test prod OK).
  - `Tài chính › Công nợ`: giữ bold số lượng phiếu, số phiếu để normal + badge cụm/BG/MF sang pill (`1cca8ea`).
  - Dọn toàn bộ chuẩn UI trong `/qlkt` (trừ `DatHangTool.tsx`) + fix 2 lỗi full-width (`Bảo trì`, `Cài đặt`), cập nhật trạng thái Mig 120–122 (`8305cec`).
- Cây làm việc sạch sau khi push. Bắt việc mới thì cập nhật mục này.

## 🧭 Quyết định quan trọng gần đây
- **Phân công duyệt nghỉ phép (chốt với user):** KHÔNG đổi chuông, Telegram, hiển thị danh sách công khai; KHÔNG dùng mô hình phân khối `khoi_nghi_phep`. Dùng phân công đích danh 1-nhiều (`soct_users.nguoi_duyet_phep_id`): mỗi nhân sự `ktv` thuộc tối đa 1 người duyệt; chọn danh sách cho người B tự động loại trừ người đã thuộc người A; `admin` luôn là tầng duyệt tổng cho mọi đơn (kể cả đơn của chính mình / nhân sự mới chưa gán).
- UI 2027: Badge = **pill chỉ đọc** (`rounded-full`), tách bạch với Chip (tương tác). Nguồn chuẩn
  UI = `docs/design-system.md` + `docs/design-system.html`.
- Thuê/CPC: ô **Kỳ** nằm cùng hàng thanh tab (căn phải), bỏ Kỳ ở tab Chốt counter; state tab lấy
  local làm nguồn chân lý (click đổi ngay, URL `?tab=` đồng bộ phụ).
- Bỏ hẳn nút `⋮` ẩn/hiện cột (`useColView`/`ColumnMenu`) khỏi `@/ui` và toàn bộ `/qlkt`.
- In sổ loạt luôn đi qua form đệm dùng chung `SoTheoDoiBatchDialog` (chỉ áp cho bản in, không ghi đè DB); cả in đơn & in loạt đều chỉnh được `Ngày in sổ`.

## ✅ Việc cần làm tiếp
- [ ] (Tùy chọn, chờ user quyết) Dọn UI cho phần còn lại ngoài đợt này: `DatHangTool.tsx` (Kho hàng › Đặt hàng), cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** đã chạy đầy đủ tới `123` (`nguoi_duyet_phep`) trên Supabase (xác nhận 2026-12-23).
- **Commit/push CHỈ khi user yêu cầu.** Push production có cổng duyệt (xem AGENTS.md › Cộng tác).
