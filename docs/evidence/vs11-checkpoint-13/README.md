# VS11 checkpoint 13 (31 Dec 2026): what ZP-1672 and ZP-1673 ask for, against what is walked

Made-up data, one machine, sample AI, draft WhatsApp messages only. This is evidence towards the two demonstrations, not
the demonstrations themselves, and not acceptance. Commits `e943e81` and `507aade`; whole proof from a clean copy of
`507aade` in `run-record.txt` and `result.txt` (39 browser steps, 413 checks, 149 pictures, nothing wrong).

## ZP-1672, fashion website
| Point of the issue | Where it is walked | State |
|---|---|---|
| Immersive design; own colours, words, phone and contact per website | journeys E ("Website 2: its own words, number and colour"), A | walked |
| Immersive only on Plus or Premium | `real-app.test.ts` "a plan that is full…" and plan tests | tested, not in the browser walk |
| Open the right garment from a shared link; sizes and colours; back to the same feed place | G "The fashion feed comes back to where the customer was", G fashion search and share | walked |
| Publish and withdraw an offer of one website; other website's price, photos and stock unchanged | B (both steps), G "Typing kept by the form…" | walked |
| Availability without a delivery promise | G finished sizes, counts by size, sold out by itself | walked; no delivery wording exists |
| Edit a selection of several products; variant details, links, seller; one enquiry event; no stock or payment | G (three selection steps), G "$20 product…" | walked |
| 320 wide | G "A small phone (320 wide)…" | walked (emulated) |
| Keyboard access | G "Fashion website, the awkward cases…": Tab to size M, Enter, Tab to WhatsApp | walked for the fashion product page; the electronics website is walked end to end (below) |
| Inactive link | same step: a product taken off, and an address that never was: 404, plain words, a way on | walked |
| Missing media | same step: the photo file is moved away; page opens, plain tile, no broken picture | walked |
| Sold-out variant | G finished sizes; "$20 product… when Small is gone" | walked |
| Simulated delivery until a live test is authorised | all messages are read from the link, never sent | as required |

## ZP-1673, electronics website
| Point of the issue | Where it is walked | State |
|---|---|---|
| Technology design, brand, right enquiry number | C, E | walked |
| Brand and price filters | G "Electronics website, the awkward cases…" | walked |
| Model, RAM, storage | C; `real-app.test.ts` "electronics: two versions of one phone" | walked / tested |
| Condition, warranty, accessories ("In the box") | G electronics step: typed by the owner, found by filter and by word, shown on the page | walked |
| Currency | every price is in US dollars; there is no other currency in Vyra Start | one currency only |
| No match, and reset | G electronics step: "Nothing matches", "Show all products" | walked |
| Two configurations of one phone at different prices; identity kept through filtering, sharing, enquiry editing | C (three versions), G selection steps | walked |
| …and through withdrawal | G electronics step: the list drops the phone and names it ("Kite 7 phone, 12 GB / 256 GB is not on this website any more") | walked; the naming is new in `e943e81` |
| Facts not inferred from pictures | only what the owner typed is shown (same step); the sample AI is not a real one | walked for typed facts; real AI waits for Michael |
| Private supplier fields stay private | `real-app.test.ts` (no cost or item number in public pages) | tested |
| No fashion products or stale selections after switching shops | G "The selection belongs to that website only", F | walked |
| Phone and desktop | C and G tablet/computer steps | walked (emulated) |
| Comparison decision | deferred: not built (see docs/storefront/designs.md); Michael has not asked for it | open, Michael's call |

## Failing before
`list-names-what-left-before.txt`: the list could not say which product left. Everything else in the two new steps
passed the first time it was walked; it is new proof, not new function.

## Limits
- Emulated screens; no real phone, screen reader or real owner. Keyboard is walked on one page.
- Nothing is sent on WhatsApp; no live delivery test (not authorised).
- These are not the demonstrations of ZP-1672/ZP-1673 themselves: those wait for the review to clear them.

## Correction asked by the review of 12C (31 Dec 15:50): the changed photo is shown, `507aade`
Before: the restored form said a website "has its own photos" and linked to them (picture
`draft-after-reload-photo-waiting` of checkpoint 12C). Now the form shows the website's own photos beside that website.
Walked with two sessions in journey G ("Typing kept by the form…", part 4): a photo changed by another session waits; after
a reload the form shows that very photo and it loads; looking approves nothing (not on show, no approval, same stock, other
websites the same); only after "I have looked at my websites below" and Save is it on show, with the photo the owner saw
and exactly one new approval.

## Keyboard only, electronics website (journeys step added after `507aade`; no program file changed)
Search box and Enter; Filters opened with Enter; a tick with Space; Tab never lands on the page behind the open filters;
Escape closes them and the keyboard is back on the Filters button; a phone opened with Enter; "Add to list"; the list;
"One more"; Send on WhatsApp reached, its draft right. A visible focus mark is checked at each stop. All of it worked as
it was. Result of that walk: `result-keyboard-walk.txt` (40 steps, 439 checks, nothing wrong), run on the build of
`507aade`. The other suites were not run again for it: only the walk's own file changed.
