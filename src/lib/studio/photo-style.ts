// ZP-1674: how the photos of a draft are made. Pure; the screens use it too.
export type PhotoStyle = 'MODEL' | 'GARMENT' | 'PRODUCT'

const CHILD = /\b(girls?|boys?|kids?|child|children|childrens|bab(y|ies)|toddlers?|teens?|teenagers?|infants?|newborns?|schoolgirls?|schoolboys?)\b/i
/** The owner's note counts too: "girls 4-8 years" is often written there while the list still says women. */
export const forChild = (...said: (string | null | undefined)[]): boolean => said.some((s) => CHILD.test((s ?? '').replace(/\bbaby[ -](pink|blue|doll)\b/gi, '')))

export const photoStyle = (d: { subject: 'CLOTHING' | 'PRODUCT'; audience?: string | null; notes?: string | null }): PhotoStyle =>
  d.subject === 'PRODUCT' ? 'PRODUCT' : forChild(d.audience, d.notes) ? 'GARMENT' : 'MODEL'
