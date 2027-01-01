-- ZP-1676 / ZP-992 (Michael, 1 Jan 2027): a payment number that was counted at another business is held until a person at
-- Vyra has seen two different receipts. This is where that person writes it down. Only added to, never changed.
-- Not applied anywhere but throwaway databases. Undo: DROP TABLE "PaymentReview"; DROP FUNCTION payment_review_fixed();
CREATE TABLE "PaymentReview" (
  "id" SERIAL PRIMARY KEY,
  "reference" TEXT NOT NULL,
  "business" TEXT NOT NULL,
  "use" TEXT NOT NULL,
  "ownReceipt" TEXT NOT NULL,
  "otherReceipt" TEXT NOT NULL,
  "reviewer" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentReview_receipts_differ" CHECK (btrim("ownReceipt") <> '' AND btrim("otherReceipt") <> '' AND lower(btrim("ownReceipt")) <> lower(btrim("otherReceipt")))
);
CREATE UNIQUE INDEX "PaymentReview_reference_business_use_key" ON "PaymentReview"("reference", "business", "use");
CREATE FUNCTION payment_review_fixed() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'A review of a payment is never changed or removed'; END $$;
CREATE TRIGGER "PaymentReview_fixed" BEFORE UPDATE OR DELETE ON "PaymentReview" FOR EACH ROW EXECUTE FUNCTION payment_review_fixed();
