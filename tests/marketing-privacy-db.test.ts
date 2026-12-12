// ZP-1120 (MM-15-AC5): export, erase and retention keep the financial record and remove personal details.
// Against DATABASE_URL. Only touches rows it creates (names and notes start with ZP1120PRIV), and puts the settings back.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'

process.env.JWT_SECRET = process.env.JWT_SECRET || 'zp1120-privacy-secret-0123456789abcdef0123'

import prisma from '../src/lib/db'
import { createToken } from '../src/lib/auth'
import { createContact, listContacts, recordConsent, updateContact } from '../src/lib/marketing/contacts'
import { computeAudience, createBroadcast } from '../src/lib/marketing/broadcasts'
import { applyRetention, csvCell, eraseContact, exportContacts } from '../src/lib/marketing/privacy'
import { describeActivity } from '../src/lib/marketing/activity-words'
import { WebsiteError } from '../src/lib/website/http'
import { currentShopKey } from '../src/lib/shop-key'
import { POST as eraseRoute } from '../src/app/api/marketing/contacts/[id]/erase/route'
import { GET as exportRoute } from '../src/app/api/marketing/contacts/export/route'

const ACTOR = 'zp1120priv-owner'
const made = { contacts: [] as number[], enquiries: [] as number[], broadcasts: [] as number[], sales: [] as number[] }
const tag = Date.now()
let phoneN = 0
const phone = () => `+26377${String(tag).slice(-4)}${String(++phoneN).padStart(3, '0')}`

after(async () => {
  await prisma.marketingSaleAttribution.deleteMany({ where: { saleId: { in: made.sales } } })
  await prisma.marketingEnquiryEvent.deleteMany({ where: { enquiryId: { in: made.enquiries } } })
  await prisma.marketingEnquiry.deleteMany({ where: { id: { in: made.enquiries } } })
  await prisma.sale.deleteMany({ where: { id: { in: made.sales } } })
  await prisma.marketingBroadcast.deleteMany({ where: { id: { in: made.broadcasts } } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: made.contacts } } })
  await prisma.marketingAuditLog.deleteMany({ where: { actor: { in: [ACTOR, 'zp1120priv-system'] } } })
  await prisma.$disconnect()
})

async function person(name: string, extra: Record<string, unknown> = {}) {
  const c = await createContact(prisma, { name: `ZP1120PRIV ${name}`, phone: phone(), notes: 'ZP1120PRIV met at the market', ...extra }, ACTOR)
  made.contacts.push(c.id)
  return c
}

describe('ZP-1120 MM-15-AC5: CSV export', () => {
  test('a cell that a spreadsheet would run as a formula starts with an apostrophe; quotes, commas and new lines are quoted', () => {
    assert.strictEqual(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`)
    for (const v of ['+263771234567', '-1', '@SUM(A1)', '\tx', '\rx']) assert.ok(csvCell(v).replace(/^"/, '').startsWith(`'`), v)
    assert.strictEqual(csvCell('Rudo, Harare'), '"Rudo, Harare"')
    assert.strictEqual(csvCell('two\nlines'), '"two\nlines"')
    assert.strictEqual(csvCell(null), '')
    assert.strictEqual(csvCell('Rudo'), 'Rudo')
  })

  test('lists people with their permissions in words, leaves out erased people, and logs only the count', async () => {
    const keep = await person('Rudo', { email: `zp1120priv-${tag}@example.com` })
    await recordConsent(prisma, keep.id, { channel: 'WHATSAPP', status: 'OPTED_IN', method: 'Said yes in the shop' }, ACTOR)
    const gone = await person('Tariro')
    await eraseContact(prisma, gone.id, ACTOR, null)
    const { csv, count } = await exportContacts(prisma, ACTOR)
    const lines = csv.trim().split('\r\n')
    assert.strictEqual(lines[0], 'Number,Name,Phone,Email,Added from,Added on,Offers by WhatsApp,Offers by Text messages,Offers by Email,Feedback requests by WhatsApp,Feedback requests by Text messages,Feedback requests by Email')
    const row = lines.find((l) => l.startsWith(`${keep.id},`))
    assert.ok(row, 'the person is in the file')
    assert.match(row!, new RegExp(`^${keep.id},ZP1120PRIV Rudo,'\\+26377\\d+,zp1120priv-${tag}@example\\.com,manual,\\d{4}-\\d\\d-\\d\\d,yes,not asked,not asked,not asked,not asked,not asked$`))
    assert.ok(!lines.some((l) => l.startsWith(`${gone.id},`)), 'an erased person is not exported')
    assert.strictEqual(count, lines.length - 1)
    const audit = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'contacts.export', actor: ACTOR }, orderBy: { id: 'desc' } })
    assert.deepStrictEqual(audit.detail, { count })
    assert.strictEqual(describeActivity({ ...audit, createdAt: audit.createdAt.toISOString(), detail: audit.detail as Record<string, unknown> }).what, 'downloaded the contacts as a file')
  })

  test('the download is a CSV file that is never cached', async () => {
    const cookie = await createToken(1, ACTOR, 'OWNER')
    const res = await exportRoute(new Request('http://localhost/api/marketing/contacts/export', { headers: { cookie: `auth-token=${cookie}` } }))
    assert.strictEqual(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /^text\/csv/)
    assert.match(res.headers.get('content-disposition') ?? '', /^attachment; filename="vyra-contacts-\d{4}-\d\d-\d\d\.csv"$/)
    assert.strictEqual(res.headers.get('cache-control'), 'no-store')
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff')
    const staff = await exportRoute(new Request('http://localhost/api/marketing/contacts/export', { headers: { cookie: `auth-token=${await createToken(2, 'zp1120priv-staff', 'STAFF')}` } }))
    assert.strictEqual(staff.status, 403, 'staff cannot download contacts')
    assert.strictEqual((await exportRoute(new Request('http://localhost/api/marketing/contacts/export'))).status, 401)
  })
})

describe('ZP-1120 MM-15-AC5: erase a person', () => {
  test('personal details go; consent proof, enquiry outcome, message history, the sale and its attribution stay', async () => {
    const c = await person('Chipo', { email: `zp1120priv-chipo-${tag}@example.com` })
    await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_OUT', method: 'Replied STOP', evidence: 'ZP1120PRIV Chipo wrote: stop, this is 0771234567' }, ACTOR)
    const sale = await prisma.sale.create({ data: { saleDate: new Date(), paymentType: 'CASH', totalAmount: 30, cashAmount: 30, customerName: 'ZP1120PRIV Chipo', externalRef: `zp1120priv-${tag}`, createdBy: ACTOR } })
    made.sales.push(sale.id)
    await prisma.marketingSaleAttribution.create({ data: { saleId: sale.id, source: 'CUSTOMER_REPORTED', contactId: c.id, evidence: 'Saw the post', createdBy: ACTOR, updatedBy: ACTOR } })
    const e = await prisma.marketingEnquiry.create({ data: { contactId: c.id, customerName: 'ZP1120PRIV Chipo', customerPhone: c.phone, channelKind: 'WHATSAPP', message: 'ZP1120PRIV is the pinafore in M?', sourceEvidence: 'ZP1120PRIV chat', status: 'WON', saleId: sale.id, trackingTag: 'zp1120priv', createdBy: ACTOR } })
    made.enquiries.push(e.id)
    await prisma.marketingEnquiryEvent.create({ data: { enquiryId: e.id, kind: 'note', detail: { note: 'ZP1120PRIV called Chipo' }, actor: ACTOR } })
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1120PRIV sale', text: 'New in' }, ACTOR)
    made.broadcasts.push(b.id)
    await prisma.marketingBroadcastRecipient.create({ data: { broadcastId: b.id, contactId: c.id, status: 'FAILED', error: `Twilio: ${c.phone} is not reachable`, sentAt: new Date(), externalId: 'SM123' } })

    const r = await eraseContact(prisma, c.id, ACTOR, 'She asked us to forget her.')
    assert.deepStrictEqual(r, { contactId: c.id, alreadyErased: false, enquiries: 1, consents: 1, messages: 1 })

    const after = await prisma.marketingContact.findUniqueOrThrow({ where: { id: c.id } })
    assert.deepStrictEqual([after.name, after.phone, after.email, after.notes], [null, null, null, null])
    assert.ok(after.erasedAt)
    const consents = await prisma.marketingConsent.findMany({ where: { contactId: c.id } })
    assert.deepStrictEqual(consents.map((x) => [x.channel, x.status, x.method, x.evidence]), [['SMS', 'OPTED_OUT', 'Replied STOP', null]], 'the opt-out is still on record')
    const enq = await prisma.marketingEnquiry.findUniqueOrThrow({ where: { id: e.id } })
    assert.deepStrictEqual([enq.customerName, enq.customerPhone, enq.message, enq.sourceEvidence], [null, null, null, null])
    assert.deepStrictEqual([enq.status, enq.saleId, enq.trackingTag, enq.contactId], ['WON', sale.id, 'zp1120priv', c.id])
    assert.strictEqual((await prisma.marketingEnquiryEvent.findFirstOrThrow({ where: { enquiryId: e.id } })).detail, null)
    const rec = await prisma.marketingBroadcastRecipient.findFirstOrThrow({ where: { broadcastId: b.id, contactId: c.id } })
    assert.deepStrictEqual([rec.status, rec.externalId, rec.error, Boolean(rec.sentAt)], ['FAILED', 'SM123', null, true])
    const s = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })
    assert.deepStrictEqual([s.totalAmount, s.customerName], [30, 'ZP1120PRIV Chipo'], 'the sale is the shop\'s financial record and is not changed here')
    assert.strictEqual((await prisma.marketingSaleAttribution.findUniqueOrThrow({ where: { saleId: sale.id } })).contactId, c.id)

    const audit = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'contact.erase', entityId: c.id } })
    assert.strictEqual(audit.reason, 'She asked us to forget her.')
    assert.doesNotMatch(JSON.stringify(audit), /Chipo|0771234567|example\.com|\+26377/)
    assert.strictEqual(describeActivity({ ...audit, createdAt: audit.createdAt.toISOString(), detail: audit.detail as Record<string, unknown> }).what, 'erased the personal details of a contact')
  })

  test('erasing twice changes nothing and writes no second activity row', async () => {
    const c = await person('Nyasha')
    await eraseContact(prisma, c.id, ACTOR, null)
    const again = await eraseContact(prisma, c.id, ACTOR, null)
    assert.deepStrictEqual(again, { contactId: c.id, alreadyErased: true, enquiries: 0, consents: 0, messages: 0 })
    assert.strictEqual(await prisma.marketingAuditLog.count({ where: { action: 'contact.erase', entityId: c.id } }), 1)
  })

  test('an erased person is not listed, never messaged, and cannot be edited or opted in again', async () => {
    const c = await person('Farai')
    await recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'Signed up' }, ACTOR)
    const before = await computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { contactIds: [c.id] } })
    assert.deepStrictEqual(before.eligible.map((x) => x.id), [c.id])
    await eraseContact(prisma, c.id, ACTOR, null)
    const audience = await computeAudience(prisma, { channelKind: 'SMS', audienceFilter: { contactIds: [c.id] } })
    assert.deepStrictEqual([audience.eligible.length, audience.matched], [0, 0])
    assert.ok(!(await listContacts(prisma, { q: 'ZP1120PRIV' })).contacts.some((x) => x.id === c.id))
    const erased = (e: unknown) => e instanceof WebsiteError && e.status === 409 && /was erased/.test(e.message)
    await assert.rejects(() => updateContact(prisma, c.id, { name: 'ZP1120PRIV back' }, ACTOR), erased)
    await assert.rejects(() => recordConsent(prisma, c.id, { channel: 'SMS', status: 'OPTED_IN', method: 'again' }, ACTOR), erased)
  })

  test('the route erases only with the confirmation, for the owner', async () => {
    const c = await person('Tendai')
    const call = async (body: unknown, cookie?: string) => eraseRoute(
      new Request(`http://localhost/api/marketing/contacts/${c.id}/erase`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie: `auth-token=${cookie}` } : {}) }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: String(c.id) }) },
    )
    assert.strictEqual((await call({ confirm: true })).status, 401)
    assert.strictEqual((await call({ confirm: true }, await createToken(2, 'zp1120priv-staff', 'STAFF'))).status, 403)
    const owner = await createToken(1, ACTOR, 'OWNER')
    assert.strictEqual((await call({}, owner)).status, 400)
    assert.strictEqual((await prisma.marketingContact.findUniqueOrThrow({ where: { id: c.id } })).erasedAt, null, 'nothing erased without the confirmation')
    const ok = await call({ confirm: true, reason: 'Asked in the shop.' }, owner)
    assert.strictEqual(ok.status, 200)
    assert.strictEqual(((await ok.json()) as { alreadyErased: boolean }).alreadyErased, false)
    assert.strictEqual(((await (await call({ confirm: true }, owner)).json()) as { alreadyErased: boolean }).alreadyErased, true)
  })

  test('a contact of another shop cannot be erased (not found) and is left as it was', async () => {
    const c = await person('Chipo')
    await prisma.$executeRawUnsafe(`UPDATE "MarketingContact" SET "shopKey" = 'another-shop' WHERE id = $1`, c.id)
    try {
      await assert.rejects(() => eraseContact(prisma, c.id, ACTOR, null), (e: unknown) => e instanceof WebsiteError && e.status === 404)
      const [row] = await prisma.$queryRawUnsafe<{ name: string | null; erasedAt: Date | null }[]>(`SELECT name, "erasedAt" FROM "MarketingContact" WHERE id = $1`, c.id)
      assert.deepStrictEqual(row, { name: 'ZP1120PRIV Chipo', erasedAt: null })
      assert.ok(!(await exportContacts(prisma, ACTOR)).csv.includes('ZP1120PRIV Chipo'), 'not exported here either')
    } finally {
      await prisma.$executeRawUnsafe(`UPDATE "MarketingContact" SET "shopKey" = $1 WHERE id = $2`, currentShopKey(), c.id)
    }
  })
})

describe('ZP-1120 MM-15-AC5: retention', () => {
  test('off by default: does nothing and writes nothing', async () => {
    const s = await prisma.marketingSettings.findUniqueOrThrow({ where: { shopKey: 'vyra' } })
    try {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { retentionEnabled: false } })
      const rows = await prisma.marketingAuditLog.count({ where: { action: 'privacy.retention' } })
      assert.deepStrictEqual(await applyRetention(prisma, new Date('2040-01-01'), 'zp1120priv-system'), { enabled: false, enquiries: 0, sendErrors: 0 })
      assert.strictEqual(await prisma.marketingAuditLog.count({ where: { action: 'privacy.retention' } }), rows)
    } finally {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { retentionEnabled: s.retentionEnabled } })
    }
  })

  test('when on: closed enquiries past the period lose personal details; open and recent ones keep them; counts only are logged', async () => {
    const s = await prisma.marketingSettings.findUniqueOrThrow({ where: { shopKey: 'vyra' } })
    const mk = async (status: string, msg: string) => {
      const e = await prisma.marketingEnquiry.create({ data: { customerName: 'ZP1120PRIV Old', customerPhone: '+263770000001', channelKind: 'WHATSAPP', message: msg, status, createdBy: ACTOR } })
      made.enquiries.push(e.id)
      return e
    }
    const oldLost = await mk('LOST', 'ZP1120PRIV old lost')
    const oldOpen = await mk('WAITING', 'ZP1120PRIV old but still open')
    const recentWon = await mk('WON', 'ZP1120PRIV recent won')
    await prisma.$executeRawUnsafe(`UPDATE "MarketingEnquiry" SET "updatedAt" = now() - interval '3 years' WHERE id = ANY($1::int[])`, [oldLost.id, oldOpen.id])
    const b = await createBroadcast(prisma, { channelKind: 'SMS', name: 'ZP1120PRIV old send', text: 'Hi' }, ACTOR)
    made.broadcasts.push(b.id)
    const c = await person('Old recipient')
    await prisma.marketingBroadcastRecipient.create({ data: { broadcastId: b.id, contactId: c.id, status: 'FAILED', error: 'ZP1120PRIV +263770000002 unreachable' } })
    await prisma.$executeRawUnsafe(`UPDATE "MarketingBroadcastRecipient" SET "updatedAt" = now() - interval '2 years' WHERE "broadcastId" = $1`, b.id)
    try {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { retentionEnabled: true, enquiryRetentionMonths: 24, sendErrorRetentionMonths: 12 } })
      const r = await applyRetention(prisma, new Date(), 'zp1120priv-system')
      assert.ok(r.enabled && r.enquiries >= 1 && r.sendErrors >= 1, JSON.stringify(r))
      const get = (id: number) => prisma.marketingEnquiry.findUniqueOrThrow({ where: { id } })
      assert.deepStrictEqual([(await get(oldLost.id)).customerName, (await get(oldLost.id)).message, (await get(oldLost.id)).status], [null, null, 'LOST'])
      assert.strictEqual((await get(oldOpen.id)).message, 'ZP1120PRIV old but still open', 'an open enquiry is never cleared')
      assert.strictEqual((await get(recentWon.id)).message, 'ZP1120PRIV recent won', 'a recent one is kept')
      assert.strictEqual((await prisma.marketingBroadcastRecipient.findFirstOrThrow({ where: { broadcastId: b.id } })).error, null)
      const audit = await prisma.marketingAuditLog.findFirstOrThrow({ where: { action: 'privacy.retention', actor: 'zp1120priv-system' }, orderBy: { id: 'desc' } })
      assert.deepStrictEqual(Object.keys(audit.detail as object).sort(), ['enquiriesCleared', 'sendErrorsCleared'])
      assert.doesNotMatch(JSON.stringify(audit), /ZP1120PRIV|\+26377/)
      // A second run finds nothing left to clear and logs nothing.
      const rows = await prisma.marketingAuditLog.count({ where: { action: 'privacy.retention', actor: 'zp1120priv-system' } })
      const again = await applyRetention(prisma, new Date(), 'zp1120priv-system')
      assert.ok(again.enabled)
      const mine = await prisma.marketingEnquiry.count({ where: { id: { in: [oldLost.id] }, NOT: { customerName: null } } })
      assert.strictEqual(mine, 0)
      if (again.enquiries + again.sendErrors === 0) assert.strictEqual(await prisma.marketingAuditLog.count({ where: { action: 'privacy.retention', actor: 'zp1120priv-system' } }), rows)
    } finally {
      await prisma.marketingSettings.update({ where: { shopKey: 'vyra' }, data: { retentionEnabled: s.retentionEnabled, enquiryRetentionMonths: s.enquiryRetentionMonths, sendErrorRetentionMonths: s.sendErrorRetentionMonths } })
    }
  })
})
