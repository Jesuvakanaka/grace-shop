# The people of a business (ZP-1552, ZP-1675)

Only on a server with several businesses. Grace Shop keeps its two roles and its long sessions.

- The owner opens **More, Your team**, writes a name, a WhatsApp number and what the person may do, and sends the link. The link works once, for 3 days, and only with that number (5 wrong tries end it). Only a hash of it is kept, and the secret part is after the `#`, so it is in no log.
- The person chooses a sign-in name and a password. Nobody else ever knows it.
- What each may do is one list: `src/lib/access.ts`. A new API route is refused to managers, creators and viewers until it is named there; `tests/team-access.test.ts` checks every route. Sells (`STAFF`) follows the rule at each route, as in Grace Shop.
- Every request reads the person's row (`src/lib/live-session.ts`): somebody removed is out at once on every phone, and a new role counts at once. A new password ends the sessions of the old one.
- `TeamChange` keeps who changed what. It cannot be edited or erased.
- The owner cannot be removed or changed in the app.

## Wrong passwords (ZP-1647)

`src/lib/sign-in-limit.ts`: one person from one address has 5 wrong tries, then 1 a minute. A right password starts it afresh. There are wider limits for one person from all addresses and for one address. A refusal says how long to wait. The counts are in memory, so a restart clears them, and two running programs count apart. Somebody with very many addresses could still keep an owner waiting; then use `server/new-login.ts` only after the attack, because the new password meets the same limit. The address is the last one in `X-Forwarded-For`, as Cloud Run writes it; behind a load balancer change `clientKey` first.

## A second step at sign-in (ZP-1647)

**The owner must use it** (ZP-1628, `src/lib/second-step-rule.ts`): until it is on, the server answers 403 to everything of theirs except setting it up, and the app shows only that. Only `GRACE_ENV=demo` and `test` (made-up data) leave it open; any other name, or none, keeps the rule. An owner who "turns it off" can only add another phone. Helpers, a manager included, may turn it on under **More, Change Password** and do not have to: the approved rule names the owner and Vyra's own administrators. After the password they type 6 numbers from a code app (RFC 6238, `src/lib/one-time-code.ts`), or one of 8 spare codes. Rules are in `src/lib/second-step.ts`:

- A code works once. A wrong code costs a try of the limit above, and so does asking for it.
- The app's key is locked with a key made from the business's own signing key; spare codes are kept only as a fingerprint. **If `JWT_SECRET` changes, codes cannot be checked: these people need a new link.** The same goes for a business brought back on a server with another `JWT_SECRET`.
- "Do not ask here for 30 days" is a cookie for that phone. A new password or a new code app ends it.
- Turning it on signs out every other phone. Turning it off needs the password and a code.
- **A lost phone with no spare codes:** the owner sends a helper a new link; for the owner, Vyra does it as below. Using the link turns the second step off, so be sure who is asking.

## An owner who lost the password or the phone with the codes

First call the number Vyra already has for this owner, and be sure it is them. Then:

```
npx tsx server/new-login.ts <business id> <sign-in name> <phone> <who>
```

Send the link to that number only. The old password works until a new one is chosen.

Somebody of Vyra in the shop itself: `vyra-support.md`.

## Not built

Making the second step a duty for managers, a second step for Vyra's own scripts (they need a Google account that may read the settings; that account's own two-step sign-in is the protection today, and nobody has checked that it is on), changing the owner, and reading the `TeamChange` list in the app.
