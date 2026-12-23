# 📌 ĐỌC TRƯỚC: `PROJECT_STATUS.md`
Trạng thái dự án, danh sách module, migration mới nhất, và các "gotcha" dễ vỡ nằm ở **`PROJECT_STATUS.md`** (thư mục gốc). Đọc file đó trước để nắm nhanh hiện trạng, không phải khảo sát lại toàn bộ. Lịch sử git đã bị viết lại nhiều lần → tin vào code hiện tại, không tra theo commit cũ.

# 🤝 Cộng tác CC ↔ GA (Claude Code & Google Antigravity)

> File `AGENTS.md` này là **HỢP ĐỒNG CHUNG** cho cả hai trợ lý. GA tự nạp `AGENTS.md`; CC nạp qua
> `CLAUDE.md` (chỉ chứa `@AGENTS.md`). Mọi luật nền đặt ở ĐÂY để cả hai cùng thấy — đừng chép lặp.

**Bản đồ tài liệu điều phối (đừng nhập nhằng vai trò):**
- **`PROJECT_STATUS.md`** — trạng thái SÂU & ổn định (module, migration, gotcha). Cập nhật theo mốc lớn.
- **`HANDOFF.md`** — bàn giao việc ĐANG DỞ giữa phiên/agent. Ngắn gọn, đổi liên tục.
- **`AGENTS.md`** (file này) — luật bất biến + quy trình chung.
- **`MEMORY.md`** — ghi nhớ RIÊNG của CC (nằm ngoài repo). **GA không thấy** → kiến thức cần chia
  sẻ phải đưa vào repo (PROJECT_STATUS / AGENTS / `docs/`), không chỉ nằm trong memory của CC.
- **`docs/design-system.md`** + **`docs/design-system.html`** — chuẩn UI/UX dùng chung.

**Quy trình MỖI PHIÊN (cả CC lẫn GA):**
1. **Mở phiên:** đọc `PROJECT_STATUS.md` → `HANDOFF.md` → chạy `git status` / `git diff` (xem agent
   trước có thay đổi chưa commit) → soi code phần định làm. Không khảo sát lại toàn bộ.
2. **Trong phiên:** nếu đổi điều gì ảnh hưởng cả hai (gotcha mới, quyết định kiến trúc, migration)
   → ghi vào repo (PROJECT_STATUS/AGENTS/docs), KHÔNG để riêng trong đầu phiên.
3. **Dừng phiên:** cập nhật `HANDOFF.md` (Đang làm dở · Quyết định · Việc tiếp · Cảnh báo + ngày/agent).

**Tránh giẫm chân:**
- Luôn `git status`/`git diff` đầu phiên — agent kia có thể để lại thay đổi chưa commit.
- Một việc lớn chỉ nên 1 agent cầm tại một thời điểm; ghi rõ "đang cầm" ở `HANDOFF.md`.
- **Chỉ commit/push khi user yêu cầu** (xem "Deploy" bên dưới). Không tự merge/push hộ.

**Lệnh build / test / deploy (dùng chung):**
- Kiểm kiểu: `npx tsc --noEmit` (PHẢI sạch). **KHÔNG** `npm run build` (hỏng `.next` của dev; lỡ
  build thì `rm -rf .next`).
- Test logic thuần: `npm test` (vitest).
- **Kiểm chuẩn UI: `npm run check:ui`** — hàng rào kỹ thuật (script `scripts/check-ui.mjs`) chặn
  lệch chuẩn UI: `<input type="date">` trần, `window.confirm`, badge vuông (`rounded` thay vì pill).
  NGOẠI LỆ hợp lệ: thêm `ui-check-ignore` (kèm lý do) ở dòng đó hoặc 2 dòng ngay trên.
- **Gộp cổng: `npm run verify`** = `tsc --noEmit` + `vitest` + `check:ui`. Chạy cái này trước khi commit.
- Dev server: `npm run dev`.
- **Deploy (có cổng duyệt):** `npm run verify` xanh → commit (message tiếng Việt, kết
  `Co-Authored-By: Claude ...`) → **chờ user duyệt "Push"** → push. Lên production theo quy trình
  nhánh ở `PROJECT_STATUS.md` (§ "Khi bắt đầu một phiên mới").

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Quy tắc hiển thị (BẮT BUỘC)

Áp dụng cho mọi giao diện Admin và KTV.

## Chuẩn UI 2027 (BẮT BUỘC — áp cho cả CC và GA)
> **TRƯỚC KHI làm bất kỳ việc UI nào** (thêm/sửa màn, component, hoặc chỉnh lại giao diện):
> PHẢI mở đọc **`docs/design-system.md`** (bản tra cứu đầy đủ 22 mục) để làm đúng chuẩn chung —
> file này KHÔNG tự nạp vào ngữ cảnh. Kèm theo **`docs/design-system.html`** là trang trực quan
> render thật mọi component (mở bằng trình duyệt để soi tận mắt). Sửa UI xong → cập nhật cả 2 file này.

Luật UI tối thiểu (phải thuộc, chi tiết xem `docs/design-system.md`):
- **Badge ≠ Chip.** Badge = nhãn **chỉ đọc**, pill `rounded-full` (KHÔNG vuông "bánh chưng"), 9 tone semantic; dùng component `@/ui` → `<Badge>`. Chip = phần tử **tương tác** (bấm/chọn/xóa, có hover + active). Đừng lẫn lộn.
- **Nút 3 cấp** (`@/components/ui/button`): chính = `bg-blue-600` · phụ = `outline border-slate-300` · cảnh báo = `destructive`. **Xuất/Tải = LUÔN nút phụ.** Toolbar: lọc TRÁI · nút PHẢI.
- **Ô lọc/tìm** LUÔN dùng `SearchInput` (chống "trôi chữ"); **không** nối state lọc thẳng vào `<input>`.
- **Sắp xếp cột BẮT BUỘC** ở mọi bảng (bấm tiêu đề để sort).
- **Typography**: tiêu đề mục `font-semibold` (KHÔNG `font-bold`), tên hàng bảng `font-medium`; token `t1/t2/t3`.
- **Màu**: chỉ Light mode; accent `blue-600` cho hành động, màu khác chỉ theo nghĩa trạng thái.
- **Đồng nhất toàn app**: sửa qua component/token dùng chung (`@/ui`, `@/components`), KHÔNG vá lẻ từng màn.

## Tiền tệ / số lượng tiền
- Mọi số tiền (đơn giá, thành tiền, tổng, VAT quy ra tiền…) phải hiển thị dạng phân tách hàng nghìn bằng dấu chấm: `#.###` (VD `2.000.000`, `150.000`).
- Dùng `value.toLocaleString('vi-VN')`. Số thực cần `Math.round(...)` trước khi format. VAT hiển thị kèm `%`.
- Không áp dụng cho Số phiếu (report) và các mã (mã máy, mã hàng, số đơn…).

## Ngày tháng năm
- Mọi ngày hiển thị/nhập phải theo `DD/MM/YYYY` (VD `04/07/2026`), KHÔNG dùng định dạng locale của trình duyệt (mm/dd/yyyy).
- Ô CHỌN ngày: dùng component `DateField` (native `<input type="date">` ẩn opacity-0 nằm đè lên phần hiển thị `DD/MM/YYYY`). Không dùng `<input type="date">` / `<Input type="date">` trần vì sẽ hiển thị theo locale.
- Ô hiển thị (read-only): format bằng helper `formatDate`/`fmtDate` (đều ra `DD/MM/YYYY`).
- Ngoại lệ: ô chọn THÁNG (`<input type="month">`) ở Bảo trì / Thống kê nhập — giữ nguyên (MM/YYYY).

## Phím tắt: KHÔNG dùng (BẮT BUỘC)
- Nguyên tắc: **chỉ CLICK vào nút được thiết kế mới có tác dụng**. Enter KHÔNG submit form / bấm hộ nút Lưu · Đăng nhập · Tra cứu; Esc KHÔNG bấm hộ nút Hủy / đóng hộp thoại. Lý do: người dùng hay bấm Enter theo quán tính khi app đang chờ tải dữ liệu → tạo/lưu nhầm.
- Đã chặn tập trung ở `NoKeyShortcuts` (root layout, listener capture trên `document`) → **không cần** và **không nên** vá từng form.
- **Không thêm** `onKeyDown` bắt `Enter`/`Escape` để chạy hành động — sẽ bị chặn, thành code chết. Mọi hành động phải có nút bấm.
- Ngoại lệ có chủ đích (đừng phá): Enter trong `<textarea>` = xuống dòng; đang gõ tiếng Việt bằng bộ gõ (`isComposing`/keyCode 229); vùng có **`data-allow-enter`** (ô chat Trợ lý AI **và FORM ĐĂNG NHẬP `/admin`** — Enter = đăng nhập, cho phép vì là cổng một lần, trước khi có dữ liệu để lỡ tay). Chỉ mở `data-allow-enter` cho các cổng rủi ro thấp như đăng nhập, KHÔNG mở cho form nhập liệu.

## Xuất CSV
- Nút "Xuất CSV" chỉ xuất đúng dữ liệu ĐANG hiển thị sau khi lọc (danh sách đã filter), cột khớp thông tin hiển thị. Ghi BOM UTF-8 (`'﻿'`) để Excel đọc tiếng Việt đúng.
