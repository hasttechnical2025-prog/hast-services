import type { Metadata, Viewport } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";
import UpdateChecker from "@/components/UpdateChecker";
import NoPinchZoom from "@/components/NoPinchZoom";
import NoKeyShortcuts from "@/components/NoKeyShortcuts";
import MaintenanceGate from "@/components/MaintenanceGate";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "vietnamese"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "HAST - Quản lý dịch vụ",
  description: "Hệ thống quản lý giao việc, kho hàng, bảo trì và giám định",
  manifest: "/manifest.json",
  // iOS: khi "Add to Home Screen" — chạy toàn màn hình, tên ngắn "HAST"
  appleWebApp: { capable: true, title: "HAST", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#1e3a8a",
  // Chặn vuốt 2 ngón phóng to/thu nhỏ (Android + PWA iOS tôn trọng các cờ này)
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  // Cho nội dung tràn mép + bật biến env(safe-area-inset-*) → thanh nav đáy không bị
  // "home indicator" iPhone đè (xem padding env(safe-area-inset-bottom) ở nav /m, /ktv).
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* No-FOUC khóa app: nếu lần trước thấy app ĐANG KHÓA -> đặt data-maint NGAY (trước khi vẽ
            {children}) để phủ 404 không nháy. MaintenanceGate (client) xác nhận/gỡ sau /api/status. */}
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem('hast_maint')==='1')document.documentElement.setAttribute('data-maint','1')}catch(e){}` }} />
        <div id="maint-404" aria-hidden="true">
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <h1 style={{ margin: '0 20px 0 0', padding: '0 23px 0 0', fontSize: 24, fontWeight: 500, lineHeight: '49px', borderRight: '1px solid rgba(0,0,0,.3)' }}>404</h1>
            <h2 style={{ margin: 0, fontSize: 14, fontWeight: 400, lineHeight: '49px' }}>This page could not be found.</h2>
          </div>
        </div>
        {children}
        <NoPinchZoom />
        <NoKeyShortcuts />
        <MaintenanceGate />
        <UpdateChecker />
      </body>
    </html>
  );
}
