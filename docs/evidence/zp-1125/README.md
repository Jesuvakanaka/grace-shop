# ZP-1125: a sale at 00:30 Harare after the switch day

Scratch database migrated on 29 November 2026, so its switch day S is 30 November. The server clock and the browser
clock (time zone Africa/Harare) were both set to about 00:32 Harare on Wednesday 2 December (22:32 UTC on 1 December).
A demo sale was seeded at 23:50 Harare on 1 December. All rows are demo rows; the database was dropped afterwards.

Each size entered one sale of $40 on the Daily Log (desktop first, then phone, so the phone shows $80).

| Screen | Desktop | Phone | What it shows |
| --- | --- | --- | --- |
| Daily Log | desktop-1-daily-log-sale.png | phone-1-daily-log-sale.png | "Today: Wednesday 2 December 2026"; the sale is recorded |
| Dashboard | desktop-2-dashboard.png | phone-2-dashboard.png | Today is 2 December; today's sales $40 (desktop), $80 (phone) |
| Sales | desktop-3-sales-today.png | phone-3-sales-today.png | Starts on 2 December and lists the 00:32 sale; the 23:50 sale of 1 December is on 1 December only |
| Cash Position | desktop-4-cash.png | phone-4-cash.png | Starts on 2 December with the sale in cash sales |
| Day Closing | desktop-5-closing.png | phone-5-closing.png | Starts on 2 December with the sale in cash sales; no 22-hour line |
| Day Closing, S | desktop-6-closing-switch-day.png | phone-6-closing-switch-day.png | 30 November: "This day is 22 hours long…" |

Read from the pages: the date fields on Sales, Cash Position and Day Closing held 2026-12-02 at both sizes. The
Sales list for 2026-12-01 held the 23:50 sale, and the list for 2026-12-02 did not.

After review the switch-day line was reworded to name its date, so it reads right on any later day. The two
`*-6-closing-switch-day.png` shots were retaken on 29 November 2026 (a fresh scratch database, S = 30 November, real
clock) and show the current wording: "Monday 30 November 2026 is 22 hours long. It is the day the shop moved to Harare
days: it ends at midnight in Harare instead of 2 am, and every day after it runs midnight to midnight Harare time."
(`tests/shop-day.test.ts`, "only day S carries a note"). The other shots are from the first walk.
