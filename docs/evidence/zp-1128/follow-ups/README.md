# ZP-1128 (MM-12) step 3: follow-ups for the owner

Local dev server (UAT mode, so nothing can go out). Demo rows only ("Demo Customer …", seven follow-ups: six due, one
later), removed afterwards. No other open follow-ups existed locally.

| File | What it shows |
| --- | --- |
| `*-overview-followups.png` | Overview: "Follow-ups due", 5 lines (capped) and "See all (6)". No buttons on Overview. When nothing is due this card is one line: "No follow-ups due. See all follow-ups". |
| `*-followups-due.png` | Follow-ups page (`/marketing/follow-ups`, not a tab): Due / Later / Done, each line with the person, when it is due, one permission phrase and the note, then Done and Not needed. No phone numbers. |
| `*-followups-add-setting.png` | "Add a follow-up" (a person, a date, a short note) and "After a sale" (On, 7 days), both opened; pressing Add with no person says "Choose the person to get in touch with." |

Checks recorded by the script (both sizes):

- Overview card: 5 lines, 0 buttons, "See all (6)" 44px tall.
- Done, Not needed and the Due/Later/Done buttons are 44px tall.
- Every field has a `<label for>` (Person, When, Short note, Days after the sale).
- Keyboard: focus Done and press Enter marks it done (then put back for the picture).
- No phone number appears in the list text.
