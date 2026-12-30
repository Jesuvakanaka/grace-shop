# The whole of Vyra Start joined with master: what was built and tested

30 December 2026. Joined commit `3a9f22b69256` of `vs11/zp-975-integration`, against `master` `3e241f1`. The join itself is `415ee4d`: the stack
`vs11/zp-975-review-evidence` (`fcc89e9`) with `master`. Not merged, not released, no pull request. One cloud machine, made-up data, clean checkouts.
`changed-files.txt` lists every changed file. To repeat it, one step at a time:

    for s in prepare checks signed-in browser rollback clean; do experiments/vs11-isolation/integration.sh $s /tmp/joined 3a9f22b; done

## The conflict
One, in `src/lib/products.ts`. Master's check of the price is kept, and a price sent by the form is used, as in #123. `tests/uat-cycle1-fixes-db.test.ts`
(master's own) and `tests/business-rules.test.ts` pass.

## Results

| File | Result |
| -- | -- |
| 0-migrations.txt | exit code 0  |
| 1-types.txt | exit code 0  |
| 2-lint.txt | exit code 0  |
| 3-build-single-shop.txt | exit code 0  |
| 4-build-several-businesses.txt | exit code 0  |
| 5-focused-1.txt | exit code 0  pass 760  fail 0  skipped 0  |
| 5-focused-2.txt | exit code 0  pass 160  fail 0  skipped 0  |
| 5-focused-3.txt | exit code 0  pass 112  fail 0  skipped 0  |
| 6-other-time-zone.txt | exit code 0  pass 108  fail 0  skipped 0  |
| 7-isolation.txt | exit code 0  pass 19  fail 0  skipped 0  |
| 8-real-app.txt | exit code 0  pass 70  fail 0  skipped 0  |
| 9-upgrade-of-a-filled-shop.txt | exit code 0  |
| 10-signed-in-before-and-after.txt | exit code 0 44 screens, 2 people, 2 sizes; 80 addresses, 3 ways: 10 with only the new empty field "specs", 0 different.  |
| 11-storefront-smoke.txt | exit code 0   1 skipped   19 passed (28.5s)  |
| 12-signed-in-browser-tests.txt | exit code 1   1 failed   17 passed (51.8s)  |
| 13-server.txt | exit code 0  pass 15  fail 0  skipped 0  |
| 14-first-visit-on-a-phone.txt | exit code 0 22 steps in 1.7 minutes of a computer, 61 pictures in /tmp/joined/first-visit. Nothing wrong.  |
| 15-products-test-on-master.txt | exit code 1   1 failed  |
| 16-rollback-master-writes-to-the-updated-database.txt | exit code 0  |
| 17-rollback-master-reads-the-updated-shop.txt | exit code 1 44 screens, 2 people, 2 sizes; 80 addresses, 3 ways: 0 with only the new empty field "specs", 2 different.  |

## Failures, and what they are
- **12 and 15: `tests/e2e/products.spec.ts` fails, on master too, at the same line** (it expects the RMB cost in another column). Not caused by the join, not
  changed here. These browser tests are not part of the checks at GitHub.
- **17, going back:** 2 answers differ only by the moment a settings row and a log line were made in each copy of the database.
- 11: the 1 skipped test is about the keyboard and runs only for the computer size.

## Found by this work and corrected in it
1. The owner's download made its times by hand, which master forbids (`shop-day-calendar-db.test.ts`). **This test already failed on our own branches since
   ZP-1558 (`8fe0df3`)** and was not seen, because only focused tests were run there.
2. Three things on Grace Shop's own signed-in screens had changed: the "Products" link on Categories was gone, the opening hours had less room, one line on Add with AI
   had other letter spacing. All three are as on master again. All 176 views (44 screens, owner and staff, phone and computer) now give the same picture and words.
3. The pay screen could show the old price for a moment after a new choice. The server already refused a bill at such a price.
4. `node --test --test-force-exit` can leave out the last results of a file without a word (756 of 760). The script no longer uses it for many files, and
   the counts here and in `../vs11-checkpoint-02` were compared with the tests in the source: none is missing.

Seen, on master as well, not changed: staff who open Import history get an error in the page, because the answer is a refusal and the page expects a list.

## The one difference that stays
A product has a new empty field `specs` in 5 answers, for owner and staff.

## Going back
Revert the one merge. The updates of the database only add; none removes or changes a column of master. Steps 16 and 17 tried it: after all updates, master's own
program filled a new shop (products, sales, credit, expense, supplier) and showed the filled one the same in all 176 views. The new tables can stay.
Pictures added to a second business's folder are not touched by this. A new package comes with it: `qrcode-generator` 2.0.4 (MIT).

## Not here
No run at GitHub, no full test run (`npm test` has 207 files; 45 were chosen, listed in `experiments/vs11-isolation/integration-tests.txt`: every test file either side
changed, and every one that names a file #123 changed). No real phone, nothing on Google, no speed measured, and not joined with the till.
