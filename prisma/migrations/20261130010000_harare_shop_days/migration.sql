-- ZP-1125: the shop moves from UTC days to Harare days (UTC+2) once, on a switch day S (src/lib/shop-day.ts).
--
-- S is chosen here, once per database, and never moves:
--   S = tomorrow's date in Harare at the moment this migration runs.
-- It is stored only when nothing has been counted on S or later yet (no cash position and no day closing dated S or
-- later). Otherwise no row is written and the app keeps UTC days, which `npm run harare:check` says in one line.
-- This migration never fails a deploy because of the data: it creates a table and inserts at most one row.
--
-- Closed days are not touched. Days before S keep their UTC window [D 00:00, D+1 00:00) UTC; day S runs
-- [S 00:00, S 22:00) UTC (22 hours, it ends at midnight in Harare); every later day D runs [D-1 22:00, D 22:00) UTC.
--
-- The row cannot be changed or removed: a trigger refuses UPDATE, DELETE and TRUNCATE.
--
-- Rollback (puts every day back on UTC; run only before any day on or after S was counted, or re-check those days):
--   DROP TABLE IF EXISTS "BusinessCalendar";
--   DROP FUNCTION IF EXISTS business_calendar_is_fixed();

CREATE TABLE IF NOT EXISTS "BusinessCalendar" (
  "id"             INTEGER      NOT NULL DEFAULT 1,
  "harareDaysFrom" DATE         NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BusinessCalendar_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BusinessCalendar_one_row" CHECK ("id" = 1)
);

INSERT INTO "BusinessCalendar" ("id", "harareDaysFrom")
SELECT 1, s.day
FROM (SELECT (((now() AT TIME ZONE 'UTC') + interval '2 hours')::date + 1) AS day) AS s
WHERE NOT EXISTS (SELECT 1 FROM "CashPosition" WHERE "cashDate" >= s.day::timestamp - interval '2 hours')
  AND NOT EXISTS (SELECT 1 FROM "DayClosing" WHERE "closingDate" >= s.day::timestamp - interval '2 hours')
ON CONFLICT ("id") DO NOTHING;

CREATE OR REPLACE FUNCTION business_calendar_is_fixed() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The day the shop moved to Harare days is fixed and cannot be changed or removed.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "BusinessCalendar_fixed" ON "BusinessCalendar";
CREATE TRIGGER "BusinessCalendar_fixed" BEFORE UPDATE OR DELETE ON "BusinessCalendar"
  FOR EACH ROW EXECUTE FUNCTION business_calendar_is_fixed();

DROP TRIGGER IF EXISTS "BusinessCalendar_fixed_truncate" ON "BusinessCalendar";
CREATE TRIGGER "BusinessCalendar_fixed_truncate" BEFORE TRUNCATE ON "BusinessCalendar"
  FOR EACH STATEMENT EXECUTE FUNCTION business_calendar_is_fixed();
