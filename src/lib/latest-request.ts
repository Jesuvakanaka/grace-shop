// ZP-1153: a screen that loads a record for a selection (a day, a report, a product) shows and posts only the record
// for the selection that is active now. Each new selection supersedes the request before it: the older request is
// aborted, and if its answer, error or loading change arrives anyway it is dropped. Pure (no React): the
// useLatestRecord hook wraps it, and tests drive it directly.

/** One request's ticket: what it was for, and the signal that is aborted once a newer request starts. */
export interface RequestTicket {
  readonly key: string;
  readonly signal: AbortSignal;
}

export class LatestRequest {
  private current: { key: string; controller: AbortController } | null = null;

  /** Start a request for `key`. Any earlier request is aborted and can no longer change the screen. */
  start(key: string): RequestTicket {
    this.current?.controller.abort();
    const controller = new AbortController();
    this.current = { key, controller };
    return { key, signal: controller.signal };
  }

  /** True while `ticket` is the newest request and was not cancelled. */
  isCurrent(ticket: RequestTicket): boolean {
    return this.current !== null && this.current.key === ticket.key && this.current.controller.signal === ticket.signal && !ticket.signal.aborted;
  }

  /** Cancel whatever is in flight (the screen is leaving). */
  cancel(): void {
    this.current?.controller.abort();
    this.current = null;
  }
}

/** An error to show the owner, from anything thrown. */
export function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** True for the error fetch throws when its request was aborted. */
export function isAbort(err: unknown): boolean {
  return err instanceof DOMException ? err.name === 'AbortError' : (err as { name?: unknown } | null)?.name === 'AbortError';
}

/**
 * GET (or POST) JSON and return it typed. A non-2xx answer throws its `error` text, or `fallback` when it has none.
 * The caller decides what the body must look like through `parse`, which throws when it is not that shape.
 */
export async function requestJson<T>(url: string, init: RequestInit & { fallback: string; parse?: (body: unknown) => T }): Promise<T> {
  const { fallback, parse, ...rest } = init;
  const res = await fetch(url, rest);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    if (res.ok) throw new Error(fallback);
  }
  if (!res.ok) {
    const msg = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : '';
    throw Object.assign(new Error(msg || fallback), { status: res.status });
  }
  return parse ? parse(body) : (body as T);
}
