-- CreateTable
CREATE TABLE "Account" (
    "shopKey" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("shopKey","code")
);

-- CreateTable
CREATE TABLE "AccountingPeriod" (
    "shopKey" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" INTEGER,

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("shopKey","month")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" SERIAL NOT NULL,
    "shopKey" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "businessDay" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "sourceEvent" TEXT NOT NULL,
    "actorId" INTEGER NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "flow" TEXT NOT NULL,
    "lineCount" INTEGER NOT NULL,
    "reversalOf" INTEGER,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "shopKey" TEXT NOT NULL,
    "entryId" INTEGER NOT NULL,
    "lineCount" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "cents" BIGINT NOT NULL,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("entryId","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reversalOf_key" ON "JournalEntry"("reversalOf");

-- CreateIndex
CREATE INDEX "JournalEntry_shopKey_businessDay_idx" ON "JournalEntry"("shopKey", "businessDay");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_shopKey_currency_sourceEvent_key" ON "JournalEntry"("shopKey", "currency", "sourceEvent");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_shopKey_id_lineCount_key" ON "JournalEntry"("shopKey", "id", "lineCount");

-- CreateIndex
CREATE INDEX "JournalLine_shopKey_code_idx" ON "JournalLine"("shopKey", "code");

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_reversalOf_fkey" FOREIGN KEY ("reversalOf") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_shopKey_month_fkey" FOREIGN KEY ("shopKey", "month") REFERENCES "AccountingPeriod"("shopKey", "month") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_shopKey_entryId_lineCount_fkey" FOREIGN KEY ("shopKey", "entryId", "lineCount") REFERENCES "JournalEntry"("shopKey", "id", "lineCount") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_shopKey_code_fkey" FOREIGN KEY ("shopKey", "code") REFERENCES "Account"("shopKey", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AccountingPeriod" ADD CHECK (extract(day from month) = 1),
  ADD CHECK (("lockedAt" IS NULL) = ("lockedBy" IS NULL));
ALTER TABLE "JournalEntry" ADD CHECK (currency = 'USD' AND length(trim("sourceEvent")) > 0),
  ADD CHECK (month = date_trunc('month', "businessDay"::timestamp)::date),
  ADD CHECK ("lineCount" >= 2 AND flow IN ('operating','investing','financing','internal','opening')),
  ADD CHECK ("reversalOf" <> id);
ALTER TABLE "JournalLine" ADD CHECK (position BETWEEN 1 AND "lineCount"),
  ADD CHECK (side IN ('debit','credit') AND cents BETWEEN 1 AND 9007199254740991);

CREATE FUNCTION journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable journal record';
END;
$$;
CREATE TRIGGER freeze_entries BEFORE UPDATE OR DELETE OR TRUNCATE ON "JournalEntry"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER freeze_lines BEFORE UPDATE OR DELETE OR TRUNCATE ON "JournalLine"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER freeze_accounts BEFORE UPDATE OR DELETE OR TRUNCATE ON "Account"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER keep_periods BEFORE DELETE OR TRUNCATE ON "AccountingPeriod"
FOR EACH STATEMENT EXECUTE FUNCTION journal_immutable();
CREATE TRIGGER lock_once BEFORE UPDATE ON "AccountingPeriod" FOR EACH ROW
WHEN (OLD."lockedAt" IS NOT NULL OR NEW."lockedAt" IS NULL OR
      NEW."shopKey" <> OLD."shopKey" OR NEW.month <> OLD.month)
EXECUTE FUNCTION journal_immutable();

-- Serialize posting against period close, including direct SQL inserts.
CREATE FUNCTION check_open_month() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM "AccountingPeriod" WHERE "shopKey" = NEW."shopKey"
    AND month = NEW.month AND "lockedAt" IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing or locked accounting period'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER journal_open BEFORE INSERT ON "JournalEntry"
FOR EACH ROW EXECUTE FUNCTION check_open_month();

-- The composite foreign key fixes the number of slots. Once every slot
-- is filled, the primary key and position check also prevent later appends.
CREATE FUNCTION validate_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "JournalLine" WHERE "entryId" = NEW.id
    HAVING count(*) = NEW."lineCount" AND sum(CASE side WHEN 'debit' THEN cents ELSE -cents END) = 0
  ) THEN RAISE EXCEPTION 'Incomplete or unbalanced journal'; END IF;
  IF NEW."reversalOf" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "JournalEntry" e
    JOIN "JournalLine" a ON a."entryId" = e.id
    JOIN "JournalLine" b ON b."entryId" = NEW.id AND b.position = a.position
      AND b.code = a.code AND b.cents = a.cents AND b.side <> a.side
    WHERE e.id = NEW."reversalOf" AND e."reversalOf" IS NULL
      AND e."shopKey" = NEW."shopKey" AND e.currency = NEW.currency AND e.flow = NEW.flow
      AND e."businessDay" <= NEW."businessDay" AND e."lineCount" = NEW."lineCount"
    GROUP BY e.id HAVING count(*) = NEW."lineCount"
  ) THEN RAISE EXCEPTION 'Invalid journal reversal'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER journal_complete AFTER INSERT ON "JournalEntry"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_journal();
