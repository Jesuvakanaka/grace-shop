import History from './History'
import Link from 'next/link'
import { requirePageAccess } from '@/lib/pos/pages'
import Lookup from './Lookup'

export default async function RegisterPage() {
  const session = await requirePageAccess('register')
  return <section className="mx-auto max-w-xl p-6 space-y-6">
    <h1 className="text-2xl font-semibold">Point of sale</h1>
    <Lookup staff={session.role === 'STAFF'} />
    {session.role === 'OWNER' && <History />}
    <Link className="inline-flex min-h-11 items-center underline" href="/daily-log">Record a sale in Daily Log</Link>
  </section>
}
