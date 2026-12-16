// ZP-1177. Pure USD posting proposals for trusted, confirmed events.
// No persistence, authentication, settlement verification or changes to Daily Log.
export const chart = {
  till: 'asset', bank: 'asset', wallet: 'asset', cardClearing: 'asset',
  receivables: 'asset', inventory: 'asset', equipment: 'asset',
  payables: 'liability', capital: 'equity', drawings: 'equity',
  sales: 'income', returns: 'income', costOfSales: 'expense',
  operatingExpense: 'expense', fees: 'expense',
} as const

type Account = keyof typeof chart
const funds = ['till', 'bank', 'wallet'] as const
type Funds = typeof funds[number]
const tenders = [...funds, 'cardClearing', 'receivables'] as const
type Allocation = { account: typeof tenders[number]; cents: number }
type Flow = 'operating' | 'investing' | 'financing' | 'internal'
export type Line = { account: Account; side: 'debit' | 'credit'; cents: number }
export type Proposal = { lines: readonly Line[]; flow: Flow; cashChangeCents: number }

export type Event =
  | { kind: 'sale' | 'return'; cents: number; allocations: readonly Allocation[]; stockCostCents: number }
  | { kind: 'purchase'; cents: number; from: Funds | 'payables' }
  | { kind: 'expense' | 'equipment' | 'drawings' | 'paySupplier'; cents: number; from: Funds }
  | { kind: 'capital' | 'collection'; cents: number; to: Funds }
  | { kind: 'transfer'; cents: number; from: Funds; to: Funds }
  | { kind: 'cardSettlement'; cents: number; feeCents: number }

function amount(value: number, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error('Invalid USD cents')
  return value
}

function fund(account: Funds) {
  if (!funds.includes(account)) throw new Error('Expected a funds account')
  return account
}

function balanced(lines: Line[], flow: Flow): Proposal {
  let debits = 0, credits = 0, cashChangeCents = 0
  for (const line of lines) {
    const cents = amount(line.cents)
    const debit = line.side === 'debit'
    if (debit) debits = amount(debits + cents)
    else credits = amount(credits + cents)
    if (funds.some(account => account === line.account)) cashChangeCents += debit ? cents : -cents
  }
  if (!debits || debits !== credits) throw new Error('Unbalanced posting')
  return { lines, flow, cashChangeCents }
}

export function reverse(original: Proposal): Proposal {
  return balanced(original.lines.map(line => ({
    ...line, side: line.side === 'debit' ? 'credit' : 'debit',
  })), original.flow)
}

export function propose(event: Event): Proposal {
  const total = amount(event.cents)
  const lines: Line[] = []
  function pair(debit: Account, credit: Account, cents = total) {
    lines.push({ account: debit, side: 'debit', cents }, { account: credit, side: 'credit', cents })
  }

  let flow: Flow = 'operating'
  switch (event.kind) {
    case 'sale':
    case 'return': {
      const sale = event.kind === 'sale'
      let remaining = total
      for (const part of event.allocations) {
        if (!tenders.includes(part.account)) throw new Error('Unknown tender')
        remaining -= amount(part.cents)
        if (remaining < 0) throw new Error('Overallocated payment')
        lines.push({ account: part.account, side: sale ? 'debit' : 'credit', cents: part.cents })
      }
      if (remaining) throw new Error('Missing allocation')
      lines.push({ account: sale ? 'sales' : 'returns', side: sale ? 'credit' : 'debit', cents: total })
      // For returns the caller supplies only the original cost of resalable units.
      if (amount(event.stockCostCents, 0)) {
        if (sale) pair('costOfSales', 'inventory', event.stockCostCents)
        else pair('inventory', 'costOfSales', event.stockCostCents)
      }
      break
    }
    case 'purchase':
      pair('inventory', event.from === 'payables' ? event.from : fund(event.from))
      break
    case 'expense': pair('operatingExpense', fund(event.from)); break
    case 'paySupplier': pair('payables', fund(event.from)); break
    case 'collection': pair(fund(event.to), 'receivables'); break
    case 'equipment':
      pair('equipment', fund(event.from))
      flow = 'investing'
      break
    case 'drawings':
      pair('drawings', fund(event.from))
      flow = 'financing'
      break
    case 'capital':
      pair(fund(event.to), 'capital')
      flow = 'financing'
      break
    case 'transfer':
      if (event.to === event.from) throw new Error('Choose different accounts')
      pair(fund(event.to), fund(event.from))
      flow = 'internal'
      break
    case 'cardSettlement': {
      const fee = amount(event.feeCents, 0)
      if (fee >= total) throw new Error('Expected a positive payout')
      lines.push({ account: 'bank', side: 'debit', cents: total - fee })
      if (fee) lines.push({ account: 'fees', side: 'debit', cents: fee })
      lines.push({ account: 'cardClearing', side: 'credit', cents: total })
      break
    }
    default: throw new Error('Unsupported event')
  }
  return balanced(lines, flow)
}
