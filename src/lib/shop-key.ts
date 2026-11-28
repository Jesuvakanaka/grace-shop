// ZP-1120 (MM-15-AC1): which shop this deployment serves. Sessions carry it, and marketing refuses a session made for
// another shop. One shop per database for now: every marketing record, asset, token, job and report in this database
// belongs to this shop. Running a second shop (MM-18) needs its own isolation tests before it can launch.
const SHOP_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/

/** GRACE_SHOP_KEY, or "vyra". An invalid value throws (fails closed) rather than quietly matching anything. */
export function currentShopKey(env: Record<string, string | undefined> = process.env): string {
  const v = env.GRACE_SHOP_KEY
  if (v === undefined || v === '') return 'vyra'
  if (!SHOP_KEY.test(v)) throw new Error('GRACE_SHOP_KEY must be lowercase letters, digits and dashes (at most 40)')
  return v
}
