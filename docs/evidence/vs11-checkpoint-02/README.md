# Answer to the review of checkpoint 02: evidence

30 December 2026. Everything here ran on one cloud machine with made-up data, from clean checkouts of exactly the named commits, each with a
new empty database and its own build. Each file holds the command, the commit and all that the programs printed. To repeat it:

    experiments/vs11-isolation/evidence.sh /tmp/evidence
    GRACE_MULTI_BUSINESS=true npx next build && npx tsx experiments/vs11-isolation/recovery.ts

| File | Result |
| -- | -- |
| 483585f-0-migrations.txt | exit code 0  |
| 483585f-1-types.txt | exit code 0  |
| 483585f-2-build.txt | exit code 0  |
| 483585f-3-directory.txt | exit code 0  pass 9  fail 0  skipped 0  |
| 483585f-4-server-with-nightly.txt | exit code 0  pass 14  fail 0  skipped 0  |
| 6b115fb-0-migrations.txt | exit code 0  |
| 6b115fb-1-types.txt | exit code 0  |
| 6b115fb-2-build.txt | exit code 0  |
| 6b115fb-3-colours.txt | exit code 0  pass 5  fail 0  skipped 0  |
| 6b115fb-4-colours-migration-up-back-up.txt | exit code 0  pass 2  fail 0  skipped 0  |
| 6b115fb-5-colours-real-app.txt | exit code 0  pass 1  fail 0  skipped 0  |
| 6b115fb-6-isolation.txt | exit code 0  pass 19  fail 0  skipped 0  |
| b948e4d-0-migrations.txt | exit code 0  |
| b948e4d-1-types.txt | exit code 0  |
| b948e4d-2-build.txt | exit code 0  |
| b948e4d-3-roles-and-addresses.txt | exit code 0  pass 36  fail 0  skipped 0  |
| b948e4d-4-server-with-help.txt | exit code 0  pass 15  fail 0  skipped 0  |
| b948e4d-5-real-app-all.txt | exit code 0  pass 69  fail 0  skipped 0  |
| recovery.txt | ends with "All right." (it stops with an error at the first thing that is not) |

## Branches
Each stands on the one before; all from `727e354`. `master` is `3e241f1`, one commit further, so every branch is 1 behind it.
Nothing is merged and there is no pull request.

| Branch | Head | Base | Commits | Files | Ahead of / behind master | Runs at GitHub for the head |
| -- | -- | -- | -- | -- | -- | -- |
| vs11/zp-975-isolation-spike | a0571f8 | 727e354 | 40 | 340 | 40 / 1 | 1: release 24 of the demo, cancelled while waiting |
| vs11/zp-976-connection-capacity | cb080fc | a0571f8 | 1 | 5 | 41 / 1 | 0 |
| vs11/zp-1647-demo-identity | 134e8a9 | cb080fc | 1 | 3 | 42 / 1 | 0 |
| vs11/zp-1666-free-corrections | 08f0a4b | 134e8a9 | 2 | 12 | 44 / 1 | 0 |
| vs11/zp-1628-owner-second-step | da84221 | 08f0a4b | 1 | 13 | 45 / 1 | 0 |
| vs11/zp-991-visits-per-website | dfb8856 | da84221 | 1 | 10 | 46 / 1 | 0 |
| vs11/zp-975-decision | f6f042c | dfb8856 | 1 | 4 | 47 / 1 | 0 |
| vs11/zp-975-colour-evidence | 6b115fb | f6f042c | 1 | 4 | 48 / 1 | 0 |
| vs11/zp-979-nightly-jobs | 483585f | 6b115fb | 1 | 8 | 49 / 1 | 0 |
| vs11/zp-1557-support-access | b948e4d | 483585f | 1 | 33 | 50 / 1 | 0 |
| vs11/zp-1623-photo-check | 7bb7706 | b948e4d | 1 | 23 | 51 / 1 | 0 |
| vs11/zp-1667-agree-and-ask | 4d89f35 | 7bb7706 | 1 | 26 | 52 / 1 | 0 |
| vs11/zp-1675-rehearsal | a61d580 | 4d89f35 | 1 | 11 | 53 / 1 | 0 |
| vs11/zp-1676-bills | eb6ef7a | a61d580 | 1 | 36 | 54 / 1 | 0 |

Beside them: `vs11/zp-975-join-part-1`, `00830f7`, from `master` `3e241f1`.

## Not here
- **No run at GitHub** checked these commits: `ci.yml` starts from a pull request, or by hand on a branch. Either is the full regression,
  which needs Michael's yes. So these results are repeatable, but they were made by the same engineer who wrote the code.
- **No release** holds them: the demo is release 23 (`e095b4e`), older than all four. The nightly timetable, Google's own restore, photo storage at Google
  and the speed of any provider have never been tried.
- The full regression was not run.
