-- ZP-1622: every request to an AI provider for the Studio, with what it cost Vyra, and a stop for all of that work.
-- Additive; used only where one server runs several businesses. Undo: DROP TABLE "StudioAttempt"; DROP TYPE "StudioOutcome";
-- ALTER TABLE "StudioAccount" DROP COLUMN "pausedAt";
CREATE TYPE "StudioOutcome" AS ENUM ('STARTED', 'DELIVERED', 'UNUSED', 'REFUSED', 'UNKNOWN');

CREATE TABLE "StudioAttempt" (
    "id" SERIAL NOT NULL,
    "draftId" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "outcome" "StudioOutcome" NOT NULL DEFAULT 'STARTED',
    "costMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "requestId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "StudioAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioAttempt_cost_check" CHECK ("costMicroUsd" >= 0),
    CONSTRAINT "StudioAttempt_ended_check" CHECK (("outcome" = 'STARTED') = ("endedAt" IS NULL))
);
CREATE INDEX "StudioAttempt_draftId_unit_idx" ON "StudioAttempt"("draftId", "unit");
CREATE INDEX "StudioAttempt_startedAt_idx" ON "StudioAttempt"("startedAt");

ALTER TABLE "StudioAccount" ADD COLUMN "pausedAt" TIMESTAMP(3);
