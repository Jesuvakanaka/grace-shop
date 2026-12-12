// ZP-1128 (MM-12): the per-person message limit and quiet hours, at the one send point, against DATABASE_URL with a fake
// provider (no network). Only touches rows it creates; settings and channel rows are restored afterwards.
import { describe, test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1128-test-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { broadcastAction, continueSending, createBroadcast, getBroadcastDetail, type BroadcastDeps } from '../src/lib/marketing/broadcasts'
import { createContact, recordConsent } from '../src/lib/marketing/contacts'
import type { Connector, ConnectorMessage, SendResult } from '../src/lib/marketing/connectors/types'
import { encryptJson } from '../src/lib/marketing/secrets'
import { getSettings, updateSettings } from '../src/lib/marketing/settings'
import { describeActivity } from '../src/lib/marketing/activity-words'
import { WebsiteError } from '../src/lib/website/http'

const owner = { username: 'zp1128-lim', role: 'OWNER' as const }
const staff = { username: 'zp1128-lim-staff', role: 'STAFF' as const }
const SMS_CREDS = { accountSid: 'AC' + 'b'.repeat(32), authToken: 'TWILIO-SECRET', from: '+12025550124' }
const savedEnv = { live: process.env.GRACE_MARKETING_LIVE, env: process.env.GRACE_ENV, hosts: process.env.GRACE_STOREFRONT_HOSTS }
type Saved = { liveEnabled: boolean; messageDailyCap: number; messagePerPersonLimit: number; messagePerPersonDays: number; quietHoursEnabled: boolean; quietHoursStart: number; quietHoursEnd: number }
let saved: Saved | null = null
let savedChannels: { id: number; status: string }[] = []
let channelId = 0
const broadcastIds: number[] = []
const contactIds: number[] = []

// Monday 30 Nov 2026. Harare is UTC+2.
const NOON = new Date('2026-11-30T10:00:00Z') // 12:00 Harare
const EIGHT_PM = new Date('2026-11-30T18:00:00Z') // 20:00 Harare: quiet
const EIGHT_AM = new Date('2026-12-01T06:00:00Z') // 08:00 Harare next day: not quiet

let phoneSeq = Math.floor(Math.random() * 9_000_000)
const nextPhone = () => `+26371${String(1_000_000 + (phoneSeq++ % 9_000_000)).padStart(7, '0')}`

async function person(opts: { offers?: boolean; feedback?: boolean } = { offers: true }) {
  const c = await createContact(prisma, { name: 'Rudo Demo', phone: nextPhone() }, owner.username)
  contactIds.push(c.id)
  if (opts.offers) await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'said yes at the till' }, owner.username)
  if (opts.feedback) await recordConsent(prisma, c.id, { channel: 'SMS', purpose: 'FEEDBACK', status: 'OPTED_IN', method: 'said yes to review requests at the till' }, owner.username)
  return c
}

function fakeProvider(reply: (m: ConnectorMessage, n: number) => SendResult = (_m, n) => ({ ok: true, externalId: `ext-${n}` })) {
  const sent: ConnectorMessage[] = []
  const connector: Connector = {
    kind: 'SMS', messagesOnly: true,
    verify: async () => ({ ok: true, externalId: null, name: null }),
    publish: async () => ({ ok: false, error: 'no', retryable: false }),
    send: async (m) => { sent.push(m); return reply(m, sent.length) },
  }
  return { connector, sent }
}
const depsFor = (connector: Connector, at: Date): BroadcastDeps => ({
  fetch: async () => { throw new Error('the fake provider must be used') }, baseUrl: 'https://vyra.example',
  getConnector: () => connector, sleep: async () => {}, now: () => at,
})

const OFFER = 'New dresses in at https://vyra.example/p/pink'
const FEEDBACK = 'Hi {name}, how was your dress? An honest review helps other shoppers: https://vyra.example/review'
async function approved(ids: number[], purpose: 'PROMOTION' | 'REVIEW_REQUEST' = 'PROMOTION') {
  const b = await createBroadcast(prisma, { channelKind: 'SMS', purpose, name: `ZP1128 ${purpose}`, text: purpose === 'PROMOTION' ? OFFER : FEEDBACK, audienceFilter: { contactIds: ids } }, owner.username)
  broadcastIds.push(b.id)
  const p = fakeProvider()
  await broadcastAction(prisma, b.id, 'submit', staff, depsFor(p.connector, NOON))
  const a = await broadcastAction(prisma, b.id, 'approve', owner, depsFor(p.connector, NOON))
  assert.strictEqual(a.broadcast.status, 'APPROVED')
  return b
}
const recipients = (id: number) => prisma.marketingBroadcastRecipient.findMany({ where: { broadcastId: id }, orderBy: { id: 'asc' } })
const statusOf = async (id: number, contactId: number) => (await recipients(id)).find((r) => r.contactId === contactId)

before(async () => {
  const s = await getSettings(prisma)
  saved = { liveEnabled: s.liveEnabled, messageDailyCap: s.messageDailyCap, messagePerPersonLimit: s.messagePerPersonLimit, messagePerPersonDays: s.messagePerPersonDays, quietHoursEnabled: s.quietHoursEnabled, quietHoursStart: s.quietHoursStart, quietHoursEnd: s.quietHoursEnd }
  savedChannels = await prisma.marketingChannel.findMany({ where: { kind: 'SMS' }, select: { id: true, status: true } })
  await prisma.marketingChannel.updateMany({ where: { id: { in: savedChannels.map((c) => c.id) } }, data: { status: 'NOT_CONNECTED' } })
  channelId = (await prisma.marketingChannel.create({ data: { kind: 'SMS', name: 'ZP1128 SMS', status: 'CONNECTED', credentialsEnc: encryptJson(SMS_CREDS), tokenHint: '1234', externalId: SMS_CREDS.accountSid } })).id
  process.env.GRACE_STOREFRONT_HOSTS = 'vyra.example'
})

after(async () => {
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: broadcastIds } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: contactIds } } })
  await prisma.marketingChannel.delete({ where: { id: channelId } })
  for (const c of savedChannels) await prisma.marketingChannel.update({ where: { id: c.id }, data: { status: c.status } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: { in: [owner.username, staff.username, 'system'] }, createdAt: { gte: new Date(Date.now() - 3_600_000) } } })
  if (saved) await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: saved })
  for (const [k, v] of [['GRACE_MARKETING_LIVE', savedEnv.live], ['GRACE_ENV', savedEnv.env], ['GRACE_STOREFRONT_HOSTS', savedEnv.hosts]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  await prisma.$disconnect()
})

beforeEach(async () => {
  process.env.GRACE_MARKETING_LIVE = 'true'; process.env.GRACE_ENV = 'production'
  // The suggested defaults: 2 per person in 7 days, quiet 20:00 to 08:00.
  await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: true, messageDailyCap: 10000, messagePerPersonLimit: 2, messagePerPersonDays: 7, quietHoursEnabled: true, quietHoursStart: 1200, quietHoursEnd: 480 } })
})

describe('ZP-1128: at most N messages to one person in D days, per purpose', () => {
  test('a third offer in 7 days is skipped with a plain reason; a feedback request still goes (counted apart)', async () => {
    const c = await person({ offers: true, feedback: true })
    for (let i = 0; i < 2; i++) {
      const b = await approved([c.id])
      const p = fakeProvider()
      const r = await broadcastAction(prisma, b.id, 'send', owner, depsFor(p.connector, NOON))
      assert.strictEqual(r.run?.sent, 1)
    }
    const third = await approved([c.id])
    const p = fakeProvider()
    const r = await broadcastAction(prisma, third.id, 'send', owner, depsFor(p.connector, NOON))
    assert.strictEqual(p.sent.length, 0, 'nothing handed to the provider')
    assert.strictEqual(r.run?.skipped, 1)
    const row = await statusOf(third.id, c.id)
    assert.strictEqual(row?.status, 'SKIPPED')
    assert.strictEqual(row?.error, 'Already had 2 offer or recommendation messages in the last 7 days.')

    const fb = await approved([c.id], 'REVIEW_REQUEST')
    const p2 = fakeProvider()
    await broadcastAction(prisma, fb.id, 'send', owner, depsFor(p2.connector, NOON))
    assert.strictEqual(p2.sent.length, 1, 'feedback requests have their own count')
  })

  test('the window moves: 8 days later the person may get an offer again', async () => {
    const c = await person()
    for (let i = 0; i < 2; i++) await broadcastAction(prisma, (await approved([c.id])).id, 'send', owner, depsFor(fakeProvider().connector, NOON))
    const later = new Date(NOON.getTime() + 8 * 86_400_000)
    const p = fakeProvider()
    await broadcastAction(prisma, (await approved([c.id])).id, 'send', owner, depsFor(p.connector, later))
    assert.strictEqual(p.sent.length, 1)
  })

  test('a retry never brings a skipped person back, even after the limit is raised', async () => {
    const full = await person()
    const other = await person()
    for (let i = 0; i < 2; i++) await broadcastAction(prisma, (await approved([full.id])).id, 'send', owner, depsFor(fakeProvider().connector, NOON))
    const b = await approved([full.id, other.id])
    const failing = fakeProvider(() => ({ ok: false, error: 'The number is busy.', retryable: false }))
    await broadcastAction(prisma, b.id, 'send', owner, depsFor(failing.connector, NOON))
    assert.strictEqual((await prisma.marketingBroadcast.findUniqueOrThrow({ where: { id: b.id } })).status, 'FAILED')
    assert.strictEqual(failing.sent.length, 1, 'only the person under the limit was tried')

    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { messagePerPersonLimit: 20 } })
    const ok = fakeProvider()
    await broadcastAction(prisma, b.id, 'retry', owner, depsFor(ok.connector, NOON))
    assert.deepStrictEqual(ok.sent.map((m) => m.to), [other.phone])
    assert.strictEqual((await statusOf(b.id, full.id))?.status, 'SKIPPED')
  })

  test('the message page shows skipped people with one line per reason and a count', async () => {
    const a = await person(); const b2 = await person()
    for (const c of [a, b2]) for (let i = 0; i < 2; i++) await broadcastAction(prisma, (await approved([c.id])).id, 'send', owner, depsFor(fakeProvider().connector, NOON))
    const b = await approved([a.id, b2.id])
    await broadcastAction(prisma, b.id, 'send', owner, depsFor(fakeProvider().connector, NOON))
    const d = await getBroadcastDetail(prisma, b.id, { now: () => NOON })
    assert.deepStrictEqual(d.skipped, [{ reason: 'Already had 2 offer or recommendation messages in the last 7 days.', count: 2 }])
    assert.deepStrictEqual(d.limits, { perPerson: 2, days: 7, quietHours: { start: 1200, end: 480 } })
    assert.deepStrictEqual(d.waiting, { count: 0, reason: null })
  })
})

describe('ZP-1128: quiet hours (Harare time), and a waiting message is checked again when it wakes', () => {
  test('at 20:00 nothing is sent and nobody is claimed; the page says how many wait and why', async () => {
    const x = await person(); const y = await person()
    const b = await approved([x.id, y.id])
    const p = fakeProvider()
    const r = await broadcastAction(prisma, b.id, 'send', owner, depsFor(p.connector, EIGHT_PM))
    assert.strictEqual(p.sent.length, 0)
    assert.match(r.run?.stoppedBecause ?? '', /^Quiet hours: nothing is sent between 20:00 and 08:00, Harare time\./)
    assert.strictEqual(r.broadcast.status, 'SENDING')
    assert.deepStrictEqual((await recipients(b.id)).map((row) => row.status), ['PENDING', 'PENDING'])
    const d = await getBroadcastDetail(prisma, b.id, { now: () => EIGHT_PM })
    assert.strictEqual(d.waiting.count, 2)
    assert.match(d.waiting.reason ?? '', /Quiet hours/)
    // 07:59 next morning is still quiet
    const early = fakeProvider()
    await continueSending(prisma, b.id, owner, depsFor(early.connector, new Date('2026-12-01T05:59:00Z')))
    assert.strictEqual(early.sent.length, 0)
  })

  test('at 08:00 Stop all still holds: nothing goes out on the old approval', async () => {
    const x = await person()
    const b = await approved([x.id])
    await broadcastAction(prisma, b.id, 'send', owner, depsFor(fakeProvider().connector, EIGHT_PM))
    await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { liveEnabled: false } })
    const p = fakeProvider()
    const r = await continueSending(prisma, b.id, owner, depsFor(p.connector, EIGHT_AM))
    assert.strictEqual(p.sent.length, 0)
    assert.match(r.run?.stoppedBecause ?? '', /marketing settings/)
    assert.strictEqual((await statusOf(b.id, x.id))?.status, 'PENDING')
  })

  test('at 08:00 consent and the limit are checked again: an opt-out overnight and a full person are skipped, the rest go', async () => {
    const leaves = await person(); const fills = await person(); const stays = await person()
    const b = await approved([leaves.id, fills.id, stays.id])
    await broadcastAction(prisma, b.id, 'send', owner, depsFor(fakeProvider().connector, EIGHT_PM))
    assert.strictEqual((await recipients(b.id)).filter((r) => r.status === 'PENDING').length, 3)
    // overnight: one person opts out, and another reaches the limit through two offers sent elsewhere
    await recordConsent(prisma, leaves.id, { channel: 'SMS', status: 'OPTED_OUT', method: 'said stop' }, owner.username)
    for (let i = 0; i < 2; i++) {
      const other = await approved([fills.id])
      await prisma.marketingBroadcast.update({ where: { id: other.id }, data: { status: 'SENT' } })
      await prisma.marketingBroadcastRecipient.create({ data: { broadcastId: other.id, contactId: fills.id, status: 'SENT', sentAt: new Date(EIGHT_PM.getTime() - 3_600_000) } })
    }
    const p = fakeProvider()
    const r = await continueSending(prisma, b.id, owner, depsFor(p.connector, EIGHT_AM))
    assert.deepStrictEqual(p.sent.map((m) => m.to), [stays.phone])
    const rows = await recipients(b.id)
    const by = (id: number) => rows.find((row) => row.contactId === id)
    // the opt-out may already have taken them off this message (status SKIPPED either way), never sent
    assert.strictEqual(by(leaves.id)?.status, 'SKIPPED')
    assert.strictEqual(by(fills.id)?.status, 'SKIPPED')
    assert.strictEqual(by(fills.id)?.error, 'Already had 2 offer or recommendation messages in the last 7 days.')
    assert.strictEqual(r.broadcast.status, 'SENT')
  })
})

describe('ZP-1128: the settings speak the screen\'s words', () => {
  const refused = async (body: Record<string, unknown>, message: string) => {
    const rev = (await getSettings(prisma)).revision
    await assert.rejects(() => updateSettings(prisma, { ...body, revision: rev }, owner.username), (e: unknown) => e instanceof WebsiteError && e.status === 400 && e.message === message)
  }
  test('a wrong or empty value is refused with the label from the screen, never a field name', async () => {
    await refused({ messagePerPersonLimit: 0 }, 'Messages one person gets must be a whole number from 1 to 20.')
    await refused({ messagePerPersonDays: 91 }, '"In this many days" must be a whole number from 1 to 90.')
    await refused({ quietHoursEnabled: 'yes' }, 'Quiet hours must be on or off.')
    await refused({ quietHoursStart: null }, 'Quiet hours "From" needs a time of day, like 20:00.')
    await refused({ quietHoursEnd: 1440 }, 'Quiet hours "Until" needs a time of day, like 20:00.')
    await refused({ enquiryRetentionMonths: 0 }, 'The months for finished enquiries must be a whole number from 1 to 120.')
  })

  test('"From" equal to "Until" is refused while quiet hours are on, and allowed when they are off', async () => {
    const same = 'Quiet hours "From" and "Until" are the same time, so there would be no quiet hours. Choose two different times, or switch quiet hours off.'
    await refused({ quietHoursStart: 480, quietHoursEnd: 480 }, same)
    await refused({ quietHoursStart: 480 }, same) // the saved "Until" is 08:00
    const rev = (await getSettings(prisma)).revision
    const off = await updateSettings(prisma, { quietHoursEnabled: false, quietHoursStart: 480, quietHoursEnd: 480, revision: rev }, owner.username)
    assert.strictEqual(off.quietHoursEnabled, false)
    await refused({ quietHoursEnabled: true }, same) // switching back on with equal times
  })

  test('Activity shows quiet hours as clock times and the switch as On or Off', async () => {
    const rev = (await getSettings(prisma)).revision
    await updateSettings(prisma, { quietHoursEnd: 450, quietHoursEnabled: false, revision: rev }, owner.username)
    const row = await prisma.marketingAuditLog.findFirstOrThrow({ where: { actor: owner.username, action: 'settings.update' }, orderBy: { id: 'desc' } })
    const view = describeActivity({ ...row, createdAt: row.createdAt.toISOString() } as never)
    const text = JSON.stringify(view)
    assert.match(text, /08:00/)
    assert.match(text, /07:30/)
    assert.match(text, /"Off"|Off/)
    assert.doesNotMatch(text, /\b480\b|\b450\b/)
  })
})
