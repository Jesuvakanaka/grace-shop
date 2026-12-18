import { posSalesEnabled } from '@/lib/pos/access'
import Debtors from './Debtors'

export default function DebtorsPage() {
  return <Debtors pilot={posSalesEnabled()} />
}
