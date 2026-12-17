-- CreateTable
CREATE TABLE "PosReceipt" (
    "saleId" INTEGER NOT NULL,
    "journalId" INTEGER NOT NULL,
    "shopKey" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "operatorId" INTEGER NOT NULL,
    "businessDay" DATE NOT NULL,

    CONSTRAINT "PosReceipt_pkey" PRIMARY KEY ("saleId")
);

-- CreateTable
CREATE TABLE "PosSaleSnapshot" (
    "saleItemId" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "size" TEXT,
    "colour" TEXT,
    "unitCostCents" INTEGER NOT NULL,
    "listPriceCents" INTEGER NOT NULL,
    "paidPriceCents" INTEGER NOT NULL,
    "approvalId" INTEGER,

    CONSTRAINT "PosSaleSnapshot_pkey" PRIMARY KEY ("saleItemId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PosReceipt_journalId_key" ON "PosReceipt"("journalId");

-- CreateIndex
CREATE UNIQUE INDEX "PosReceipt_shopKey_requestKey_key" ON "PosReceipt"("shopKey", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "PosSaleSnapshot_approvalId_key" ON "PosSaleSnapshot"("approvalId");

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReceipt" ADD CONSTRAINT "PosReceipt_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleSnapshot" ADD CONSTRAINT "PosSaleSnapshot_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosSaleSnapshot" ADD CONSTRAINT "PosSaleSnapshot_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "PosAuditEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PosSaleSnapshot" ADD CHECK ("unitCostCents" > 0 AND "paidPriceCents" > 0 AND
  (("approvalId" IS NULL AND "paidPriceCents" = "listPriceCents") OR
   ("approvalId" IS NOT NULL AND "paidPriceCents" < "listPriceCents")));
CREATE TRIGGER freeze_pos_receipts BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosReceipt"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER freeze_pos_snapshots BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosSaleSnapshot"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
INSERT INTO "PaymentAccount" (code,channel) VALUES ('POS_CASH_USD','CASH'),('POS_CREDIT_USD','CREDIT')
ON CONFLICT (code) DO NOTHING;
