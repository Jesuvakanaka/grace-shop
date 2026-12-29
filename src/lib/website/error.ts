// Apart from ./http, so that code outside a request (scripts) can use it without loading Next.
/** An expected failure with a status, a message for the owner and optional extra fields. */
export class WebsiteError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}
