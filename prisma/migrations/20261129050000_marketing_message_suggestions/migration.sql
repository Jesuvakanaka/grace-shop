-- ZP-1128 (MM-12) step 4: a message draft started from a suggestion (care tip, back in stock, buy again) remembers
-- which kind it is and which product it is about. Additive only: two nullable columns, no foreign key, no backfill.
-- Existing messages keep NULL in both and behave exactly as before.
--
-- Rollback (safe at any time; drafts made from suggestions become ordinary drafts and lose the product check):
--   ALTER TABLE "MarketingBroadcast" DROP COLUMN IF EXISTS "productId";
--   ALTER TABLE "MarketingBroadcast" DROP COLUMN IF EXISTS "suggestion";
ALTER TABLE "MarketingBroadcast" ADD COLUMN IF NOT EXISTS "suggestion" TEXT;
ALTER TABLE "MarketingBroadcast" ADD COLUMN IF NOT EXISTS "productId" INTEGER;
