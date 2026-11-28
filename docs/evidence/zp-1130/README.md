# ZP-1130: the listing writer names the shop only as the owner describes it

**Decision.** Michael asked for the recommendation to be done on 28 Nov 2026, 20:09 UTC, in the project chat. The
recommendation was to drop "VYRA, a luxury boutique" and use the shop line from Marketing settings, the same as the
ZP-1110 shop line fix. With no line, the writer says only "VYRA".

**Change.** `src/lib/ai/listing-text.ts` has `LISTING_PROMPT_VERSION = 'listing-v2'` and `listingSystem(shop)`.
- The first sentence changes from "You are the copywriter for VYRA, a luxury boutique." to "You are the copywriter
  for <shop line>."
- The rest of the prompt is v1 word for word.
- `approved-text/listing-writer-v1.txt` is the v1 text, SHA-256 `c58bb446…`.
- `tests/listing-text-shop-line.test.ts` checks two things: the old shop phrase in v2 gives back v1 exactly, and
  `listingSystem('VYRA')` is v1 with only that phrase changed.

The capture run (`src/lib/capture/run.ts`) reads the shop line and market from Marketing settings. It only reads them
and never creates the settings row.

**Live runs.** Three runs each side used the synthetic, AI-generated pinafore photo through the OpenAI fallback,
because there is no Claude key. The runs are in `runs/` and were made with `npx tsx scripts/listing-shop-line-eval.ts
<photo> 3`.

| Side | Positioning words in the name, description or alt text |
| --- | --- |
| v1 "VYRA, a luxury boutique" | none in 3 runs |
| v2 "VYRA" | none in 3 runs |

To be honest about what this shows: no run with v1 put "luxury" into the copy, so this change fixes what the
instructions tell the model, not a slip that was seen. The tone words "warm, elegant" are kept from v1, because they
describe the writing and not the kind of shop. The estimated cost was 18 cents.
