# Design System — App Sổ công tác (UI 2027 `/qlkt`)

> Bộ quy chuẩn giao diện dùng chung toàn app. Mục tiêu: mọi màn trông ĐỒNG NHẤT, sửa 1 chỗ
> (cơ chế dùng chung) áp cho mọi nơi. Dùng trang này để **soi/đối chiếu UI-UX** và phát hiện
> chỗ lệch chuẩn. Nguồn chân lý kỹ thuật: `src/ui/*`, `src/components/*`, `AGENTS.md`,
> `src/app/globals.css`. Khi code lệch tài liệu → tin code, rồi cập nhật lại trang này.

Scope: cụm UI 2027 bọc trong `.v2-shell` (route `/qlkt`). `/admin` cũ đã khai tử (redirect).

---

## 0. Nguyên tắc nền (bất biến)

1. **Chỉ Light Mode** — KHÔNG dark mode (`globals.css`).
2. **Accent xanh** (`blue-600`) là màu hành động chính; màu khác chỉ dùng theo ngữ nghĩa trạng thái.
3. **Đồng nhất toàn app**: thay đổi qua cơ chế dùng chung (component `@/ui`, token, helper), KHÔNG vá lẻ từng màn. "Sửa 1 chỗ" = sửa mọi nơi tương tự.
4. **Giao diện thanh mảnh, gọn nhẹ**: ưu tiên không gian cho danh sách dữ liệu; KPI/điều khiển nén thấp.
5. Người dùng KHÔNG test từng phần → phải chắc chắn đúng rồi làm 1 lần.

---

## 1. Màu & chủ đề

| Vai trò | Giá trị |
|---|---|
| Nền canvas | `#f8fafc` (slate-50) — body |
| Nền thẻ/panel | trắng `bg-white` |
| Chữ chính | `slate-800` / `#0f172a` |
| Chữ phụ | `slate-500/600` |
| Chữ nền/meta | `slate-400` |
| Viền thẻ | `slate-200` |
| Viền ô nhập/lọc | `slate-300` (`#cbd5e1`, rõ hơn để nhận diện vùng nhập trên nền) |
| **Accent (hành động)** | `blue-600` (hover `blue-700`) |

**Bảng màu semantic trạng thái** (dùng chung qua `Badge`, tone chuẩn — xem `src/ui/Badge.tsx`):

`slate` (trung tính) · `blue` · `indigo` (đang xử lý) · `violet` (gộp/HĐ khung) · `teal` · `emerald` (thành công/đã xong) · `amber` (chờ/cảnh báo) · `rose` (lỗi/từ chối) · `sky`.
Mỗi tone = `bg-{c}-50 text-{c}-700 border-{c}-200`.

Map trạng thái phiếu chuẩn (`KET_QUA_TONE`): Chờ nhận=slate · Đã nhận=amber · Đang làm=indigo · Hoàn thành=emerald · Chưa hoàn thành=rose.

---

## 2. Typography (cỡ chữ & độ đậm)

- Font: `.v2-shell` dùng **Helvetica Neue / Arial** (gộp cả `font-mono` mã/serial/counter về cùng font cho đồng nhất). Root `html` = **14px**.
- **Token cỡ chữ theo VAI TRÒ dữ liệu** (đổi 1 chỗ ở `globals.css` = đổi toàn app):
  - `t1` = **12.25px** — nhấn/chính (tên, model, loại việc, tiền).
  - `t2` = **10.5px** — phụ (mã máy, địa chỉ, km, thời gian).
  - `t3` = **10px** — nền/meta + badge thời gian.
  - `t-time` = 8px — CHỈ chip thời gian (buổi·giờ).
- Thang Tailwind hay dùng: `text-sm` (tiêu đề mục/nội dung), `text-xs` (điều khiển, nhãn), `text-[11px]` (badge/pill), `text-[10.5px]`/`text-[11px]` (nhãn KPI).
- Bảng: `thead th` 10.5px, `tbody td` 12.25px (tự áp trong `.v2-shell`).
- **Độ đậm — tiết chế bold** (tránh "đen đặc" mọi dòng):
  - Tiêu đề mục: `font-semibold` (KHÔNG `font-bold`).
  - Tên/nhấn trong hàng bảng: `font-medium` (không bold toàn cột).
  - Badge/pill, nhãn: `font-medium`.
  - `font-bold` chỉ dành cho số KPI lớn (StatCard) và một vài con số nhấn mạnh.

---

## 3. Chip / Badge (nhãn trạng thái)

**Chuẩn chốt (mới):** chip là **pill bo tròn** — `rounded-full`:
```
inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium border {tone}
```
- KHÔNG dùng chip vuông (`rounded`) — "bánh chưng".
- Cỡ chữ badge đồng nhất `text-[11px]`; KHÔNG trộn `t2`/`t3` lẫn lộn.
- Màu lấy theo tone semantic ở Mục 1.

✅ Component dùng chung `src/ui/Badge.tsx` đã chuẩn pill (`rounded-full px-2.5`) — mọi nơi dùng `<Badge>` tự đúng. Badge gắn inline ở từng màn vẫn nên theo đúng mẫu trên (còn vài nơi cần rà, xem Mục 16).

---

## 4. Hệ nút 3 cấp (`src/components/ui/button.tsx`)

| Cấp | variant | Kiểu | Khi dùng |
|---|---|---|---|
| Chính | `default` | `bg-blue-600 text-white hover:bg-blue-700` | Hành động chính 1 màn (Lưu, Thêm mới, Lập…) |
| Phụ | `outline` | `border-slate-300 bg-white text-slate-700` | Phụ trợ. **Xuất/Tải = LUÔN nút phụ** |
| Cảnh báo | `destructive` | `bg-red-500 text-white` (hoặc viền đỏ) | Xóa/thu hồi/hành động nguy hiểm |

Phụ: `secondary` (slate-100), `ghost`, `link`.

**Cỡ** (chiều cao): `default` h-8 (`px-3 text-xs`) · `sm` h-7 (`text-[11px]`) · `lg` h-9 (`px-4 text-sm`) · `icon` h-8×w-8. Disabled: `opacity-50 pointer-events-none`. Nhún nhẹ khi bấm (`scale:0.96` active).

**Toolbar:** lọc/tìm bên TRÁI · nút hành động bên PHẢI.

---

## 5. Tiền tệ & số (`src/ui/format.ts`, `Money`)

- Tiền nguyên: `fmtMoney` = `Math.round(n).toLocaleString('vi-VN')` → phân tách nghìn `#.###` (vd `2.000.000`).
- Tiền lẻ (đơn giá chưa VAT): `fmtMoneyDec` → nghìn `.`, thập phân `,` (vd `2.166.666,67`).
- Bóc chuỗi người gõ → số: `parseDecMoney`. Nhập tiền có mặt nạ: `MoneyInput`.
- VAT hiển thị kèm `%`.
- **KHÔNG** chấm phân tách cho: Số phiếu, mã máy, mã hàng, số đơn, số HĐ (đó là CHUỖI mã → hiển thị nguyên văn).

---

## 6. Ngày tháng

- **Hiển thị luôn `DD/MM/YYYY`** (không theo locale trình duyệt). Helper: `fmtDate` / `DateText` (ra `DD/MM/YYYY`).
- **Ô chọn ngày:** dùng `DateField` (`src/components/DateField.tsx`) — ô gõ tay + native date input trong suốt phủ icon lịch; value/onChange = ISO `YYYY-MM-DD`. KHÔNG dùng `<input type="date">` trần (hiện theo locale).
  - `onCommit` (blur): cho bộ lọc "chỉ áp khi chọn xong".
- **Khoảng ngày:** `DateRangeField` — KHÔNG reload mỗi onChange; áp khi rời ô hoặc ngưng đổi ~1s (lịch native tự chốt ngày khi lướt tháng).
- **Chọn tháng:** `MonthField` (`<select>` 28 tháng) — hiển thị `Tháng MM / YYYY`, value `YYYY-MM`. Ngoại lệ được phép giữ `MM/YYYY`.

---

## 7. Danh sách & Bảng

- **Khung chuẩn:** `ListFrame` — 1 thẻ trắng (`rounded-xl border-slate-200`) bọc toolbar (trên) + nội dung; `paged` tự render Pagination trên/dưới. `variant='cards'` cho dải xám item trên mobile.
- **Phân trang:** `usePaged` + `Pagination` (có selector số dòng/trang). `PAGE_SIZE` mặc định.
- **Sắp xếp cột — BẮT BUỘC:** mọi bảng cho bấm tiêu đề cột để sort (`SortTh` / table-helpers). So sánh tiếng Việt + số trong chuỗi: `compareVi`.
- **Ô lọc/tìm:** LUÔN dùng `SearchInput` (có ref-guard chống "trôi chữ"/nuốt ký tự + debounce 200ms). So khớp không dấu bằng `normVi`. List lớn dùng `useDeferredValue`. KHÔNG nối state lọc thẳng vào `<input>`.
- **Xóa lọc:** `ClearFilters` (chỉ hiện khi có lọc).
- **KPI:** `StatCard` + `StatRow` — dải ngang gọn (~42px), đặt NGOÀI `ListFrame`, phía trên. Tone: blue/amber/indigo/emerald/rose/slate.
- Danh sách dài > ~1000 dòng: dùng `selectAll()` (Supabase cap ~1000 dòng/truy vấn).

---

## 8. Form & Modal

- **Modal FORM nhập liệu:** chỉ đóng bằng nút **✕ / Hủy** — overlay nền KHÔNG gắn onClick đóng (tránh mất dữ liệu khi lỡ click nền).
- Dropdown / chi tiết / xác nhận / `ConfirmDialog`: ĐƯỢC đóng khi click nền.
- **Xác nhận:** dùng hook `useConfirm()` + `ConfirmDialog` — **KHÔNG** `window.confirm` của trình duyệt.
- Overlay chuẩn: `fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-[70+]`; card `rounded-xl shadow-xl`.
- Xem trước nhập hàng loạt (bulk import): hiện trong **modal giữa màn** (không nhét dưới danh sách dài).

---

## 9. Dropdown / Popover / Menu / Toast

- Trong bảng/modal có `overflow`: **LUÔN** dùng `position:fixed` bám theo rect của phần tử kích hoạt — tránh bị khung cha cắt. (Gotcha đã gặp nhiều lần.)

---

## 10. Bàn phím — KHÔNG phím tắt (BẮT BUỘC)

- Chỉ **CLICK nút** mới có tác dụng. **Enter KHÔNG** submit/bấm hộ Lưu·Đăng nhập·Tra cứu; **Esc KHÔNG** bấm hộ Hủy/đóng. Chặn tập trung ở `NoKeyShortcuts` (root layout) — KHÔNG vá từng form, KHÔNG thêm `onKeyDown` bắt Enter/Escape (sẽ thành code chết).
- Ngoại lệ có chủ đích: Enter trong `<textarea>` = xuống dòng; đang gõ tiếng Việt (`isComposing`/keyCode 229); vùng `data-allow-enter` (ô chat Trợ lý AI + form đăng nhập). Chỉ mở `data-allow-enter` cho cổng rủi ro thấp (đăng nhập), KHÔNG cho form nhập liệu.

---

## 11. Combobox (chọn có tìm kiếm)

- Bàn phím: `useComboboxKeys` — ↓/↑ di chuyển, Tab chọn, **KHÔNG** Enter.
- Focus = prefill mã hiện tại (sửa trực tiếp). Danh sách lớn (vd ~900 cụm) phải là combobox search (`ClusterCombobox`), KHÔNG dùng `<select>` dài.

---

## 12. Tabs

- **Tab cấp module (underline v2):** thanh `border-b`, tab active `border-blue-600 text-blue-700 font-semibold`, tab thường `text-slate-500`. Điều khiển kèm tab (vd ô **Kỳ**) đặt **cùng hàng thanh tab, căn phải**, chỉ hiện ở tab có dùng.
- **Tab cháu Kiểu A:** thanh tab trên **nền xám** (KHÔNG bọc card trắng); nội dung mới dùng thẻ/bảng trắng.
- State tab đang mở lấy local state làm nguồn chân lý (click đổi ngay); URL `?tab=` chỉ đồng bộ phụ.

---

## 13. Phản hồi thao tác (UX)

- Nút async (import/xuất/lưu/đồng bộ) PHẢI: đổi chữ ("Đang lưu…/Đang xuất…") + spinner + chặn click khi chạy.
- Import quan trọng: kèm dải tóm tắt kết quả (TẠO MỚI/CẬP NHẬT/KHÔNG ĐỔI/LỖI).
- Thông báo (`useToast`): ngắn, đúng ngữ cảnh. Thông báo lưu nên nói đúng phạm vi ("Đã lưu dữ liệu" khi sửa nhiều trường, không bó hẹp "Đã lưu đơn giá").

---

## 14. Xuất CSV / Excel & Bulk import

- Nút "Xuất" = nút phụ; chỉ xuất **đúng dữ liệu đang hiển thị sau lọc**, cột khớp hiển thị.
- CSV ghi **BOM UTF-8** (`'\uFEFF'`) để Excel đọc tiếng Việt đúng.
- Bulk import an toàn: chế độ xem trước **DIFF** (nhãn TẠO MỚI/CẬP NHẬT/KHÔNG ĐỔI/LỖI, tô ô cũ→mới), **chặn mẻ có lỗi**; khớp header bỏ dấu, báo đích danh cột thiếu.

---

## 15. Component dùng chung (barrel `@/ui`)

| Nhóm | Export |
|---|---|
| Định dạng | `fmtMoney` `fmtMoneyDec` `parseDecMoney` `fmtDate` `normVi` `compareVi` · `Money` `Percent` `DateText` |
| Nhãn/KPI | `Badge` (+`KET_QUA_TONE`) · `StatCard` `StatRow` |
| Nhập/lọc | `SearchInput` · `MoneyInput` · `ClearFilters` · `DateRangeField` · (`DateField`,`MonthField` ở `@/components`) |
| Danh sách | `ListFrame` · `DataTable` · `usePaged` `Pagination` `PAGE_SIZE` · `SegTabs` |
| Khung | `Card` `Toolbar` |
| Phản hồi | `useToast` · `useDirtyState` · `TableLoading` `BoxLoading` |
| Bàn phím | `useComboboxKeys` |
| Nút | `Button` (`@/components/ui/button`) |
| Xác nhận | `useConfirm` + `ConfirmDialog` (`@/components/ConfirmDialog`) |

Nguyên tắc: cần nhãn/ô lọc/nút/bảng → **dùng component sẵn có**, đừng dựng tay. Thiếu thì bổ sung vào `@/ui` rồi mọi màn dùng chung.

---

## 16. Spacing · Bo góc · Shadow

- **Spacing hay dùng:** padding thẻ `p-3` (12) / `p-4` (16); gap hàng `gap-2`/`gap-2.5`; giữa khối `space-y-4`; toolbar cao `h-9`.
- **Bo góc:** thẻ/modal = `rounded-xl` (12) · nút/ô nhập = `rounded-md`/`rounded-lg` (6/8) · badge/chip = `rounded-full`.
- **Shadow:** thẻ = viền + `shadow-xs`; dropdown/menu = `shadow-md`; modal = `shadow-xl`. Không đổ bóng nặng.

---

## 17. Icon · Motion

- **Icon:** bộ **lucide-react**, nét mảnh. Cỡ `w-3.5 h-3.5` (trong nút/badge), `w-4 h-4` (độc lập). Màu theo ngữ cảnh (`slate-400` meta, accent cho hành động).
- **Motion:** nút nhún nhẹ khi bấm (`scale:0.96`, ~60ms); transition màu/viền mềm. Tôn trọng `prefers-reduced-motion`. Tránh hiệu ứng rườm rà.

---

## 18. Checkbox · Radio · Toggle

- Checkbox/radio: `accent-blue-600`, cỡ ~14px, nhãn `text-xs text-slate-600` đi kèm.
- Toggle (switch): bật = nền `blue-600`, núm trắng; dùng cho bật/tắt tức thì (vd "Lấy counter online"). Không dùng toggle cho hành động cần xác nhận.

---

## 19. Empty state · Loading · Number badge

- **Empty state:** chữ `text-slate-400 text-sm` căn giữa trong thẻ (vd "Không có đơn nào khớp bộ lọc.").
- **Loading:** spinner xanh + "Đang tải…", hoặc skeleton `TableLoading`/`BoxLoading`.
- **Number badge (đếm cảnh báo):** pill đỏ `bg-red-500 text-white` cỡ nhỏ (`min-w-[18px] h-[18px] text-[10px] font-bold rounded-full`), gắn trên chuông/tab; **chỉ hiện khi > 0**.

---

## 20. Patterns (mẫu lặp)

- **Toolbar:** lọc/tìm bên TRÁI · nút hành động bên PHẢI (`ml-auto`).
- **Async feedback:** nút import/xuất/lưu/đồng bộ → đổi chữ "Đang…" + spinner + chặn click (Mục 13).
- **Bulk import:** xem trước DIFF trong modal giữa màn, chặn mẻ lỗi (Mục 14).
- **Export:** nút phụ; chỉ xuất dữ liệu đang lọc; CSV ghi BOM UTF-8.
- **Responsive:** `/qlkt` = desktop; `/m` & `/ktv` là surface mobile riêng (không ép desktop co lại).

---

## 21. Quản trị (Governance)

- **Đồng nhất toàn app:** đổi qua component/token dùng chung, KHÔNG vá lẻ. Sửa 1 chỗ = áp mọi nơi.
- **Thêm component mới:** bổ sung vào `src/ui/*` (hoặc `src/components/*`), ghi vào trang này + `docs/design-system.html`, rồi mọi màn dùng chung.
- **Checklist review UI** mỗi màn mới/sửa: Button 3 cấp đúng · Badge pill (không nhầm Chip) · `SearchInput` cho ô lọc · `DateField` cho ngày · `fmtMoney` cho tiền · sort cột · modal form đóng đúng cách · không phím tắt · toolbar lọc-trái/nút-phải · async feedback.
- Khi code lệch tài liệu → tin code (nguồn chân lý), rồi cập nhật lại trang.

> **Trang trực quan đi kèm:** `docs/design-system.html` — render thật mọi component (mở bằng trình duyệt để soi tận mắt). Markdown này là bản tra cứu chữ; hai file cập nhật cùng nhau.

---

## 22. ⚠️ Điểm lệch chuẩn đã phát hiện (việc cần dọn)

> 🔒 **Hàng rào tự động:** `npm run check:ui` (`scripts/check-ui.mjs`, gộp trong `npm run verify`) đã CHẶN
> ở tầng kỹ thuật: `type="date"` trần, `window.confirm`, badge vuông (`rounded` thay vì pill). Ngoại lệ
> hợp lệ dùng `ui-check-ignore`. ⇒ 3 lỗi này không drift lại được nữa.

- [x] **Badge dùng chung sang pill:** `src/ui/Badge.tsx` đã `rounded-full px-2.5`. Toàn bộ badge vuông inline & pill lệch cỡ chữ (`t2`/`t3`/`text-[10px]`) trong `/qlkt` (ngoại trừ `DatHangTool.tsx`) đã dọn về `rounded-full text-[11px] font-medium`.
- [x] **`type="date"` trần:** đã đổi `AuditLogsTool`, `TroLyLogTool` → `DateField`; `ktv/page.tsx` giữ (native chỉ là trigger, có `ui-check-ignore`). Script chặn ca mới.
- [x] **`useColView`/`ColumnMenu` (nút ⋮ cột):** đã gỡ ở toàn bộ màn `/qlkt` (`AuditLogsTool`, `UserManagementTool`, `BaoTriTool`) và xóa khỏi `src/ui/table-helpers.tsx` + `src/ui/index.ts`.
- [x] **Rà `font-bold` & dọn `/qlkt`:** đã đổi toàn bộ tiêu đề `<h1–h4>` sang `font-semibold`, mã/ô bảng `<td>` sang `font-medium`, gỡ `onKeyDown` Enter chết (`AliasTool`, `DanhMucTool`), đổi ô tìm sang `SearchInput` và thêm sort cột cho các bảng danh sách chính trong `/qlkt`. Fix hiển thị full-width ở `Bảo trì` và `Hệ thống › Cài đặt`.
- [x] **`Kho hàng › Đặt hàng` (`DatHangTool.tsx`):** chốt giữ nguyên giao diện hiện tại theo quyết định user (coi như đã hoàn tất UI), đã bổ sung cơ chế Dirty-State + xác nhận hủy chỉnh sửa đơn nháp.
- [x] **Cụm Kinh doanh (`/lenh-xuat-hang`, `/kho-thue`):** đã dọn chuẩn UI 2027 (`SearchInput`, `ClearFilters`, `Badge` pill, sort cột danh sách Lệnh xuất, chuẩn hóa `font-semibold`/`font-medium`) + gắn Dirty-State và xác nhận đóng modal chưa lưu (`ConfirmDialog`).
- [ ] *(Bản mobile riêng, giữ bề mặt gọn theo thiết bị)* `/ktv` và `/m`.

> Khi soi UI: dò theo thứ tự Mục 3→20. Ô nào trong app KHÔNG khớp quy ước ở đây = ứng viên lệch chuẩn. Thêm vào checklist Mục 22 để xử lý theo cơ chế dùng chung. Muốn siết thêm luật mới (vd ⋮cột, font-bold) → bổ sung vào `scripts/check-ui.mjs`.
