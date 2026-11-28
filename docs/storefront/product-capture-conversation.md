# Product capture conversation (ZP-1129)

The owner presses **Help me complete this product** in Add Product or Edit Product. The assistant (prompt 1A) looks at
the product's photos and what is already recorded, and asks up to five questions a round. The owner answers, defers,
or says "I don't know yet". The assistant then proposes field updates, and nothing becomes a fact until the owner
reviews it. The selling profile (prompt 1B) is written only from confirmed facts.

## Prompts

| Prompt | File | Version |
| --- | --- | --- |
| 1A Product Capture Assistant | `src/lib/ai/prompts/product-capture-1a.ts` | `zp1129-1a-v1` |
| 1B Selling Profile | `src/lib/ai/prompts/selling-profile-1b.ts` | `zp1129-1b-v2` (v1 plus one owner-approved line) |

The text is copied word for word from Linear ZP-1129. `tests/product-capture-model.test.ts` pins each prompt's SHA-256,
so any change to the wording fails the tests. A change needs a new version id and the owner's agreement.

1B v2 (28 Nov 2026) adds one last line that the owner approved: "Do not ask for anything listed as deferred." v1 is
kept in the code as `PROFILE_SYSTEM_PROMPT_V1`, and the test checks that v2 is exactly v1 plus that line.

## 1A input contract

On every call, the application builds the input fresh from the database (`buildCaptureInput`). It never relies on
chat memory. Missing information is `null` or `[]`.

| Field | Content |
| --- | --- |
| `productId` | `product_<id>` |
| `shopContext` | `{ description, market, language }`: only shop facts the owner confirmed in Marketing setup, otherwise `null` |
| `images` | `{ imageId: img_<id>, source: original \| generated \| unknown, view, altText }`. Only photos whose bytes were actually sent |
| `productFacts` | Confirmed facts `{ factId: fact_<id>, field, value, status, source, sourceRefs, replacesFactId }`, and values typed on the product form with `factId: pf_<field>` (for example `pf_fitNote`) so the reply can cite them |
| `sellerAnswers` | `{ answerId: ans_<id>, questionId: q_<id>, field, answer }`. A correction is a new answer, so both appear |
| `previousQuestions` | `{ questionId, field, question, status }` |
| `deferredFields` | Fields, `evidence.<kind>` or `measurements` that the owner said will come later |
| `unknownFields` | Fields answered "I don't know yet" (unknown, never false) |
| `availableSizeCharts` | `{ chartId, kind, provenance, unit, variant, batch, sizes, measurements, missingValues }` |
| `shopPolicies` | `{ policyId: policy_<kind>, kind, text }`, only policies that are set |
| `captureStage` | `questions`, `measurements` or `review` |

The actual photos (at most 6) go to the model as image content alongside the JSON, never as file names.

## 1A reply checks (`checkCaptureOutput`)

The whole reply is refused, and nothing from it is saved, when any of these fails:

- It is valid JSON with exactly the 11 top-level fields.
- Every enum matches the prompt's allowed values. There are at most 5 questions, and every text length is within its limit.
- `productId` is the one supplied.
- Every `imageIds`, `sourceRefs`, `sourceAnswerId` and `replacesFactId` is an id that was supplied.
- A text question has no options. A choice question has options, and their values are unique.
- `measurementInstructions` is empty unless `captureStage` is `measurements`.

The application's own guards run after a reply passes:

- "Other — please describe" and "I don't know yet" are always offered on choice questions.
- "None" and "I don't know yet" are exclusive.
- Questions about confirmed, deferred or unknown fields are dropped unless the same reply lists a conflict on that field.
- Questions already answered are dropped.
- Deferred evidence is not requested again.
- A proposed update that would replace a value typed on the product form (cited by its `pf_` id, or a different value
  for a filled column) is saved only when the owner ticks "Replace what is on the form". The same applies to a
  confirmed fact unless the proposal names it in `replacesFactId`.

Every call is logged in `ProductCaptureRun` with its prompt version, provider, input JSON, raw reply, check result
and cost. Image bytes are not logged.

## Records

| Table | Purpose |
| --- | --- |
| `ProductCapture` | One per product: stage, status (`ACTIVE`, `LATER`, `DONE`), round, deferred and unknown fields, the last valid reply, the error line, and the busy claim |
| `ProductCaptureQuestion` / `ProductCaptureAnswer` | Stable ids. Answers are never edited |
| `ProductFact` | Confirmed facts with their source answer. A replaced fact becomes `SUPERSEDED` (history). There is one current fact per field, and a reviewed answer is saved at most once (partial unique indexes). Facts on name, description, colours, sizes, fabric, care or fit also fill the product field. `image_source.img_<id>` sets the photo's source |
| `ProductSizeChart` | One chart per kind (`GARMENT` or `BODY`), variant and batch, with provenance (`SELLER_MEASURED` or `SUPPLIER_PROVIDED`) and unit. Measurement points have a method (flat width, circumference or length) and start and end points. Each size keeps its own values, and a blank stays `null` |
| `ProductImage.source` | `ORIGINAL`, `GENERATED` or `UNKNOWN`. Set by the owner, or by a reviewed answer. Never guessed |

Confirmed size availability is text in `sizes`. It is not stock quantity.

## Selling profile (prompt 1B)

`src/lib/marketing/selling-profile.ts` builds the 1B input from the database on each call:

- `productFacts`: confirmed `ProductFact` rows (`fact_<id>`), form values (`pf_<field>`), the category and the size
  charts (`chart_<id>`). Form text on a product made by the older AI listing flow goes in as unconfirmed observations.
- Unknowns: the capture's unknown and deferred fields and the last reply's remaining unknowns.
- Shop policies (`policy_<kind>`), enquiries with phone numbers masked (`enq_<id>`), 90-day sales (`sales_90d`),
  market context (`market_1`), the owner's audience notes (`owner_audience`) and the previous profile.

`checkProfileOutput` refuses the whole reply if it breaks the schema, cites an id that was not supplied, has a reason
without a fact, labels something "observed" without customer evidence, or mentions price or stock. A refused or
failed run changes nothing. A good run is saved with its prompt version and a snapshot of the facts it used. When a
fact later changes, the profile is flagged for review and the changed fields are named. It is not rewritten. Owner
edits and confirmations are kept as `MarketingSellingProfileVersion` rows.

Questions for the owner and unknowns become "Add it on the product" links to `/products?edit=<id>&field=<field>`.
Anything the owner deferred is left out of that list. 1B v2 also tells the model not to ask for it. The app check
stays as a second layer (see `docs/evidence/zp-1129/README.md`).

## Evidence

Live fixture runs, the walkthrough screenshots and the criteria-to-tests table are in `docs/evidence/zp-1129/`.

## API

`GET` and `POST /api/products/[id]/capture` are OWNER only. The POST actions are `round`, `answer`, `defer`, `state`,
`review`, `fact`, `image`, `chart` and `chart-delete`. See the route file for each body.
