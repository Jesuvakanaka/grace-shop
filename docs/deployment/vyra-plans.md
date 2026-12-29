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

## For Vyra
There is no online payment. Check the money first, then write it down (`server/plans.ts` has every form):

    npx tsx server/plans.ts list
    npx tsx server/plans.ts msasa style paid 2027-01-31 ECO-88121 "USD 30.00" tendai

- `list` shows every website of every business. Look at it each morning: nobody is written to automatically yet.
- The same payment reference counts once. With another date or amount it is refused.
- `extend` gives days without a payment, for example while one is looked into. `hold` keeps everything whatever the date.
- Every change is in `ServicePlanChange`, which the database lets nobody edit.

Not here yet: taking payments, invoices, automatic messages, prices by plan, the 20 products of a trial.
