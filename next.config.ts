import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfjs-dist (bóc tách PDF phiếu công tác) chạy ở Node runtime, KHÔNG cho bundler
  // đụng vào — nếu không turbopack/webpack sẽ vướng file worker .mjs. Để external ->
  // Next tải thẳng từ node_modules lúc chạy (và trace vào bundle serverless của Vercel).
  serverExternalPackages: ['pdfjs-dist'],
  // Đổi tên segment UI 2027: /v2/* -> /qlkt/* (giữ bookmark cũ sống). Permanent (308).
  async redirects() {
    return [
      { source: '/v2', destination: '/qlkt', permanent: true },
      { source: '/v2/:path*', destination: '/qlkt/:path*', permanent: true },
      // Form đăng nhập nằm ở /login (ngoài guard /qlkt). Ai gõ nhầm /qlkt/login sẽ rơi vào
      // catch-all [...slug] -> "module chưa port"; đưa về đúng /login. 307 (có thể đổi sau).
      { source: '/qlkt/login', destination: '/login', permanent: false },
    ]
  },
  // Security headers cơ bản (không ảnh hưởng PDF/QR/iframe cùng nguồn/PWA).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ]
  },
  // Đảm bảo template .docx được đóng gói cho từng serverless route đọc nó (Vercel).
  // Route đọc template bằng fs.readFileSync -> phải khai ở đây, nếu không Vercel không
  // bundle file và route sẽ lỗi "file not found" trên production.
  outputFileTracingIncludes: {
    // pdfjs dựng "fake worker" bằng cách import động pdf.worker.mjs -> Next KHÔNG trace được
    // đường dẫn động này, nên phải khai tường minh để Vercel đóng gói file worker cùng route.
    '/api/admin/phieu-pdf': ['./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'],
    '/api/admin/bao-cao': ['./src/lib/report/template.docx'],
    '/api/admin/bao-cao-ktv': ['./src/lib/report/bao-cao-ktv-template.docx'],
    '/api/admin/bao-gia': ['./src/lib/report/bao-gia-template.docx'],
    '/api/admin/thue-cpc/bang-ke/export': ['./src/lib/report/bang-ke-don-may.docx', './src/lib/report/bang-ke-da-may.docx'],
    '/api/admin/bbbg': ['./src/lib/report/bbbg-cuc-tha.docx', './src/lib/report/bbbg-nhnn.docx', './src/lib/report/bbbg-vp-tw-dang.docx', './src/lib/report/bbbg-chung-price.docx', './src/lib/report/bbbg-chung-noprice.docx'],
    '/api/admin/dntt': ['./src/lib/report/dntt.docx'],
    '/api/admin/bbgd': ['./src/lib/report/bbgd-bm26.docx'],
    '/api/admin/tem-gui': ['./src/lib/report/tem-gui-hang.docx'],
    '/api/admin/kho-may-thue/bien-ban': ['./src/lib/report/phieu-giam-dinh.docx'],
  },
};

export default nextConfig;
