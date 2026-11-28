# ZP-1120 MM-15-AC5: export, erase and retention

Local dev server, two demo contacts per run ("Demo Customer A/B", made-up numbers), removed after. The contact list was
filtered to the demo rows so no other record is shown.

- `desktop-contacts-download.png`, `phone-contacts-download.png`: the **Download contacts (CSV)** button next to search
  and filter (44px tall). The download was taken in the run: file `vyra-contacts-YYYY-MM-DD.csv`, header row
  `Number,Name,Phone,Email,Added from,Added on,Offers by WhatsApp,…,Feedback requests by Email`.
- `desktop-erase-section.png`, `phone-erase-section.png`: a contact opened with **Consent and privacy**. Under the consent
  form, "Erase this person" says in plain words what goes and what is kept, with one red button (44px).
- `desktop-erase-confirm.png`, `phone-erase-confirm.png`: the confirmation names the person and repeats what is removed for
  good and what is kept. "This cannot be undone."
- `desktop-after-erase.png`, `phone-after-erase.png`: after confirming, a plain note at the top; the person is no longer
  listed. In the database the contact's name and phone are empty and `erasedAt` is set.
- `desktop-settings-retention.png`, `phone-settings-retention.png`: Settings → "How long to keep personal details". Off by
  default, two labelled month fields with the suggested 24 and 12 shown, and its own Save button (44px).

Keyboard check of the erase dialog (Playwright, desktop and phone): Enter on the Erase button opens it with focus on
Cancel; Tab moves to "Erase for good" and wraps back to Cancel; the dialog is labelled "Erase Demo Customer A …?";
Escape closes it and the contact is still there. Every retention field has a label.

The rules themselves (what is cleared, what is kept, repeat-safety, owner only, counts-only logging, retention off by
default, CSV formula escaping) are covered by `tests/marketing-privacy-db.test.ts`.
