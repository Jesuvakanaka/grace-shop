-- ZP-1676, ZP-992: Vyra's bills to a business, and what happened to each. Never the shop's own sales. Additive; used only where
-- one server runs several businesses. A bill is never edited or removed; whether it is paid follows from its entries.
-- Undo: DROP TABLE "VyraBillEntry"; DROP TABLE "VyraBill"; DROP FUNCTION vyra_bill_is_final(); (the enum value may stay)
ALTER TYPE "ServicePlanChangeKind" ADD VALUE 'RETURNED';
CREATE TABLE "VyraBill" (
    "id" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "buyer" TEXT NOT NULL,
    "seller" JSONB NOT NULL,
    "payTo" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "payBy" DATE,
    "creditRequestId" INTEGER,
    "askedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VyraBill_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VyraBill_cents_check" CHECK ("cents" > 0)
);
CREATE UNIQUE INDEX "VyraBill_number_key" ON "VyraBill"("number");
CREATE UNIQUE INDEX "VyraBill_creditRequestId_key" ON "VyraBill"("creditRequestId");
CREATE TABLE "VyraBillEntry" (
    "id" SERIAL NOT NULL,
    "billId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "reference" TEXT,
    "cents" INTEGER,
    "currency" TEXT,
    "paidTo" TEXT,
    "paidOn" DATE,
    "granted" JSONB,
    "note" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "VyraBillEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VyraBillEntry_billId_fkey" FOREIGN KEY ("billId") REFERENCES "VyraBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "VyraBillEntry_kind_check" CHECK ("kind" IN ('SAID_PAID', 'PAID', 'REFUSED', 'RETURNED', 'CANCELLED')),
    CONSTRAINT "VyraBillEntry_paid_check" CHECK ("kind" <> 'PAID' OR ("reference" IS NOT NULL AND "cents" IS NOT NULL AND "currency" IS NOT NULL AND "paidTo" IS NOT NULL AND "paidOn" IS NOT NULL AND "granted" IS NOT NULL))
);
CREATE INDEX "VyraBillEntry_billId_idx" ON "VyraBillEntry"("billId");
-- A bill is paid or cancelled, once; money goes back once; one payment pays one bill.
CREATE UNIQUE INDEX "VyraBillEntry_one_end" ON "VyraBillEntry"("billId") WHERE "kind" IN ('PAID', 'CANCELLED');
CREATE UNIQUE INDEX "VyraBillEntry_one_return" ON "VyraBillEntry"("billId") WHERE "kind" = 'RETURNED';
CREATE UNIQUE INDEX "VyraBillEntry_one_payment" ON "VyraBillEntry"("reference") WHERE "kind" = 'PAID';
CREATE FUNCTION vyra_bill_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'A bill and what happened to it are never edited or removed'; END $$;
CREATE TRIGGER "VyraBill_final" BEFORE UPDATE OR DELETE ON "VyraBill" FOR EACH ROW EXECUTE FUNCTION vyra_bill_is_final();
CREATE TRIGGER "VyraBillEntry_final" BEFORE UPDATE OR DELETE ON "VyraBillEntry" FOR EACH ROW EXECUTE FUNCTION vyra_bill_is_final();
