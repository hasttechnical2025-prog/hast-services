import { PrinterDetailView } from '@/features/counter-reader/PrinterDetailView'

export default async function CounterPrinterDetailPage({
  params,
}: {
  params: Promise<{ serial: string }>
}) {
  const { serial } = await params
  return <PrinterDetailView serial={decodeURIComponent(serial)} />
}
