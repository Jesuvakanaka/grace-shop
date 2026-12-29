-- ZP-1675, ZP-980: a new website is private until its owner opens it. Websites that are there already stay open. Additive. Undo
-- (every website is public again): ALTER TABLE "Website" DROP COLUMN "openedAt", DROP COLUMN "openedBy", DROP COLUMN "seenAt", DROP COLUMN "testedNumber", DROP COLUMN "terms"; (the word OPENED in the enum may stay)
ALTER TYPE "ServicePlanChangeKind" ADD VALUE 'OPENED';
ALTER TABLE "Website" ADD COLUMN "openedAt" TIMESTAMP(3), ADD COLUMN "openedBy" TEXT, ADD COLUMN "seenAt" TIMESTAMP(3), ADD COLUMN "testedNumber" TEXT, ADD COLUMN "terms" TEXT NOT NULL DEFAULT '';
UPDATE "Website" SET "openedAt" = "createdAt", "openedBy" = 'before';
