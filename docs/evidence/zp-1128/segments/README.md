# ZP-1128 (MM-12) step 2: people who bought, people who asked

Local dev server (UAT mode, so nothing can go out). Demo rows only ("Demo Buyer 1–5" with their sales, two cash sales
with no phone), removed afterwards. The local database also holds three older demo sales, which is why the gap line
says 5 of 10.

| File | What it shows |
| --- | --- |
| `*-message-form-group.png` | The message form with Group set to "People who bought from you" and "How many months back (suggested 12)". The months field only appears once a group is chosen (adds 85px on a phone, nothing on desktop). |
| `*-message-group-count.png` | A message to past buyers: "People who bought from you in the last 12 months: 5 found, 3 may get offers this way." and the gap line "5 of 10 sales in that time have no phone number that matches a contact, so those buyers are not included." The gap line appears only for the buyers group. |

Checks recorded by the script (both sizes): both fields have a `<label for>`, both are 46px tall, the group is a native
select (keyboard and screen reader as usual). Text is the existing slate-600/700 on white (above 7:1).
