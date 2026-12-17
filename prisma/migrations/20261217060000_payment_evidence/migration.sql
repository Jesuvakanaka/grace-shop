BEGIN;
ALTER TABLE "SalePayment" ADD COLUMN "shopKey" TEXT NOT NULL DEFAULT 'vyra';
UPDATE "SalePayment" p SET "shopKey" = r."shopKey" FROM "PosReceipt" r WHERE p."saleId" = r."saleId";
-- Existing collisions abort this migration for reconciliation. Never merge payments.
UPDATE "SalePayment" SET "providerReference" = upper(regexp_replace("providerReference", '[[:space:]]+', '', 'g'))
WHERE "providerReference" IS NOT NULL;
ALTER TABLE "SalePayment" ADD CONSTRAINT payment_reference_canonical CHECK (
  "providerReference" IS NULL OR ("providerReference" <> '' AND
    "providerReference" = upper("providerReference") AND "providerReference" !~ '[[:space:]]')
);

CREATE TABLE "PaymentEvidence" (
  "objectKey" TEXT PRIMARY KEY,
  "shopKey" TEXT NOT NULL,
  "paymentId" INTEGER NOT NULL REFERENCES "SalePayment"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "uploadedBy" INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ECOCASH','CARD_CLEARING','BANK')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  digest TEXT NOT NULL,
  image BYTEA,
  CHECK ("expiresAt" > "createdAt"),
  CHECK (octet_length(image) BETWEEN 1 AND 5242880)
);
CREATE UNIQUE INDEX "PaymentEvidence_paymentId_key" ON "PaymentEvidence" ("paymentId");
CREATE INDEX "PaymentEvidence_shopKey_expiresAt_idx" ON "PaymentEvidence" ("shopKey","expiresAt");
COMMIT;
