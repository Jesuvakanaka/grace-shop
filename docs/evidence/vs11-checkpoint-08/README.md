# Checkpoint 08: proof

31 December 2026. One machine, made-up data. Nothing merged, released, sent or bought. No pull request. Not run: the complete set of tests,
anything at Google.

| Asked | What was done | Proof, and how to repeat it |
| --- | --- | --- |
| Review 07: keep the full-key recovery tests in the committed suite | The reading of references is its own file, `server/backup-references.ts`, with `tests/backup-references.test.ts` in `npm test`: both video addresses, the image address, same name in two folders both ways, visitors' statistics, and the known limit. The rehearsal with real databases is kept as a test: `experiments/vs11-isolation/recovery.test.ts` fails unless all conditions and the named cases are there | `unit.txt`: `node --import tsx --test tests/backup-references.test.ts` (5 passed). `recovery.txt`: `node --import tsx --test experiments/vs11-isolation/recovery.test.ts` (as root, Postgres 16, after `GRACE_MULTI_BUSINESS=true npx next build`) |
| Review 07: both API aliases | New in the rehearsal: a video named only as `/api/videos/<name>` and a picture named only as `/api/videos/public/<name>`. Each taken away in turn with a same-named file among the product photos: reported, refused, nothing changed | Lines "named as /api/videos/" and "named as /api/videos/public/" in `recovery.txt`. 31 conditions, three runs, all right |
| Review 07: repeat the focused restore | Done after the change: the rehearsal three times, and the server test that uses restore | `recovery.txt`, `server.txt` (one of three runs had 1 failure, see there) |
| Review 07: repeat the Prisma smoke after any correction | Not repeated: no file on the Prisma line changed since it passed (`00a8816`). The correction of this checkpoint is on the foundation line only | `git diff 00a8816 vs11/zp-495-prisma-smoke` is empty |
| Review 07: keep the parser's limit explicit | In the code comment, the test "known limit", `docs/deployment/vyra-backup.md` | `tests/backup-references.test.ts`, last test |
| Michael: price scenarios for 1, 2, 5, 10, 20 customers | Sheet "Price scenarios": five prices, customers needed to pay the infrastructure, what is left a month and in 12 months. Recomputed in plain Python | `cost-check.txt`: `python3 experiments/vs11-isolation/cost-check.py` (920 formulas, 0 errors) |
| Michael: sleeping server is the start | Decision record, section 3 | `docs/architecture/vyra-start-decision.md` |
| Michael: what is blocked by him, what is not | One list | `docs/architecture/vyra-start-open-work.md` |
| Unblocked: wake-up time | From starting the program until it answers: 1.4 to 1.7 s; first shop page 0.3 to 0.4 s; three runs on this machine | `wake-up.txt` |

Honest limits. The wake-up time is this machine's. At Google, fetching and unpacking the program comes on top and is not measured. The busy
hours of the server (5 a day for one customer, 5 more for each further one) are guesses. The scenarios count infrastructure and a 2.5% payment
fee only: no person's time, AI corrections, tax or reserve.
