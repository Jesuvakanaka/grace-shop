// Multi-store: the VYRA main page's ordering. Pure.

/** Round-robin across stores (each newest first), so one big store never fills the page. Pure. */
export function interleave<T>(lists: T[][], limit: number): T[] {
  const out: T[] = []
  for (let i = 0; out.length < limit; i += 1) {
    let any = false
    for (const list of lists) {
      if (i < list.length) {
        any = true
        out.push(list[i])
        if (out.length >= limit) break
      }
    }
    if (!any) break
  }
  return out
}
