# Vyra: how a shop is doing (ZP-1678, part of ZP-1560)

    npx tsx server/results.ts                 # every business, the last 30 days
    npx tsx server/results.ts msasa 7         # one business, the last 7 days (at most 90)

It reads only. It prints counts, days and amounts, never a name, a product, a customer or a login. If one database does not answer, the others
are still shown and the program ends with 1.

| Line | What it is |
| -- | -- |
| first product, open to customers | Time since the website was made. A product taken off again is not known, so the first one *still there* counts |
| visits, taps on WhatsApp | For each website. Robots, visitors who ask not to be counted, and staff are left out. **A tap is not a message**: ask the owner how many came |
| first 24 hours | From the moment it opened. For the watch on the first day run it every few hours |
| AI photos | Products on which the AI worked: accepted, thrown away (also when deleted), still open |
| cost of the AI | Everything the AI company was asked to do, also what was not used, shared over the accepted products |
| paid, less the AI | Paid bills, less money given back and the AI. Hosting, people's time and payment fees are **not** taken off |
| LOOK AT THIS | `server/bills.ts check` says what |

A visitor on slow internet who presses WhatsApp on a shared link in the first seconds, before the page's program is there, reaches the shop but is
not counted.

Still by hand, for the review: messages that really arrived, hours of set-up and help, the share of the hosting (`vyra-hosting-costs.xlsx`), and what the
owner says. Photo storage is on the owner's plan page. The warnings at 70, 90 and 100% are there too (`vyra-plans.md`). Undo: delete the two files; nothing is stored.
