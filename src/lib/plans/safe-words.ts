// ZP-1668: words that are kept or printed about a message never carry a whole address or number. Used by both.
export const maskAddress = (a: string): string => a.replace(/^(.).*(@.*)$/, '$1***$2')
/** Free words (a sender's error, what a person typed): every email address and every long number is hidden. */
export const safeWords = (text: string): string => text
  .replace(/[^\s@<>"',;:()]+@[^\s@<>"',;:()]+/g, (a) => maskAddress(a))
  .replace(/\+?\d[\d\s().-]{5,}\d/g, (n) => (n.replace(/\D/g, '').length >= 7 ? '[number]' : n))
  .slice(0, 200)
