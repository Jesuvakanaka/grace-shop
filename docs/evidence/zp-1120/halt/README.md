# ZP-1120 MM-15-AC6: Stop all marketing

Local dev server, demo rows only (a post stuck "being posted" and a text message "being sent"), removed after.

- `desktop-stop-card.png`, `phone-stop-card.png`: the card on Marketing → Settings. One red button (at least 44px tall),
  then "Still to stop": each item the app cannot finish by itself, named in plain words, with what to do and a link.
- `desktop-stop-confirm.png`, `phone-stop-confirm.png`: the confirmation, which says what happens and what is kept.
  The confirm button carries the same words as the card's button.

- `desktop-stop-after-press.png`, `phone-stop-after-press.png`: after a real press with one demo ad whose pause could
  not go through (its account is not connected). The card says what did stop, does not say "everything is stopped",
  and warns in a red box (`role="alert"`) that the ad may still be spending money.

Keyboard check of the confirm dialog (Playwright, desktop and phone): it opens with focus on Cancel; Tab and Shift+Tab
stay on its two buttons; Escape closes it and focus returns to the Stop button; both buttons are 44px tall; the dialog
is labelled by its title.

The press itself (live posting off, running ads paused, one activity row) is covered by `tests/marketing-halt-db.test.ts`
and `tests/marketing-ads-db.test.ts`; the after-press screenshots used a demo ad only, on a local database.
