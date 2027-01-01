# Checkpoint 19: notices that are not lost and not sent twice (ZP-1668, ZP-1557)

Answer to the checkpoint 18 review of 1 January 2027, 08:06 UTC. One machine, made-up owners, a pretend sender, throwaway
databases. Nothing was sent, merged or released.

| File | What it is |
|---|---|
| `before.test.ts.txt` | Four checks, one for each finding, written to say what should be true |
| `before-325e8d8.txt` | Those four on the program as reviewed (`325e8d8`): 0 of 4 pass |
| `after-same-script.txt` | The same four, unchanged, on the corrected program: 4 of 4 pass |
| `notice-delivery.txt` | `experiments/vs11-isolation/notice-delivery.test.ts`: 22 of 22 (11 older, 11 new) |

| Finding | Before | After |
|---|---|---|
| 1. By-hand list ignores the owner's "only what I must know" | the list offered a WhatsApp link for a refused reminder | the list and the program ask one function (`outsideNow`); refused is on neither, must-know on both |
| 2. Sent, result not written, next round sends again | sender asked 2 times | a `STARTED` line is written before asking; a try without an end is asked about (`Sender.check`), never re-sent on a guess; sender asked 1 time |
| 3. Sender's error text with the address kept | address in `attempt.problem` and `lastProblem` | one word from `PROBLEMS`; the database refuses anything else; a person's typed reason has addresses and numbers hidden |
| 4. Visit message lost silently | owner never told | written at the next look from the visit row (`tellOfVisits`), once, also with ten looks at once |

Found while trying to break the new work, and corrected in the same commit:
- a second round that had read the message before the first one failed could try again inside the waiting time (the hold now
  looks at the wait as it is at that moment);
- an answer from the sender that is no answer at all counted as a plain failure (now a doubt);
- a person could send by hand while a try was in doubt (the list now says DO NOT SEND THIS BY HAND YET and gives no link);
- a try in doubt for a message that was then paid was never asked about (now asked and written down, never re-sent);
- my first "before" check for finding 1 failed for the wrong reason (a business id of one letter, which the directory
  refuses). It was corrected and run again on `325e8d8` before this was written.

Limits: only a pretend sender exists; nothing starts a sending round on a timer; a real provider must deliver one key once
and answer `check` truthfully; two servers with clocks more than a minute apart are not tested; the by-hand list shows the
owner's number on purpose (the person must write to it) and is not for Linear or a chat.

## Bills and payments, looked at the same way (ZP-1556)

| File | What it is |
|---|---|
| `bills-before-e0a9398.txt` | two new checks on the program before this change: 0 of 2 |
| `bills-after.txt` | `tests/vyra-bills.test.ts` and `tests/service-plans.test.ts` after it: 23 of 23 |

- One payment number given for two bills at the same moment: the database already let only one through (no money was ever
  counted twice), but the second person got "The database refused." and nothing was written down. Now they get "This payment
  already paid another bill", and the refusal is written on that bill.
- A payment that paid a bill could afterwards be written down by hand for another website in the library (`pay`). The
  command a person uses already refuses by-hand payments while bills are switched on, so this needed somebody to go around it.
  Now the library refuses too, also at the same moment (one lock for each payment number, `payment-once.ts`).
