// VYRA Marketing hub: who the shop is, as every AI prompt says it. Pure.
export const SHOP_NAME = 'VYRA'
export interface ShopIdentity {
  name: string
  /** The owner's own line from Marketing > Settings, or '' when they have not written one. Never a default. */
  description: string
}
export interface ShopPolicies {
  delivery?: string | null
  returns?: string | null
  ordering?: string | null
}

export function shopIdentity(settings?: { shopDescription?: string | null } | null): ShopIdentity {
  const d = settings?.shopDescription?.trim().replace(/\.+$/, '')
  return { name: SHOP_NAME, description: d || '' }
}

/**
 * How every prompt names the shop: "VYRA, <the owner's line> in <market>". With no line, only the name
 * (and the market when set), so no prompt claims a kind of shop the owner never said (ZP-1129 lesson L7). Pure.
 */
export function shopLine(shop: ShopIdentity, market?: string | null): string {
  const where = market?.trim() ? ` in ${market.trim()}` : ''
  return shop.description ? `${shop.name}, ${shop.description}${where}` : `${shop.name}${where}`
}

export function shopPolicies(settings?: { policyDelivery?: string | null; policyReturns?: string | null; policyOrdering?: string | null } | null): ShopPolicies {
  return { delivery: settings?.policyDelivery ?? null, returns: settings?.policyReturns ?? null, ordering: settings?.policyOrdering ?? null }
}
