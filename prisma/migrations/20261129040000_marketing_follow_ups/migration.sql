-- ZP-1128 (MM-12): follow-up tasks for the owner. A task never sends anything. Additive only: one new table and two
-- defaulted settings columns (after-sale check-in on, after 7 days: a proposal, changeable on the Follow-ups page).
--
-- Rollback (only if this release is rolled back; the app before it ignores both, so leaving them is also safe; dropping
-- the table loses the owner's tasks):
--   DROP TABLE IF EXISTS "MarketingFollowUp";
--   ALTER TABLE "MarketingSettings" DROP COLUMN IF EXISTS "followUpAfterSaleEnabled", DROP COLUMN IF EXISTS "followUpAfterSaleDays";

ALTER TABLE "MarketingSettings" ADD COLUMN "followUpAfterSaleEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "MarketingSettings" ADD COLUMN "followUpAfterSaleDays" INTEGER NOT NULL DEFAULT 7;

CREATE TABLE "MarketingFollowUp" (
    "id" SERIAL NOT NULL,
    "shopKey" TEXT NOT NULL DEFAULT 'vyra',
    "kind" TEXT NOT NULL,
    "contactId" INTEGER,
    "saleId" INTEGER,
    "note" TEXT,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingFollowUp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarketingFollowUp_kind_saleId_key" ON "MarketingFollowUp"("kind", "saleId");
CREATE INDEX "MarketingFollowUp_shopKey_status_dueAt_idx" ON "MarketingFollowUp"("shopKey", "status", "dueAt");
CREATE INDEX "MarketingFollowUp_contactId_idx" ON "MarketingFollowUp"("contactId");
ALTER TABLE "MarketingFollowUp" ADD CONSTRAINT "MarketingFollowUp_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "MarketingContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
