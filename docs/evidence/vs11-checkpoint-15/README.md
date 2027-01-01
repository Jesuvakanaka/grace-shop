# VS11 checkpoint 15: the question survives reloads (ZP-1331, ZP-981), 1 Jan 2027

Review of 1 Jan 04:34: reload, do not tick "I have looked at my websites below", type, reload again: Save became possible
and the waiting offer went on show. Local, made-up data; nothing merged or released.

- Before the fix (`before-fix-double-reload.txt`, walk on the program of `507aade`): after the second reload a forced press
  saved; the database showed `"live":true,"waiting":false,"price":70` and one approval more (6), with no yes from the owner.
- Cause: every keystroke kept today's state of the websites as "seen" in the draft, so the second reload found nothing changed.
- Fix: `seenToKeep` in `src/lib/websites/draft-sites.ts`. While websites changed and the owner has not ticked the box, the
  draft keeps what it saw before. The form also sends the server only what the owner acknowledged, so the server refuses
  (409) even if the button were enabled by a fault.
- After (`result.txt`): 40 steps, 494 checks, nothing wrong (walk `HEAD`, program `199fc40`). Step "Typing kept by the form..." part 5 walks four cases in
  two sessions (waiting price $70, waiting photo, refused save with $75, taking off), each with three reloads and typing
  between: the question stays, Save stays disabled, a forced press is refused by the server, the database is unchanged
  (offer, approvals, stock, other websites), typing is kept; after the tick, exactly one approval (none for taking off).
- Focused tests: `tests/draft-sites.test.ts` 10 of 10 (5 new); real-app "approval" tests 5 of 5.
- Phone comparison (ZP-1673): Michael, 1 Jan 2027: deferred for now. Not built.
- Limits: the acknowledgement lives in the browser tab (sessionStorage); another tab or device opens the form fresh and sees
  the websites as they are. Imitated devices only. During part 5 the shirt is also on the second website
  ("tech") at its own $33 and photo; that offer is compared after every case and at the end, and never moved.
