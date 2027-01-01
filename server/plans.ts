// ZP-992, ZP-1558: until when each website is paid. For the person at Vyra who has checked the money; there is no way to do
// this from the app, and nothing here takes money or removes anything. docs/deployment/vyra-plans.md
//   npx tsx server/plans.ts list
//   (not on a server with bills: there server/bills.ts checks the payment)
//   npx tsx server/plans.ts <business> <website> paid <last day> <payment reference> <amount, e.g. "USD 30.00"> <who>
//   npx tsx server/plans.ts price <essential|plus|premium> <1|3|6|12 months> [second]
//   npx tsx server/plans.ts <business> <website> plan <essential|plus|premium> <who>
//   npx tsx server/plans.ts <business> <website> trial <who>
//   npx tsx server/plans.ts <business> <website> extend <last day> <why> <who>
//   npx tsx server/plans.ts <business> <website> stop|keep <who>
//   npx tsx server/plans.ts <business> <website> hold|release|notice <why, or how the owner was told> <who>
import { PrismaClient } from '@prisma/client'
import { choosePlan, extend, hold, keep, noteNotice, pay, planDay, readPlans, release, startTrial, stop, waitingDays, type StoredPlan } from '../src/lib/plans/service'
import { planState, websiteService } from '../src/lib/plans/stages'
import { isTier, MONTHS, priceUsd, tierOf, tierOn, type Months } from '../src/lib/plans/tiers'
import { WebsiteError } from '../src/lib/website/error'
import { claimPayment } from './payment-claims'
import { readDirectory, type DirectoryEntry } from './directory'

const NAMES = { on: 'online', ending: 'online, the owner stops it', grace: 'LATE, still online', paused: 'OFFLINE', stored: 'OFFLINE, stored', review: 'OFFLINE, over the kept days' }
const line = (p: StoredPlan | undefined, today: string): string => {
  if (!p) return 'online, no end date | NO PLAN CHOSEN'
  const s = planState(p, today), tier = tierOn(p, today)
  return [NAMES[s.stage], s.last ? `${p.trial ? 'trial' : p.paidUntil ? 'paid' : 'stopped'} until ${s.last}` : 'no end date', s.day > 0 ? `day ${s.day}` : '', p.trial ? '' : tier ? tierOf(tier).name : 'NO PLAN CHOSEN', p.nextTier && p.nextFrom! > today ? `${tierOf(p.nextTier).name} from ${p.nextFrom}` : '', s.stage === 'grace' ? `offline from ${s.offlineFrom}` : '',
    s.stage === 'review' ? (p.hold ? 'nothing may be removed' : p.noticeOn ? `owner told on ${p.noticeOn}; a person must now decide` : 'next: write to the owner') : '', p.hold ? `ON HOLD: ${p.hold}` : ''].filter(Boolean).join(' | ')
}
const USE = 'Use: list, price <plan> <months> [second], or <business> <website> paid|plan|trial|extend|stop|keep|hold|release|notice ... See the top of server/plans.ts.'
const COUNT: Record<string, number> = { paid: 4, plan: 2, trial: 1, extend: 3, stop: 1, keep: 1, hold: 2, release: 2, notice: 2 }

async function withDb<T>(entry: DirectoryEntry, work: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ datasources: { db: { url: entry.databaseUrl } }, log: [] })
  try { return await work(db) } finally { await db.$disconnect() }
}
async function main() {
  const [id, website, what, ...rest] = process.argv.slice(2), today = planDay(), businesses = readDirectory(process.env)
  if (id === 'price') {
    const months = Number(what) as Months
    if (!isTier(website) || !MONTHS.includes(months) || (rest.length && rest.join() !== 'second')) throw new Error('Use: price <essential|plus|premium> <1|3|6|12> [second]')
    return console.log(`USD ${priceUsd(website, months, rest.length > 0).toFixed(2)} for ${months} month(s) of ${tierOf(website).name}${rest.length ? ', one more website of the same business' : ''}`)
  }
  if (id === 'list' && !website) {
    let failed = false
    for (const b of businesses) {
      // One business that cannot be read must not hide the others.
      await withDb(b, async (db) => { const plans = await readPlans(db), rows = new Map((await db.website.findMany({ select: { id: true, openedAt: true, createdAt: true } })).map((x) => [x.id, x]))
        for (const w of Object.keys(b.websites)) { const row = rows.get(w), days = row && !row.openedAt ? Math.floor((Date.now() - row.createdAt.getTime()) / 86_400_000) : null; console.log(`${b.id} ${w}: ${!row ? 'NOT MADE YET' : days !== null ? `PRIVATE for ${days} day(s)${days >= 30 ? ', ask the owner how it is going' : ''} | ` : ''}${row ? (days !== null && (await waitingDays(db, websiteService(w))) ? 'paid; its days begin when it opens' : line(plans.get(websiteService(w)), today)) : ''}`) } }).catch(() => { failed = true; console.log(`${b.id}: COULD NOT BE READ`) })
    }
    if (failed) process.exitCode = 1
    return
  }
  const entry = businesses.find((b) => b.id === id)
  if (!entry || !Object.hasOwn(COUNT, what ?? '') || rest.length !== COUNT[what] || rest.some((r) => !r.trim())) throw new Error(USE)
  if (!Object.hasOwn(entry.websites, website)) throw new Error(`${id} has no website ${website}. It has: ${Object.keys(entry.websites).join(', ') || 'none'}.`)
  if (what === 'paid' && process.env.VYRA_BILLING) throw new Error('Payments are checked against a bill: use server/bills.ts.')
  const service = websiteService(website), who = rest.at(-1)!.trim(), [a, b, c] = rest.map((r) => r.trim())
  const plan = await withDb(entry, (db) => ({
    paid: () => claimPayment(businesses, id, b, null, (stillHeld) => pay(db, service, a, b, c, who, undefined, stillHeld)), plan: () => { if (!isTier(a)) throw new Error('Choose essential, plus or premium.'); return choosePlan(db, service, a, who) }, trial: () => startTrial(db, service, who), extend: () => extend(db, service, a, b, who), stop: () => stop(db, service, who), keep: () => keep(db, service, who),
    hold: () => hold(db, service, a, who), release: () => release(db, service, a, who), notice: () => noteNotice(db, service, a, who),
  })[what as 'paid']())
  console.log(`${id} ${website}: ${line(plan, today)}`)
}
main().catch((e: unknown) => { console.error(e instanceof WebsiteError || (e instanceof Error && !e.name.startsWith('PrismaClient')) ? e.message : 'The database refused.'); process.exit(1) })
