// ZP-975: which photos and videos a saved database names, as full storage keys. Pure, so that it is tested without a database
// (tests/backup-references.test.ts). Used by server/backup.ts when saving and when bringing back.
import { isValidImageKey } from '../src/lib/storage/keys'
import { isValidPosterKey, isValidVideoKey } from '../src/lib/storage/video-keys'

const isKey = (k: string) => isValidImageKey(k) || isValidVideoKey(k) || isValidPosterKey(k)
/** Each way the saved database can name a photo or video: the key itself, or the address the shop's pages use. */
const REFERENCE = /(products\/|videos\/|\/api\/images\/|\/api\/videos\/(?:public\/)?)([a-f0-9]{32}\.(?:webp|mp4))(?![A-Za-z0-9])/g
/** /api/images/<name> is products/<name>; /api/videos/<name> and /api/videos/public/<name> are videos/<name>. */
const FOLDER: Record<string, string> = { 'products/': 'products/', 'videos/': 'videos/', '/api/images/': 'products/', '/api/videos/': 'videos/', '/api/videos/public/': 'videos/' }

/** The storage keys (folder and name) one line of text names. The same name in another folder is another file. */
export function keysIn(line: string): string[] {
  return [...line.matchAll(REFERENCE)].map(([, how, name]) => `${FOLDER[how]}${name}`).filter(isKey)
}

/** Every key the lines of a pg_dump file name, sorted, each once. The Analytics tables are left out: what is in them was sent by
 *  visitors' browsers and is history, not something a page shows. A name with no folder or address in front is not a reference.
 *  It goes by the text, so text an owner typed that looks like a reference counts as one: that can refuse a restore, never pass one. */
export async function keysInDump(lines: AsyncIterable<string> | Iterable<string>): Promise<string[]> {
  const keys = new Set<string>()
  let visitors = false
  for await (const line of lines) {
    const table = /^COPY public\."?([A-Za-z0-9_]+)"? \(/.exec(line)
    if (table) { visitors = table[1].startsWith('Analytics'); continue }
    if (line === '\\.') { visitors = false; continue }
    if (!visitors) for (const key of keysIn(line)) keys.add(key)
  }
  return [...keys].sort()
}

/** The named keys that are in none of the given places. Key against key: a file of the same name in another folder does not count. */
export function notThere(named: readonly string[], ...places: Array<Iterable<string>>): string[] {
  const have = new Set<string>(); for (const place of places) for (const key of place) have.add(key)
  return named.filter((key) => !have.has(key))
}
