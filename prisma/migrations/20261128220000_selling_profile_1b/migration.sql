-- ZP-1129: selling profile from prompt 1B. Keeps the full checked reply, the prompt version, the facts it was written
-- from (to flag it for review when they change), and every version of the profile. Additive only.
-- Rollback (down), after taking a backup:
--   DROP TABLE "MarketingSellingProfileVersion";
--   ALTER TABLE "MarketingSellingProfile" DROP COLUMN "details", DROP COLUMN "factSnapshot", DROP COLUMN "promptVersion";

-- AlterTable
ALTER TABLE "MarketingSellingProfile" ADD COLUMN     "details" JSONB,
ADD COLUMN     "factSnapshot" JSONB,
ADD COLUMN     "promptVersion" TEXT;

-- CreateTable
CREATE TABLE "MarketingSellingProfileVersion" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "promptVersion" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MarketingSellingProfileVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MarketingSellingProfileVersion_productId_createdAt_idx" ON "MarketingSellingProfileVersion"("productId", "createdAt");

