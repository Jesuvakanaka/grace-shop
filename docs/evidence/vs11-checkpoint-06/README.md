# Checkpoint 06: evidence

31 December 2026, one cloud machine, made-up data. Nothing was merged, released or bought; no pull request; GitHub ran nothing for these commits.
ZP-975, ZP-976, ZP-495 and ZP-1678 are **not accepted**.

| Review finding (checkpoint 05) | Answer | Proof | Repeat it with |
| -- | -- | -- | -- |
| A shop could be brought back with a database of one moment and photos of another; a missing photo was only a line of text | `server/backup.ts restore` now stops before any change when the saved database names a file that is neither in the backup nor in the shop's storage | `recovery.txt`: refused, the photo named, rows and photos of the shop and of the others unchanged, nothing put aside. With the old program the same run fails at that line | `GRACE_MULTI_BUSINESS=true npx next build && npx tsx experiments/vs11-isolation/recovery.ts` |
| Repeat with matching media; verify hashes and the second business | Same run: with the photo back, every row and every photo is byte for byte as before the damage; the second shop's rows and photos are the same | `recovery.txt` | the same |
| Distinct source and target | `--other-server` refuses a backup saved from the database it would go into; the job of the Google rehearsal also stops if the two addresses are the same | `recovery.txt`; `docs/deployment/vyra-restore-rehearsal.md` step 4 | the same |
| Nothing else of bringing back broke | The server as its own program | `server.txt`: 15 of 15 | `npx tsx --test --test-force-exit experiments/vs11-isolation/vyra-server.test.ts` |
| Formula counts were self-reported | A program works the hosting totals out again from the typed-in prices and compares, and counts formulas and errors | `cost-check.txt`: 518 formulas, 0 errors, 15 totals equal | `python3 experiments/vs11-isolation/cost-check.py` |
| Limits, security and support, offline | `docs/architecture/vyra-hosting-providers.md`, with source and date for each line and what was not found | the document | read the sources |
| Cost inputs for ZP-1671 | `docs/architecture/vyra-cost-inputs.csv`: 89 lines, 16 of them marked NOT KNOWN | `cost-check.txt` | `python3 experiments/vs11-isolation/cost-check.py --export` |
| "Accepted" for the four Prisma findings | Now "proposed, until the owner has looked", with a correction that brings `npm audit --omit=dev` to 0 without Prisma 8 | branch `vs11/zp-495-prisma-findings`, `docs/evidence/vs11-hardening-4b4b4d1/prisma-check.txt` | on that branch: `npm ci && npm audit --omit=dev` |

Branches: `vs11/zp-975-restore-photos` `102217e` and, on top of it, `vs11/zp-976-providers` (this one), both on `vs11/zp-975-integration` `c5074eb`.
`vs11/zp-495-prisma-findings` `8d5af89` on `vs11/zp-495-help-in-menu` `f5ae087`.

## Not here

- The complete set of tests. Run 52901883197 on `c5074eb` was stopped unfinished and gives no result.
- Anything at Google: the lasting server and the restore rehearsal are on hold with all new spending (Michael, 31 December).
- Written quotes (a draft exists; Michael said not to send it), speed at a provider, the 500 and 1,000-shop test.
- A review of any of this by somebody other than the engineer who wrote it.
