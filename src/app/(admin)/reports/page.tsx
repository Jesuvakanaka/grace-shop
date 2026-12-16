import { requirePageAccess } from '@/lib/pos/pages'
import Screen from './Screen'

export default async function OwnerPage() {
  await requirePageAccess('owner')
  return <Screen />
}
