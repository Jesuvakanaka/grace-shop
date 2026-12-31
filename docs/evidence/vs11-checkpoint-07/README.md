# Checkpoint 07: proof for each comment of the review of checkpoint 06

31 December 2026. One machine, made-up data. Nothing merged, released, sent or bought. No pull request. Not run: the complete set of tests,
anything at Google.

| Review comment | What was done | Proof, and how to repeat it |
| --- | --- | --- |
| A file of the same name in the other media folder passed as the photo (`has()` in `server/backup.ts`) | References are read as full keys: `products/<name>`, `videos/<name>`, and the page addresses that stand for them. `has()` is gone. Saving and bringing back both compare key with key. `654c956` | `recovery.txt`: `(unset DATABASE_URL DIRECT_URL; npx tsx experiments/vs11-isolation/recovery.ts)` |
| Test both directions, refusal before writes, unchanged shops | Product photo gone and its name among the videos; video picture gone and its name among the product photos. Each time: saving reports the key, bringing back is refused, the shop's rows, every file of its storage and both other shops are unchanged, nothing put aside | Lines "same name among the videos" and "same name among the product photos" in `recovery.txt` |
| Then matching paths and bytes | After the files are back in their own folders the restore goes through; every file of the shop is compared with its folder and its bytes | Line "every photo and video of it is there, in its own folder, byte for byte" |
| Business isolation | Another shop holds a file of the very same name in its own storage the whole time. It does not help the damaged shop, and that shop's storage is unchanged | Lines "the other shops and their photos are unchanged" |
| Keep the override out of the rehearsal | `--without-missing-photos` is used nowhere in `recovery.ts` or in `docs/deployment/vyra-restore-rehearsal.md` | `grep -c without-missing experiments/vs11-isolation/recovery.ts docs/deployment/vyra-restore-rehearsal.md` gives 0 and 0 |
| Control | The same rehearsal with the program of checkpoint 06 (`102217e`) stops as not right at its first new condition | `recovery-old-program.txt` |
| $72 against $108.38 | The same server prepared in two ways. Sheet "Two Google set-ups", recomputed in plain Python. `98153e7` | `cost-check.txt`: `python3 experiments/vs11-isolation/cost-check.py` |
| Prisma correction: Grace Shop build and smoke | On `vs11/zp-495-prisma-smoke` | `docs/evidence/vs11-hardening-4b4b4d1/prisma-smoke.txt` there |

Also changed with the first line: names in the statistics tables (`Analytics…`) are no longer read as references. Visitors' browsers write
them, so a visitor could otherwise have made every restore refuse. The rehearsal puts two such names in and the restore still goes through.

Honest limits. The control stops at the visitor-names condition, which comes first, not at the folder condition; the reviewer's own
reproduction is the proof of the folder fault in the old program. A reference is found by its text (`products/…`, `videos/…`,
`/api/images/…`, `/api/videos/…`), so text an owner types that looks like one would count as one and could cause a refusal, never a false pass.
The busy hours of a sleeping server at Google are not measured. The Google restore is still unrun.
