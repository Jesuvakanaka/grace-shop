# Vyra: a website that is not paid for, or that its owner stops (ZP-1558, ZP-992)

Only on a server with several businesses. Grace Shop has no plans. Each website has its own dates in the business's own database
(`ServicePlan`), so one website, or one business, never affects another. A website with no row has no end date.

| Days after the last paid day | Website | Owner sees |
| -- | -- | -- |
| 1 to 7 | online | "payment is late", and the day it goes offline |
| 8 to 30 | offline: a page with the shop's name that says it is closed for now (status 503) | why, and how to come back |
| 31 to 90 | the same, listed as stored | the same |
| from 91 | the same | Vyra will write before anything is removed |

- A website the owner stops stays online to its last paid day, then goes offline without the 7 days. A free trial lasts 14 days,
  has no late days, and is kept 60 days. One trial for each business.
- **Nothing is ever removed by itself, and there is no command that removes.** From day 91 a person at Vyra writes to the owner,
  notes it, and decides with the law and any hold in mind.
- The back office, stock, sales and the download keep working all the time. Coming back costs nothing extra.
- AI photos have no monthly charge. The owner turns them off and on; credits and finished photos stay.
- The day is Zimbabwe's. It is worked out when a page is opened, so no nightly job can fail.

The owner's screen is More, "Your plan". `VYRA_SUPPORT_WHATSAPP` (Vyra's own number) puts a WhatsApp button there; without it the
screen says to speak to Vyra.

## Essential, Plus and Premium (ZP-991)

| | Essential $15 | Plus $30 | Premium $50 |
| -- | -- | -- | -- |
| Products on show | 150 | 500 | 1,500 |
| People besides the owner | 1 | 3 | 5 |
| Photos and videos | 5 GB | 15 GB | 30 GB |
| Visits a month, about | 5,000 | 15,000 | 30,000 |
| Designs | Technology, Classic | all | all |

- The price is for one website for a month. 3, 6 or 12 months at once cost 5, 10 or 15% less, a second website of the same business
  20% less; together never more than 30%. `src/lib/plans/tiers.ts` holds the numbers.
- **A full plan refuses one more product, person or design, and nothing else.** Nothing is hidden, nobody is put out and nothing is
  charged. Storage and visits are only counted. The owner sees a warning from 70%, and on Home from 90%.
- Products and visits count for each website, as the offer says ("Each website keeps its own allowances"). People and storage still count for
  the websites of the business together, because a helper and a photo belong to the business: **this needs Michael's decision**;
  if one of them has no plan, there is no limit.
- A website keeps the design it has on a smaller plan, but cannot come back to it after a change.
- A trial shows up to 20 products and has every design. A website with no plan written down has no limits.
- A bigger plan counts at once, so check the money first (`vyra-bills.md` has the price of the days that are left). A smaller plan begins the
  day after the last paid day.

## What the owner agrees to (ZP-1667)

Before a website opens, and before AI photos are used for the first time, the owner reads the points and the price and agrees.
`src/lib/plans/agreement.ts` holds the words; every point comes from the VS11 offer or says what the program does.
**They are not legal terms: Michael has to approve them, and a lawyer should read them, before a real customer agrees.**

- Only the owner can agree, not a manager. The yes is refused when the words or the price changed since the page was opened.
- `ServiceAgreement` keeps the version, the price that was on the screen, who and when. The database lets nobody edit it.
- Raise the version when a point changes. An open website is not closed for that; the next opening, or the next use of AI photos, asks again.
- Each website, and AI photos, is a yes of its own. One can stop without the other.

## For Vyra
There is no online payment. On a server with bills use `server/bills.ts` (`vyra-bills.md`); `paid` below refuses there. Without bills, check the
money first, then write it down (`server/plans.ts` has every form):

    npx tsx server/plans.ts list
    npx tsx server/plans.ts msasa style paid 2027-01-31 ECO-88121 "USD 30.00" tendai

    npx tsx server/plans.ts price plus 12 second
    npx tsx server/plans.ts msasa style plan plus tendai

- `list` shows every website of every business. Nobody is written to automatically: see the next part.
- A payment's number counts once for the whole business: for any of its websites or for credits, by hand or on a bill, however it is typed ("MP 12" and "mp12" are one payment; spaces and capital letters do not matter, dots and dashes do). Exactly the same again, for the same website, day and amount, is harmless. Anything else with that number is refused. Old lines keep their reference as it was typed and still count.
- `extend` gives days without a payment, for example while one is looked into. `hold` keeps everything whatever the date.
- Every change is in `ServicePlanChange`, which the database lets nobody edit.

## Messages to owners (ZP-1668)
The owner reads them in the app: Home, and More, "Your plan". Each step is told once: 7 days before the end, late, offline, 14 days
before the last kept day, after it, a payment received, private for 30 days, and visits or storage from 90%. They are kept in the
business's own database (`OwnerMessage`, rules in `src/lib/plans/messages.ts`) and worked out when somebody looks, so no job can fail.

**The app sends nothing.** Each morning a person at Vyra runs the list and sends each message on WhatsApp from Vyra's own number:

    npx tsx server/messages.ts list
    npx tsx server/messages.ts msasa-12 sent tendai
    npx tsx server/messages.ts msasa-12 failed "Number is off" tendai

- The list has the owner's name, the words and a WhatsApp link. A reminder that stopped being true, for example because the money
  came, is not on it. What is sent leaves the list; what failed stays, and after three times it says to call.
- The number is the one the owner gave under "Your plan". Without it, use Vyra's own records.
- The list shows phone numbers. Never copy it into Linear or a chat.
- Visits and storage are told in the app only.
- Offers and news would need the owner's yes first; there are none.
- When somebody from Vyra comes into a shop (`vyra-support.md`), the owner gets a message about it, once for each visit.

### Sending by itself (1 Jan 2027, `src/lib/plans/delivery.ts`)
Built and tested with a pretend sender only. **No real sender exists**, so still nothing leaves the server by itself: a real
one needs an account, its price and Michael's yes, and then a few lines in `server/messages.ts`.

    VYRA_NOTICE_OUTBOX=/tmp/outbox.jsonl npx tsx server/messages.ts deliver

- The owner gives an email address under "Your plan", and can tick "Only send me what I must know". Then "private for 30 days",
  visits and storage stay in the app; payments, going offline and a visit from Vyra still go.
- A message goes out once, also when two runs start together (the row is held for 5 minutes; the database allows one delivery).
- Failed: tried again after 15 minutes, then 1 hour; after the third failure it is handed to a person ("Call the owner").
- Every try is written down before the sender is asked. A try without an end (the program stopped, or the result could not be written) and a try without an answer may have arrived: at its next round the program asks the sender whether it did. Arrived: written down, nothing sent. Not arrived: tried again after the wait. A sender that cannot say: a person checks. It is never sent again on a guess. Until then the by-hand list says DO NOT SEND THIS BY HAND YET.
- What went wrong is kept as one word of the program's own list (`PROBLEMS`), never the sender's text. What a person types with `failed` has addresses and long numbers hidden before it is kept.
- The by-hand list and the program ask the same question (`outsideNow`): what an owner refused is on neither; what they must know is on both. Their choice as it is now counts.
- A visit by somebody of Vyra whose message could not be written at that moment is written at the next look (`src/lib/support/visit-notice.ts`), once.
- Not done: nothing starts `deliver` on a timer yet. A message that stopped being true while a try was in doubt is still asked about and written down, and never sent again.
- No address or no owner: nothing is tried; `list` says why a person must take over.
- The address is read from the business's own database at that moment, and the sender is told which business it is for.
- Every try is in `OwnerMessageAttempt` with a shortened address ("t***@moyo.example"); the database lets nobody change one.
- Not built: checking that the address really is the owner's (a code by email needs the real sender), SMS, automatic WhatsApp.
- Tests: `experiments/vs11-isolation/notice-delivery.test.ts`.

A new website is private and uses no day of its plan or trial: see `vyra-opening.md`. `list` says for how many days it has been private.

Bills, receipts, the price of a part month and money that goes back: see `vyra-bills.md`.

Not here yet: paying inside the app, tax invoices, a real sender for messages.
