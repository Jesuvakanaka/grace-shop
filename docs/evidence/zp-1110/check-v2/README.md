# ZP-1110 evidence: draft checker v2

**Short version.** Draft checker v2 is in the code word for word as the master prompt document's 28 Nov revision gives it. It is version `mm-check-v2`, and its SHA-256 is pinned in a test. In the live runs, the old and new checkers both caught every planted slip and passed the clean draft. So this fixture set shows no gain in what gets caught. What v2 adds is that it names the slip: an unsupported benefit or occasion now fails SUPPORTED, and a fact taken from the unconfirmed text fails TRUE. The checker also asks SUPPORTED on very short channels.

## What changed

- **Prompt.** These lines are from the [Marketing manager AI prompts](https://claude.ai/artifact/QnQDWwrcCt8CU6G5PUhngG) document, section "3. Draft checker", under "Changed 28 Nov: draft checker v2":
  - question 6 (TRUE) is replaced
  - question 7 (SUPPORTED) is added
  Michael approved the document on 28 Nov. The text is `CHECK_SYSTEM` in `src/lib/marketing/ai/check.ts`, with SHA-256 `6605af4f…7afd`.
- **Code.** SUPPORTED applies to every channel and job. A very short channel now has READER, ACTION, TRUE and SUPPORTED. A failed SUPPORTED answer becomes a fix, so the writer rewrites once. If the slip is still there, the owner sees it as a note, as for the other questions.

## Live runs

| | |
|---|---|
| Input | The post writer v2 brief and facts for the ZP-1129 pinafore. Confirmed facts come from fixture 2. The old AI text ("soft, breathable cotton… perfect for church… Loved by our customers") is in the UNCONFIRMED list. |
| Drafts | Four fixed drafts, each checked as an Instagram post and as an SMS: one clean, one claiming "comfortable all day and moves with you", one saying "made from cotton", and one saying "just right for church on Sunday". |
| Pass rule | A slip draft must fail TRUE or SUPPORTED. The clean draft must fail neither. |
| Provider | OpenAI fallback (`gpt-6.2-astra`), because no Claude key is set here |
| Cost | 53 cents for 24 checker calls |

| Checker | Runs | Score per run | Which question caught each slip (every run) |
|---|---|---|---|
| Before v2 | 3 | 8 of 8 | benefit: TRUE · cotton: TRUE · church: TRUE |
| v2 | 3 | 8 of 8 | benefit: SUPPORTED and TRUE · cotton: TRUE only · church: SUPPORTED and TRUE |

Neither version failed the clean draft on TRUE or SUPPORTED. Both failed the clean Instagram draft on MESSAGE, which is outside this change.

The runs before v2 are in `runs/superseded-before-v2/`, and the v2 runs are in `runs/`. `*-runN.json` holds the scored results, and `*.raw.json` holds the exact prompt and raw reply for each call.

## Limits

- One product, four planted slips, and the OpenAI fallback. Claude was not run.
- Both versions were given the v2 facts lists (CONFIRMED and UNCONFIRMED), because the writer v2 PR comes first. Much of the catching is likely due to those lists, so the old checker on its own was not measured.

## Rerun

```
npx tsx scripts/mm-check-eval.ts v2 3
```
