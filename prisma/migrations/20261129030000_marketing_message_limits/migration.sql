-- ZP-1128 (MM-12): a limit on how many messages one person gets, and quiet hours (Harare time). Proposals for the
-- owner, shown on the Messages screen: at most 2 messages per person per 7 days for each purpose (offers and feedback
-- requests are counted apart), and nothing sent from 20:00 to 08:00. Additive only: five defaulted columns.
--
-- Rollback (only if this release is rolled back; the app before it ignores these columns, so leaving them is also safe):
--   ALTER TABLE "MarketingSettings" DROP COLUMN IF EXISTS "messagePerPersonLimit", DROP COLUMN IF EXISTS "messagePerPersonDays",
--     DROP COLUMN IF EXISTS "quietHoursEnabled", DROP COLUMN IF EXISTS "quietHoursStart", DROP COLUMN IF EXISTS "quietHoursEnd";

ALTER TABLE "MarketingSettings" ADD COLUMN "messagePerPersonLimit" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "MarketingSettings" ADD COLUMN "messagePerPersonDays" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "MarketingSettings" ADD COLUMN "quietHoursEnabled" BOOLEAN NOT NULL DEFAULT true;
-- Minutes after midnight, Harare time: 1200 = 20:00, 480 = 08:00.
ALTER TABLE "MarketingSettings" ADD COLUMN "quietHoursStart" INTEGER NOT NULL DEFAULT 1200;
ALTER TABLE "MarketingSettings" ADD COLUMN "quietHoursEnd" INTEGER NOT NULL DEFAULT 480;
