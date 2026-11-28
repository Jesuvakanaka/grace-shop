// ZP-1120 (MM-15-AC6): what the owner is told after pressing Stop all marketing. Pure, shared by the screen and tests.
// It says what did stop, warns about every ad that could not be paused, and says "everything is stopped" only when
// nothing is left for the owner to do.

export interface HaltOutcome {
  pending: { kind: 'ad' | 'message' | 'post' }[]
  paused?: number[]
  pauseFailed?: { id: number; error: string }[]
}

export interface HaltWords {
  /** What did stop. */
  done: string
  /** Ads that could not be paused and may still be spending: shown as a warning. Null when there are none. */
  warning: string | null
  /** True only when nothing is left to stop. */
  allStopped: boolean
}

const ads = (n: number) => (n === 1 ? '1 ad' : `${n} ads`)
const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`)

export function haltWords(r: HaltOutcome): HaltWords {
  const paused = r.paused?.length ?? 0
  const failed = r.pauseFailed?.length ?? 0
  const allStopped = r.pending.length === 0 && failed === 0
  const parts = ['Live posting is off, so nothing new will be posted, sent or started.']
  if (paused > 0) parts.push(`${ads(paused)} paused.`)
  if (allStopped) parts.push('Everything is stopped.')
  else if (r.pending.length > 0) parts.push(`${things(r.pending.length)} still ${r.pending.length === 1 ? 'needs' : 'need'} you: see "Still to stop" below.`)
  const warning = failed > 0
    ? `${ads(failed)} could not be paused and may still be spending money. Pause ${failed === 1 ? 'it' : 'them'} in the ad platform now.`
    : null
  return { done: parts.join(' '), warning, allStopped }
}
