import { PrinterDetailView } from '@/features/counter-reader/PrinterDetailView'

export const dynamic = 'force-dynamic'

export default async function CounterPrinterDetailPage({
  params,
}: {
  params: Promise<{ serial: string }>
}) {
  const { serial } = await params
  return <PrinterDetailView serial={decodeURIComponent(serial)} />
}
