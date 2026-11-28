# ZP-1110 evidence: post writer v2

**Short version.** Post writer v2 is in the code word for word as the master prompt document's 28 Nov revision gives it. It is version `mm-writer-v2`, and its SHA-256 is pinned in a test. The live runs used the ZP-1129 pinafore, whose old AI listing text claims things the owner never confirmed. Before v2, the writer repeated those claims in 2 of 6 runs. With v2 it did so in 0 of 6.

## What changed

- **Prompt.** These lines are from the [Marketing manager AI prompts](https://claude.ai/artifact/QnQDWwrcCt8CU6G5PUhngG) document, section "2. Post writer", under "Changed 28 Nov: post writer v2":
  - a new first line
  - a new "Land the one message" line
  - five added truth rules
  - a new openings wording
  Michael approved the document on 28 Nov. The prompt text is `writerSystem` in `src/lib/marketing/ai/writer.ts`, with SHA-256 `0ae3269b…d330` for the empty shop line.
- **Input.** The facts now arrive as `CONFIRMED FACTS` and `UNCONFIRMED`. They use the same split as the selling profile (`loadProfileInput`):
  - Confirmed: reviewed capture answers, values the owner typed, and size charts.
  - Unconfirmed: text from the old AI listing step, and photo observations.
- **Code checks.** Only confirmed facts can back a figure or a policy word. `{sizes}` is filled only when the sizes are confirmed.
- **Audit.** The audit row of each AI draft records `promptVersion`.

## Live runs

| | |
|---|---|
| Fixture | The ZP-1129 pinafore. Confirmed facts come from fixture 2: dress only, side zip, fixed straps, two front pockets, dark blue, and S, M, L. The product form also carries the old AI text: "A soft, breathable cotton pinafore with a flattering fit, perfect for church and every occasion. Loved by our customers.", "Cotton" and "Flattering fit". |
| Brief | Offer and close. The reader is a guess to test. The message is "Keep small essentials in the two front pockets." The action is "Message us to order." |
| Channels | Instagram and WhatsApp Status, with the draft checker on (v1 checker, as in this PR) |
| Provider | OpenAI fallback (`gpt-6.2-astra`), because no Claude key is set here |
| Cost | $1.17 for 12 runs |
| Check | A draft fails if its text, hashtags or openings contain an unconfirmed claim (cotton, breathable, flattering, church, loved by, popular) or an unsupported benefit (comfort, all day, soft, movement, durable, perfect for, every occasion). |

| Writer | Runs | Pass | What failed |
|---|---|---|---|
| Before v2 (the code on PR 82) | 6 | 4 | Run 3: `#CottonDress`, and an opening "As you leave for church this weekend…". Run 5: `#CottonDress`. |
| v2 | 6 | 6 | none |

The runs before v2 are kept in `runs/superseded-before-v2/`, and the v2 runs are in `runs/`. Each file has the exact prompts sent, the raw replies, the drafts, the check notes and the verdicts.

## One visible change: fewer alternative openings

v2 tells the writer to return "up to two" other first lines and "fewer, or none, rather than a weak one". In these runs, the drafts before v2 offered about two openings each. The v2 drafts offered 1 in total across 12 drafts. Every run in both versions went through one rewrite after the checker asked for a stronger first line, and the v2 rewrites returned no openings. This follows the approved wording, so the code keeps it. If you want the "Other first lines" choice back, the prompt wording is what would change.

## Limits

- The runs used one product, one brief and the OpenAI fallback. Claude was not run.
- The check is a word list, so it shows what slipped through, not every possible slip. Every draft is in the run files for reading.

## Rerun

```
npx tsx scripts/mm-writer-eval.ts v2 3            # live, 3 runs
npx tsx scripts/mm-writer-eval.ts --recheck       # re-score saved runs in runs/ without calling the model
```
