-- Multi-store: several stores on one database. Every business table gets "shopKey" (the column marketing already
-- had); every existing row becomes store "vyra", the shop this database has always served. Dates, item numbers and
-- links become unique inside a store instead of across the whole database. The one-row settings tables get a row per
-- store. Store and StoreMember record the stores and who works in each.
-- Rollback: this migration only adds columns, tables and indexes and widens keys; restoring the previous build needs
-- the old unique indexes back, which only holds while a single store exists (see docs/stores.md).

-- DropIndex
DROP INDEX "CashPosition_cashDate_key";

-- DropIndex
DROP INDEX "Category_slug_key";

-- DropIndex
DROP INDEX "DayClosing_closingDate_key";

-- DropIndex
DROP INDEX "Product_itemNumber_key";

-- DropIndex
DROP INDEX "Product_slug_key";

-- DropIndex
DROP INDEX "ProductSlugRedirect_oldSlug_key";

-- AlterTable
ALTER TABLE "AnalyticsDailyDepth" DROP CONSTRAINT "AnalyticsDailyDepth_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyDepth_pkey" PRIMARY KEY ("shopKey", "day", "looks");

-- AlterTable
ALTER TABLE "AnalyticsDailyFeedView" DROP CONSTRAINT "AnalyticsDailyFeedView_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyFeedView_pkey" PRIMARY KEY ("shopKey", "day", "view");

-- AlterTable
ALTER TABLE "AnalyticsDailyHealth" DROP CONSTRAINT "AnalyticsDailyHealth_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyHealth_pkey" PRIMARY KEY ("shopKey", "day", "kind", "detail");

-- AlterTable
ALTER TABLE "AnalyticsDailyHour" DROP CONSTRAINT "AnalyticsDailyHour_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyHour_pkey" PRIMARY KEY ("shopKey", "day", "hour");

-- AlterTable
ALTER TABLE "AnalyticsDailyJourney" DROP CONSTRAINT "AnalyticsDailyJourney_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyJourney_pkey" PRIMARY KEY ("shopKey", "day", "source", "deviceClass", "campaign");

-- AlterTable
ALTER TABLE "AnalyticsDailyOption" DROP CONSTRAINT "AnalyticsDailyOption_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyOption_pkey" PRIMARY KEY ("shopKey", "day", "productId", "kind", "value");

-- AlterTable
ALTER TABLE "AnalyticsDailyPhoto" DROP CONSTRAINT "AnalyticsDailyPhoto_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyPhoto_pkey" PRIMARY KEY ("shopKey", "day", "productId", "photoIndex", "image");

-- AlterTable
ALTER TABLE "AnalyticsDailyPiece" DROP CONSTRAINT "AnalyticsDailyPiece_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyPiece_pkey" PRIMARY KEY ("shopKey", "day", "productId");

-- AlterTable
ALTER TABLE "AnalyticsDailySource" DROP CONSTRAINT "AnalyticsDailySource_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailySource_pkey" PRIMARY KEY ("shopKey", "day", "source", "deviceClass", "campaign");

-- AlterTable
ALTER TABLE "AnalyticsDailyVideo" DROP CONSTRAINT "AnalyticsDailyVideo_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyVideo_pkey" PRIMARY KEY ("shopKey", "day", "productId");

-- AlterTable
ALTER TABLE "AnalyticsDailyVisits" DROP CONSTRAINT "AnalyticsDailyVisits_pkey",
ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ADD CONSTRAINT "AnalyticsDailyVisits_pkey" PRIMARY KEY ("shopKey", "day");

-- AlterTable
ALTER TABLE "AnalyticsEvent" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
CREATE SEQUENCE businesscalendar_id_seq;
ALTER TABLE "BusinessCalendar" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ALTER COLUMN "id" SET DEFAULT nextval('businesscalendar_id_seq');
ALTER SEQUENCE businesscalendar_id_seq OWNED BY "BusinessCalendar"."id";

-- AlterTable
ALTER TABLE "CaptureDraft" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "CashPosition" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Category" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Creditor" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "CreditorTransaction" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "DayClosing" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Debtor" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "DebtorTransaction" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ExchangeRate" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ImportDocument" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ImportError" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ImportRow" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingBroadcastRecipient" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingCampaignProduct" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingConsent" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingEnquiryEvent" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingSellingProfile" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "MarketingSellingProfileVersion" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
CREATE SEQUENCE marketingsettings_id_seq;
ALTER TABLE "MarketingSettings" ALTER COLUMN "id" SET DEFAULT nextval('marketingsettings_id_seq');
ALTER SEQUENCE marketingsettings_id_seq OWNED BY "MarketingSettings"."id";

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductCapture" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductCaptureAnswer" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductCaptureQuestion" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductCaptureRun" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductFact" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductImage" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductLove" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductPopularity" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductSizeChart" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductSlugRedirect" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ProductVideo" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "ReviewInvite" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "SaleItem" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "SaleRefund" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
CREATE SEQUENCE sitesettings_id_seq;
ALTER TABLE "SiteSettings" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra',
ALTER COLUMN "id" SET DEFAULT nextval('sitesettings_id_seq');
ALTER SEQUENCE sitesettings_id_seq OWNED BY "SiteSettings"."id";

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "shopKey" TEXT NOT NULL DEFAULT 'vyra';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "platformAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Store" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Store_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreMember" (
    "id" SERIAL NOT NULL,
    "storeKey" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'STAFF',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Store_key_key" ON "Store"("key");

-- CreateIndex
CREATE INDEX "StoreMember_userId_idx" ON "StoreMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StoreMember_storeKey_userId_key" ON "StoreMember"("storeKey", "userId");

-- CreateIndex
CREATE INDEX "AnalyticsDailyDepth_shopKey_idx" ON "AnalyticsDailyDepth"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyFeedView_shopKey_idx" ON "AnalyticsDailyFeedView"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyHealth_shopKey_idx" ON "AnalyticsDailyHealth"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyHour_shopKey_idx" ON "AnalyticsDailyHour"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyJourney_shopKey_idx" ON "AnalyticsDailyJourney"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyOption_shopKey_idx" ON "AnalyticsDailyOption"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyPhoto_shopKey_idx" ON "AnalyticsDailyPhoto"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyPiece_shopKey_idx" ON "AnalyticsDailyPiece"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailySource_shopKey_idx" ON "AnalyticsDailySource"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsDailyVideo_shopKey_idx" ON "AnalyticsDailyVideo"("shopKey");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_shopKey_idx" ON "AnalyticsEvent"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessCalendar_shopKey_key" ON "BusinessCalendar"("shopKey");

-- CreateIndex
CREATE INDEX "BusinessCalendar_shopKey_idx" ON "BusinessCalendar"("shopKey");

-- CreateIndex
CREATE INDEX "CaptureDraft_shopKey_idx" ON "CaptureDraft"("shopKey");

-- CreateIndex
CREATE INDEX "CashPosition_shopKey_idx" ON "CashPosition"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "CashPosition_shopKey_cashDate_key" ON "CashPosition"("shopKey", "cashDate");

-- CreateIndex
CREATE INDEX "Category_shopKey_idx" ON "Category"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "Category_shopKey_slug_key" ON "Category"("shopKey", "slug");

-- CreateIndex
CREATE INDEX "Creditor_shopKey_idx" ON "Creditor"("shopKey");

-- CreateIndex
CREATE INDEX "CreditorTransaction_shopKey_idx" ON "CreditorTransaction"("shopKey");

-- CreateIndex
CREATE INDEX "DayClosing_shopKey_idx" ON "DayClosing"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "DayClosing_shopKey_closingDate_key" ON "DayClosing"("shopKey", "closingDate");

-- CreateIndex
CREATE INDEX "Debtor_shopKey_idx" ON "Debtor"("shopKey");

-- CreateIndex
CREATE INDEX "DebtorTransaction_shopKey_idx" ON "DebtorTransaction"("shopKey");

-- CreateIndex
CREATE INDEX "ExchangeRate_shopKey_idx" ON "ExchangeRate"("shopKey");

-- CreateIndex
CREATE INDEX "Expense_shopKey_idx" ON "Expense"("shopKey");

-- CreateIndex
CREATE INDEX "ImportDocument_shopKey_idx" ON "ImportDocument"("shopKey");

-- CreateIndex
CREATE INDEX "ImportError_shopKey_idx" ON "ImportError"("shopKey");

-- CreateIndex
CREATE INDEX "ImportRow_shopKey_idx" ON "ImportRow"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingBroadcastRecipient_shopKey_idx" ON "MarketingBroadcastRecipient"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingCampaignProduct_shopKey_idx" ON "MarketingCampaignProduct"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingConsent_shopKey_idx" ON "MarketingConsent"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingEnquiryEvent_shopKey_idx" ON "MarketingEnquiryEvent"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingSellingProfile_shopKey_idx" ON "MarketingSellingProfile"("shopKey");

-- CreateIndex
CREATE INDEX "MarketingSellingProfileVersion_shopKey_idx" ON "MarketingSellingProfileVersion"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "MarketingSettings_shopKey_key" ON "MarketingSettings"("shopKey");

-- CreateIndex
CREATE INDEX "Product_shopKey_idx" ON "Product"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "Product_shopKey_itemNumber_key" ON "Product"("shopKey", "itemNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Product_shopKey_slug_key" ON "Product"("shopKey", "slug");

-- CreateIndex
CREATE INDEX "ProductCapture_shopKey_idx" ON "ProductCapture"("shopKey");

-- CreateIndex
CREATE INDEX "ProductCaptureAnswer_shopKey_idx" ON "ProductCaptureAnswer"("shopKey");

-- CreateIndex
CREATE INDEX "ProductCaptureQuestion_shopKey_idx" ON "ProductCaptureQuestion"("shopKey");

-- CreateIndex
CREATE INDEX "ProductCaptureRun_shopKey_idx" ON "ProductCaptureRun"("shopKey");

-- CreateIndex
CREATE INDEX "ProductFact_shopKey_idx" ON "ProductFact"("shopKey");

-- CreateIndex
CREATE INDEX "ProductImage_shopKey_idx" ON "ProductImage"("shopKey");

-- CreateIndex
CREATE INDEX "ProductLove_shopKey_idx" ON "ProductLove"("shopKey");

-- CreateIndex
CREATE INDEX "ProductPopularity_shopKey_idx" ON "ProductPopularity"("shopKey");

-- CreateIndex
CREATE INDEX "ProductSizeChart_shopKey_idx" ON "ProductSizeChart"("shopKey");

-- CreateIndex
CREATE INDEX "ProductSlugRedirect_shopKey_idx" ON "ProductSlugRedirect"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "ProductSlugRedirect_shopKey_oldSlug_key" ON "ProductSlugRedirect"("shopKey", "oldSlug");

-- CreateIndex
CREATE INDEX "ProductVideo_shopKey_idx" ON "ProductVideo"("shopKey");

-- CreateIndex
CREATE INDEX "Review_shopKey_idx" ON "Review"("shopKey");

-- CreateIndex
CREATE INDEX "ReviewInvite_shopKey_idx" ON "ReviewInvite"("shopKey");

-- CreateIndex
CREATE INDEX "Sale_shopKey_idx" ON "Sale"("shopKey");

-- CreateIndex
CREATE INDEX "SaleItem_shopKey_idx" ON "SaleItem"("shopKey");

-- CreateIndex
CREATE INDEX "SaleRefund_shopKey_idx" ON "SaleRefund"("shopKey");

-- CreateIndex
CREATE UNIQUE INDEX "SiteSettings_shopKey_key" ON "SiteSettings"("shopKey");

-- CreateIndex
CREATE INDEX "SiteSettings_shopKey_idx" ON "SiteSettings"("shopKey");

-- CreateIndex
CREATE INDEX "StockMovement_shopKey_idx" ON "StockMovement"("shopKey");

-- AddForeignKey
ALTER TABLE "StoreMember" ADD CONSTRAINT "StoreMember_storeKey_fkey" FOREIGN KEY ("storeKey") REFERENCES "Store"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMember" ADD CONSTRAINT "StoreMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The one-row tables become one row per store (shopKey is unique there), so the id = 1 checks go.
ALTER TABLE "SiteSettings" DROP CONSTRAINT IF EXISTS "SiteSettings_single_row";
ALTER TABLE "BusinessCalendar" DROP CONSTRAINT IF EXISTS "BusinessCalendar_one_row";

-- The one-row tables used id 1; new rows (one per store) take ids after it.
SELECT setval('businesscalendar_id_seq', GREATEST((SELECT COALESCE(MAX(id), 0) FROM "BusinessCalendar"), 1));
SELECT setval('marketingsettings_id_seq', GREATEST((SELECT COALESCE(MAX(id), 0) FROM "MarketingSettings"), 1));
SELECT setval('sitesettings_id_seq', GREATEST((SELECT COALESCE(MAX(id), 0) FROM "SiteSettings"), 1));

-- Today's shop becomes store "vyra", live, and every existing user keeps their role in it. Owners can manage stores.
INSERT INTO "Store" ("key", "name", "status", "createdBy", "updatedAt") VALUES ('vyra', 'VYRA', 'LIVE', 'migration', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "StoreMember" ("storeKey", "userId", "role")
SELECT 'vyra', "id", CASE WHEN "role" = 'OWNER' THEN 'OWNER' ELSE 'STAFF' END FROM "User"
ON CONFLICT ("storeKey", "userId") DO NOTHING;
UPDATE "User" SET "platformAdmin" = true WHERE "role" = 'OWNER';
