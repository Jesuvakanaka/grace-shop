// ZP-1558: the plan in the owner's words. Pure; safe on the client.
import { addShopDays } from '@/lib/shop-day'
import { dayText } from './day-text'
import { canKeep, planState, REMIND_DAYS, type Plan } from './stages'

export { dayText }
const before = (key: string): string => dayText(addShopDays(key, -1))

export interface PlanWords {
  tone: 'good' | 'soon' | 'bad'
  title: string
  text: string
  /** One line for the first screen. */
  short: string
  /** It ends soon, is late or is offline: the first screen says so. */
  urgent: boolean
  /** Only a payment, checked by Vyra, changes this. */
  needsPayment: boolean
}

export function planWords(p: Plan, today: string): PlanWords {
  const s = planState(p, today)
  if (s.last === null) return { tone: 'good', title: 'Online', text: 'It has no end date.', short: '', urgent: false, needsPayment: false }
  if (s.stage === 'on') {
    const soon = -s.day < REMIND_DAYS
    return { tone: soon ? 'soon' : 'good', title: 'Online', urgent: soon, needsPayment: soon, short: `${p.trial ? 'Your free trial ends on' : 'Paid until'} ${dayText(s.last)}.`,
      text: p.trial ? `Your free trial ends on ${dayText(s.last)}. To stay online after that, choose a plan with Vyra.` : `Paid until ${dayText(s.last)}.${soon ? ' Please pay for the next period before then.' : ''}` }
  }
  if (s.stage === 'ending') return { tone: 'soon', title: 'Online, stopping soon', short: `It stops after ${dayText(s.last)}.`, text: `You asked to stop it. Customers can open it until the end of ${dayText(s.last)}.`, urgent: -s.day < REMIND_DAYS, needsPayment: false }
  if (s.stage === 'grace') return { tone: 'soon', title: 'Online, payment is late', short: `It goes offline after ${before(s.offlineFrom!)} if it is not paid.`, text: `It was paid until ${dayText(s.last)}. Customers can open it until the end of ${before(s.offlineFrom!)}. After that it goes offline until it is paid.`, urgent: true, needsPayment: true }
  const back = canKeep(p, today) ? 'You can put it back online now.' : 'It comes back when it is paid, with no extra charge.'
  const kept = s.stage === 'review' ? 'What was on it is still kept. Vyra will write to you before anything is removed.' : `Everything on it is kept until at least ${dayText(s.keptUntil!)}.`
  const since = `Offline since ${dayText(s.offlineFrom!)}, because ${p.stoppedOn ? 'you stopped it' : p.trial ? 'the free trial ended' : 'it was not paid'}.`
  return { tone: 'bad', title: 'Offline', short: since, text: `${since} Customers see a short note that the shop is closed for now. ${kept} ${back}`, urgent: true, needsPayment: !canKeep(p, today) }
}

/** A website its owner has not opened yet. `waiting`: paid with a bill, and its days have not begun. */
export function privateWords(p: Plan, today: string, waiting = false): PlanWords {
  const paid = p.paidUntil !== null && (waiting || planState(p, today).online)
  return { tone: 'soon', title: 'Private', short: '', urgent: false, needsPayment: false, text: `Only you can see it. ${paid ? (waiting ? 'It is paid. Your days begin when you open it.' : `Paid until ${dayText(p.paidUntil!)}.`) : 'Nothing runs or is charged until you open it.'}` }
}

/** What happens if the owner stops it today. */
export function stopWords(p: Plan, today: string): string {
  const s = planState({ ...p, stoppedOn: today }, today)
  return s.online ? `Customers can open it until the end of ${dayText(s.last!)}. Then it goes offline. You can change your mind before that.` : 'It goes offline now, because it is not paid.'
}
