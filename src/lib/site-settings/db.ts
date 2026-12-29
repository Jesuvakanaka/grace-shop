// ZP-486: reading and writing the single SiteSettings row (server only).
import { currentBrand, currentSite } from '@/lib/business-context'
import { brandTitle, isVyra, type Brand } from '@/lib/brand'
import { Prisma, type PrismaClient, type SiteSettings } from '@prisma/client'
import { EDITABLE_FIELDS, SITE_SETTINGS_DEFAULTS, type SiteSettingsData } from './schema'
import { validateOpeningHours } from './validate'
import { settingsImageKeys } from './dto'
import { readSizeChart } from '@/lib/storefront-model/size-chart'
import type { FeedViewMode } from '@/lib/storefront/feed-view'

export const SITE_SETTINGS_ID = 1

type Db = PrismaClient | Prisma.TransactionClient

/** The editable fields of a row. Stored hours that no longer validate read as "not set". */
export function rowToSiteSettings(row: SiteSettings | null): SiteSettingsData {
  if (!row) return { ...SITE_SETTINGS_DEFAULTS }
  const out = {} as Record<string, unknown>
  for (const f of EDITABLE_FIELDS) out[f] = row[f]
  const hours = row.openingHours === null ? null : validateOpeningHours(row.openingHours)
  out.openingHours = hours && hours.ok ? hours.value : null
  // ZP-513: a stored chart that no longer validates reads as "none".
  out.defaultSizeChart = readSizeChart(row.defaultSizeChart)
  return out as SiteSettingsData
}

/** Current settings; the defaults when the row is missing (the migration seeds it). */
export async function readSiteSettings(db: Db): Promise<SiteSettingsData> {
  return { ...withShopName(await readRow(db), currentBrand()), ...currentSite()?.settings }
}
const readRow = async (db: Db) => rowToSiteSettings(await db.siteSettings.findUnique({ where: { id: SITE_SETTINGS_ID } }))

/** The business's settings as a website with this name shows them, without what is the website's own. */
export const readSettingsAs = async (db: Db, brand: Brand): Promise<SiteSettingsData> => withShopName(await readRow(db), brand)

/**
 * ZP-975: on a server with several businesses, texts still at VYRA's defaults use the shop's own name. Unchanged on a single-shop server.
 */
function withShopName(s: SiteSettingsData, brand: Brand): SiteSettingsData {
  if (isVyra(brand)) return s
  const own: Partial<SiteSettingsData> = {
    enquiryTemplate: `Hi ${brand.name}, I'm interested in {product} ({url})`,
    generalEnquiryMessage: `Hi ${brand.name}, I'd like to ask about your products.`,
    seoTitle: brand.name,
    seoDescription: brandTitle(brand),
  }
  const out: SiteSettingsData = { ...s }
  for (const f of Object.keys(own) as (keyof SiteSettingsData)[]) if (s[f] === SITE_SETTINGS_DEFAULTS[f]) Object.assign(out, { [f]: own[f] })
  return out
}

/** True when `key` is one of the CURRENT settings pictures (settingsImageKeys). Uncached. */
export async function isSettingsImageKey(db: Db, key: string): Promise<boolean> {
  return settingsImageKeys(await readSiteSettings(db)).includes(key)
}

/** The "few left" threshold the storefront uses; the default when the row is missing. */
export async function readFewLeftThreshold(db: Db): Promise<number> {
  const row = await db.siteSettings.findUnique({ where: { id: SITE_SETTINGS_ID }, select: { fewLeftThreshold: true } })
  return row?.fewLeftThreshold ?? SITE_SETTINGS_DEFAULTS.fewLeftThreshold
}

/** ZP-543: the feed view setting; the default (CLEAN) when the row is missing. */
export async function readFeedViewMode(db: Db): Promise<FeedViewMode> {
  const row = await db.siteSettings.findUnique({ where: { id: SITE_SETTINGS_ID }, select: { feedView: true } })
  return row?.feedView ?? SITE_SETTINGS_DEFAULTS.feedView
}

function toColumns(patch: Partial<SiteSettingsData>) {
  const { openingHours, defaultSizeChart, ...rest } = patch
  return {
    ...rest,
    ...(openingHours === undefined
      ? {}
      : { openingHours: openingHours === null ? Prisma.DbNull : (openingHours as Prisma.InputJsonObject) }),
    ...(defaultSizeChart === undefined
      ? {}
      : { defaultSizeChart: defaultSizeChart === null ? Prisma.DbNull : (defaultSizeChart as Prisma.InputJsonArray) }),
  }
}

/**
 * Apply an already validated partial update (validateSiteSettingsInput) and
 * return the full settings. Creates the row from the defaults if it is missing.
 */
export async function updateSiteSettings(
  db: Db,
  patch: Partial<SiteSettingsData>,
  updatedBy: string,
): Promise<SiteSettingsData> {
  const data = { ...toColumns(patch), updatedBy }
  const row = await db.siteSettings.upsert({
    where: { id: SITE_SETTINGS_ID },
    create: { id: SITE_SETTINGS_ID, ...data },
    update: data,
  })
  return rowToSiteSettings(row)
}
