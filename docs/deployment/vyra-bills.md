# Vyra: bills, payments and what they switch on (ZP-1676, ZP-992)

Only on a server with several businesses, and only when `VYRA_BILLING` is set. These are Vyra's bills to the shop. They are kept apart
from the shop's own sales (`VyraBill`, `VyraBillEntry` in the business's own database). **The app takes no money and asks no bank.**

    VYRA_BILLING={"seller":{"name":"...","address":"..."},"accounts":[{"id":"ecocash","name":"EcoCash","to":"077 ...","holder":"..."}],"test":true}

While `test` is true every bill says that nobody should pay it. Vyra's real name, address, accounts and tax details are Michael's to give,
with an accountant: **this bill is not a tax invoice.** Prices are in US dollars only.

## The owner
More, "Your plan", "Pay for my website": a plan for each website, 1, 3, 6 or 12 months, the price, the bill, where to pay, "I have paid"
with the number of the payment. The same page becomes the receipt. Asking for AI credits makes a bill too. Only the owner sees bills.
Nothing renews by itself, and saying "I have paid" switches on nothing.

## Vyra
    npx tsx server/bills.ts list
    npx tsx server/bills.ts msasa paid V-MSASA-0007 54.00 USD ecocash 2027-01-31 MP270131.1405.A12345 tendai
    npx tsx server/bills.ts msasa returned V-MSASA-0007 "Bank took it back" tendai
    npx tsx server/bills.ts check

Look in Vyra's own account first, never only at the owner's message. The top of `server/bills.ts` has every form, also to make a bill for an
owner who asks on WhatsApp and for the once-off set-up fee ($50 or $150 for each website).

- **Refused, with nothing switched on:** a bill of another business, another amount (also too much), currency or account, a day before the bill
  or after its last day, a cancelled bill, a payment that paid another bill here or at another business. Each refusal on a known bill is written down.
- The same payment again changes nothing. Several websites on one bill are all switched on, or none.
- `returned`: the money went back. Its days, bigger plan and unused credits go back once. Credits already used are named; a person talks to the
  owner. Products and photos are not touched.
- With bills on, `plans.ts paid` and `studio-credits.ts fund` refuse. `plans.ts extend` still gives days while something is looked into.

## Which days
- Paid before the end, or in the 7 late days: the period begins the day after the last paid day. A free trial keeps its free days.
- Offline: it begins on the day the payment is written down, so nobody pays for closed days.
- A private website: the days begin when it opens, however long that takes.
- 15 January and one month is up to 14 February; 31 January is up to the last day of February.

## Prices
`src/lib/plans/tiers.ts` and `bill.ts` hold the numbers of the VS11 offer. The first website pays the full price; another one of the same
business 20% less, while the first is paid.

**A bigger plan now** costs the difference between the two prices for the days left, in each period already paid, with that period's own length and
discount, rounded down to a cent. It starts after the payment. A smaller plan, or another number of months, begins with the next period.

Engineering choices, not decided by Michael: such a price is good for 3 days and counts from the third, so nobody pays for a day already gone;
other bills have no last day; the discount goes to the second website in the list; days written down without a bill have no known price, so a
person works out a bigger plan there.

## Does it add up
`check` changes nothing. For every business: the credit balance against its journal, each paid bill against what it gave and the other way round,
money that went back, one payment used twice (also across businesses). It names what a person must look at: money that did not fit, an owner who
said "paid" two days ago, credits set aside for over two days, AI requests without an answer, anything added by hand. It prints ids, bills,
payment numbers and amounts, never names. It ends with 1 when something is wrong. Run it every day and before a backup.

Not here yet: paying inside the app (Paynow, EcoCash), tax invoices, sending bills by itself, ZiG, credits that expire (not decided).

Undo: unset `VYRA_BILLING`; bills disappear from the screens and stay in the database.

## One payment, one business (1 Jan 2027, `server/payment-claims.ts`)

`bills.ts paid`, `plans.ts paid` and `studio-credits.ts fund` first lock the payment's number in every business's database
(always in the same order), then ask every other business whether that payment was counted there, and only then write.
Two people who claim one payment at the same moment go one after the other; the second is refused, and for a bill the
refusal is written on that bill.

- The same payment is: the same number (spaces and capital letters do not matter) into the same account.
- A line written by hand names no account, so by hand the number alone decides.
- Two payments with one number into two different accounts, at two businesses, both count; `bills.ts check` points at them
  under "look" so that a person sees both in the statements.
- Inside one business a number counts once whatever the account (`src/lib/plans/payment-once.ts`).
- If any business cannot be read, nothing is switched on anywhere: it is not known whether the payment was used there.
- A claim waits at most two minutes for another claim of the same number.
