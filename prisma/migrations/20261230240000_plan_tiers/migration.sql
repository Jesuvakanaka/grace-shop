-- ZP-991: which plan a website has. No plan chosen: no limits, as before. Additive. Undo:
-- ALTER TABLE "ServicePlan" DROP COLUMN "tier", DROP COLUMN "nextTier", DROP COLUMN "nextFrom"; (the word PLAN in the enum may stay)
ALTER TYPE "ServicePlanChangeKind" ADD VALUE 'PLAN';
ALTER TABLE "ServicePlan" ADD COLUMN "tier" TEXT, ADD COLUMN "nextTier" TEXT, ADD COLUMN "nextFrom" DATE,
  ADD CONSTRAINT "ServicePlan_tier_check" CHECK (("tier" IS NULL OR "tier" IN ('essential', 'plus', 'premium')) AND ("nextTier" IS NULL OR "nextTier" IN ('essential', 'plus', 'premium'))),
  ADD CONSTRAINT "ServicePlan_next_check" CHECK (("nextTier" IS NULL) = ("nextFrom" IS NULL));
