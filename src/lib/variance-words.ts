/**
 * Words for a cash variance (counted cash minus expected cash), so short and over are not told by colour alone.
 * No count yet (null) gives no words.
 */
export function varianceWords(variance: number | null | undefined): string | null {
  if (variance === null || variance === undefined || Number.isNaN(variance)) return null
  const cents = Math.round(variance * 100)
  if (cents < 0) return 'Short: less cash than expected'
  if (cents > 0) return 'Over: more cash than expected'
  return 'Matches the expected cash'
}
