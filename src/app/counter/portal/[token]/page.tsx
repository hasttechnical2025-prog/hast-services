import { CustomerPortalView } from '@/features/counter-reader/CustomerPortalView'

export default async function CounterCustomerPortalPage({
  params,
}: {
  params: Promise<{ token: string }>
}) {
  const { token } = await params
  return <CustomerPortalView token={decodeURIComponent(token)} />
}
