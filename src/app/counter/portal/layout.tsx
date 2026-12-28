import type { Metadata } from 'next'

/**
 * Isolated public metadata for the Customer Counter Viewing Portal (counter.hasttech.app/v/<token>).
 * - Strips PWA manifest & appleWebApp so browsers never prompt to install internal app.
 * - Neutral customer-facing title, zero internal brand/domain hints, strict noindex/nofollow.
 */
export const metadata: Metadata = {
  title: 'Cổng Tra cứu Chỉ số Counter',
  description: 'Tra cứu chỉ số Counter và lịch sử thời điểm đọc tự động của máy photocopy.',
  manifest: null,
  appleWebApp: false,
  robots: { index: false, follow: false },
}

export default function CounterCustomerPortalLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
