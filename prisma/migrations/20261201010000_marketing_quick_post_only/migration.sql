-- Show only Quick post: one defaulted settings column (off). When on, the Marketing screens show Quick post and the
-- screens it needs; the others are hidden. Nothing is deleted and nothing stops running.
--
-- Rollback (only if this release is rolled back; the app before it ignores the column, so leaving it is also safe):
--   ALTER TABLE "MarketingSettings" DROP COLUMN IF EXISTS "quickPostOnly";

ALTER TABLE "MarketingSettings" ADD COLUMN "quickPostOnly" BOOLEAN NOT NULL DEFAULT false;
