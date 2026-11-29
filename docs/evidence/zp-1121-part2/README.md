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

## Links (second review)

The sweep and the source test now count links as well as buttons. A link on its own line is 44px on a phone (`.link-btn` or `.tap`, so it looks the same). A link in the middle of a sentence may stay the size of its words only when the place it opens is also a marketing tab; it is marked `.inline-link` so each one is a deliberate choice, and the test counts them (13 in the code: Approvals, Ads, Settings and Channels on Quick post, and the record links under Results).

- **See all follow-ups** (Overview) and **Back to Overview** (Follow-ups): 44px. Follow-ups is not a tab, so this link is the only way there.
- **Approvals** (Quick post), **Channels** (Quick post connections) and **enquiries** (Results): inline. Each is also a marketing tab.
- **All** on Reviews is at least 44px wide.
- The rest the new test found: back links on the record screens, View on website, the tracking and "View on Facebook" links, Confirm links, the follow-up titles, menu rows and the website tabs.

The record screens were swept too. On the scratch database a campaign, a piece of content, an enquiry, a message draft, a capture draft and a contact were made through the app's own APIs, with demo names. All 44 screens (the 39 above and the 5 record screens) at 390px, 360px and 1280px, with every section open, show no small tap target, no unlabelled field, no text under 4.5:1, no code and no sideways scroll. The 📦 placeholder picture is still the one exception.

The capture screen showed two more things, both fixed:

- **AI cost estimate** was 3.73:1 and is now darker.
- **A failed AI step** showed the AI service's raw reply ("429 You have no credits remaining… https://…"). It now says, in plain words, that the AI service is busy or out of credit, or did not accept the key. Drafts saved with the raw text earlier are worded again when shown.

| Shot | What it shows |
| --- | --- |
| links/phone-marketing-follow-ups.png | Back to Overview at 44px. |
| links/phone-marketing-enquiries-1.png, links/phone-marketing-campaigns-1.png | The record screens, with their back links at 44px. |
| links/phone-website-reviews.png | The review filters, with All at 44px wide. |
| links/phone-capture-1.png, links/desktop-capture-1.png | The plain words for a failed AI step. |
