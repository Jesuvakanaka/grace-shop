# ZP-1128 (MM-12) step 1: message limits and quiet hours

Local dev server (UAT mode, so nothing can go out), demo rows only ("Demo Customer 1–10", removed afterwards).
Taken at 03:19 Harare time, so the default quiet hours (20:00 to 08:00) were in force.

| File | What it shows |
| --- | --- |
| `*-messages-limits-closed.png` | Messages screen: "Limits and costs" is closed by default, with a one-line summary ("Up to 100 a day · 2 per person in 7 days · quiet 20:00 to 08:00"). The list of messages now starts about 1,160px down on a phone (was about 1,800px). |
| `*-messages-limits-open.png` | Opened (Enter on the summary): daily limit, "Most messages one person gets", "Quiet hours (Harare time)", each with one small help line, then the costs. |
| `*-messages-limits-error.png` | "Messages" left empty and saved: "Messages one person gets must be a whole number from 1 to 20.", shown next to the save button. |
| `desktop-message-waiting-skipped.png`, `phone-message-waiting-skipped.png` | A message being sent: "Waiting and skipped" says 3 people wait because of quiet hours, then one line per skip reason with its count. |

Checks recorded by the script (both sizes):

- Every field has a `<label for>`: Messages, In this many days, From, Until; the switch is inside its label.
- Heights: the summary 48px (68px on a phone, two lines), number and time fields 46px, the switch row 48px, "Save limits and costs" 44px.
- Keyboard: the summary is a native disclosure (Tab to it, Enter opens); then Tab goes through the fields in order to Save.
- Text is the existing slate-600/700 on white (above 7:1).

The demo message was made directly in the database for the picture, so its "Sending now reaches 0 of them" line and the
"cannot be sent right now" reasons (UAT, live off, no channel) are expected and unrelated to this change.
