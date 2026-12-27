// ZP-975: Next's data cache, kept apart per business and per website. A tag covers the whole business, so a save in the
// back office refreshes every one of its websites. On a single-shop server these are unstable_cache and
// revalidateTag exactly as before. Server only.
import { revalidateTag, unstable_cache } from 'next/cache'
import { businessScope, multiBusiness, siteScope } from './business-context'

type Options = { tags?: string[]; revalidate?: number | false }

export function businessCache<A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[], options: Options): (...args: A) => Promise<R> {
  if (!multiBusiness()) return unstable_cache(fn, keyParts, options)
  const perBusiness = new Map<string, (...args: A) => Promise<R>>()
  return (...args) => {
    const scope = siteScope()
    let cached = perBusiness.get(scope)
    if (!cached) {
      cached = unstable_cache(fn, [scope, ...keyParts], { ...options, tags: options.tags?.map((t) => businessScope() + t) })
      perBusiness.set(scope, cached)
    }
    return cached(...args)
  }
}

export function expireBusinessTag(tag: string, profile: { expire: number }): void {
  revalidateTag(businessScope() + tag, profile)
}
