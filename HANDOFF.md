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

**Cập nhật lần cuối:** 2026-12-23 · agent: CC · nhánh: `main`

## 🏗️ Đang làm dở (in-flight)
- **Thiết lập cộng tác CC ↔ GA** (chính phiên này): tạo `HANDOFF.md`, bổ sung `AGENTS.md`
  (mục "Cộng tác CC ↔ GA" + "Chuẩn UI 2027" + lệnh build/test + quy trình phiên). Chờ user duyệt commit.
- **Hàng rào kỹ thuật UI** (`scripts/check-ui.mjs` + `npm run check:ui` / `npm run verify`): chặn
  `type="date"` trần, `window.confirm`, badge vuông. Đã ĐỦ XANH trên code hiện tại. Cửa thoát: `ui-check-ignore`.
- **Design System**: `docs/design-system.html` (styleguide trực quan tự chứa) + `docs/design-system.md`
  (22 mục) — ĐÃ viết xong, **chưa commit** (chờ user duyệt).
- Đã sửa để script xanh: `AuditLogsTool`/`TroLyLogTool` (type=date→DateField), `m/page.tsx` +
  `NghiPhepDangKy` (badge→pill), `ktv/page.tsx` (thêm `ui-check-ignore` cho native-date-trigger hợp lệ).

## 🧭 Quyết định quan trọng gần đây
- UI 2027: Badge = **pill chỉ đọc** (`rounded-full`), tách bạch với Chip (tương tác). Nguồn chuẩn
  UI = `docs/design-system.md` + `docs/design-system.html`.
- Thuê/CPC: ô **Kỳ** nằm cùng hàng thanh tab (căn phải), bỏ Kỳ ở tab Chốt counter; state tab lấy
  local làm nguồn chân lý (click đổi ngay, URL `?tab=` đồng bộ phụ).

## ✅ Việc cần làm tiếp
- [ ] Commit 2 file docs Design System (sau khi user duyệt).
- [ ] (Hoãn, chờ user quyết) Dọn lệch chuẩn UI — xem checklist Mục 22 trong `docs/design-system.md`:
      `type="date"` trần ở cụm Hệ thống, badge vuông inline nhiều cụm, nút ⋮cột, lạm dụng `font-bold`.

## ⚠️ Cảnh báo / đang chờ
- **Migration cần chạy SQL nếu chưa:** `120` (`ot_rls`), `121` (`bao_hanh_rls`) — RLS deny-all; app
  dùng service role nên không chạy cũng không vỡ, chỉ là chưa siết anon. (Xem PROJECT_STATUS mục Migration.)
- **Commit/push CHỈ khi user yêu cầu.** Push production có cổng duyệt (xem AGENTS.md › Cộng tác).
