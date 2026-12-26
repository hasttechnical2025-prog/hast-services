import type { Metadata } from 'next'

/**
 * Isolated public metadata for the Print & Scan SMB customer portal (/deploy/install & setup.hasttech.app/<4-so>).
 * Strips PWA manifest + appleWebApp so Edge / Chrome never prompt to install the internal app.
 */
export const metadata: Metadata = {
  title: 'HAST — Cài đặt In & Scan SMB',
  description: 'Cổng cài đặt nhanh driver máy in và thư mục Scan SMB',
  manifest: null,
  appleWebApp: false,
  robots: { index: false, follow: false },
}

export default function DeployInstallLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
