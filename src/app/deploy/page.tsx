import type { Metadata } from 'next'
import { PrintDeployView } from '@/features/print-deploy/PrintDeployView'

export const metadata: Metadata = {
  title: 'HAST · Triển khai In UPD & Scan SMB',
}

export const dynamic = 'force-dynamic'

export default function PrintDeployPage() {
  return <PrintDeployView />
}
