-- ZP-1120 (MM-15-AC5): audit rows keep the record's revision before and after a change, and the reason for it.
-- Additive only: three nullable columns. Older rows keep NULL. Old and new values and provider evidence go in "detail".
--
-- Rollback (only if this release is rolled back; the app before it ignores these columns, so leaving them is also safe):
--   ALTER TABLE "MarketingAuditLog" DROP COLUMN IF EXISTS "revisionBefore", DROP COLUMN IF EXISTS "revisionAfter", DROP COLUMN IF EXISTS "reason";

ALTER TABLE "MarketingAuditLog" ADD COLUMN "revisionBefore" INTEGER;
ALTER TABLE "MarketingAuditLog" ADD COLUMN "revisionAfter" INTEGER;
ALTER TABLE "MarketingAuditLog" ADD COLUMN "reason" TEXT;
