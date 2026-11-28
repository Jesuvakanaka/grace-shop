# ZP-1110 evidence: post writer v3 (alternative first lines back)

**Short version.** v2 produced 1 alternative first line in 12 drafts. v3 produced 24 in 12 drafts, two per draft
every time. No draft or opening had an unconfirmed claim or an unsupported benefit, the same result as v2 (0 of 6 runs
failing).

## What changed

- **Prompt.** These are the two changes in `../approved-text/post-writer-v3-changes.txt` (block hash `f0f147eb`, document
  revision 39):
  - The openings line now asks for "two or three" other first lines that "use only the brief and the CONFIRMED FACTS".
    It no longer says "or none".
  - The rewrite after the check now also asks for new openings.
- **Version.** The version is `mm-writer-v3`. The SHA-256 of the standing instruction with no shop line is `3301dbc7…8fcb`.
- **Code.**
  - When a rewrite returns no openings, the first draft's openings are kept. They have already passed the code's truth
    and style checks.
  - Up to three openings are shown, where v2 showed two.
  - Every opening still goes through the same checks, and one that fails is dropped.

## Live runs

The setup is the same as the v2 runs: the ZP-1129 pinafore, confirmed facts plus the old unconfirmed AI text, an
offer-and-close brief, Instagram and WhatsApp Status, and checker v2 on. The provider is the OpenAI fallback, because no
Claude key is set. Six runs cost 48¢.

| Writer | Runs | Pass (no unconfirmed claim or unsupported benefit) | Openings |
|---|---|---|---|
| v2 (`../writer-v2/runs/`, kept) | 6 | 6 | 1 in 12 drafts |
| v3 (`runs/`) | 6 | 6 | 24 in 12 drafts |

Four of the six v3 runs went through a rewrite after the checker. Each rewrite returned two new openings itself, so the
code's fallback was not needed in these runs. A unit test covers the fallback.

Some openings use everyday examples of "small essentials", such as a key or lip balm. These illustrate the brief's
message. They are not claims about the product. Every opening is in the run files for reading.

## Rerun

```
MM_EVAL_OUT=docs/evidence/zp-1110/writer-v3/runs npx tsx scripts/mm-writer-eval.ts v3 6
```
