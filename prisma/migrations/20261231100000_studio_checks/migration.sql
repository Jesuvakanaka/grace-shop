-- ZP-1623: what a second look found in each thing the Studio made, and what the owner thought of it. Never edited or removed.
-- Additive; used only where one server runs several businesses. Undo: DROP TABLE "StudioCheck"; DROP FUNCTION studio_check_is_final();
CREATE TABLE "StudioCheck" (
    "id" SERIAL NOT NULL,
    "draftId" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "output" TEXT NOT NULL,
    "savedAs" TEXT,
    "references" TEXT NOT NULL,
    "maker" TEXT NOT NULL,
    "makerVersion" TEXT NOT NULL,
    "evaluator" TEXT NOT NULL,
    "evaluatorVersion" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "findings" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudioCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioCheck_verdict_check" CHECK ("verdict" IN ('PASSED', 'LOOK', 'REJECTED')),
    CONSTRAINT "StudioCheck_kept_check" CHECK ("savedAs" IS NOT NULL OR "verdict" = 'REJECTED')
);
CREATE INDEX "StudioCheck_draftId_unit_idx" ON "StudioCheck"("draftId", "unit");
CREATE INDEX "StudioCheck_createdAt_idx" ON "StudioCheck"("createdAt");
CREATE FUNCTION studio_check_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'A check of the Studio is never edited or removed'; END $$;
CREATE TRIGGER "StudioCheck_final" BEFORE UPDATE OR DELETE ON "StudioCheck" FOR EACH ROW EXECUTE FUNCTION studio_check_is_final();
