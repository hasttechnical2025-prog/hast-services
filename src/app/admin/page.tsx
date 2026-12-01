import { redirect } from 'next/navigation'

// ⚰️ Trang /admin CŨ (monolith ~11.7k dòng) ĐÃ KHAI TỬ.
// UI chính giờ là /qlkt (route-based, 6+ cụm) — xem memory rebuild-ui-2027.
// Giữ lại route này chỉ để BOOKMARK cũ "/admin" đáp mềm về /qlkt (không 404),
// và lùi được dễ (git revert) nếu cần.
//
// ⚠️ KHÔNG đụng src/app/admin/scan/ — đó là trang quét QR RIÊNG, vẫn sống:
//    /m (Office Mobile) gọi /admin/scan, và SoTheoDoiPrint mã hóa QR theo luồng này.
//
// Điều hướng theo vai trò/thiết bị nằm ở postLoginPath (src/lib/post-login.ts);
// ở đây cứ đưa về /qlkt, trang đó tự lo phân quyền + đẩy /login nếu chưa đăng nhập.
export default function AdminLegacyRedirect() {
  redirect('/qlkt')
}
