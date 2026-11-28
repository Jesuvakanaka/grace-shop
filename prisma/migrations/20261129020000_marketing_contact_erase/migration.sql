-- ZP-1120 (MM-15-AC5): erase a person, and an owner-controlled retention clean-up of personal fields.
-- Additive only: one nullable column on contacts, three defaulted columns on the settings row.
-- Retention is OFF by default; the periods are the owner's to set (defaults shown in Settings).
--
-- Rollback (only if this release is rolled back; the app before it ignores these columns, so leaving them is also safe):
--   ALTER TABLE "MarketingContact" DROP COLUMN IF EXISTS "erasedAt";
--   ALTER TABLE "MarketingSettings" DROP COLUMN IF EXISTS "retentionEnabled", DROP COLUMN IF EXISTS "enquiryRetentionMonths",
--     DROP COLUMN IF EXISTS "sendErrorRetentionMonths";

ALTER TABLE "MarketingContact" ADD COLUMN "erasedAt" TIMESTAMP(3);
ALTER TABLE "MarketingSettings" ADD COLUMN "retentionEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MarketingSettings" ADD COLUMN "enquiryRetentionMonths" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "MarketingSettings" ADD COLUMN "sendErrorRetentionMonths" INTEGER NOT NULL DEFAULT 12;
