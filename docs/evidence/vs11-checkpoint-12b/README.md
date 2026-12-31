# VS11 checkpoint 12, second part (31 Dec 2026)

Answers the independent review of 31 Dec 13:55 on ZP-1669. Made-up data, one machine. Nothing is accepted, merged or released.

| What | Linear | Commit | Failing before | Passing after |
|---|---|---|---|---|
| Asked without choosing: the WhatsApp draft says "Size: not chosen yet", a "from" price, no total | ZP-982 | `032f8d8` | `ask-without-choosing-before.txt` | `run-record.txt` (rules), `result.txt` (journey G) |
| An old open product form cannot approve an unseen price, photo or taking-off | ZP-1331, ZP-981 | `1548fbc` | `old-form-approval-before.txt` (200 where 409 is due: the $65 went on show) | `old-form-approval-after.txt` |
| Search: size, colour, price and "can be had" must fit one choice; counts follow | ZP-982 | `09257f9` | `search-one-choice-before.txt` (4 of 6 fail) | `search-one-choice-after.txt` (6 of 6) |
| Small phone: every page, top to bottom, 40 by 40; only three named feed controls may be 36 | ZP-981, ZP-982 | `b91d5c6` | (check made stricter; nothing new found) | `result.txt` |

Whole proof from a clean copy of `b91d5c6`: `run-record.txt`, `result.txt`.

## How the old-form test uses two sessions
The owner's form is opened and saved through the running program (its own database connection). The other person's change
is made from the test's own connection to the same PostgreSQL database, through the same service a helper or manager uses.
Four cases: a helper asks for $65 (waits), a helper asks for another photo (waits), somebody takes it off the website, a
manager makes it $65 (on show). In each the old form's save answers 409, and the two offers, the description, the stock and
the number of approvals are exactly as before. Opened again, the owner sees the change and the save goes through.

## Limits
- The owner must open the product again and type their change again; what they typed is not merged.
- A result card still says "From $25" when a filter found the product by its $30 Medium.
- The three feed controls stay 36 (shared Grace Shop design). No real phone, accessibility tool or real owner has tried any of it.
- The till still counts one number per product (POS work, later).
