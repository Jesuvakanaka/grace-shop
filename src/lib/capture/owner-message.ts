import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { ImageRejectedError } from '@/lib/storage/images'
import { WebsiteError } from '@/lib/website/http'

const BUSY = 'The AI service is busy or has run out of credit, so this step did not run. Try again later. If it keeps happening, the AI account needs topping up.'
const KEY = 'The AI service did not accept the shop\'s key, so this step did not run. Ask whoever set up the AI service to check the key.'
const FAILED = 'The AI service could not do this step. Please try again.'
const UNKNOWN = 'Something went wrong. Please try again.'

/** A reply from the AI service itself: the SDKs' own error classes, which carry the HTTP status. */
function providerStatus(error: unknown): number | null | undefined {
  if (error instanceof OpenAI.APIError || error instanceof Anthropic.APIError) return typeof error.status === 'number' ? error.status : null
  return undefined
}

/** Text that only a machine writes: a web address, JSON, or a reply that starts with its status number. */
const machineText = (m: string) => /https?:\/\/|[{}]|^\s*[45]\d\d\b/.test(m)

function byStatus(status: number | null, m: string): string {
  if (status === 429 || (status === null && /^\s*429\b|\bcredit|\bquota|rate limit/i.test(m))) return BUSY
  if (status === 401 || status === 403 || (status === null && /^\s*40[13]\b|api key/i.test(m))) return KEY
  return FAILED
}

/**
 * The words the owner sees when a capture step fails. Our own errors (WebsiteError, ImageRejectedError and
 * the plain Errors the step throws) are written for the owner and pass through as they are, even when they
 * hold a number such as 500. Only a reply from the AI service is replaced with plain words.
 */
export function ownerMessage(error: unknown): string {
  if (error instanceof WebsiteError || error instanceof ImageRejectedError) return error.message.trim().slice(0, 300) || UNKNOWN
  const status = providerStatus(error)
  const m = error instanceof Error ? error.message.trim() : ''
  if (status !== undefined) return byStatus(status, m)
  if (!(error instanceof Error) || error.constructor !== Error) return UNKNOWN
  if (machineText(m)) return byStatus(null, m)
  return (m || UNKNOWN).slice(0, 300)
}

/**
 * A failure saved on a draft before these words existed may hold the AI service's raw reply. Word it again
 * when it is plainly machine text; leave the owner's words alone.
 */
export function storedOwnerMessage(text: string): string {
  return machineText(text) ? byStatus(null, text) : text
}
