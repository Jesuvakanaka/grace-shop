# AI product capture (ZP-1100)

The owner photographs a garment on a phone in the admin (`/capture`). The site
then writes the listing (Claude, or OpenAI when Claude is unavailable) and, in
AI mode, makes 3 VYRA model photos (OpenAI `gpt-6.2-astra` with its image
generation tool). The owner reviews and approves; approval creates a normal
Product (with gallery) and can publish it. Two listing types: **in stock**
(e.g. a container just arrived) and **pre-order** (bought in the market, ships
in a few months).

Everything here is **OWNER only** (`authorize(request, OWNER_ONLY)`).

## Photo modes

| Mode | What the owner uploads | What AI does |
| --- | --- | --- |
| `AI` | 1 to 3 reference photos of the garment (flat-lay, hanger, close-up) | Listing text + 3 model photos |
| `OWN` | Reference photo(s) + 1 to 6 finished photos (e.g. made earlier in ChatGPT) | Listing text only |

Only the finished photos (AI or own) go on the product. The reference photos
stay on the draft as the AI's input and are never published.

## Data model

- `enum ListingType { IN_STOCK PRE_ORDER }`
- `Product.listingType ListingType @default(IN_STOCK)`
- `Product.preorderShipFrom DateTime? @db.Date`, `Product.preorderShipTo DateTime? @db.Date` (expected ship window)
- `Product.preorderExpectedQty Int?` (how many were bought; stock stays 0 until arrival)
- `ProductImage.aiGenerated Boolean @default(false)`
- `enum CaptureStatus { NEW GENERATING READY APPROVED REJECTED FAILED }`
- `enum CaptureImageMode { AI OWN }`
- `model CaptureDraft`:
  - `id Int @id @default(autoincrement())`
  - `status CaptureStatus @default(NEW)`
  - `imageMode CaptureImageMode`
  - `listingType ListingType @default(IN_STOCK)`
  - `referenceKeys String[]` storage keys of the owner's garment photos (`products/<hash>.webp`)
  - `ownKeys String[]` finished photos uploaded in OWN mode
  - `generatedKeys String[]` AI photos, index = slot (0 full look, 1 lifestyle, 2 another angle; scene and poses per draft, see `pickLook`); `''` = not made yet
  - `unitCostRmb Float?`, `sellingPriceUsd Float?`, `quantity Int @default(1)`
  - `shipFrom DateTime? @db.Date`, `shipTo DateTime? @db.Date`
  - `audience String?` free hint: "women", "men", "girls", "boys", "unisex"
  - `notes String?` owner's note for the AI (e.g. "girls 4-8 years, pink")
  - `listing Json?` the listing draft (see below), editable by the owner
  - `error String?` last failure, owner-facing
  - `busySince DateTime?` set while one AI step runs (claim; stale after 6 minutes)
  - `aiCostCents Int @default(0)` estimated AI spend
  - `productId Int? @unique` + relation to `Product` (set on approve, `onDelete: SetNull`)
  - `createdBy String?`, `createdAt`, `updatedAt`
  - `@@index([status])`

Listing draft (`CaptureDraft.listing`), validated by `parseListingDraft`:

```ts
type ListingDraft = {
  publicName: string        // <= 120
  description: string       // <= 2000, VYRA voice
  categoryId: number | null // one of the existing categories
  colours: string | null    // <= 200
  sizes: string | null      // <= 200
  fabric: string | null     // <= 200
  care: string | null       // <= 200
  altText: string           // <= 200, used for every photo's alt
  details: string[]         // <= 12 items: details that must not change ("3 satin bows on bodice")
}
```

## Processing (no background server)

Cloud Run only gives CPU during a request, so there is no worker process.
The browser drives the work one step per request:
`POST /api/capture/[id]/run` does the NEXT step and returns the draft.

1. No `listing` yet: Claude reads the reference photo(s) and writes the listing draft.
2. AI mode, a slot in `generatedKeys` still empty: generate that ONE photo.
   References, in this order (the prompt names it): the garment photo(s);
   for slots 1 and 2 also slot 0's photo; and LAST the house model, when one
   is set and the draft is for women (`usesHouseModel(audience)`: children's
   and men's pieces keep the master prompt's own model guidance).
   The listing's `details` checklist goes into the photo prompt.
3. Nothing left: status `READY`.

Status is `GENERATING` while steps remain. A failed step sets `FAILED` and
`error`; calling `run` again retries the failed step. The capture page runs a
queue loop over every unfinished draft while it is open (batch mode for a
container).

## Routes (all OWNER only)

| Route | Purpose |
| --- | --- |
| `POST /api/capture` | multipart: `reference` (1-3 files), `own` (0-6 files, OWN mode), `imageMode`, `listingType`, `unitCostRmb`, `sellingPriceUsd`, `quantity`, `shipFrom`, `shipTo`, `audience`, `notes`. Files go through `saveProductImage`. |
| `GET /api/capture?status=` | list drafts (newest first) with photo URLs |
| `GET /api/capture/[id]` | one draft |
| `PATCH /api/capture/[id]` | edit `listing`, prices, quantity, listing type, ship window |
| `DELETE /api/capture/[id]` | reject (status `REJECTED`) |
| `POST /api/capture/[id]/run` | do the next step (above) |
| `POST /api/capture/[id]/regenerate` | `{ slot }`: clear and remake one AI photo |
| `POST /api/capture/[id]/approve` | `{ publish, itemNumber? }`: create the Product, gallery, website fields; publish if asked |
| `GET/PUT/DELETE /api/capture/house-model` | the house model photo (PUT multipart `photo`); stored as `SiteSettings.captureHouseModelKey`, never public |

## AI services (`src/lib/ai/`)

Chosen from the denim pinafore tests (Nov 2026): `gpt-6.2-astra` was the only
model that kept every garment detail; medium and high quality looked the same.

| Env var | Default | Use |
| --- | --- | --- |
| `OPENAI_API_KEY` | (none: AI photos disabled) | Photos: `gpt-6.2-astra` through the Responses API with the `image_generation` tool, 1024x1536. Also the listing text fallback (`gpt-6.2-astra`, which read garment details far better than `gpt-5.1`). |
| `OPENAI_IMAGE_QUALITY` | `medium` | `low` / `medium` / `high` |
| `ANTHROPIC_API_KEY` | (none: OpenAI writes the text) | Claude listing text. If the key is missing or the call fails (for example out of credit), OpenAI writes it instead. |
| `ANTHROPIC_LISTING_MODEL` | `claude-opus-5-5` | |

Cost: about $0.15 per photo (from the usage OpenAI reports), so about $0.45
per garment, plus 1 to 2 cents for the text. `aiCostCents` records it.

The VYRA master prompt lives in `src/lib/ai/master-prompt.ts`. The prompt keeps
sewn-on labels and patches while forbidding added logos and text.

## Public site: pre-order

A published product with `listingType = PRE_ORDER` is never "Sold out" (its
stock is 0 until it arrives). It shows a "Pre-order" badge with the ship
window ("Pre-order · ships Feb–Mar 2027"), the WhatsApp button reads
"Pre-order on WhatsApp" and the message names the pre-order and ship window.
"Mark as arrived" in the product editor switches it to `IN_STOCK`.

## Turning it on (UAT)

1. Create the Secret Manager secrets `grace-shop-uat-openai-api-key` and
   `grace-shop-uat-anthropic-api-key`, and give the runtime service account
   `roles/secretmanager.secretAccessor` on both.
2. Set the repository variable `GRACE_AI_CAPTURE=true`. The next deploy adds
   `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` to the web service. While it is
   `false` (the default) nothing changes and AI steps fail with "key not set up".
3. Put a monthly spending cap on both AI accounts.

## Credits, where one server runs several businesses (ZP-1666)

`src/lib/studio/credits.ts`. Off on a single-shop server. Each business has its own prepaid balance in its own database:
`StudioAccount` (one row) and `StudioEntry` (a journal the database refuses to change; its sum is the balance).

- Prices (VS11 offer, 22 December 2026): description 5, photo 25. The first step of a draft sets the whole quote aside.
- A delivered part is charged in the same transaction that saves it. Approving or rejecting gives the rest back.
- "Make again" asks why (`src/lib/studio/again.ts`), as the offer says: "Vyra corrects its errors free of charge. A new creative direction requires a new quote."
  - "It is not like my product": free, also with no credits left. The owner says what is wrong and that goes into the photo's instructions.
  - "I want another look": 25 credits, on the button before anything is made, from the first time.
  - The journal keeps them apart (`FREE_REDO`, or a `HOLD` for that photo), and the words are kept in `CaptureDraft.photoWords`.
  - After 3 free corrections of one photo the app stops and asks the owner to tell Vyra; it never charges. **The 3 is an engineering brake on Vyra's cost, not a rule from the offer.**
  - The owner's own word decides which of the two it is. Nobody checks it.
- The owner may set a monthly limit. Only `server/studio-credits.ts` adds, reverses or pays back credits; the app cannot.
- AI that no credits pay for (marketing texts and advice) is off on such a server.
- `VYRA_SAMPLE_AI=true` without any AI key makes sample pictures and words for a test copy.

**Asking for credits** (`src/lib/studio/requests.ts`): the owner chooses a number, sees the price, and asks. That adds nothing and
takes no money. `npx tsx server/studio-credits.ts requests` lists who asked. With bills on, asking makes a bill and `server/bills.ts` adds the credits (`docs/deployment/vyra-bills.md`). Without bills, after the money is checked, `fund` with the same number
answers the request, and the owner is told in the app. Another number leaves the request open and says so.

Before the first use the owner agrees to how AI photos work and what they cost (ZP-1667, `docs/deployment/vyra-plans.md`).

Not done: paying in the app, expiry, staff limits. No real AI call has been made with credits on.

### What the AI costs Vyra (ZP-1622)

`src/lib/studio/attempts.ts` writes a `StudioAttempt` for every request to a provider, before it leaves, in the business's
own database: the part, provider, model, cost, a short reason and the provider's own number. No prompt, picture or words.

| Outcome | Meaning | Cost |
| --- | --- | --- |
| `DELIVERED` | the shop got the result; set in the transaction that charges for it | as the provider reports |
| `UNUSED` | answered, but not kept (no picture, the same picture twice) | as the provider reports |
| `REFUSED` | the provider did not do the work (busy, wrong key, no money) | 0 |
| `UNKNOWN` | no answer, or the server stopped: it may have been paid for | an estimate |

- The providers' own silent retries are off on such a server. Only a busy provider is asked again, at most twice. After an
  `UNKNOWN` nothing is asked again until the owner taps Retry, and the shop is not charged for it.
- After 5 paid tries of one part that gave nothing, that part stops (`MAX_WASTED`, an engineering default).
- `npx tsx server/studio-costs.ts report [YYYY-MM]`: per business, credits paid next to the cost, what was wasted, and any
  credits taken without work behind them. Sample pictures (`VYRA_SAMPLE_AI`) have no tries, so there every charge is listed.
- `npx tsx server/studio-costs.ts pause all` (or one business id) stops new AI work at once, without a release; `resume` starts it.
- The shop's screens and API never show this cost. Costs come from the price lists in `src/lib/ai/*`, not from an invoice:
  compare them with the providers' bills.
- Not covered: marketing texts and advice, which are off on such a server. Grace Shop is unchanged.

## Interruptions, downloads and no website, on such a server (ZP-1674)

- Every part is saved and charged on its own, so a stop loses at most the photo being made. The claim of a stopped step ends
  after 6 minutes; the open page then goes on by itself, or when it is opened again. An approved draft cannot be approved twice.
- The same photos and fields sent again within 10 minutes answer with the first draft (`createOnce`), so a lost answer on a
  weak connection does not use credits twice.
- `GET /api/studio/archive` (owner only): one ZIP with the photos and descriptions of every approved draft, the newest 2,000.
- A business may have no website: `websites` is `{}` in `VYRA_DIRECTORY`, and an empty list in `VYRA_SHOP`. The Studio,
  products and downloads work; the screens do not speak of websites.
- `server/new-website.ts` adds a website to a running business: put its address in the directory, run it, start the server
  again. The first website shows nothing until the owner ticks products. When a second is added, the first keeps showing
  exactly what it did, from a list of its own.

## Clothes, children's clothes and other products on such a server (ZP-1674)

The owner says what they are adding (`CaptureDraft.subject`). `photoStyle` (`src/lib/studio/photo-style.ts`) decides how it
is shown, and `src/lib/ai/studio-prompts.ts` holds the instructions. A single shop never uses them: its prompts are unchanged.

| Style | When | Photos |
| --- | --- | --- |
| `MODEL` | clothes for adults | the master prompt, without the VYRA name |
| `GARMENT` | the audience or the note speaks of children | the garment alone, never a person (VS11) |
| `PRODUCT` | anything else, such as a phone | the product alone; camera layout, marks and wear kept; only sides the owner's photos show |

- For a product the text states only what can be seen or what the owner wrote. Sizes, fabric and care stay empty, and memory,
  storage and condition are filled in by the owner on the product screen.
- A picture that repeats one of the set (`src/lib/capture/same-view.ts`) is refused before it is saved or charged.
- `aiCostCents` also counts a picture that was paid to the provider and then refused.

Every result is also compared with the owner's photos: see the next section. The new instructions have been tested only with made-up AI; what a real model makes of them is not yet known.

## The second look, on such a server (ZP-1623)

Every description and photo is checked before the owner sees it, and the result is written in `StudioCheck`, a record the
database refuses to edit. A single shop never uses it.

1. Rules without AI (`src/lib/studio/check.ts`): a repeated picture; a price; a promise such as "unlocked" or "warranty" that the
   owner's note does not make; figures, sizes and materials that are not in the note.
2. A second AI (`src/lib/ai/studio-check.ts`) compares the result with the owner's own photos. Claude looks at OpenAI's pictures
   and OpenAI at Claude's words. With one provider the same model looks; the record and the report say so.

| Verdict | When | What happens |
| --- | --- | --- |
| `PASSED` | nothing found | kept and charged |
| `LOOK` | not certain, blurred, a figure not in the note, or nobody could look | kept, charged and marked; the owner ticks that they looked before using it (the server checks this) |
| `REJECTED` | certain: a changed product, something added, a person, an unseen side, a repeat, an unsupported claim | not kept, not charged; made again once by itself with the reason in the instructions, then the owner is told |

- A record holds: the SHA-256 of what was made, where it is kept, a number for the owner's photos, note and details, the maker's
  model and version, the checker's model and version, the verdict and what was found.
- The owner's judgement is a row too (`evaluator` "owner"): used as it was, or "It is not like my product".
- `npx tsx server/studio-quality.ts [YYYY-MM]`: for each business and version, what was found, what the check missed and what it
  marked for nothing. Raise the version constants in `studio-prompts.ts` and `studio-check.ts` when their words change.
- Vyra pays for the look (estimate about 2 to 4 cents each, not measured); the shop does not. It is in `server/studio-costs.ts`.
- Words the owner edits afterwards are the owner's own and are not checked.
- `VYRA_SAMPLE_AI`: nobody looks; the third picture is always marked, to show what a mark is.

Not known until a paid trial: how often the check is right with real pictures. Not covered: marketing advice, which is off on
such a server.
