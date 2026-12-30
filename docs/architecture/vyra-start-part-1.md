# Vyra Start, part 1 for review: one server, several businesses, switched off

For the reviewer. Nothing is merged. A merge to `master` releases Grace Shop's UAT by itself, so it needs Michael's yes.

**What it is.** Three commits of the work already shown, taken onto today's `master` (`3e241f1`) without a conflict. 82 files under `src` and `tests`,
822 lines added and 195 removed; the rest is made-up shops for the tests. No database update, no new package, no new setting that has to be made.

**What it does.** With `GRACE_MULTI_BUSINESS=true` at build and at run, each request belongs to one business: its own database, photos, keys, kept pages,
name and logo, and one or two websites. Without a business the work stops with an error; it never falls back to a shop. Without the switch,
`currentBusiness()` is null and the app is the single shop it was.

**Where to look first**

1. `src/lib/business-context.ts`, `src/lib/db.ts`: how the business is known, and which database is used.
2. `src/lib/business-cache.ts`, `src/lib/business-key.ts`, `src/lib/storage/location.ts`: kept pages, signing keys and photos, apart for each business.
3. `src/proxy.ts`, `src/lib/host-routing.ts`: which address shows what.
4. `src/lib/storefront/queries.ts`, `src/lib/storefront/site-offers.ts`: what one website shows.

Most other changes only replace the word VYRA by the shop's own name.

**What was checked, 30 December 2026, on a local computer with made-up data**

| Check | Result |
| --- | --- |
| Grace Shop before and after: 23 addresses (15 of the shop, 8 of the back office, signed out), both built and opened | The same answer, headers and page, apart from the order of style names, build file names and scripts, which were not compared |
| List of pages and how each is built | The same, plus the new icon address |
| Tests that name a changed file, 125 of 185 test files | 2,228 passed, 0 failed |
| Storefront smoke test, single shop | 19 passed, 1 skipped |
| The real app with two businesses and three websites | 30 of 30 |
| The small isolation model | 19 of 19 |

Not done: the full test run, signed-in screens compared before and after, a real phone, anything on Google.

**Going back.** Revert the one merge. There is nothing to undo in the database.

**The other parts.** The remaining commits were replayed on top in a throwaway copy, in the order they were made: one conflict, in
`src/lib/products.ts` (`df10e36`). It has to be joined by hand, keeping `master`'s check of the price; see point 1 of `vyra-start-integration.md`.
So the parts can follow the order of the commits instead of being cut again by subject, and each keeps the tests it was made with.
Only the conflicts were counted. The replayed result was not built or tested.
