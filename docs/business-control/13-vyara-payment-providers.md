# Vyara Zimbabwe · Merchant payment decisions

ZP-1189 · 18 December 2026 · After pilot · USD

Proceed with EcoCash test onboarding first. Request a terminal quotation in parallel. Keep all three live integrations off. No merchant approval, device certification or authenticated sandbox run has been demonstrated for Vyara. None of these decisions prevents the cash pilot.

## Provider options

| Decision | Eligibility and equipment | USD settlement and price | Refunds and test access |
| --- | --- | --- | --- |
| **EcoCash — go for sandbox onboarding only** | [EcoCash merchant application and QR](https://ecocash.co.zw/merchants/) covers retail businesses. Confirm entity type and checklist. Companies need address, incorporation, ownership and director records among other documents. A customer can scan a merchant QR in EcoCash. Vyara remains staff-only. For API launch obtain merchant code and registered mobile number. | [Online Payments](https://developers.ecocash.co.zw/docs/online-payments) shows USD examples. Verify live USD wallet eligibility, transfer destination, timing, limits, collection and withdrawal charges in writing. Corporate bank transfers require separate instructions. | The API documents lookup, refund and reversal. Obtain portal access under Sandbox → Instant Payments. Confirm partial refunds, windows and fees. A successful API test alone cannot establish support for looking up independent QR payments. |
| **CBZ speed point — go for quotation only** | [CBZ POS](https://www.cbz.co.zw/ebanking-services/pos-point-sale/) lists ZimSwitch, Visa and Mastercard/Maestro. Prepare company constitution, incorporation certificate and directors’ ID and residence evidence. Ask about sole trader eligibility if applicable. Require an approved terminal with confirmed contactless support and a merchant copy. | CBZ describes merchant account credits. Confirm USD acceptance by network, USD account, payout schedule, reserves, terminal rental, connectivity and per-transaction charges. | Obtain void, refund and dispute procedures. Request a test terminal, synthetic cards, settlement export and supported integration interface. No public test access established from this page. |
| **Tap to Phone — no-go pending local sponsor** | [Visa technology overview](https://www.visa.com/en-ae/products/tap-to-phone) describes an NFC Android phone running a payment app. Zimbabwe merchant acceptance is unverified. Require an eligible local acquirer, approved app, exact handset and OS list, security checks and PIN limits. | Require written USD terms, payout times, app licence and transaction fees. No local quote verified. | Require a supported refund route, test merchant profile, approved device trial and test cards. No local sandbox demonstrated. |

Do not budget any unknown charge as zero. Compare written quotes on a USD 65 sale, a full refund and monthly fixed costs at expected volumes. Check taxes, foreign-card surcharges, settlement deductions and minimum turnover. CBZ is a candidate only.

## Boundaries and release evidence

1. The attendant starts a sale. Persist a pending allocation with a stable request key. Only the approved provider handles customer authentication. Never collect PINs, card numbers, security codes or raw NFC data. Keep credentials in the provider-approved server secret store, outside Linear and Git.
2. Require provider confirmation tied to merchant, unique reference, amount, currency and sale. A QR, photo, SMS or mobile app return alone cannot mark a payment paid. For standalone terminals, independently verify the merchant transaction before recording it. Store only a redacted merchant copy.
3. On timeout retain pending status, query the original reference and investigate mismatches before retrying. Replays must leave one payment and one posting. Confirmed EcoCash increases wallet funds. Card approval increases clearing. Reconcile bank deposits and fees separately without recording sales twice.
4. Before ZP-1213 or ZP-1209 implementation, attach a dated, redacted sandbox result for the relevant provider. Include environment, supported device or API version, synthetic case ID, response status, matching lookup and refund evidence. Obtain written production approval and verify settlement before launch.

## Test record

Public documentation and repository inspection only. The current register posts cash and credit. Evidence and balances do not connect to a provider. No credentials collected, external charges made or stock changed.

| Synthetic scenario | Required outcome | Execution |
| --- | --- | --- |
| USD 65 success and repeated confirmation | One receipt and one USD 65 wallet or clearing posting | Awaiting test access |
| Decline, timeout and delayed result | Decline posts nothing. Unknown stays pending until verified | Awaiting test access |
| Wrong merchant, reference reuse or currency mismatch | Reject or quarantine without changing balances | Awaiting test access |
| Refund and duplicate reversal | One linked correction, traceable to the original | Awaiting test access |
| USD 65 card settlement with synthetic USD 2 fee | Clearing falls by 65, bank rises by 63, fees rise by 2 | Awaiting test access |

No schema migration, configuration change or deployment. Revert the documentation commit if withdrawn. Keep live work blocked until evidence is reviewed.
