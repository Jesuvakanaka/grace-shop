// ZP-1558: everything a business has here, for its owner to keep or take elsewhere: tables that open in Excel and, when
// asked for, every photo and video. Server only. Never in it: passwords, keys, what the AI costs Vyra, visitors' analytics, and
// people the owner erased. docs/deployment/vyra-export.md
import { Prisma, type PrismaClient } from '@prisma/client'
import { currentBusiness } from '@/lib/business-context'
import { toCsv } from '@/lib/insights/csv'
import { exportContacts } from '@/lib/marketing/privacy'
import { HARARE_OFFSET_MS, storedShopDay } from '@/lib/shop-day'
import type { ImageStorage } from '@/lib/storage/images'
import { imageKeyFromFileName, isValidImageKey } from '@/lib/storage/keys'
import type { VideoStorage } from '@/lib/storage/videos'
import { CONDITIONS, readSpecs, sizeLabel } from '@/lib/storefront-model/specs'
import { readBills, viewOf } from '@/lib/plans/bills'
import { planDay, readPlans } from '@/lib/plans/service'
import { websiteService } from '@/lib/plans/stages'
import { tierOf, tierOn } from '@/lib/plans/tiers'
import { readWebsites } from '@/lib/websites/store'
import type { ZipFile } from '@/lib/zip'

type Cell = string | number | boolean | null | undefined
/** A picture or video to add: its place in the file, and its key in the business's storage. */
export type Media = { name: string; key: string; video?: true }

/** A plain ZIP ends at 4 GB. Stop well before, and say what is left out. */
export const EXPORT_MAX_BYTES = 3_800_000_000

const slug = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
/** The shop's own time, e.g. "2026-12-29 14:05". */
const time = (d: Date | null | undefined): string => (d ? new Date(d.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ') : '')
const word = (s: string | null | undefined): string => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replaceAll('_', ' ') : '')
const keyOf = (url: string | null): string | null => imageKeyFromFileName(url?.startsWith('/api/images/') ? url.slice('/api/images/'.length) : null)

const README = (name: string, made: string, media: boolean) => `${name}
Everything saved in your shop, as it was on ${made} (Zimbabwe time).

The files ending in .csv open in Excel, Google Sheets and other programs. Money is in US dollars.
products.csv          your products, with cost, price and stock
websites.csv          your websites
plan.csv              until when each website is paid
website-products.csv  what each website shows: the name, the price and the address of the page
categories.csv        your categories
sales.csv             every sale. sale-items.csv has the products in each sale, joined by the sale number
refunds.csv           money or goods given back
stock-changes.csv     every change of stock, and why
expenses.csv          what the shop paid for
owed-to-you.csv       customers who owe you. owed-to-you-payments.csv has each credit sale and payment
you-owe.csv           people you owe. you-owe-payments.csv has each purchase and payment
cash-by-day.csv       the cash of each day
day-closings.csv      each closed day
contacts.csv          your customers, and what they agreed to receive
enquiries.csv         questions from customers that you wrote down
reviews.csv           customer reviews
staff.csv             who can sign in. Passwords are never in this file
credits.csv           AI credits bought and used
bills-from-vyra.csv   what Vyra asked you to pay, and what you paid
shop-details.csv      your address, hours, numbers and texts
website-details.csv   the same for each website, where it has its own
${media ? 'photos/               photos and videos, one folder for each product. The folder is named in products.csv\nshop/                 logos and other pictures of your shop\nreviews/              photos customers agreed to show' : 'Photos and videos are not in this file. Choose "With photos and videos" to get them.'}

A phone number or text that starts with + or = has a small ' in front, so that Excel does not take it for a sum.
This file holds private details of your customers. Keep it safe.
`

/** All tables, read at one moment, and the list of pictures and videos that belong to them. */
export async function readBusiness(db: PrismaClient, actor: string, media: boolean, now = new Date()): Promise<{ files: ZipFile[]; media: Media[] }> {
  const business = currentBusiness()
  if (!business) throw new Error('This is only for a server with several businesses.')
  const hosts = business.websites ?? {}
  return db.$transaction(async (tx) => {
    const files: ZipFile[] = [], pictures: Media[] = []
    const text = (name: string, data: string) => files.push({ name, data: Buffer.from(data) })
    const table = (name: string, head: string[], rows: Cell[][]) => text(`${name}.csv`, toCsv(head, rows))
    const byId = { orderBy: { id: 'asc' } } as const

    const websites = await readWebsites(tx, hosts), offers = await tx.websiteOffer.findMany({ orderBy: [{ websiteId: 'asc' }, { productId: 'asc' }] })
    const products = await tx.product.findMany({ ...byId, include: { category: { select: { name: true } }, images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }] }, video: true } })
    const folder = new Map(products.map((p) => [p.id, [String(p.id).padStart(4, '0'), slug(p.publicName ?? p.productName)].filter(Boolean).join('-')]))
    const label = new Map(products.map((p) => [p.id, [p.itemNumber, p.productName] as const]))
    const of = (id: number | null): [string, string] => { const l = id === null ? undefined : label.get(id); return l ? [l[0], l[1]] : ['', ''] }
    const photos = new Map<number, number>()
    for (const p of products) {
      const keys = [...new Set([...p.images.map((i) => i.imageKey), ...offers.filter((o) => o.productId === p.id).flatMap((o) => o.imageKeys), keyOf(p.imageUrl)].filter((k): k is string => isValidImageKey(k)))]
      keys.forEach((key, i) => pictures.push({ name: `photos/${folder.get(p.id)}/${i + 1}.webp`, key }))
      photos.set(p.id, keys.length)
      if (p.video?.videoKey) pictures.push({ name: `photos/${folder.get(p.id)}/video.mp4`, key: p.video.videoKey, video: true })
    }
    table('products', ['Item number', 'Name', 'Name for customers', 'Description', 'Category', 'Price USD', 'Cost USD', 'Wholesale price USD', 'Wholesale from', 'In stock', 'Colours', 'Sizes', 'Fabric', 'Care', 'Brand', 'Model', 'Memory (RAM)', 'Storage', 'Condition', 'Warranty', 'In the box', 'Your notes', 'Added', 'Folder', 'Photos', 'Video'], products.map((p) => {
      const s = readSpecs(p.specs)
      return [p.itemNumber, p.productName, p.publicName, p.publicDescription, p.category?.name, p.sellingPriceUsd, p.unitCostUsd, p.wholesalePriceUsd, p.wholesaleMinQuantity, p.currentQuantity, p.colours, p.sizes, p.fabric, p.care,
        s?.brand, s?.model, s?.ramGb && sizeLabel(s.ramGb), s?.storageGb && sizeLabel(s.storageGb), s?.condition && CONDITIONS[s.condition], s?.warranty, s?.inBox, p.notes, time(p.createdAt), folder.get(p.id), photos.get(p.id), !!p.video?.videoKey]
    }))
    table('websites', ['Website', 'Address', 'Words under the name', 'WhatsApp', 'Sells', 'Design', 'Main colour'], websites.map((w) => [w.name, w.host, w.tagline, w.whatsappNumber, w.sells === 'other' ? 'Other products' : 'Clothes and fashion', word(w.design), w.mainColour]))
    const plans = await readPlans(tx)
    table('plan', ['Website', 'Plan', 'Paid until', 'Free trial', 'You stopped it on'], websites.map((w) => { const p = plans.get(websiteService(w.id)); const tier = p && tierOn(p, planDay()); return [w.name, tier ? tierOf(tier).name : null, p?.paidUntil, p?.trial ?? false, p?.stoppedOn] }))
    table('website-products', ['Website', 'Item number', 'Name shown', 'Price shown USD', 'Shown', 'Page'], websites.flatMap((w) => {
      const page = (id: number) => { const s = products.find((p) => p.id === id)?.slug; return s ? `https://${w.host}/p/${s}` : '' }
      return w.wholeCatalogue
        ? products.filter((p) => p.published).map((p): Cell[] => [w.name, p.itemNumber, p.publicName ?? p.productName, p.priceDisplay === 'SHOW_PRICE' ? p.sellingPriceUsd : 'Ask for price', true, page(p.id)])
        : offers.filter((o) => o.websiteId === w.id).map((o): Cell[] => [w.name, of(o.productId)[0], o.title, o.priceUsd === null ? 'Ask for price' : Number(o.priceUsd), o.live, page(o.productId)])
    }))
    const categories = await tx.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
    table('categories', ['Category', 'Description', 'Shown'], categories.map((c) => [c.name, c.description, c.published]))

    const sales = await tx.sale.findMany({ ...byId, include: { items: byId } })
    table('sales', ['Sale number', 'Date', 'Paid by', 'Customer', 'Phone', 'Total USD', 'Cash USD', 'Credit USD', 'Receipt', 'State', 'Why cancelled', 'Notes', 'Entered by'], sales.map((s) => [s.id, time(s.saleDate), word(s.paymentType), s.customerName, s.customerPhone, s.totalAmount, s.cashAmount, s.creditAmount, s.externalRef, word(s.status), s.cancelReason, s.notes, s.createdBy]))
    table('sale-items', ['Sale number', 'Item number', 'Name', 'Quantity', 'Price each USD', 'Total USD'], sales.flatMap((s) => s.items.map((i): Cell[] => [s.id, ...of(i.productId), i.quantity, i.unitPrice, i.totalAmount])))
    table('refunds', ['Sale number', 'Date', 'Amount USD', 'Pieces back in stock', 'How', 'Why', 'Taken back on', 'Entered by'], (await tx.saleRefund.findMany(byId)).map((r) => [r.saleId, time(r.refundDate), r.amount, r.quantity, word(r.method), r.reason, time(r.voidedAt), r.createdBy]))
    table('stock-changes', ['Date', 'Item number', 'Name', 'What', 'Change', 'Before', 'After', 'Notes', 'Entered by'], (await tx.stockMovement.findMany(byId)).map((m) => [time(m.movementDate), ...of(m.productId), word(m.movementType), m.quantity, m.openingBalance, m.closingBalance, m.notes, m.createdBy]))
    table('expenses', ['Date', 'Kind', 'Description', 'Amount USD', 'Paid by', 'Paid to', 'Notes', 'Entered by'], (await tx.expense.findMany(byId)).map((e) => [time(e.expenseDate), e.category, e.description, e.amount, word(e.paymentMethod), e.paidTo, e.notes, e.createdBy]))

    const debtors = await tx.debtor.findMany({ ...byId, include: { transactions: byId } }), creditors = await tx.creditor.findMany({ ...byId, include: { transactions: byId } })
    table('owed-to-you', ['Number', 'Customer', 'Phone', 'Credit USD', 'Paid USD', 'Still owed USD', 'State', 'Notes'], debtors.map((d) => [d.id, d.customerName, d.phoneNumber, d.totalCreditAmount, d.totalPaid, d.outstandingBalance, word(d.status), d.notes]))
    table('owed-to-you-payments', ['Number', 'Customer', 'Date', 'What', 'Amount USD', 'Notes'], debtors.flatMap((d) => d.transactions.map((t): Cell[] => [d.id, d.customerName, time(t.transactionDate), word(t.transactionType), t.amount, t.notes])))
    table('you-owe', ['Number', 'Name', 'Phone', 'For', 'Amount USD', 'Paid USD', 'Still owed USD', 'Pay by', 'State', 'Notes'], creditors.map((c) => [c.id, c.creditorName, c.phoneNumber, c.description, c.totalAmountOwed, c.totalPaid, c.outstandingBalance, time(c.dueDate).slice(0, 10), word(c.status), c.notes]))
    table('you-owe-payments', ['Number', 'Name', 'Date', 'What', 'Amount USD', 'Notes'], creditors.flatMap((c) => c.transactions.map((t): Cell[] => [c.id, c.creditorName, time(t.transactionDate), word(t.transactionType), t.amount, t.notes])))
    table('cash-by-day', ['Day', 'Opening', 'Cash sales', 'Paid by customers who owed', 'Other cash in', 'Refunds', 'Expenses', 'Paid to people you owe', 'Should be', 'Counted', 'Difference', 'Notes'], (await tx.cashPosition.findMany({ orderBy: { cashDate: 'asc' } })).map((c) => [storedShopDay(c.cashDate), c.openingCash, c.cashSales, c.debtorPaymentsReceived, c.otherCashIn, c.refundsPaid, c.expensesPaid, c.creditorPaymentsMade, c.expectedClosingCash, c.actualCountedCash, c.variance, c.notes]))
    table('day-closings', ['Day', 'Opening', 'Cash sales', 'Credit sales', 'Expenses', 'Refunds', 'Should be', 'Counted', 'Difference', 'Items sold', 'State', 'Closed by', 'Notes'], (await tx.dayClosing.findMany({ orderBy: { closingDate: 'asc' } })).map((c) => [storedShopDay(c.closingDate), c.openingCash, c.totalCashSales, c.totalCreditSales, c.totalExpenses, c.refundsPaid, c.expectedClosingCash, c.actualCountedCash, c.cashVariance, c.totalItemsSold, word(c.status), c.closedBy, c.closingNotes]))

    text('contacts.csv', `\uFEFF${(await exportContacts(tx, actor)).csv}`) // written in the activity log, as its own download is
    table('enquiries', ['Date', 'Customer', 'Phone', 'By', 'Message', 'Products', 'State', 'Sale number'], (await tx.marketingEnquiry.findMany({ ...byId, include: { contact: { select: { name: true, phone: true } } } })).map((e) => [time(e.createdAt), e.contact?.name ?? e.customerName, e.contact?.phone ?? e.customerPhone, word(e.channelKind), e.message, Array.isArray(e.productIds) ? e.productIds.map((id) => of(Number(id))[1]).filter(Boolean).join('; ') : '', word(e.status), e.saleId]))
    const reviews = await tx.review.findMany(byId)
    table('reviews', ['Date', 'Product', 'Stars', 'Stars for the shop', 'Customer', 'Review', 'State', 'Your reply', 'Your private note'], reviews.map((r) => [time(r.createdAt), r.shopOnly ? 'The shop' : of(r.productId)[1], r.stars, r.shopOnly ? r.stars : r.shopStars, r.displayName, r.comment, word(r.status), r.ownerReply, r.privateNote]))
    table('staff', ['Sign-in name', 'Full name', 'Role', 'Can sign in', 'Added'], (await tx.user.findMany({ ...byId, select: { username: true, fullName: true, role: true, active: true, createdAt: true } })).map((u) => [u.username, u.fullName, word(u.role), u.active, time(u.createdAt)]))
    table('credits', ['Date', 'What', 'Credits', 'Set aside', 'Draft'], (await tx.studioEntry.findMany(byId)).map((e) => [time(e.createdAt), word(e.kind), e.available, e.held, e.draftId]))

    table('bills-from-vyra', ['Bill', 'Date', 'What', 'Amount USD', 'State', 'Paid on', 'Payment number'], (await readBills(tx)).flatMap((b) => { const v = viewOf(b, planDay(), false); return v.lines.map((l): Cell[] => [v.number, v.day, l.text, l.cents / 100, word(v.state), v.paid?.day ?? null, v.paid?.reference ?? null]) }))

    const s = await tx.siteSettings.findUnique({ where: { id: 1 } })
    const hoursOf = (stored: unknown): string => (stored && typeof stored === 'object' ? Object.entries(stored as Record<string, { closed?: boolean; open?: string; close?: string } | null>).map(([d, h]) => `${word(d)} ${!h || h.closed ? 'closed' : `${h.open}-${h.close}`}`).join('; ') : '')
    const detail = (d: Partial<NonNullable<typeof s>>): [string, Cell][] => [['WhatsApp', d.whatsappNumber], ['Phone', d.phone], ['Email', d.email], ['Address', d.address], ['Opening hoursOf(d.openingHours)', hoursOf(d.openingHours)], ['Holidays', d.holidayNote], ['Map', d.mapUrl], ['Instagram', d.instagramUrl], ['Facebook', d.facebookUrl], ['TikTok', d.tiktokUrl], ['Google reviews', d.googleReviewUrl], ['About, title', d.aboutHeadline], ['About, text', d.aboutStory], ['Message from a product', d.enquiryTemplate], ['General message', d.generalEnquiryMessage], ['Ways to pay', d.paymentMethods], ['Hours a product is held', d.holdHours]]
    table('shop-details', ['What', 'Your text'], [['Business', business.brand.name], ...detail(s ?? {})])
    // Only what a website has of its own; the rest is the shop's.
    table('website-details', ['Website', 'What', 'Your text'], websites.flatMap((w) => [...detail(Object.assign({}, ...Object.values(w.own))), ['Paying and exchanges', w.terms || null] as [string, Cell]].filter(([, v]) => v).map(([what, v]): Cell[] => [w.name, what, v])))

    const picture = (name: string, key: string | null | undefined) => { if (isValidImageKey(key)) pictures.push({ name: `${name}.webp`, key }) }
    for (const w of websites) { picture(`shop/logo-${slug(w.id)}`, w.logoKey); picture(`shop/about-${slug(w.id)}`, w.own.story?.aboutImageKey) }
    for (const c of categories) picture(`shop/category-${slug(c.slug)}`, c.heroImageKey)
    picture('shop/about', s?.aboutImageKey)
    for (const r of reviews) if (r.photoConsent && r.status === 'APPROVED') picture(`reviews/${r.id}`, r.photoKey)

    files.unshift({ name: 'READ ME.txt', data: Buffer.from(README(business.brand.name, time(now), media).replaceAll('\n', '\r\n')) })
    return { files, media: media ? pictures : [] }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 10_000, timeout: 120_000 })
}

/** The tables, then the pictures one at a time. What could not be added is listed in the file itself, never left out in silence. */
export async function* exportFiles(read: { files: ZipFile[]; media: Media[] }, images: ImageStorage, videos: VideoStorage, max = EXPORT_MAX_BYTES): AsyncGenerator<ZipFile> {
  let size = 0
  for (const f of read.files) { size += f.data.length; yield f }
  const left: Cell[][] = []
  for (const m of read.media) {
    let data: Buffer | null = null
    if (m.video) {
      const stat = await videos.stat(m.key)
      if (stat && size + stat.size > max) { left.push([m.name, 'The file would be too big']); continue }
      if (stat) { const parts: Buffer[] = []; for await (const p of await videos.read(m.key)) parts.push(p as Buffer); data = Buffer.concat(parts) }
    } else {
      const stored = await images.get(m.key)
      if (stored) data = Buffer.from(await new Response(stored.stream).arrayBuffer())
    }
    if (!data) { left.push([m.name, 'Not found']); continue }
    if (size + data.length > max) { left.push([m.name, 'The file would be too big']); continue }
    size += data.length
    yield { name: m.name, data }
  }
  if (left.length) yield { name: 'NOT INCLUDED.csv', data: Buffer.from(toCsv(['Photo or video', 'Why'], left)) }
}
