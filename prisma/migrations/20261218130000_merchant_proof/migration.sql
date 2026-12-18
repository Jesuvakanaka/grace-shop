BEGIN;
ALTER TABLE "PaymentEvidence" ALTER COLUMN "paymentId" DROP NOT NULL,
  ADD COLUMN "splitId" TEXT REFERENCES "PosSplit"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "merchantTime" TIMESTAMP(3),
  ADD COLUMN confirmation TEXT,
  ADD CONSTRAINT merchant_proof_source CHECK (
    ("splitId" IS NULL AND "paymentId" IS NOT NULL AND confirmation IS NULL AND "merchantTime" IS NULL)
    OR ("splitId" IS NOT NULL AND "merchantTime" IS NOT NULL AND confirmation IS NOT NULL AND
      ((source = 'BANK' AND confirmation = 'BANK_CREDITED') OR
       (source = 'CARD_CLEARING' AND confirmation = 'TERMINAL_APPROVED')))
  );
CREATE UNIQUE INDEX "PaymentEvidence_splitId_source_key" ON "PaymentEvidence" ("splitId",source);
UPDATE "PosSplitPart" p SET "verifiedAt" = NULL FROM "PosSplit" s
WHERE p."splitId" = s.id AND s."saleId" IS NULL AND p.channel IN ('CARD_CLEARING','BANK');
COMMIT;
