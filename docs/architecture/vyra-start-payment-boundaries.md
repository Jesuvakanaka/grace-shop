# Payment checking across businesses and countries (ZP-1676, ZP-1669 checkpoint 23)

Status: **a question for Michael, with choices. Nothing here is decided and nothing was built for it.**
Asked by the independent review of checkpoint 22 (1 January 2027): "We should review this architecture before
expanding it internationally."

## What the program does today (tip 9a7be02)

When a person at Vyra writes down a payment for business A (`server/bills.ts`, `server/plans.ts`,
`server/studio-credits.ts`, all through `server/payment-claims.ts`):

1. The program opens the database of **every** business in the directory, one connection each, in the order of
   their names, and takes a hold on the payment number in each.
2. In each other business it reads that business's own lines of money paid **to Vyra** under that number: the bill
   number, the Vyra account it was paid into, and whether it was for a plan or for credits. It reads nothing about
   that business's products, shoppers or staff.
3. Same number into the same Vyra account in another business: refused. Same number into another account: held
   until a person writes a review with two different receipts (`bills.ts <business> distinct ...`).
4. The review is written into **business A's** database: the other business's name, the bill or plan it was used
   for there, the reviewer's name and the two receipt descriptions as typed.

## What that means once there is more than one country

| Point | Today | Why it matters abroad |
| --- | --- | --- |
| Reading across | Recording a payment for A reads payment lines in B's database. | If B's database must stay inside B's country, a command run for A in another country reads it from outside. The lines are Vyra's own takings, not shoppers' details; whether that is enough is a lawyer's question. |
| Writing across | A's database keeps a review that names B and describes B's receipt. | A receipt description can hold a payer's name or phone number. That is one business's payer written into another business's records. |
| One down, all stop | If any one database cannot be reached, no payment can be written down for anybody (on purpose: never count money without having looked everywhere). | One country's outage stops Vyra's payment desk for every country. |
| Growth | One connection per business for every payment, within 120 seconds. | Fine for the 11 to 23 shops one server holds. Not for hundreds of businesses on several servers. |
| What is compared | Every business against every business. | Two countries with separate Vyra accounts cannot receive the same payment; comparing them costs time and crosses a border for nothing. |

## Choices

**A. Leave it as it is for the first customers (one country, one server).** Nothing to build. Correct today; the
points above only begin with a second country or with more than about twenty businesses.

**B. Vyra's own payment register.** One small store that belongs to Vyra, not to any business: each payment number
Vyra has counted, the Vyra account it went into, and the business and bill it was counted for. Recording a payment
looks in the register only; no business's database is opened for another business's payment; reviews are kept in
the register, not in a business's records. It needs a decision on where the register lives, and it is a new shared
part beside the settled rule "a separate database for each business" (it would hold Vyra's own accounts, never a
business's data). About one to two weeks of work with the same tests as today.

**C. Compare only inside a group.** Each business belongs to a group (a country, or a set of Vyra accounts), and a
payment is compared only within its group. Small to build. A payment number reused across two groups is then not
looked at by the program at all.

My advice (engineering only): A now, B before a second country or the twentieth business, and C never on its own.
Until B exists, staff should describe receipts in a review without a payer's name or phone number (the bank's own
line number, the day and the amount are enough); this is written into `docs/deployment/vyra-bills.md`.

## Questions that need Michael (and for some a lawyer or an accountant)

1. Which countries come after Zimbabwe, and will Vyra take money in each through its own accounts there?
2. May the list of what each business paid to Vyra be kept in one place for all countries (it is Vyra's own
   accounts), or must each country's list stay in that country?
3. May one business's records name another business, or must a review be kept only by Vyra?
4. Tax: does Vyra charge VAT or sales tax on its fees in each country, and from which turnover? Bills today carry no
   tax line, one currency (USD) and one numbering for each business. A tax invoice needs a tax number, a rate, a
   tax amount and, in some countries, numbering without gaps for Vyra as a whole.
5. Where must each business's database and photos be kept? Each business already has its own database and its own
   photo folder, so each can be placed in its own country without changing the program. What is missing: the
   directory does not yet say which country a business belongs to, and all three hosting offers compared so far are
   in South Africa (open since checkpoint 06: a lawyer on keeping customers' data outside Zimbabwe).
6. How long must bills and payment records be kept in each country, and may a business that leaves have them
   erased? Today nothing is erased automatically.
7. The agreement words and the messages to owners are in English with Zimbabwe's day and hour. Which languages and
   time zones are needed first?

## What the architecture already allows, and what it does not

- Already there: a separate database and private media for each business, so a business can be placed in its own
  country; money as whole cents with a currency beside every amount; days kept as calendar days.
- Not there: a country for each business in the directory; a tax line on bills; more than one currency on a bill;
  time zones other than Zimbabwe's for "today", the monthly AI limit and the late days; the payment register (B).
- None of these is built until the questions above are answered, because each is a commercial or legal choice.
