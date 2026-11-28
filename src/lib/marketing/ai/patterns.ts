// VYRA Marketing hub: the word and number patterns the code checks every AI line and post against. Pure and
// client safe, so the post writer (writer.ts) and Quick post (quick.ts) use exactly the same lists.

/** Words that push the reader to hurry. Only allowed when the brief gives a true reason to act now. */
export const URGENCY = /\b(hurry|last chance|selling fast|going fast|don'?t miss(?: out)?|while (?:stocks?|supplies) lasts?|limited (?:stock|time|quantity|quantities|numbers?|availability)|only (?:a few|\w+) left|(?:almost|nearly) gone|running out|before (?:it'?s|they'?re|it is|they are) gone|ends? (?:soon|today|tonight|tomorrow)|act (?:now|fast)|today only)\b/i

/** Any figure. A figure that is not in the brief or the confirmed facts is refused. */
export const NUMBER = /\d+(?:[.,]\d+)*/g

const CURRENCY_WORDS = 'usd|dollars?|zwl|zig|rand|zar'

/** A money amount the model wrote itself: never accepted (code fills {price}). */
export const INVENTED_PRICE = new RegExp(`(?:[$£€]\\s?\\d|\\b\\d+(?:[.,]\\d+)?\\s?(?:${CURRENCY_WORDS})\\b|\\busd\\b)`, 'i')

/** Every money amount in a line, e.g. "$45", "$1,200.50", "45 dollars" (no trailing punctuation). */
export const MONEY = new RegExp(`(?:[$£€]\\s?\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\b\\d+(?:,\\d{3})*(?:\\.\\d+)?\\s?(?:${CURRENCY_WORDS})\\b|\\busd\\b)`, 'gi')
