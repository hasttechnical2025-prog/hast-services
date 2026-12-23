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
- **Không có việc dở.** Phiên này (GA) đã dọn toàn bộ chuẩn UI trong `/qlkt` (ngoại trừ `Kho hàng › Đặt hàng` — `DatHangTool.tsx`) + fix 2 lỗi không full-width (`Bảo trì` tab Tra cứu & Nhập liệu, `Hệ thống › Cài đặt` tab Chung), cập nhật trạng thái Mig 120–122 và push lên `origin/main`:
  - Gỡ bỏ `useColView`/`ColumnMenu` (nút `⋮` cột) ở `BaoTriTool`, `AuditLogsTool`, `UserManagementTool` và xóa khỏi `src/ui/table-helpers.tsx` + `src/ui/index.ts`.
  - Chuẩn hóa toàn bộ badge inline vuông + pill lệch cỡ chữ trong `/qlkt` (ngoại trừ `DatHangTool.tsx`) sang pill `rounded-full text-[11px] font-medium`.
  - Giảm lạm dụng `font-bold` trong `/qlkt` (toàn bộ tiêu đề `<h1–h4>` → `font-semibold`, ô bảng `<td>` / `<th>` active → `font-medium`/`font-semibold`).
  - Gỡ `onKeyDown` Enter chết (`AliasTool`, `DanhMucTool`), đổi ô tìm sang `SearchInput` (`AuditLogsTool`, `UserManagementTool`, `AliasTool`, `DanhMucTool`, `TroLyLogTool`) và bổ sung sort cột cho `AuditLogsTool`, `UserManagementTool`, `AliasTool`, `DanhMucTool`, `TroLyLogTool`, `NghiPhepDuyet`, `BaoCaoKtvTool`.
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
