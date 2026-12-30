// ZP-1623: the written record of every second look, in the business's own database, and what the owner has to look at before
// using the work. Server only, and only where credits pay for it. A row is never edited: a new look is a new row.
import { createHash } from 'node:crypto'
import type { CaptureDraft, Prisma, PrismaClient } from '@prisma/client'
import { parseListingDraft, type ListingDraft } from '@/lib/ai/listing'
import { refusing, verdictOf, type CheckShown, type Finding, type Verdict } from './check'
import type { Unit } from './prices'

type Db = PrismaClient | Prisma.TransactionClient
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')
/** The same words give the same number, whatever order the database keeps them in. An edited description is the owner's own. */
const words = (l: ListingDraft): string => JSON.stringify([l.publicName, l.description, l.colours, l.sizes, l.fabric, l.care, l.altText, l.details])
export const outputOf = (made: Buffer | ListingDraft): string => sha(Buffer.isBuffer(made) ? made : words(made))
export const listingKey = (l: ListingDraft): string => `listing:${outputOf(l).slice(0, 32)}`

/** Which photos, note and list of details the work was compared with. Any change gives another number. */
export const referencesOf = (d: Pick<CaptureDraft, 'referenceKeys' | 'notes' | 'audience' | 'subject'>, details: string[]): string =>
  sha(JSON.stringify([d.referenceKeys, d.notes, d.audience, d.subject, details])).slice(0, 16)

export type CheckRow = { draftId: number; unit: Unit; output: string; savedAs: string | null; references: string; maker: string; makerVersion: string; evaluator: string; evaluatorVersion: string; findings: Finding[] }
export async function writeCheck(db: Db, { findings, ...row }: CheckRow): Promise<Verdict> {
  const verdict = verdictOf(findings)
  await db.studioCheck.create({ data: { ...row, savedAs: verdict === 'REJECTED' && row.evaluator !== OWNER ? null : row.savedAs, verdict, findings: findings as unknown as Prisma.InputJsonValue } })
  return verdict
}
export const OWNER = 'owner'

/** What the last tries of a part were refused for, in a row; a kept one ends the row. */
export async function refusedBefore(db: Db, draftId: number, unit: Unit): Promise<{ times: number; notes: string[] }> {
  const rows = await db.studioCheck.findMany({ where: { draftId, unit, evaluator: { not: OWNER } }, orderBy: { id: 'desc' }, take: 6 })
  const row = rows.slice(0, rows.findIndex((r) => r.verdict !== 'REJECTED') === -1 ? undefined : rows.findIndex((r) => r.verdict !== 'REJECTED'))
  return { times: row.length, notes: [...new Set(row.flatMap((r) => (r.findings as unknown as Finding[]).filter(refusing).map((f) => f.note)))].slice(0, 6) }
}
/** The very same file came back, for this part or another of the draft. */
export const seenBefore = async (db: Db, draftId: number, output: string): Promise<boolean> => (await db.studioCheck.count({ where: { draftId, output } })) > 0

/** What each part is kept as now. */
export function keptParts(d: Pick<CaptureDraft, 'listing' | 'generatedKeys' | 'imageMode'>): { unit: Unit; savedAs: string }[] {
  return [
    ...(d.listing ? [{ unit: 'listing' as const, savedAs: listingKey(parseListingDraft(d.listing, [])) }] : []),
    ...(d.imageMode === 'AI' ? d.generatedKeys.slice(0, 3).flatMap((savedAs, i) => (savedAs ? [{ unit: `photo-${i}` as Unit, savedAs }] : [])) : []),
  ]
}
async function rowsOf(db: Db, d: Pick<CaptureDraft, 'id' | 'listing' | 'generatedKeys' | 'imageMode'>) {
  const parts = keptParts(d)
  if (!parts.length) return []
  const rows = await db.studioCheck.findMany({ where: { draftId: d.id, savedAs: { in: parts.map((p) => p.savedAs) }, evaluator: { not: OWNER } }, orderBy: { id: 'desc' } })
  return parts.flatMap((p) => rows.find((r) => r.unit === p.unit && r.savedAs === p.savedAs) ?? [])
}
/** For the owner's screen. A part made before there were checks, or words the owner has changed since, are not in it. */
export async function shownChecks(db: Db, d: Pick<CaptureDraft, 'id' | 'listing' | 'generatedKeys' | 'imageMode'>): Promise<Record<string, CheckShown>> {
  return Object.fromEntries((await rowsOf(db, d)).map((r) => [r.unit, { verdict: r.verdict as Verdict, notes: (r.findings as unknown as Finding[]).map((f) => f.note) }]))
}
/** The owner's own judgement, kept next to the machine's: used as it is, or wrong. */
export async function ownerSaid(db: Db, d: CaptureDraft, wrong?: Unit): Promise<void> {
  for (const r of (await rowsOf(db, d)).filter((x) => !wrong || x.unit === wrong)) {
    await writeCheck(db, { draftId: r.draftId, unit: r.unit as Unit, output: r.output, savedAs: r.savedAs, references: r.references, maker: r.maker, makerVersion: r.makerVersion, evaluator: OWNER, evaluatorVersion: '-', findings: wrong ? [{ code: 'owner', sure: true, note: 'The owner said that this is wrong.' }] : [] })
  }
}

export type Quality = {
  looked: number; passed: number; look: number; refused: number
  /** How often each thing was found. */
  codes: Record<string, number>
  /** Judged by the owner too. missed: passed, and the owner said it was wrong. alarms: marked to look at, and used as it was. */
  judged: number; missed: number; alarms: number
  /** Made and looked at by the same model. */
  sameModel: number
}
/** `by` splits the numbers, for example by the version of the instructions. */
export async function readQuality(db: Db, from: Date, to: Date): Promise<Record<string, Quality>> {
  const rows = await db.studioCheck.findMany({ where: { createdAt: { gte: from, lt: to } }, orderBy: { id: 'asc' } })
  // The owner can judge after the end of the month.
  const said = await db.studioCheck.findMany({ where: { evaluator: OWNER, draftId: { in: [...new Set(rows.map((r) => r.draftId))] } }, orderBy: { id: 'asc' } })
  const verdicts = new Map(said.map((s) => [`${s.draftId} ${s.unit} ${s.savedAs}`, s.verdict]))
  const out: Record<string, Quality> = {}
  for (const r of rows.filter((x) => x.evaluator !== OWNER)) {
    const q = (out[`${r.makerVersion}, ${r.evaluatorVersion}`] ??= { looked: 0, passed: 0, look: 0, refused: 0, codes: {}, judged: 0, missed: 0, alarms: 0, sameModel: 0 })
    q.looked++
    q[r.verdict === 'PASSED' ? 'passed' : r.verdict === 'LOOK' ? 'look' : 'refused']++
    if (r.evaluator === r.maker) q.sameModel++
    for (const f of r.findings as unknown as Finding[]) q.codes[f.code] = (q.codes[f.code] ?? 0) + 1
    const owner = r.savedAs ? verdicts.get(`${r.draftId} ${r.unit} ${r.savedAs}`) : undefined
    if (!owner) continue
    q.judged++
    if (r.verdict === 'PASSED' && owner === 'REJECTED') q.missed++
    if (r.verdict === 'LOOK' && owner === 'PASSED') q.alarms++
  }
  return out
}
