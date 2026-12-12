-- Undo 20261211010000_multi_store (PR 115), as Michael asked on 2026-12-12. The database goes back to the single-shop
-- schema of 17d64a8. That migration stays in the history because UAT has applied it.
--
-- Safety: this refuses to run (and the deploy stops, nothing changed) if any record belongs to a store other than
-- vyra, or a store other than vyra exists, so no other store's data is ever dropped silently.
DO $$
DECLARE
  t text;
  n bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM "Store" WHERE "key" <> 'vyra') THEN
    RAISE EXCEPTION 'revert_multi_store: stores other than vyra exist; remove them first';
  END IF;
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = current_schema() AND c.column_name = 'shopKey'
  LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE "shopKey" <> %L', t, 'vyra') INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'revert_multi_store: % has % record(s) of another store', t, n;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM "SiteSettings") > 1 OR (SELECT count(*) FROM "BusinessCalendar") > 1 OR (SELECT count(*) FROM "MarketingSettings") > 1 THEN
    RAISE EXCEPTION 'revert_multi_store: more than one settings row';
  END IF;
END $$;

-- The single settings rows go back to id 1.
UPDATE "SiteSettings" SET "id" = 1 WHERE "id" <> 1;
UPDATE "BusinessCalendar" SET "id" = 1 WHERE "id" <> 1;
UPDATE "MarketingSettings" SET "id" = 1 WHERE "id" <> 1;

-- DropForeignKey
ALTER TABLE "StoreMember" DROP CONSTRAINT "StoreMember_storeKey_fkey";

-- DropForeignKey
ALTER TABLE "StoreMember" DROP CONSTRAINT "StoreMember_userId_fkey";

-- DropIndex
DROP INDEX "ExchangeRate_shopKey_idx";

-- DropIndex
DROP INDEX "Product_shopKey_idx";

-- DropIndex
DROP INDEX "Product_shopKey_itemNumber_key";

-- DropIndex
DROP INDEX "Product_shopKey_slug_key";

-- DropIndex
DROP INDEX "CaptureDraft_shopKey_idx";

-- DropIndex
DROP INDEX "ProductVideo_shopKey_idx";

-- DropIndex
DROP INDEX "ProductLove_shopKey_idx";

-- DropIndex
DROP INDEX "ProductPopularity_shopKey_idx";

-- DropIndex
DROP INDEX "Category_shopKey_idx";

-- DropIndex
DROP INDEX "Category_shopKey_slug_key";

-- DropIndex
DROP INDEX "ProductImage_shopKey_idx";

-- DropIndex
DROP INDEX "ProductSlugRedirect_shopKey_idx";

-- DropIndex
DROP INDEX "ProductSlugRedirect_shopKey_oldSlug_key";

-- DropIndex
DROP INDEX "StockMovement_shopKey_idx";

-- DropIndex
DROP INDEX "Sale_shopKey_idx";

-- DropIndex
DROP INDEX "SaleRefund_shopKey_idx";

-- DropIndex
DROP INDEX "SaleItem_shopKey_idx";

-- DropIndex
DROP INDEX "Expense_shopKey_idx";

-- DropIndex
DROP INDEX "BusinessCalendar_shopKey_key";

-- DropIndex
DROP INDEX "BusinessCalendar_shopKey_idx";

-- DropIndex
DROP INDEX "CashPosition_shopKey_idx";

-- DropIndex
DROP INDEX "CashPosition_shopKey_cashDate_key";

-- DropIndex
DROP INDEX "Debtor_shopKey_idx";

-- DropIndex
DROP INDEX "DebtorTransaction_shopKey_idx";

-- DropIndex
DROP INDEX "Creditor_shopKey_idx";

-- DropIndex
DROP INDEX "CreditorTransaction_shopKey_idx";

-- DropIndex
DROP INDEX "DayClosing_shopKey_idx";

-- DropIndex
DROP INDEX "DayClosing_shopKey_closingDate_key";

-- DropIndex
DROP INDEX "ImportDocument_shopKey_idx";

-- DropIndex
DROP INDEX "ImportRow_shopKey_idx";

-- DropIndex
DROP INDEX "ImportError_shopKey_idx";

-- DropIndex
DROP INDEX "SiteSettings_shopKey_key";

-- DropIndex
DROP INDEX "SiteSettings_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsEvent_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailySource_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyPiece_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyPhoto_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyVideo_shopKey_idx";

-- DropIndex
DROP INDEX "ReviewInvite_shopKey_idx";

-- DropIndex
DROP INDEX "Review_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyJourney_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyDepth_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyHour_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyHealth_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyFeedView_shopKey_idx";

-- DropIndex
DROP INDEX "AnalyticsDailyOption_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingSettings_shopKey_key";

-- DropIndex
DROP INDEX "MarketingCampaignProduct_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingSellingProfile_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingSellingProfileVersion_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingConsent_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingBroadcastRecipient_shopKey_idx";

-- DropIndex
DROP INDEX "MarketingEnquiryEvent_shopKey_idx";

-- DropIndex
DROP INDEX "ProductCapture_shopKey_idx";

-- DropIndex
DROP INDEX "ProductCaptureQuestion_shopKey_idx";

-- DropIndex
DROP INDEX "ProductCaptureAnswer_shopKey_idx";

-- DropIndex
DROP INDEX "ProductFact_shopKey_idx";

-- DropIndex
DROP INDEX "ProductSizeChart_shopKey_idx";

-- DropIndex
DROP INDEX "ProductCaptureRun_shopKey_idx";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "platformAdmin";

-- AlterTable
ALTER TABLE "ExchangeRate" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Product" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "CaptureDraft" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductVideo" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductLove" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductPopularity" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Category" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductImage" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductSlugRedirect" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "StockMovement" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Sale" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "SaleRefund" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "SaleItem" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Expense" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "BusinessCalendar" DROP COLUMN "shopKey",
ALTER COLUMN "id" SET DEFAULT 1;

-- AlterTable
ALTER TABLE "CashPosition" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Debtor" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "DebtorTransaction" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Creditor" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "CreditorTransaction" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "DayClosing" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ImportDocument" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ImportRow" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ImportError" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "SiteSettings" DROP COLUMN "shopKey",
ALTER COLUMN "id" SET DEFAULT 1;

-- AlterTable
ALTER TABLE "AnalyticsEvent" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "AnalyticsDailyVisits" DROP CONSTRAINT "AnalyticsDailyVisits_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyVisits_pkey" PRIMARY KEY ("day");

-- AlterTable
ALTER TABLE "AnalyticsDailySource" DROP CONSTRAINT "AnalyticsDailySource_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailySource_pkey" PRIMARY KEY ("day", "source", "deviceClass", "campaign");

-- AlterTable
ALTER TABLE "AnalyticsDailyPiece" DROP CONSTRAINT "AnalyticsDailyPiece_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyPiece_pkey" PRIMARY KEY ("day", "productId");

-- AlterTable
ALTER TABLE "AnalyticsDailyPhoto" DROP CONSTRAINT "AnalyticsDailyPhoto_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyPhoto_pkey" PRIMARY KEY ("day", "productId", "photoIndex", "image");

-- AlterTable
ALTER TABLE "AnalyticsDailyVideo" DROP CONSTRAINT "AnalyticsDailyVideo_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyVideo_pkey" PRIMARY KEY ("day", "productId");

-- AlterTable
ALTER TABLE "ReviewInvite" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "Review" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "AnalyticsDailyJourney" DROP CONSTRAINT "AnalyticsDailyJourney_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyJourney_pkey" PRIMARY KEY ("day", "source", "deviceClass", "campaign");

-- AlterTable
ALTER TABLE "AnalyticsDailyDepth" DROP CONSTRAINT "AnalyticsDailyDepth_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyDepth_pkey" PRIMARY KEY ("day", "looks");

-- AlterTable
ALTER TABLE "AnalyticsDailyHour" DROP CONSTRAINT "AnalyticsDailyHour_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyHour_pkey" PRIMARY KEY ("day", "hour");

-- AlterTable
ALTER TABLE "AnalyticsDailyHealth" DROP CONSTRAINT "AnalyticsDailyHealth_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyHealth_pkey" PRIMARY KEY ("day", "kind", "detail");

-- AlterTable
ALTER TABLE "AnalyticsDailyFeedView" DROP CONSTRAINT "AnalyticsDailyFeedView_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyFeedView_pkey" PRIMARY KEY ("day", "view");

-- AlterTable
ALTER TABLE "AnalyticsDailyOption" DROP CONSTRAINT "AnalyticsDailyOption_pkey",
DROP COLUMN "shopKey",
ADD CONSTRAINT "AnalyticsDailyOption_pkey" PRIMARY KEY ("day", "productId", "kind", "value");

-- AlterTable
ALTER TABLE "MarketingSettings" ALTER COLUMN "id" SET DEFAULT 1;

-- AlterTable
ALTER TABLE "MarketingCampaignProduct" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "MarketingSellingProfile" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "MarketingSellingProfileVersion" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "MarketingConsent" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "MarketingBroadcastRecipient" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "MarketingEnquiryEvent" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductCapture" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductCaptureQuestion" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductCaptureAnswer" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductFact" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductSizeChart" DROP COLUMN "shopKey";

-- AlterTable
ALTER TABLE "ProductCaptureRun" DROP COLUMN "shopKey";

-- DropTable
DROP TABLE "Store";

-- DropTable
DROP TABLE "StoreMember";

-- CreateIndex
CREATE UNIQUE INDEX "Product_itemNumber_key" ON "Product"("itemNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Product_slug_key" ON "Product"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "Category_slug_key" ON "Category"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "ProductSlugRedirect_oldSlug_key" ON "ProductSlugRedirect"("oldSlug");

-- CreateIndex
CREATE UNIQUE INDEX "CashPosition_cashDate_key" ON "CashPosition"("cashDate");

-- CreateIndex
CREATE UNIQUE INDEX "DayClosing_closingDate_key" ON "DayClosing"("closingDate");



-- Sequences added by the multi-store migration.
DROP SEQUENCE IF EXISTS businesscalendar_id_seq;
DROP SEQUENCE IF EXISTS marketingsettings_id_seq;
DROP SEQUENCE IF EXISTS sitesettings_id_seq;

-- The single-row checks the multi-store migration dropped.
ALTER TABLE "SiteSettings" ADD CONSTRAINT "SiteSettings_single_row" CHECK ("id" = 1);
ALTER TABLE "BusinessCalendar" ADD CONSTRAINT "BusinessCalendar_one_row" CHECK ("id" = 1);
