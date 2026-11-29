// ZP-1120 (MM-15-AC2): the demo-data report finds demo results and demo records, lists record numbers only, and
// changes nothing. Against DATABASE_URL; its own rows are removed after.
import { describe, test, after } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import prisma from '../src/lib/db'
import { demoDataReport } from '../src/lib/marketing/demo-check'

const tag = Date.now()
const made = { content: 0, posts: [] as number[], metrics: [] as number[], contacts: [] as number[] }

after(async () => {
  await prisma.marketingMetric.deleteMany({ where: { id: { in: made.metrics } } })
  await prisma.marketingPost.deleteMany({ where: { id: { in: made.posts } } })
  if (made.content) await prisma.marketingContent.deleteMany({ where: { id: made.content } })
  await prisma.marketingContact.deleteMany({ where: { id: { in: made.contacts } } })
  await prisma.$disconnect()
})

describe('ZP-1120 MM-15-AC2: demo data report', () => {
  test('finds platform numbers on a post no platform knew, and records made by a demo account; names nobody; changes nothing', async () => {
    made.content = (await prisma.marketingContent.create({ data: { title: `ZP1120DEMO content ${tag}`, createdBy: 'zp1120demo-owner' } })).id
    const never = await prisma.marketingPost.create({ data: { contentId: made.content, channelKind: 'INSTAGRAM', text: 'x', trackingTag: `${tag}n`, status: 'DRAFT' } })
    const real = await prisma.marketingPost.create({ data: { contentId: made.content, channelKind: 'INSTAGRAM', text: 'x', trackingTag: `${tag}r`, status: 'PUBLISHED', externalId: `ig-${tag}` } })
    made.posts.push(never.id, real.id)
    const fake = await prisma.marketingMetric.create({ data: { entity: 'POST', entityId: never.id, day: new Date('2033-02-01'), reach: 500, clicks: 12 } })
    const visitsOnly = await prisma.marketingMetric.create({ data: { entity: 'POST', entityId: never.id, day: new Date('2033-02-02'), visits: 3, enquiries: 1 } })
    const fromPlatform = await prisma.marketingMetric.create({ data: { entity: 'POST', entityId: real.id, day: new Date('2033-02-01'), reach: 800 } })
    made.metrics.push(fake.id, visitsOnly.id, fromPlatform.id)
    const demoNamed = await prisma.marketingContact.create({ data: { name: 'Demo Customer Z', phone: `+26377${String(tag).slice(-7)}`, source: 'MANUAL', createdBy: 'zp1120demo-owner' } })
    made.contacts.push(demoNamed.id)

    const before = await Promise.all([prisma.marketingMetric.count(), prisma.marketingPost.count(), prisma.marketingContact.count(), prisma.marketingAuditLog.count()])
    const r = await demoDataReport(prisma, { GRACE_ENV: 'production' })
    const after_ = await Promise.all([prisma.marketingMetric.count(), prisma.marketingPost.count(), prisma.marketingContact.count(), prisma.marketingAuditLog.count()])
    assert.deepStrictEqual(after_, before, 'the report changed nothing')

    assert.strictEqual(r.server, 'the live shop')
    assert.strictEqual(r.clean, false)
    const find = (what: string) => r.findings.find((f) => f.what === what)
    const numbers = find('platform results on a post that was never published to a platform')
    assert.ok(numbers?.ids.includes(fake.id), 'reach and clicks on an unpublished post are flagged')
    assert.ok(!numbers?.ids.includes(visitsOnly.id), 'website visits and enquiries are real even without a platform post')
    assert.ok(!numbers?.ids.includes(fromPlatform.id), 'numbers on a published post are not flagged')
    assert.ok(find('content made by a demo or test account')?.ids.includes(made.content))
    assert.ok(find('contacts added by a demo or test account')?.ids.includes(demoNamed.id))
    assert.ok(find('contacts named as a demo')?.ids.includes(demoNamed.id))
    assert.ok(!JSON.stringify(r).includes('Demo Customer Z') && !JSON.stringify(r).includes(demoNamed.phone!), 'record numbers only, no names or phones')
  })

  test('the report and its script only read: no create, update, delete, upsert or raw SQL', () => {
    for (const f of ['src/lib/marketing/demo-check.ts', 'scripts/marketing-demo-check.ts']) {
      const src = readFileSync(join(process.cwd(), f), 'utf8')
      assert.ok(!/\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\$execute|\$queryRaw|writeAudit/.test(src), `${f} only reads`)
    }
  })
})
