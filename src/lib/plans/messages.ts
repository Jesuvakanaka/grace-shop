// ZP-1668: what Vyra has to tell an owner about a website's plan. Pure; safe on the client. Nothing here advertises. Three kinds
// are only helpful (delivery.ts, OPTIONAL): an owner can say no to getting those outside the app. A key exists once, so no owner is told the same thing twice.
import type { OwnerMessageRow, Plan } from './stages'
import { planState, REMIND_DAYS, TRIAL_KEPT_DAYS } from './stages'
import { fullness, type Use } from './tiers'
import { dayText, planWords } from './words'
import { addShopDays } from '@/lib/shop-day'

export type MessageKind = 'soon' | 'stopping' | 'late' | 'offline' | 'kept' | 'review' | 'paid' | 'back' | 'private' | 'visits' | 'storage' | 'credits' | 'support'
export interface Message { key: string; kind: MessageKind; title: string; text: string }

/** Days before the last kept day when the owner is told. */
export const KEPT_NOTICE_DAYS = 14
/** A payment is confirmed to the owner within these days, or not at all. */
export const PAID_DAYS = 7
export const PRIVATE_DAYS = 30

export interface Facts {
  today: string
  websites: { service: string; name: string; open: boolean; privateDays: number; plan: Plan; hold?: boolean }[]
  payments: { id: number; service: string; day: string; paidUntil: string; amount: string | null }[]
  /** Bills that were paid or whose money went back. */
  bills?: { number: string; day: string; back: boolean; amount: string; lines: string[] }[]
  /** AI credits that Vyra added. */
  credits?: { id: number; day: string; credits: number }[]
  use?: { websites: Record<string, { visits: Use | null }>; storageGb: Use | null }
}

/** What is true today and worth telling. What stopped being true is left out, so nobody is sent an old reminder. */
export function messagesDue({ today, websites, payments, bills, credits, use }: Facts): Message[] {
  const out: Message[] = []
  for (const w of websites) {
    const add = (kind: MessageKind, of: string, title: string, text: string) => out.push({ key: `${w.service}:${kind}:${of}`, kind, title: `${w.name}: ${title}`, text })
    const payment = payments.filter((p) => p.service === w.service && p.day >= addShopDays(today, -PAID_DAYS)).sort((a, b) => b.id - a.id)[0]
    if (payment) add('paid', String(payment.id), 'payment received', `Thank you. ${payment.amount ? `We received ${payment.amount}. ` : ''}${w.name} is paid until ${dayText(payment.paidUntil)}.`)
    if (!w.open) {
      if (w.privateDays >= PRIVATE_DAYS) add('private', String(PRIVATE_DAYS), 'still private', `${w.name} has been private for ${PRIVATE_DAYS} days, so customers cannot see it. Is something stopping you? We can help you get it ready.`)
      continue
    }
    const s = planState(w.plan, today)
    if (s.last === null) continue
    const words = planWords(w.plan, today)
    if (s.stage === 'on' && -s.day < REMIND_DAYS) add('soon', s.last, w.plan.trial ? 'your free trial ends soon' : 'please pay soon', words.text)
    if (s.stage === 'ending' && -s.day < REMIND_DAYS) add('stopping', s.last, 'stopping soon', `${words.text} You can still keep it online: open "Your plan".`)
    if (s.stage === 'grace') add('late', s.last, 'payment is late', words.text)
    if (s.stage === 'paused' || s.stage === 'stored') {
      if (today < addShopDays(s.keptUntil!, 1 - KEPT_NOTICE_DAYS)) add('offline', s.offlineFrom!, 'offline', words.text)
      else add('kept', s.keptUntil!, 'please decide soon', `${words.text} Please tell us before then if you want to come back. You can also download a copy of everything, free.`)
    }
    // A person at Vyra decides what comes next; during a hold nothing is said.
    if (s.stage === 'review' && !w.hold) add('review', s.keptUntil!, 'please decide', `It has been offline for more than ${w.plan.trial ? TRIAL_KEPT_DAYS : 90} days. Everything is still here. Tell us if you want to come back, or download a copy of everything, free. We will write to you again before anything is removed.`)
  }
  for (const b of bills ?? []) if (b.day >= addShopDays(today, -PAID_DAYS)) out.push(b.back
    ? { key: `bill:back:${b.number}`, kind: 'back', title: `The money for bill ${b.number} went back`, text: `${b.amount} was returned, so what it paid for ended: ${b.lines.join('. ')}. Your products and photos are safe. Speak to us if you did not expect this.` }
    : { key: `bill:paid:${b.number}`, kind: 'paid', title: 'Payment received', text: `Thank you. We received ${b.amount} for bill ${b.number}. ${b.lines.join('. ')}. Your receipt is under "Your plan".` })
  for (const c of credits ?? []) if (c.day >= addShopDays(today, -PAID_DAYS)) out.push({ key: `studio:credits:${c.id}`, kind: 'credits', title: 'AI credits added', text: `Thank you. ${c.credits.toLocaleString('en')} AI credits were added. You can use them now under "Add with AI".` })
  const month = today.slice(0, 7)
  const counted = (of: string, kind: 'visits' | 'storage', u: Use | null | undefined, title: string, what: string) => {
    if (u && ['almost', 'full'].includes(fullness(u))) out.push({ key: `${of}:${kind}:${month}`, kind, title, text: `${u.used.toLocaleString('en')} of ${u.limit.toLocaleString('en')}${what}. Nothing closes and nothing extra is charged. If this goes on, a bigger plan may suit you better.` })
  }
  for (const w of websites) counted(w.service, 'visits', use?.websites[w.service]?.visits, `${w.name}: many visits this month`, ` visits in the plan of ${w.name} are used`)
  counted('all', 'storage', use?.storageGb, 'Photos and videos almost full', ' GB in your plan are used')
  return out
}

/** The first screen says these already, for as long as they are true. */
export const SHOWN_ALREADY: ReadonlySet<string> = new Set<MessageKind>(['soon', 'stopping', 'late', 'offline', 'kept', 'review', 'private'])

/** What Vyra sends by hand. */
export const letter = (firstName: string, m: Pick<OwnerMessageRow, 'title' | 'text'>): string => `Hello ${firstName}, this is Vyra.\n\n*${m.title}*\n${m.text}\n\nYou can answer here if you have a question.`
