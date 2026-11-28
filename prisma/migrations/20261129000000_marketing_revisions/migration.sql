-- ZP-1120 (MM-15-AC3): a revision number on every record the owner edits, so a stale edit is refused, not saved over newer work.
-- Additive only: one new column with a default (existing rows start at 1), one function and one trigger per table.
-- The trigger adds 1 on every UPDATE, whoever writes (screen, publisher, sender, script), so nothing can change a row
-- without making older copies of it stale.
--
-- Rollback (only if this release is rolled back; the app before it ignores the column, so leaving it is also safe):
--   DROP TRIGGER IF EXISTS marketing_revision ON "<table>";   -- for each of the six tables below
--   DROP FUNCTION IF EXISTS marketing_bump_revision();
--   ALTER TABLE "<table>" DROP COLUMN IF EXISTS "revision";  -- optional

CREATE OR REPLACE FUNCTION marketing_bump_revision() RETURNS trigger AS $$
BEGIN
  NEW."revision" := OLD."revision" + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER TABLE "MarketingSettings" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MarketingCampaign" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MarketingContent" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MarketingPost" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MarketingBroadcast" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "MarketingAd" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingSettings" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingCampaign" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingContent" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingPost" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingBroadcast" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
CREATE TRIGGER marketing_revision BEFORE UPDATE ON "MarketingAd" FOR EACH ROW EXECUTE FUNCTION marketing_bump_revision();
