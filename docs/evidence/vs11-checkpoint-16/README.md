# VS11 checkpoint 16: taking the tick back counts at once (ZP-1331, ZP-981), 1 Jan 2027

Review of 1 Jan 06:52: tick "I have looked", type, untick, reload at once: Save was possible again. Local, made-up data.

- Before the fix (`before-fix-tick-taken-back.txt`, program `199fc40`, browser and local database): after the reload no
  question was shown, Save was enabled, and a press put the waiting $80 price (and, second case, the waiting photo) on show:
  `"live":true,"waiting":false`, one approval more each time, with the box empty.
- Cause: the tick was written to the kept draft only at the next keystroke, so the earlier "looked" stayed in the draft.
- Fix: `sayLooked` in `ProductForm.tsx` writes the draft at the moment the box is ticked or unticked. Unticked, the draft
  goes back to the revision seen before the websites changed, so the reload asks again and the server refuses (409).
- After (`result.txt`): 40 steps, 518 checks, nothing wrong. Part 6 of step "Typing kept by the form...": waiting price and
  waiting photo, two sessions; tick, type, untick, then two reloads: typing kept, question back, box empty, Save disabled,
  forced press refused by the server, database unchanged; ticked again on purpose: exactly one approval.
- The comparison of the second website now includes its title and photo keys besides price and state; with stock, it is
  equal before and after every case of parts 5 and 6.
- Focused tests: `tests/draft-sites.test.ts` 11 of 11 (1 new). The helper was already right; the fault was in the form,
  so the browser walk is the test that fails before and passes after.
- Limits: as in checkpoint 15 (acknowledgement lives in the tab; imitated devices). Phone comparison stays deferred.
