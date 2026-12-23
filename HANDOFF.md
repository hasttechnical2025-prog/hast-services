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

**Cập nhật lần cuối:** 2026-12-23 · agent: GA · nhánh: `main` (đã commit + push origin/main)

## 🏗️ Đang làm dở (in-flight)
- **Không có việc dở.** Phiên này (GA) đã hoàn tất và push lên `origin/main`:
  - Dọn toàn bộ chuẩn UI trong `/qlkt` (trừ `DatHangTool.tsx`) + fix 2 lỗi full-width (`Bảo trì`, `Cài đặt`), cập nhật trạng thái Mig 120–122 (`8305cec`).
  - `Tài chính › Công nợ`: giữ bold số lượng phiếu, số phiếu để normal + badge cụm/BG/MF sang pill (`1cca8ea`).
  - **Sổ theo dõi máy (In sổ loạt + In sổ đơn):** thêm form đệm dùng chung `SoTheoDoiBatchDialog` cho cả *Đối chiếu & In sổ* (`HdbtModals`) và *Đối chiếu tổng hợp năm* (`BaoTriTool`) để xác nhận Hình thức HĐ (`Theo từng máy / HĐBT / MF`), Thời hạn HĐ (`Giữ theo kỳ máy / Nhập kỳ chung + gợi ý +1 năm / Để trống ghi tay`) và `Ngày in sổ`; nâng cấp `SoTheoDoiPrintButton` (in đơn) thêm ô `Ngày in sổ` (`DateField`, sửa lùi quá khứ / tiến tương lai hoặc để trống).
- Cây làm việc sạch (`git status` trống). Bắt việc mới thì cập nhật mục này.

## 🧭 Quyết định quan trọng gần đây
- UI 2027: Badge = **pill chỉ đọc** (`rounded-full`), tách bạch với Chip (tương tác). Nguồn chuẩn
  UI = `docs/design-system.md` + `docs/design-system.html`.
- Thuê/CPC: ô **Kỳ** nằm cùng hàng thanh tab (căn phải), bỏ Kỳ ở tab Chốt counter; state tab lấy
  local làm nguồn chân lý (click đổi ngay, URL `?tab=` đồng bộ phụ).
- Bỏ hẳn nút `⋮` ẩn/hiện cột (`useColView`/`ColumnMenu`) khỏi `@/ui` và toàn bộ `/qlkt`.

## ✅ Việc cần làm tiếp
- [ ] User kiểm tra hiển thị trên production sau deploy.
- [ ] (Tùy chọn, chờ user quyết) Dọn UI cho phần còn lại ngoài đợt này: `DatHangTool.tsx` (Kho hàng › Đặt hàng), cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`), mobile (`/ktv`, `/m`).

## ⚠️ Cảnh báo / đang chờ
- **Migration SQL:** `120` (`ot_rls`), `121` (`bao_hanh_rls`), `122` (`doi_ma_may`) đã chạy xong trên Supabase (xác nhận 2026-12-23).
- **Commit/push CHỈ khi user yêu cầu.** Push production có cổng duyệt (xem AGENTS.md › Cộng tác).
