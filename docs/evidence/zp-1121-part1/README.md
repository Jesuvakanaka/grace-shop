# MM-16 part 1: labels, tap size and contrast on the money, stock and settings screens

These screenshots were taken on 29 November 2026 on a scratch database holding demo rows only, which was dropped afterwards. The phone is an iPhone 13 (390px wide) and the desktop is 1280px wide. The development-only Next.js overlay is hidden, so the shots match the built app owners use.

| Shot | What changed |
| --- | --- |
| phone-daily-log.png | The Record Sale / Expense / Payment tabs are 44px tall. Every field is tied to its label. |
| phone-cash.png | The Cash / Debtors / Creditors / Expenses tabs are 44px tall. |
| phone-reports.png | The report buttons are 44px tall. |
| phone-products.png | The checkboxes are 20px, and the whole line around each one can be tapped (44px). The search box has a name for screen readers. |
| phone-closing.png, desktop-closing.png | The green, red and amber figures are one shade darker and now reach 4.5:1 on their tiles. |
| desktop-marketing.png | The page subtitle (shared by every marketing and website screen) is darker: from 3.73:1 to above 4.5:1. |
| desktop-products.png | Desktop is unchanged apart from the 20px checkboxes. |

On desktop the tabs keep their earlier size. The 44px minimum applies only below 1024px, where people tap instead of click.

The sweep after the fix found no unlabelled field, no tap target under 44px and no text under 4.5:1 on these screens at 390px, 360px and 1280px. The one exception is the 📦 placeholder picture on Products and the Dashboard. It is a picture rather than text, so the contrast rule doesn't apply to it.
