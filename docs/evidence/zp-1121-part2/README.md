# MM-16 part 2: tap size, labels and plain words on the marketing, website and Insights screens

Taken on 29 November 2026 on a scratch database that held demo rows only and was dropped afterwards. The phone is an iPhone 13 (390px wide) and the desktop is 1280px wide. The development-only Next.js overlay is hidden, so the shots match the built app that owners use.

| Shot | What changed |
| --- | --- |
| phone-marketing.png, desktop-marketing.png | The marketing tab bar is 44px tall instead of 40px. |
| phone-marketing-enquiries.png | The Open / Follow up today / Won / Lost / All filters are 44px tall. |
| phone-marketing-contacts.png | The file picker is 44px tall. It and the pasted list are named for screen readers. |
| phone-insights.png, desktop-insights.png | On a phone the range buttons, section links and CSV links are 44px tall. On desktop only the range buttons grow, from 40px to 44px. |
| phone-website-categories.png, phone-website-reviews.png | On a phone the website tabs and the review filters are 44px tall. Extra space above each tab makes the tab taller, so the underline stays where it was. |
| phone-website-settings.png | The opening-hours checkboxes and the logo upload buttons are 44px. These come from the shared rules in part 1. |

Two changes don't show in the shots:

- **Results date note:** the note on Results no longer says "(ZP-1125 will line them up)". It now reads: "Sales and takings count by the shop's day, which is the Harare day since the shop moved to Harare days (before that, a sale between midnight and 2 am counted on the day before)."
- **Show archived campaigns:** this and the "Credited sales" details toggle are 44px on a phone. The demo database has no records to open them with.

After the fix, the sweep checked these 23 screens at 390px, 360px and 1280px. It found no unlabelled field, no tap target under 44px, no text under 4.5:1 and no ticket codes.

The sweep did not cover the detail screens that need a record: one campaign, one piece of content, one enquiry, one message or one capture. The demo database has none to open. They use the same shared tabs, buttons and styles, and `tests/a11y-screens.test.ts` checks their source.

## After review

- **Word buttons:** buttons that are only words now share `.link-btn` (underlined) or a 44px phone size. That covers Refund, Cancel unpaid sale, Correct, Show archived campaigns, the product capture links and the Insights sort and "Show all" buttons. The test fails on any `<button>` without a size, and on a bare `underline` button.
- **Fields:** the shared `.input` and `.select` are at least 44px tall. The refund amount was 43px at 360px wide.
- **File pickers:** every hidden file picker is named after its button, for example "Add photo", "Upload image" or "Add video".
- **Import:** the drop area is now a keyboard button with a visible focus ring. Before, a keyboard could not pick a file on Import.
- **Dashboard:** "See all" is at least 44px wide.

The sweep then ran again over all 39 admin screens at 390px, 360px and 1280px, with every details section opened, every collapsed toggle opened and the Sales refund form open. It found no unlabelled field, no tap target under 44px, no text under 4.5:1, no ticket code and no page-level horizontal scroll. The 📦 placeholder picture is not text, so the contrast rule doesn't apply to it.
