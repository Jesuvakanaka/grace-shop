-- ZP-1666: a business's prepaid Studio credits: one balance row, and a journal of every change that is never edited.
-- Additive; used only where one server runs several businesses. Undo: DROP TABLE "StudioEntry", "StudioAccount";
-- DROP TYPE "StudioEntryKind"; DROP FUNCTION studio_entry_is_final();
CREATE TYPE "StudioEntryKind" AS ENUM ('FUND', 'HOLD', 'CHARGE', 'RELEASE', 'FREE_REDO', 'REVERSAL', 'REFUND');

CREATE TABLE "StudioAccount" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "available" INTEGER NOT NULL DEFAULT 0,
    "held" INTEGER NOT NULL DEFAULT 0,
    "monthlyLimit" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudioAccount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioAccount_one_row" CHECK ("id" = 1),
    CONSTRAINT "StudioAccount_not_below_zero" CHECK ("available" >= 0 AND "held" >= 0),
    CONSTRAINT "StudioAccount_monthlyLimit_check" CHECK ("monthlyLimit" >= 0)
);

CREATE TABLE "StudioEntry" (
    "id" SERIAL NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "StudioEntryKind" NOT NULL,
    "available" INTEGER NOT NULL,
    "held" INTEGER NOT NULL,
    "draftId" INTEGER,
    "unit" TEXT,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudioEntry_pkey" PRIMARY KEY ("id"),
    -- What each kind may do to the two amounts, so a mistake in the code cannot be written down.
    CONSTRAINT "StudioEntry_amounts_check" CHECK (CASE "kind"
        WHEN 'FUND' THEN "available" > 0 AND "held" = 0
        WHEN 'HOLD' THEN "held" > 0 AND "available" = -"held"
        WHEN 'CHARGE' THEN "held" < 0 AND "available" = 0
        WHEN 'RELEASE' THEN "held" < 0 AND "available" = -"held"
        WHEN 'FREE_REDO' THEN "held" = 0 AND "available" = 0
        WHEN 'REVERSAL' THEN "available" > 0 AND "held" = 0
        WHEN 'REFUND' THEN "available" < 0 AND "held" = 0
    END)
);
CREATE UNIQUE INDEX "StudioEntry_eventId_key" ON "StudioEntry"("eventId");
CREATE INDEX "StudioEntry_draftId_idx" ON "StudioEntry"("draftId");
CREATE INDEX "StudioEntry_createdAt_idx" ON "StudioEntry"("createdAt");

CREATE FUNCTION studio_entry_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Studio credit entries are never changed or removed'; END $$;
CREATE TRIGGER "StudioEntry_final" BEFORE UPDATE OR DELETE ON "StudioEntry" FOR EACH ROW EXECUTE FUNCTION studio_entry_is_final();

INSERT INTO "StudioAccount" ("id") VALUES (1);
