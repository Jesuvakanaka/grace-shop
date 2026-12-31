# VS11 checkpoint 12C (31 Dec 2026)

Answers the independent review of 31 Dec 14:42 on ZP-1669. Made-up data, one machine. Nothing is accepted, merged or released.

| What | Linear | Commit | Failing before | Passing after |
|---|---|---|---|---|
| Typing kept by the product form never brings back a website tick that is no longer true; what was typed is kept after a refused save; the owner confirms they looked | ZP-1331, ZP-981 | `4febdd0` | `draft-restore-before-96aa0b5.txt` | `run-record.txt`, `result.txt` (journey G, "Typing kept by the form…"), `tests/draft-sites.test.ts` |

## Before
The new browser step was run against a build of `96aa0b5` (the commit the review looked at). The owner types with the
fashion website ticked, another database session takes the shirt off that website, the tab is reloaded. The old tick came
back, nothing was said, and the save put the shirt back on show: `"live":true … "approvals":3`.

## After (`4febdd0`), two sessions: the owner's browser, and the walk's own database connection
1. Reload after a withdrawal: typing kept; the website is not ticked; the owner is told which website; saving waits for
   "I have looked at my websites below". Saved: description written, still off, no approval, stock and other websites the same.
2. Ticked again on purpose: on show again, one new approval.
3. A helper's $65 waits while the form is open: save refused, nothing written. Opened again: typing kept, "its own price,
   $65" and "off this website until you look" are shown; nothing is approved until the owner ticks that they looked and saves.
4. Reload after a waiting photo change: typing kept, the form says the website has its own photos, nothing approved by looking.

## Limits
- The form names the website and shows its price and that it has its own photos; it does not show the new photo itself (the link "Look at what changed" does).
- A draft lives in the browser tab only. Emulated phone; no real owner has tried it.
