# Joining Vyra Start to the main code and to the till work

**Later the same day the join with `master` was made for real, for review only:** `vs11/zp-975-integration`, `3a9f22b`, with its tests, the comparison of the
signed-in screens and the way back in `docs/evidence/vs11-integration-3a9f22b/README.md`. The first row below is the earlier trial. The till is still not joined.

30 December 2026. A plan. Nothing was merged or rebased; the joins below were made in a throwaway copy and deleted.
Compared: this work `dfb8856` (46 commits, 349 files), `master` `3e241f1` (1 commit, 47 files) and `codex/vyara-pos-integration` `58deaf5`
(32 commits, 149 files). All three start from `727e354`.

## What was tried

| Join | Result |
| --- | --- |
| With `master` | 1 conflict (`src/lib/products.ts`). Resolved: types clean, 103 of 103 checks of the changed areas pass, the several-business build works, 68 of 69 checks of the real app pass. The one failure is a test that sells at a made-up price, which `master` now refuses |
| Then with the till | 15 conflicts; 28 type errors left after a mechanical join, 4 of them two missing packages. Not run |
| Database updates, both orders | All 68 apply to an empty database, ours first or theirs first. Adding, restocking and deleting a product still works beside the till's triggers |

## What a clean merge would hide

1. **A wrong price, silently.** `createProduct` here drops a price sent by the form, as `master` did at `727e354`. `master` now accepts one (#123).
   Taking our side of the conflict undoes that fix with no error. Use `insertProduct(tx, data)` and keep `master`'s check of the number.
2. **Who may do what.** The till's `authorizePos` promises `authorize` only the headers. Here `authorize` also reads the address and method, for the
   helper roles (ZP-1552) and the owner's second step (ZP-1628). The till must pass the whole request; any caller that passes less fails.
3. **Which shop.** The till checks `session.shop` against `currentShopKey()`, one shop for each server. With several businesses the shop is the database.
   Until that is changed and tested, the till stays off (`GRACE_POS_ENABLED`) where `GRACE_MULTI_BUSINESS=true`.
4. **Sizes and colours.** Once a product has till variants, the database refuses a change of its total. Our phone screens change the total. They need
   "which size?" before a business can have both.
5. **A sold product.** The till keeps tags and receipts of a product; our delete only checks sales. Check it again after the till joins.

## Order

Vyra Start first, then the till: the till touches how money and stock are written, and is a later release for Vyra Start. Each part is one reviewed
pull request with the switch off, so Grace Shop does not change. A merge to `master` releases Grace Shop's UAT by itself, so **each needs Michael's yes**.

| Part | Holds | Database updates | Main risk to Grace Shop |
| --- | --- | --- | --- |
| 1 | Business context, brand, front door; behind the switch | none | Pages now ask who the shop is; smoke test in single-shop mode |
| 2 | Websites, offers, details, opening, designs | 7, additive | Shop queries go through `onThisSite` |
| 3 | Phone product entry, preview, electronics details, WhatsApp list | with part 2 | `products.ts`: point 1 above |
| 4 | Team, sign-in limit, second step | 2, additive | `authorize` is used by every screen |
| 5 | Studio credits, attempts, corrections | 4, additive | The AI path of Grace Shop must stay as it is |
| 6 | Plans, tiers, messages, visits for each website | 4, additive | One new column written with each visit |
| 7 | `server/`, `deploy/vyra/`, tests and documents | none | None: Grace Shop does not run them |
| 8 | The till, by its own team, onto the result | 14 | Points 2 to 5 |

For each part: the tests of its area, single-shop smoke, and the real app with several businesses. One full test run before part 1 and after part 7; it
needs Michael's yes.

**Going back.** Before a merge: note `master`'s commit and take a database backup. Code goes back by reverting that one pull request; the added tables and
columns are ignored by older code and stay. No update here drops or rewrites a column, so nothing needs undoing in the database. The lasting Vyra server
releases from its own file and is separate from Grace Shop's UAT.

## Debt to settle

- Two shop ideas in one code: `shop-key.ts` (one shop) and the business context. End with the second.
- Scheduled jobs and AI and Meta keys still work for one business for each server.
- The test copy keeps its own start-up program beside `server/vyra.ts`.
- 46 commits in one stack: every new finding is fixed on top. Joining early makes this smaller.
- `eslint` shows 94 older problems in files this work did not change.
