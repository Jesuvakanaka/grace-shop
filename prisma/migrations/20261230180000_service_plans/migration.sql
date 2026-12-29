-- ZP-1558, ZP-992: until when each of a business's services is paid, and a journal of every change that is never edited.
-- Additive; used only where one server runs several businesses. A service with no row has no end. Undo:
-- DROP TABLE "ServicePlanChange", "ServicePlan"; DROP TYPE "ServicePlanChangeKind"; DROP FUNCTION service_plan_change_is_final();
CREATE TYPE "ServicePlanChangeKind" AS ENUM ('TRIAL', 'PAID', 'EXTENDED', 'STOPPED', 'KEPT', 'HELD', 'RELEASED', 'NOTICE');

CREATE TABLE "ServicePlan" (
    "service" TEXT NOT NULL,
    "paidUntil" DATE,
    "trial" BOOLEAN NOT NULL DEFAULT false,
    "stoppedOn" DATE,
    "hold" TEXT,
    "noticeOn" DATE,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServicePlan_pkey" PRIMARY KEY ("service"),
    CONSTRAINT "ServicePlan_service_check" CHECK ("service" = 'studio' OR "service" LIKE 'website:_%'),
    CONSTRAINT "ServicePlan_trial_check" CHECK (NOT "trial" OR "paidUntil" IS NOT NULL)
);

CREATE TABLE "ServicePlanChange" (
    "id" SERIAL NOT NULL,
    "service" TEXT NOT NULL,
    "kind" "ServicePlanChangeKind" NOT NULL,
    "reference" TEXT,
    "paidUntil" DATE,
    "note" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServicePlanChange_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ServicePlanChange_paid_check" CHECK ("kind" <> 'PAID' OR ("reference" IS NOT NULL AND "paidUntil" IS NOT NULL))
);
-- One payment may pay for two websites, but counts once for each.
CREATE UNIQUE INDEX "ServicePlanChange_service_reference_key" ON "ServicePlanChange"("service", "reference");
-- One free trial for a business, whichever website it is for.
CREATE UNIQUE INDEX "ServicePlanChange_one_trial" ON "ServicePlanChange"("kind") WHERE "kind" = 'TRIAL';

CREATE FUNCTION service_plan_change_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Changes of a plan are never edited or removed'; END $$;
CREATE TRIGGER "ServicePlanChange_final" BEFORE UPDATE OR DELETE ON "ServicePlanChange" FOR EACH ROW EXECUTE FUNCTION service_plan_change_is_final();
