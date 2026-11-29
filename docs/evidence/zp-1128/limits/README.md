# ZP-1128 (MM-12) step 1: message limits and quiet hours

Local dev server (UAT mode, so nothing can go out), demo rows only ("Demo Customer 1–10", removed afterwards).
Taken at 03:19 Harare time, so the default quiet hours (20:00 to 08:00) were in force.

| File | What it shows |
| --- | --- |
| `desktop-messages-limits.png`, `phone-messages-limits.png` | Messages screen: "Most messages one person gets" (2 in 7 days) and "Quiet hours, Harare time" (20:00 to 08:00), with the suggested values in each heading. |
| `desktop-message-waiting-skipped.png`, `phone-message-waiting-skipped.png` | A message being sent: "Waiting and skipped" says 3 people wait because of quiet hours, then one line per skip reason with its count. |

Checks recorded by the script (both sizes):

- Every field has a `<label for>`: Messages, In this many days, From, Until; the switch is inside its label.
- Heights: number and time fields 46px, the switch row 48px, "Save limits and costs" 44px.
- Keyboard: Tab goes Messages → In this many days → the quiet hours switch → From (hours, minutes, AM/PM) → Until → Save.
- Text is the existing slate-600/700 on white (above 7:1).

The demo message was made directly in the database for the picture, so its "Sending now reaches 0 of them" line and the
"cannot be sent right now" reasons (UAT, live off, no channel) are expected and unrelated to this change.
