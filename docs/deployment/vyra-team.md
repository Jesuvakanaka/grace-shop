# The people of a business (ZP-1552, ZP-1675)

Only on a server with several businesses. Grace Shop keeps its two roles and its long sessions.

- The owner opens **More, Your team**, writes a name, a WhatsApp number and what the person may do, and sends the link. The link works once, for 3 days, and only with that number (5 wrong tries end it). Only a hash of it is kept, and the secret part is after the `#`, so it is in no log.
- The person chooses a sign-in name and a password. Nobody else ever knows it.
- What each may do is one list: `src/lib/access.ts`. A new API route is refused to managers, creators and viewers until it is named there; `tests/team-access.test.ts` checks every route. Sells (`STAFF`) follows the rule at each route, as in Grace Shop.
- Every request reads the person's row (`src/lib/live-session.ts`): somebody removed is out at once on every phone, and a new role counts at once. A new password ends the sessions of the old one.
- `TeamChange` keeps who changed what. It cannot be edited or erased.
- The owner cannot be removed or changed in the app.

## An owner who lost the password

First call the number Vyra already has for this owner, and be sure it is them. Then:

```
npx tsx server/new-login.ts <business id> <sign-in name> <phone> <who>
```

Send the link to that number only. The old password works until a new one is chosen.

## Not built

A second step at sign-in, a limit on sign-in tries (ZP-1647), limits on the number of people by plan (ZP-991), changing the owner, and reading the `TeamChange` list in the app.
