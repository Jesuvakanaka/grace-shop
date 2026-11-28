// ZP-1120 (MM-15-AC4): secrets and unnecessary personal data never enter model inputs or logs. Server only.
// Every text sent to an AI model goes through redactForModel just before the request, whatever built it: the shop's
// settings, a brief, a product description or a customer's enquiry could all hold a key, an email or a phone number
// typed by mistake. The models never need them: posts use {whatsapp}-style placeholders filled in after.

/** Environment variables whose values are secrets, by name. */
const SECRET_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|_KEY)$|^(DATABASE_URL|DIRECT_URL)$/

const PATTERNS: [RegExp, string][] = [
  // Provider keys and tokens by their shape.
  [/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, '[key removed]'],
  [/\bEAA[A-Za-z0-9]{20,}/g, '[token removed]'], // Meta access tokens
  [/\bya29\.[A-Za-z0-9_-]{20,}/g, '[token removed]'], // Google access tokens
  [/\b1\/\/[A-Za-z0-9_-]{20,}/g, '[token removed]'], // Google refresh tokens
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[token removed]'], // JWTs
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi, '$1 [token removed]'],
  [/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/\S+/gi, '[connection string removed]'],
  // Personal data.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email removed]'],
  [/(?<![\w+])\+\d[\d\s().-]{7,17}\d(?!\w)/g, '[phone removed]'], // international, e.g. +263 77 123 4567
  // Local mobile numbers only (07x, ten digits), never sizes, measurements, item numbers or references:
  // "Chest 090 100 110 cm", "Sizes 032 034 036", "SKU 040 123 456", "Item 0123456789" and "Ref V-0771234567" stay.
  [/(?<![\w.+/-])07[1-9]\d[\s-]?\d{3}[\s-]?\d{3}(?![\w.,/-]?\d)(?![\w-])/g, '[phone removed]'], // 0771 234 567, 0771234567
  [/(?<![\w.+/-])07[1-9][\s-]\d{3}[\s-]\d{4}(?![\w.,/-]?\d)(?![\w-])/g, '[phone removed]'], // 077 123 4567
  // Any number right after a word that says it is a phone number.
  [/\b(phone|tel|telephone|call|whatsapp|cell|mobile)(\s*(?:no\.?|number)?\s*(?:me\s+)?(?:on\s+|at\s+)?[:#]?\s*)(\d[\d\s-]{6,14}\d)(?!\w)/gi, '$1$2[phone removed]'],
]

/** What redactForModel puts in place of a removed detail. A model answer that repeats one is never used. */
export const REMOVED_MARKER = /\[(?:secret|key|token|connection string|email|phone) removed\]/i
export const REMOVED_MARKER_MESSAGE = 'The AI repeated a detail that was hidden from it (a phone number, email address or key), so its answer was not used. Try again.'

/** Throws when a model's answer carries a removal marker, so it never reaches a draft, a listing or advice. */
export function assertNoRemovedMarker(text: string): string {
  if (REMOVED_MARKER.test(text)) throw new Error(REMOVED_MARKER_MESSAGE)
  return text
}

type Env = Record<string, string | undefined>

function secretValues(env: Env): string[] {
  return Object.entries(env)
    .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === 'string' && v.length >= 12)
    .map(([, v]) => v as string)
    .sort((a, b) => b.length - a.length)
}

/** The text with secrets (configured values and known token shapes), email addresses and phone numbers replaced. Pure given env. */
export function redactForModel(text: string, env: Env = process.env): string {
  let out = text
  for (const v of secretValues(env)) out = out.split(v).join('[secret removed]')
  for (const [re, by] of PATTERNS) out = out.replace(re, by)
  return out
}

/** For log lines about model calls: an error message can quote the request. */
export const redactForLog = (v: unknown, env: Env = process.env): string => redactForModel(v instanceof Error ? v.message : String(v), env).slice(0, 500)
