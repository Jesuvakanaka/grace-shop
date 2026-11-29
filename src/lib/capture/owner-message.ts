/**
 * The words the owner sees when a step fails. Our own errors are already written for the owner. An error
 * from the AI service (it carries an HTTP status, or its text has a web address or a status number) is
 * replaced with plain words, so the owner never sees the provider's raw message.
 */
export function ownerMessage(error: unknown): string {
  const m = error instanceof Error ? error.message.trim() : ''
  const status = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : null
  const technical = status !== null || /https?:\/\/|\b[45]\d\d\b|[{}]|api key/i.test(m)
  if (!technical) return (m || 'Something went wrong. Please try again.').slice(0, 300)
  if (status === 429 || /\b429\b|credit|quota|rate limit/i.test(m)) {
    return 'The AI service is busy or has run out of credit, so this step did not run. Try again later. If it keeps happening, the AI account needs topping up.'
  }
  if (status === 401 || status === 403 || /\b40[13]\b|api key/i.test(m)) {
    return 'The AI service did not accept the shop\'s key, so this step did not run. Ask whoever set up the AI service to check the key.'
  }
  return 'The AI service could not do this step. Please try again.'
}
