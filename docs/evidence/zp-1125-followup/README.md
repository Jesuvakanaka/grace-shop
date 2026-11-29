# Closed days refuse expenses; "Today" on Sales and Expenses

Scratch database migrated on 29 November 2026 (S = 30 November), real clock, browser time zone Africa/Harare. The day
Sunday 29 November 2026 was closed by a demo owner before the walk. Demo rows only; the database was dropped afterwards.

| Screen | Desktop | Phone | What it shows |
| --- | --- | --- | --- |
| Daily Log, Record Expense | desktop-1-daily-log-expense-refused.png | phone-1-daily-log-expense-refused.png | A $7 cash expense today is refused: "Today (Sunday 29 November 2026) is already closed, so no expense can be added to it. Record it tomorrow and note the real date." |
| Sales | desktop-2-sales-today.png | phone-2-sales-today.png | "Today: Sunday 29 November 2026"; the date field (labelled "Filter by Date") holds 2026-11-29 |
| Expenses | desktop-3-expenses-today.png | phone-3-expenses-today.png | The same Today line and labelled date field |

After the walk the database held no expense and no cash position: the refused expense left nothing behind. The
message is rose-700 on rose-50, the same error box as every Daily Log form.

The Daily Log always records an expense at the current time, so today is the only closed day it can meet. Through the
API, another closed day gets the fact only ("Saturday 10 April 2032 is already closed, so its expenses cannot
change."), and an imported row gets "2032-04-20 is already closed, so its expenses cannot change. This row was left
out." (`tests/import-expenses-db.test.ts`).
