# Vyara merchant copies

Enable GRACE_POS_ENABLED in the pilot environment. Use a synthetic sale with a referenced card, bank or EcoCash payment already allocated. The cash register alone cannot create that allocation.

1. Sign in as the attendant who handled the sale. Open Payment evidence in /pos and look up the sale.
2. Choose the corresponding payment and photograph or select a merchant copy. Crop out sensitive details first. Never photograph a payment card or PIN. JPEG, PNG and WebP are accepted up to 5 MiB and 24 megapixels. Conversion strips metadata but leaves visible text intact.
3. Save the copy. Retry with the same file after a connection failure. A payment can have only one copy. Uploading leaves payment status unchanged. Verify funds independently.
4. Sign in as owner and repeat the lookup to open the image. Attendants cannot retrieve the stored image.

## Operations

Apply migration 20261217060000_payment_evidence before enabling the feature. Review account-level reference collisions after removing whitespace and folding case. Resolve duplicates before retrying a failed migration. Check the default vyra shop assignment for older payments without a linked receipt.

GRACE_EVIDENCE_RETENTION_DAYS defaults to 30 for the demo. Confirm retention and backup policy before live use. Schedule the following command daily per shop to remove expired database image bytes. Metadata remains and reads are blocked from expiry.

    node --import tsx scripts/purge-payment-evidence.ts

To roll back, disable POS and restore the previous app version. Keep the evidence table, shop keys and canonical references. Preserve the cleanup schedule using the matching script version.
