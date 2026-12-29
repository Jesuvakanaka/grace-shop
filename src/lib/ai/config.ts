// Which AI services are configured. Server-only.
import { multiBusiness } from '@/lib/business-context'
import { sampleAi } from '@/lib/studio/sample'

/** AI work that no credits pay for (marketing texts and advice). Off where one server runs several businesses, so nobody's spending is unlimited. */
export const unmeteredAi = (): boolean => !multiBusiness()

/** For the marketing writers. */
export function aiStatus(): { photos: boolean; text: boolean } {
  return unmeteredAi() ? studioStatus() : { photos: false, text: false }
}

/** For the Studio, whose work is paid for with credits (src/lib/studio/credits.ts) where several businesses share a server. */
export function studioStatus(): { photos: boolean; text: boolean } {
  if (sampleAi()) return { photos: true, text: true }
  return {
    photos: Boolean(process.env.OPENAI_API_KEY),
    // Claude, or OpenAI as the fallback writer.
    text: Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY),
  }
}
