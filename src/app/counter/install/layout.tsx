import type { Metadata } from 'next'

/**
 * Isolated public metadata for the Customer Agent Installer portal (/counter/install & setup.hasttech.app).
 * - Strips PWA manifest + appleWebApp so Microsoft Edge / Chrome NEVER prompt to install the internal app.
 * - Uses neutral customer-facing title/description and blocks search engine indexing.
 */
export const metadata: Metadata = {
  title: 'HAST — Cài đặt công cụ đọc Counter',
  description: 'Cổng cài đặt công cụ đọc số Counter máy photocopy',
  manifest: null,
  appleWebApp: false,
  robots: { index: false, follow: false },
}

export default function CounterInstallLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
