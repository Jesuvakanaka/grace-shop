# Vyra Start: feature coverage, 31 December 2026 (checkpoint 09)

Everything here ran on one machine with made-up businesses, sample AI and made-up credits and payments. Nothing was released,
merged or sent. Nothing is accepted yet: the reviewer and Michael decide that. Tip of the line: `vs11/zp-1331-seen-revision`
(run records: `e452a98`, then `a7e0ab3` with journey G, then `673cd20` with the fashion search, then `7682b3a` with finished sizes, then `316d287` with category checks, in `docs/evidence/vs11-journeys-2026-12-31/run-record.txt`; then the whole proof from a clean copy of `c10d335`, with stock and price by size, in `docs/evidence/vs11-checkpoint-10/`; then of `2ba6cdf`, with screen sizes, sold out by itself, the card price and the owner's preview, in `docs/evidence/vs11-checkpoint-11/`; then of `930a571` and `8fd7fc4`, after the four faults of the review of 31 Dec 12:08 were corrected, in `docs/evidence/vs11-checkpoint-12/`) (it contains every commit named below).

**Denominator: the 54 features named in Michael's instruction of 31 December (areas 1 to 6).**

| Class | Count |
|---|---|
| Fully implemented and tested | 51 |
| Implemented but insufficiently tested | 0 |
| Partially implemented | 0 |
| Missing | 0 |
| Blocked by a genuine dependency | 0 |
| Awaiting external or owner validation (works with sample AI only) | 3 |

Coverage: **51 of 54 = 94 %** (47 at checkpoint 09; fashion search, category checks, stock and price by size, and tablet and computer sizes added after it) fully implemented and tested locally. Counting nothing that ran only with sample AI as complete.

**Checkpoint 12 (31 Dec):** the reviewer reproduced four faults in features counted as complete here (approval timing, old forms and counts by size, the starting price, the list after a size is gone). The count of 51 was therefore too high by those four until `930a571`; each is corrected with a failing test first (`docs/evidence/vs11-checkpoint-12/`). The numbers are an engineering report, not acceptance.

Evidence names: `real-app` = `experiments/vs11-isolation/real-app.test.ts` (77 tests, two businesses, three websites, 80 pass on a clean copy of `8fd7fc4`);
`server` = `experiments/vs11-isolation/vyra-server.test.ts` (15 pass); `J-A` to `J-F` = the browser journeys in
`experiments/vs11-isolation/journeys.ts` (36 steps, 350 checks, 135 pictures on a clean copy of `8fd7fc4`; result and run record in `docs/evidence/vs11-checkpoint-12/`, earlier runs in `docs/evidence/vs11-journeys-2026-12-31/`).
FE = screens, BE = server code, DB = tables and rules in the database, Int = joined with the rest. Y = there, - = not needed.

## 1. Product and inventory (ZP-981)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Product creation and editing | ZP-981 | Y | Y | Y | Y | real-app "add a product" x5, "change a product" x3, "delete a product"; J-A | none found | in 702c3c6 |
| Categories and variants | ZP-981 | Y | Y | Y (table `ProductVariant`, trigger on its prices) | Y | real-app "electronics: two versions of one phone", "finished sizes", "stock by size", "price by size"; tests/variants, tests/finished-options; J-C, J-G | none that stops a website. The owner marks a size or colour as finished (`7682b3a`), counts each size and colour, the product's number being their sum (`e943ca2`), and says how much more or less one costs, on each website's own price, as part of what is approved (`c10d335`). Customers see what is finished and the price of their choice, never a number. Since then: a product whose sizes or colours are all finished is sold out by itself (`99843d2`), cards say "From" and the price filter and order use the lowest and highest price (`d0d5e81`), and the owner's preview crosses out what is finished and says "From" (`2ba6cdf`). Limits, said plainly: the till still takes from the one number of the product, so after a sale at the till the owner counts the sizes again (the form says so); versions of a phone stay separate products joined by brand and model. An earlier note here said that counting by size needs Michael's decision: it was built without changing the till, so no decision was needed | **7682b3a**, **e943ca2**, **c10d335**, **99843d2**, **2ba6cdf**; corrected in **603ded7** (an old open form no longer overwrites newer counts) and **4ee4387** (starting price from what can be chosen) |
| Colours, sizes and specifications | ZP-981 | Y | Y | Y | Y | real-app "colours:" (new), tests/product-preview; J-A, J-C | none found | **3325489** (today) |
| Product photographs | ZP-981 | Y | Y | Y | Y | real-app "add a product", tests/image-storage; J-A | none found | in 702c3c6 |
| Prices and availability | ZP-981 | Y | Y | Y | Y | real-app "websites screen: price, name and photo"; J-B, J-C (sold out) | none found | in 702c3c6 |
| Shared business catalogue | ZP-981 | Y | Y | Y | Y | real-app "two websites, one business" | none found | in 702c3c6 |
| Independent website offers | ZP-981 | Y | Y | Y | Y | real-app "websites screen: price, name and photo for one website"; J-B | none found | in 702c3c6 |
| Shared stock integrity | ZP-981 | Y | Y | Y | Y | real-app "two websites: one stock count"; J-B (stock same after withdrawal) | none found | in 702c3c6 |
| Search, filtering and pagination (owner) | ZP-981 | Y | Y | Y | Y | real-app "1,000 products come in pages, and search finds one" | none found | in 702c3c6 |
| Mobile usability | ZP-981 | Y | - | - | Y | every journey picture is a 360-wide phone and is checked for sideways overflow (57 pictures) | no test on a real phone or with a real owner. Since `8fd7fc4` J-G opens 14 pages at 320 wide (nothing wider than the screen; everything to tap at least 40 by 40 on the owner's screens) | 94707be |
| Private supplier information protection | ZP-981 | Y | Y | Y | Y | real-app "a customer's list ... nothing about stock or cost is told", "who only adds products cannot reach ... money" | none found | in 702c3c6 |

## 2. Publishing (ZP-1331)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Product readiness checks | ZP-1331 | Y | Y | Y | Y | real-app "add a product: refused with a reason"; J-A (scarf without category refused) | none found. Since `316d287` the owner ticks, for each category, what a product must have before a website shows it (description, sizes, colours, a shown price, two photos, brand and model); price and photos are judged for each website. Refused with the reason on add, change, one website and approve-all; what is already on show stays (real-app "category checks", tests/category-checks, J-G). Not built: a check of the owner's own wording | **316d287** |
| Website-specific approval | ZP-1331 | Y | Y | Y | Y | real-app "approval:" x2 (new); J-A. A yes counts only for exactly what was looked at (review of 31 Dec): four products, two sessions, twelve rounds of two people at the same moment | none found | **324ee39**, **39a18eb** (today) |
| Approval invalidation when relevant details change | ZP-1331 | Y | Y | Y (trigger) | Y | real-app "approval:": description, sizes, colours and 9 more fields; stock, cost and till price do not invalidate | a change made straight in the database is taken off at once in lists and for the owner, but a saved shop page can stay up to its refresh time; changes through the program refresh at once | **324ee39**; corrected in **bf8d3a4**: the list and the value a yes carries are read at one moment (real-app "approval: a price that changes while the list is loading") |
| Clear reasons for blocked publication | ZP-1331 | Y | Y | Y | Y | real-app "approval:"; J-A ("tariro changed its sizes and its colours", "Choose a category for this product first") | none found | **324ee39**, **5c6a807** |
| Mixed ready and blocked product batches | ZP-1331 | Y | Y | Y | Y | real-app "approval:" (mixed batch, each its own answer); J-A | at most 200 in one batch | **324ee39**, **5c6a807** |
| Authorised publishing and withdrawal | ZP-1331 | Y | Y | Y | Y | real-app "approval:" (other business 404, not signed in 401, helper's change waits), "who only adds products" | none found | **324ee39** |
| Publication history and rollback | ZP-1331 | Y | Y | Y | Y | real-app "approval:" (history, go back); J-B (history picture) | going back restores name, price and photos of that website, not the product's own details | **324ee39** |
| Removal from search, links and previews | ZP-1331 | Y | Y | Y | Y | real-app "approval:" (list, search, link 404, photo address 404) | see invalidation row | **324ee39** |

## 3. Website and storefront (ZP-982)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Independent website configuration | ZP-982 | Y | Y | Y | Y | real-app "a website has its own address, hours and story", "websites screen" x6; J-E | feed order, "few left", size chart and reviews are still shared by a business's websites | bc02138 |
| Brand, logo and colour configuration | ZP-982 | Y | Y | Y | Y | real-app "logos and icons", "each website has its own colours", "a new name, logo and number show at once" | none found | in 702c3c6 |
| Fashion storefront | ZP-982 | Y | Y | Y | Y | real-app "each website has its own design"; J-A | none found. Since `930a571` the help opens only from the menu on Vyra's fashion websites (J-G checks a first visit) | in 702c3c6 |
| Electronics storefront | ZP-982 | Y | Y | Y | Y | real-app "electronics:", "an electronics website speaks of products"; J-C | none found | in 702c3c6 |
| Product details and variants | ZP-982 | Y | Y | Y | Y | J-A (colour chosen), J-C (three versions, price follows) | see "Categories and variants" | in 702c3c6 |
| Product search and filters | ZP-982 | Y | Y | Y | Y | real-app "electronics: ... found by their details"; J-C (4 phones, 2 with 256 GB) | none found. Since `e7b166e` a customer's fashion website has the search page too, with size and colour lists (tests/electronics-search "sizes and colours"; J-G: size M gives 2 of 6, M and white 1, a word finds one, the product opens, website 2's phones are not found). VYRA's own website keeps none | **e7b166e** |
| Product sharing | ZP-982 | Y | - | - | Y | J-C (the shared link and title are checked) | none found. Since `16b99c5` journey G shares from the fashion design too: the link is this website's own, and it opens the product for someone else | in 702c3c6 |
| Sold-out and unavailable states | ZP-982 | Y | Y | Y | Y | J-C ("Sold out" on the card), J-B ("This piece has moved on", 404) | none found | in 702c3c6 |
| Multiple-product WhatsApp enquiries | ZP-982 | Y | Y | - | Y | real-app "a customer's list is answered only from the website it is on"; J-C (two products, total $190, one message) | none found | in 702c3c6 |
| Correct website-specific contact destination | ZP-982 | Y | Y | Y | Y | real-app "two websites: enquiries go to that website's number"; J-A, J-C (each number checked, and not the other) | none found | in 702c3c6 |
| Mobile, tablet and desktop behaviour | ZP-982 | Y | - | - | Y | J-C and J-G: phone throughout; at tablet (820) and computer (1366) size 15 pages each: 7 customer pages on both websites and 8 owner pages. Each is checked for nothing wider than the screen and nothing to tap outside it, and I looked at every picture | none found. The fashion product page on a computer is a phone-wide column in the middle of the screen: that is the Immersive design, not a fault | 94707be, **a1e0391** |

## 4. Media (ZP-984)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Image upload and validation | ZP-984 | Y | Y | - | Y | tests/image-storage, tests/upload-body-limit; real-app "add a product: refused with a reason" | none found | in 702c3c6 |
| Resize and optimisation | ZP-984 | Y | Y | - | Y | tests/image-storage, tests/next-image-config | none found | in 702c3c6 |
| Product gallery management | ZP-984 | Y | Y | Y | Y | J-A (two photos), J-B (own photo for one website); rehearsal "changes a price and the photo" | none found | in 702c3c6 |
| Image ordering and selection | ZP-984 | Y | Y | Y | Y | real-app "websites screen: price, name and photo"; J-B (number 1 is the main photo) | none found | in 702c3c6 |
| Business-specific media isolation | ZP-984 | Y | Y | - | Y | real-app "photos: signed in at B, a photo only A has is not found"; J-F (own folder, 404 or closed elsewhere); recovery tests | Google's bucket never tried (no cloud work allowed) | 654c956 |
| Recovery and missing-image handling | ZP-984 | Y | Y | - | Y | experiments/vs11-isolation/recovery.test.ts (31 conditions), tests/backup-references | only on one machine; Google's own backups untested | 102217e, f3acb00 |

## 5. AI Studio (ZP-1099, ZP-1623)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Reference image submission | ZP-1099 | Y | Y | Y | Y | tests/capture-db, product-capture-db; J-D | none found | in 702c3c6 |
| Product information capture | ZP-1099 | Y | Y | Y | Y | tests/product-capture-model; J-D | none found | in 702c3c6 |
| Background generation workflow | ZP-1099 | Y | Y | Y | Y | tests/ai-capture-lib, studio-attempts; J-D with sample AI | **Awaiting validation.** Never run with a real AI: quality and cost unknown until a paid trial Michael approves | 7f97599 |
| Duplicate prevention | ZP-1099 | Y | Y | Y | Y | server "the Studio without a website: ... nothing is made or paid twice"; tests/studio-products | none found | 12cff34, 37ebcd0 |
| Product fidelity validation | ZP-1623 | Y | Y | Y | Y | tests/studio-checks; J-D (the mark is shown) | **Awaiting validation.** The second check is a sample here; its accuracy with a real AI is unknown | 7bb7706 |
| Independent quality checks | ZP-1623 | Y | Y | Y | Y | tests/studio-checks; J-D (every made photo has a check record) | **Awaiting validation.** Same reason | 7bb7706 |
| Reject and correct workflow | ZP-1099 | Y | Y | Y | Y | J-D (says what is wrong, new photo, credits unchanged); tests/studio-credits | after 3 free corrections a person at Vyra looks first (an engineering choice) | 08f0a4b |
| Owner review and approval | ZP-1099 | Y | Y | Y | Y | J-D (cannot be used before "I looked, and it is right") | none found | 7bb7706 |
| Download and product attachment | ZP-1099 | Y | Y | Y | Y | J-D (ZIP with the photos; product on website 2) | none found | 12cff34 |
| Error recovery and retry | ZP-1099 | Y | Y | Y | Y | server "photos survive a stop"; real-app "AI photos off"; tests/studio-attempts; J-D (service down once, Retry) | none found | 12cff34, 39a18eb |
| Standalone and website-connected usage | ZP-1099 | Y | Y | Y | Y | server "the Studio without a website ... a website later shows the same products"; J-D (connected) | none found | 12cff34 |

## 6. Seller onboarding and notifications (ZP-980, ZP-1668)

| Feature | Linear | FE | BE | DB | Int | Tests | Remaining gaps | Commit |
|---|---|---|---|---|---|---|---|---|
| Setup journey | ZP-980 | Y | Y | Y | Y | real-app "a private website: ... opens when nothing is missing"; J-E | the words the owner agrees to still need Michael's and a lawyer's approval | 4d89f35 |
| Progress saving and resumption | ZP-980 | Y | Y | Y | Y | J-E (stops half way, signs in again, everything typed is there) | none found | 94707be |
| Configuration validation | ZP-980 | Y | Y | Y | Y | real-app "websites screen: wrong details are refused and nothing changes"; J-E (wrong number refused) | none found | in 702c3c6 |
| Readiness indicators | ZP-980 | Y | Y | Y | Y | real-app "a private website"; J-E (list with ticks, "2 things are left") | none found | in 702c3c6 |
| In-app notifications | ZP-1668 | Y | Y | Y | Y | real-app "the owner gets each message from Vyra once", "approval:" (first screen says products wait, new) ; J-A | none found | a0571f8, **702c3c6** (today) |
| Failed notification retry and escalation | ZP-1668 | - | Y | Y | Y | server "what is sent leaves the list, what failed stays" (TRY AGAIN, then CALL THE OWNER) | by design a person at Vyra sends; the program sends nothing itself | a0571f8 |
| Business-specific notification isolation | ZP-1668 | Y | Y | Y | Y | real-app "staff and the other business see none of it", "approval:" (other business told nothing) | none found | a0571f8, **702c3c6** |

## 7. Other work today

| Item | Linear | Result | Commit |
|---|---|---|---|
| Unexplained server test failure from checkpoint 08 | ZP-975 | Cause proven: the test took a sign-in code counted from its first moment; after the server's stop and start that code was too old when the test began in the last seconds of a 30-second step. `VS11_UNLUCKY_SECOND=1` forces that moment: 14 of 15 before, 15 of 15 after, 15 of 15 in a normal run. The program was right; only the test changed | 77524ed |
| Journeys A to G | ZP-1669 | 30 steps, 179 checks, 76 pictures, nothing wrong; exit status 0, recorded for commit 316d287 (earlier: e452a98, a7e0ab3, 673cd20, 7682b3a) | 94707be, 702c3c6, e452a98 |

## Journeys

| Journey | Result |
|---|---|
| A: create, photos, offers, preview, approve, publish, browse, enquiry | works; also: unapproved change taken off, owner told on the first screen, mixed batch |
| B: one business, two websites, same product, own price and photo, withdraw from one | works; stock 5 before and after |
| C: electronics, choose model, memory and storage, filter, share, enquiry | works; plus two products in one message, tablet and computer sizes |
| D: Studio submission, sample generation, check, rejection, correction, approval, download | works with sample AI and made-up credits only; also a service that does not answer, plain words, Retry, paid once |
| E: owner sets up, stops, resumes, completes, website ready and open | works; second website needs a plan first (a made-up payment was written down) |
| F: two businesses: products, photos, people, credits and enquiries apart | works |
| G (ZP-982 pilot criteria): a customer's selection changed and items removed, websites never mixed, one tap counted once, no sale or stock change, fashion feed back at the same look | works |

## Not run

No complete test run, no cloud, no real AI, no real payment, no message to anybody. Focused tests only: real-app (73 of 73),
vyra-server (15 of 15, three runs), product-preview (4 of 4), journeys (179 checks).
