import { redirect } from 'next/navigation'

export default function CounterCustomersRedirectPage() {
  redirect('/counter/agents')
}
