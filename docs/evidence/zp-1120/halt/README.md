# ZP-1120 MM-15-AC6: Stop all marketing

Local dev server, demo rows only (a post stuck "being posted" and a text message "being sent"), removed after.

- `desktop-stop-card.png`, `phone-stop-card.png`: the card on Marketing → Settings. One red button (at least 44px tall),
  then "Still to stop": each item the app cannot finish by itself, named in plain words, with what to do and a link.
- `desktop-stop-confirm.png`, `phone-stop-confirm.png`: the confirmation, which says what happens and what is kept.
  The confirm button carries the same words as the card's button.

The press itself (live posting off, running ads paused, one activity row) is covered by `tests/marketing-halt-db.test.ts`
and `tests/marketing-ads-db.test.ts`; it was not pressed here because the screenshot database has no real ads.
